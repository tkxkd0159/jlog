---
title: "Evaluating OpenSearch Searchable Snapshots for Cold Audit Logs"
description: "A field evaluation of dashboard latency at three NVMe cache sizes and a separate monthly cost model for 1.8 PB of cold audit logs."
pubDatetime: 2026-10-20T00:00:00Z
updatedDatetime: 2026-12-17T00:00:00Z
type: deep-dive
tags:
  - opensearch
  - storage
  - performance
  - search-infrastructure
featured: false
draft: false
---

Our cold tier kept six physical copies of each shard’s data. We configured an OpenSearch primary and replica on block volumes, and the storage backend replicated each volume three ways. Under write saturation, cold nodes missed health checks and left the cluster, triggering more recovery traffic.

I wanted to know how much local NVMe a searchable snapshot would need to compete with those HDD-backed nodes. At **one unit of cache per ten units of mounted data**, the three reported time-window averages were **26–45% lower** than the cold tier. A separate fleet model put monthly infrastructure cost at **45.6% of the cold-tier baseline**. The latency measurements came from a subset of the data.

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
        SS["Searchable Snapshot Nodes<br/>(NVMe File Cache)"]
    end

    subgraph OBJ["Object Storage (HDD, 3-way replication)"]
        SNAP["Snapshot Repository"]
    end

    subgraph CACHE["Cache sizing example for 10 TiB mounted"]
        C5["1:5 ratio → 2,048 GiB"]
        C10["1:10 ratio → 1,024 GiB"]
        C20["1:20 ratio → 512 GiB"]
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

The object store throttled writes in this test. A different repository, queue depth or retry policy could produce a different failure mode. Even with successful throttling, the snapshot backlog can grow while intake exceeds repository throughput.

## What we measured

We copied a 30 TB audit-log dataset from a workload producing roughly one billion records per day. We restored about 10 TB for the comparison and varied the ratio of local NVMe cache to mounted snapshot data. The diagram illustrates the ratios in binary units. The capacity model below uses decimal TB.

Timing covered the end-to-end response in OpenSearch Dashboards. We varied the time window and added up to four filters. The first request can pay for remote reads that later requests serve from cache. The summaries do not separate warm and cold runs, engine time, concurrency or sample counts. Treat this as a field evaluation. A controlled rerun would need identical shards and segment layouts, randomized query order, repeated cold and warm trials, and per-query timings with cache and repository counters.

## Search latency results

### 1. Time window scaling

| Time window | Hot | SS 1:5 | SS 1:10 | SS 1:20 | Cold | Latency reduction at 1:10 vs. Cold |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 day | 1.34 s | 2.51 s | 2.57 s | 2.80 s | 3.51 s | 26.8% |
| 2 days | 1.43 s | 3.51 s | 2.66 s | 4.95 s | 4.84 s | 45.0% |
| 1 week | 1.77 s | 4.46 s | 4.97 s | 9.02 s | 6.72 s | 26.0% |

Each reduction is `1 − (1:10 latency / cold latency)` for that row. The two-day result also cautions against assuming a larger cache always wins. The 1:5 configuration took 3.51 s against 2.66 s at 1:10.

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

### 2. Query shapes and a limit on aggregation

| Query shape | Hot | SS 1:5 | SS 1:10 | SS 1:20 | Cold | Latency reduction at 1:10 vs. Cold |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Keyword | 1.84 s | 3.46 s | 3.74 s | 3.71 s | 7.06 s | 47.0% |
| Two keywords | 1.52 s | 3.83 s | 3.23 s | 11.11 s | 3.91 s | 17.4% |
| Two keywords and full text | 1.32 s | 3.65 s | 3.89 s | 3.11 s | 4.51 s | 13.7% |
| Two keywords, full text and IP range | 1.43 s | 3.03 s | 3.07 s | 4.69 s | 4.62 s | 33.5% |
| No additional filters | 8.23 s | 16.87 s | 17.12 s | 16.86 s | 27.20 s | 37.1% |

**Why I keep the two summaries separate.** If the same 15 cells contributed equally to both tables, averaging by either axis would give the same result. At 1:10 the three window values average 3.40 s, while the five shape values average 6.21 s. Even excluding the unfiltered row yields 3.48 s. The difference exceeds rounding error. Without the underlying window-by-shape measurements and weights I cannot reconcile these as a single balanced experiment. The 26–45% range applies only to the first table. Neither table provides a fleet-wide average.

The strongest warning at 1:20 was the one-week, two-keyword query. It took **18.70 s** compared with **4.81 s** on cold storage, about 3.9 times as long. This is a specific observation, not a tail percentile. A working set larger than the cache could explain it. I would check repeated remote reads and evictions against query order and shard load before attributing it to cache churn.

## Fleet-scale cost modeling (~1.8 PB object storage)

The model assumes 14 days of retention and 1,807 TB of mounted snapshots. It compares 348 cold nodes (8 vCPU, 64 GB RAM, 12 TB HDD) with cache nodes (16 vCPU, 60 GB RAM, 2 TB NVMe) and three-way replicated object storage.

| Tier | Target cache | Nodes | Installed NVMe | Relative monthly cost | Modeled savings vs. Cold |
| --- | ---: | ---: | ---: | ---: | ---: |
| Cold | — | 348 | — | 1.000× | — |
| 1:5 | 361.4 TB | 244 | 488 TB | 0.620× | 38.0% |
| 1:10 | 180.7 TB | 126 | 252 TB | 0.456× | 54.4% |
| 1:20 | 90.35 TB | 72 | 144 TB | 0.380× | 62.0% |

Target cache is mounted data divided by the ratio. Installed NVMe is node count times 2 TB. At 1:10, 71.3 TB separates the two. The model does not break that difference down into usable cache, space reserved for other work or failover capacity. Treat the node counts as scenario inputs. Cache ratios alone cannot determine them.

Moving from 1:10 to 1:20 saves **7.6 percentage points of the cold baseline**, or **16.7% of the 1:10 estimate**. These are modeled costs. To test the estimate against billing, add any unaccounted request, transfer, cache-rebuild and spare-capacity costs in units of the original monthly bill. For example, an additional cost of $x$ baseline units changes the 1:10 ratio to $0.456+x$, assuming the baseline stays fixed.

## Choosing a configuration

I would pilot 1:10 for this workload and repeat the slowest wide-window queries after a node replacement. The 1:20 case trades a smaller infrastructure bill for large observed slowdowns on some queries. The one-week measurements give no basis for predicting multi-week tail latency.

[OpenSearch’s searchable snapshots guide](https://docs.opensearch.org/latest/tuning-your-cluster/availability-and-recovery/snapshots/searchable_snapshot/) recommends starting with five units of remote data per unit of cache. Check `cluster.filecache.remote_data_ratio` before testing ten or twenty and measure allocated cache, since a node need not devote its entire disk to it. OpenSearch 2.x uses the `search` role and 3.x uses `warm`. The original measurements do not identify the release or the effective ratio limit.

For migration, establish a write cutoff, wait for snapshot completion, restore as a searchable index and compare its contents and routing with the source at that cutoff. If the source continued accepting writes, reconcile them before retiring it. A successful mount alone cannot establish completeness.
