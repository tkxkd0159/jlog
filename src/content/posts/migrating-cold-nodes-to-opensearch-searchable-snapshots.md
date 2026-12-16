---
title: "Replacing Cold Storage Nodes with OpenSearch Searchable Snapshots"
description: "Evaluating storage replication overhead, NVMe cache ratios (1:5, 1:10, 1:20), latency scaling, and cost reduction when migrating petabyte-scale OpenSearch cold tiers to Searchable Snapshots."
pubDatetime: 2026-10-20T00:00:00Z
type: deep-dive
tags:
  - opensearch
  - storage
  - performance
  - search-infrastructure
featured: false
draft: false
---

Running a traditional Hot/Cold tiering architecture in OpenSearch hides a steep replication tax. Because OpenSearch treats network-attached HDD block volumes as local storage, operators still configure at least one OpenSearch replica (`number_of_replicas: 1`) for availability—while the underlying block-storage system itself maintains 3-way replication. The result is **6 physical copies** of cold audit logs sitting on HDD servers that are rarely queried.

Worse, write saturation on HDD-backed cold nodes fails catastrophically rather than gracefully: once aggregate storage throughput saturates, health checks time out and cold nodes drop out of the cluster, triggering shard-recovery storms.

This deep dive evaluates replacing HDD-backed Cold nodes with **OpenSearch Searchable Snapshots** backed by S3-compatible object storage and NVMe local caches—benchmarking latency across time windows, query patterns, and cache ratios (`1:5`, `1:10`, `1:20`) on a **~1 billion records/day (30 TB)** audit-log dataset, and modeling fleet economics at **~1.8 PB** scale.

## Structural comparison: 6 copies vs. 3 copies + NVMe cache

### Traditional Cold tier (HDD block storage)

```mermaid
flowchart TD
    subgraph OS["OpenSearch Cluster"]
        HOT["Hot Nodes<br/>(NVMe SSD)"]
        COLD["Cold Nodes<br/>(Mounted HDD Block Volumes)"]
    end

    subgraph BLK["HDD Block Storage Cluster (10 HDD Servers, 3-way replication)"]
        HDD["Replicated HDD Volumes"]
    end

    HOT -->|"ISM Policy: Hot → Cold"| COLD
    COLD <-->|"Local-disk mount"| BLK
    NOTE["Total replication: 6 copies<br/>= 2 (OpenSearch primary + replica) × 3 (block storage)"]
    BLK --- NOTE
```

### Searchable Snapshots (object storage + NVMe cache)

```mermaid
flowchart TD
    subgraph OS["OpenSearch Cluster"]
        HOT["Hot Nodes<br/>(NVMe SSD)"]
        SS["Searchable Snapshot Nodes<br/>(NVMe Cache + Object Storage Mount)"]
    end

    subgraph OBJ["Object Storage (HDD, 3-way replication)"]
        SNAP["Snapshot Repository"]
    end

    subgraph CACHE["NVMe Cache Sizing (for 10 TB Mounted)"]
        C5["1:5 ratio → 2,048 GB"]
        C10["1:10 ratio → 1,024 GB"]
        C20["1:20 ratio → 512 GB"]
    end

    HOT -->|"Snapshot"| SNAP
    SNAP -->|"Mount as Searchable Index"| SS
    SS --- CACHE
    NOTE["Total replication: 3 copies<br/>= 1 (OpenSearch mounted index) × 3 (object storage) + local NVMe cache"]
    OBJ --- NOTE
```

### Failure mode and throughput behavior

Both backends ran over comparable 10-server HDD storage infrastructure, yielding nearly identical peak write ceilings—yet completely different failure modes when saturated:

| Dimension | Cold Storage (HDD Block Storage) | Searchable Snapshot (Object Storage) |
| --- | --- | --- |
| Max write throughput (10-server cluster) | **7.2 GB/s** | **6.8 GB/s** |
| Behavior above max write throughput | **Health-check failures; Cold nodes drop offline** | **Gracefully throttled to max write rate** |
| Physical data copies | **6 copies** (`2 × 3`) | **3 copies** (`1 × 3`) + local NVMe cache |
| Lifecycle transition | Automated Hot → Cold via ISM | Snapshot creation + mount as searchable index |

That failure-mode difference alone is operationally decisive: object storage absorbs ingestion/snapshot spikes via backpressure instead of knocking data nodes out of cluster membership.

## Benchmark setup

- **Dataset:** High-volume production audit-log copy (~1 billion records/day, **30 TB** total), restoring **~10 TB** into Searchable Snapshot nodes under three NVMe cache ratios:
  - **`1:5`** → `2,048 GB` NVMe cache
  - **`1:10`** → `1,024 GB` NVMe cache
  - **`1:20`** → `512 GB` NVMe cache
- **Methodology:** Measured end-to-end query response times in OpenSearch Dashboards across three time windows (**1 Day**, **2 Days**, **1 Week**) while incrementally adding `0 → 4` filter conditions (`No Option` full scan, `Keyword`, `Keyword + Keyword`, `KW + KW + Full Text`, `KW + KW + FT + IP Range`). Cold-cache first queries carry the initial remote-fetch penalty; subsequent queries benefit from NVMe block caching.

## Search latency results

### 1. Time window scaling

| Time Window | Hot Tier (Baseline) | SS (`1:5`) | SS (`1:10`) | SS (`1:20`) | Cold Tier | Verdict |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| **1 Day** | 1.34 s | 2.51 s | 2.57 s | 2.80 s | 3.51 s | **SS is 20–28% faster than Cold**; ~1.2 s above Hot |
| **2 Days** | 1.43 s | 3.51 s | 2.66 s | 4.95 s | 4.84 s | **SS (`1:5`, `1:10`) beats Cold by 27–45%** |
| **1 Week** | 1.77 s | 4.46 s | 4.97 s | **9.02 s** | 6.72 s | **SS (`1:5`, `1:10`) beats Cold by 26–34%**; `1:20` degrades sharply |

```mermaid
xychart-beta
    title "Average Search Latency by Time Window (seconds, lower is better)"
    x-axis ["1 Day", "2 Days", "1 Week"]
    y-axis "Latency (s)" 0 --> 10
    bar [1.34, 1.43, 1.77]
    bar [2.51, 3.51, 4.46]
    bar [2.57, 2.66, 4.97]
    bar [2.80, 4.95, 9.02]
    bar [3.51, 4.84, 6.72]
```

*(Series order left-to-right per window: Hot, SS 1:5, SS 1:10, SS 1:20, Cold.)*

### 2. Query pattern breakdown (averaged across all windows)

| Query Pattern | Hot Tier | SS (`1:5`) | SS (`1:10`) | SS (`1:20`) | Cold Tier | Cache Behavior |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| **Keyword** | 1.84 s | 3.46 s | 3.74 s | 3.71 s | 7.06 s | **SS beats Cold by ~47%** across all ratios |
| **Keyword + Keyword** | 1.52 s | 3.83 s | 3.23 s | **11.11 s** | 3.91 s | `1:5` and `1:10` match Cold; **`1:20` thrashes local cache** |
| **KW + KW + Full Text** | 1.32 s | 3.65 s | 3.89 s | 3.11 s | 4.51 s | **SS beats Cold consistently** across all ratios |
| **KW + KW + FT + IP Range** | 1.43 s | 3.03 s | 3.07 s | 4.69 s | 4.62 s | **SS (`1:5`, `1:10`) beats Cold by ~34%**, within ~1.6 s of Hot |
| **No Option** *(Full Scan)* | 8.23 s | 16.87 s | 17.12 s | 16.86 s | 27.20 s | **SS outperforms Cold by ~37%** on unindexed scans |

### Pinpointing the `1:20` performance cliff

At `1:5` and `1:10`, the NVMe cache is large enough to hold the active working set of Lucene term dictionaries, postings lists, and doc values across 1-week queries—so Searchable Snapshots actually **outperform** HDD-backed Cold nodes by **25–45%** because cache hits serve from local NVMe instead of random HDD seeks.

At **`1:20`**, however, the cache falls below the multi-term working set for wider windows. On 1-week `Keyword + Keyword` queries, `1:20` hit severe cache eviction thrashing—peaking at **18.70 s**, nearly **4× slower** than Cold (`4.81 s`) on the same query.

## Fleet-scale cost modeling (~1.8 PB object storage)

Modeling a 14-day retention fleet requiring **1,807 TB** of mounted snapshot capacity (replacing 348 HDD Cold nodes with 16 vCPU / 60 GB RAM / 2 TB NVMe cache nodes plus 3-way object storage):

| Architecture / Tier | Node Spec | Total NVMe Cache | Node Count | Relative Monthly Cost | Savings vs. Cold |
| --- | --- | ---: | ---: | ---: | ---: |
| **Cold Tier (Baseline)** | 8 vCPU / 64 GB / 12 TB HDD | — | 348 | `1.000×` | Baseline |
| **Searchable Snapshot (`1:5`)** | 16 vCPU / 60 GB / 2 TB NVMe | 361 TB | 244 | `0.620×` | **−38.0%** |
| **Searchable Snapshot (`1:10`) ★** | 16 vCPU / 60 GB / 2 TB NVMe | 181 TB | 126 | `0.456×` | **−54.4%** |
| **Searchable Snapshot (`1:20`)** | 16 vCPU / 60 GB / 2 TB NVMe | 90 TB | 72 | `0.380×` | **−62.0%** |

Look closely at the marginal returns between ratios:

- **Cold → `1:10`** eliminates **54.4%** of monthly infrastructure cost (cutting compute/cache node count from 348 to 126) while **improving** query latency by 25–45% and eliminating Cold-node saturation crashes.
- **`1:10` → `1:20`** shaves only an additional **7.6 percentage points** off total cost (because the fixed 1,807 TB object-storage layer now dominates the bill), yet introduces 4× tail-latency spikes from cache thrashing.

## Operational guidance & takeaways

1. **Choose `1:10` as the default production tier.** It captures nearly all of the structural cost win (−54.4%) while keeping the active Lucene working set inside NVMe cache and outperforming HDD Cold nodes on every tested query shape.
2. **Reserve `1:5` for latency-sensitive workloads** where predictable tail latency over multi-week windows outweighs the extra 16.4 percentage points of infrastructure cost (matching OpenSearch's conservative default guidance).
3. **Reserve `1:20` strictly for compliance/archive indices** that are rarely queried and tolerate multi-second cache-miss stalls in exchange for the final 7.6% cost reduction.
4. **Automate the mount step in the control plane.** Unlike ISM's single-step Hot → Cold migration, Searchable Snapshots require orchestrating snapshot completion, verifying snapshot usability, mounting the searchable index on dedicated `search`-role nodes, and deleting source indices only after verified mount readiness.
