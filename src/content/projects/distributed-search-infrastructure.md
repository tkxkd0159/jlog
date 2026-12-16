---
# SAMPLE CONTENT — values below come from SPEC.md's example frontmatter. Replace with real, public-safe figures.
title: "Distributed Search Infrastructure"
description: "Design and operation of a multi-tenant distributed search platform."
type: professional
org: "Company Name" # TODO
role: "Tech Lead"
impact: "Reduced P99 query latency by 42% and cut cluster memory footprint by 3x."
startDate: "2026-01"
endDate: null
domains:
  - Search Engine
  - Distributed Systems
  - Storage Architecture
stack:
  - OpenSearch
  - Lucene
  - Faiss
  - Kubernetes
  - Java
outcomes:
  - "42% lower P99 query latency at peak traffic"
  - "3× smaller cluster memory footprint for vector workloads"
tags:
  - opensearch
  - distributed-systems
  - search-infrastructure
featured: true
draft: false
---

<!-- TODO: every number and component name here is a placeholder. Keep metrics relative and components generic. -->

## Overview & TL;DR

A shared search platform serving keyword, vector, and hybrid queries for multiple product teams. The work consolidated per-team clusters into one multi-tenant platform, moved vector search off fully resident memory, and made tail latency an explicit, per-tenant SLO.

## Problem Statement & Constraints

- **Context:** each team ran its own cluster, sized for its own peak. Utilization was low on average, and on-call knowledge was fragmented.
- **Scale targets:** keep read-heavy traffic within the P99 SLO at several times today's corpus, with no proportional growth in memory.
- **Constraints:** zero-downtime migration, tenant isolation strong enough that one tenant's reindex cannot breach another's SLO, and no changes to client query semantics.

## Role & Ownership

- **Owned:** platform architecture, capacity model, migration plan, and the on-call runbook.
- **Led:** a team of N engineers through design review, rollout, and post-launch tuning.
- **Out of scope:** relevance tuning and ranking models, which product teams owned.

## Architecture & Key Decisions

```mermaid
flowchart LR
  C[Clients] --> R[Query router<br/>tenant → index alias]
  R --> CO[Coordinators]
  CO --> D1[(Data nodes<br/>hot tier)]
  CO --> D2[(Data nodes<br/>warm tier)]
  I[Ingestion pipeline] -->|bulk, backpressured| D1
  D1 -. segment replication .-> D1R[(Replicas)]
```

| Decision         | Chosen                                         | Alternatives                     | Trade-off accepted                                          |
| ---------------- | ---------------------------------------------- | -------------------------------- | ----------------------------------------------------------- |
| Tenant isolation | Index per tenant, shared node pools            | Cluster per tenant; shared index | More shards to manage, in exchange for blast-radius control |
| Replication      | Segment replication                            | Document replication             | Slightly higher replica staleness, lower indexing CPU       |
| Vector memory    | Quantized traversal + full-precision rescoring | Fully resident FP32 HNSW         | Extra rescoring I/O per query                               |
| Shard sizing     | Target size band, split on growth              | Fixed shard count                | Periodic split operations                                   |

## Implementation Highlights

- **Shard sizing model.** Shard count per index is derived from target shard size $S^*$ and expected corpus size $N \cdot b$, so that $\text{shards} = \lceil N b / S^* \rceil$ and rebalancing stays predictable.
- **Admission control on ingestion** keeps reindexing from saturating the search thread pools. Bulk requests are rejected with retry-after headers above a queue-depth threshold.
- **Vector memory.** HNSW traversal runs on compressed codes, and only the final candidates are rescored with full-precision vectors. The analysis behind this is in [Inside Faiss Memory-Optimized Search](/posts/inside-faiss-memory-optimized-search/).

```yaml title="tenant-index-template.yaml"
settings:
  index:
    number_of_shards: 6 # derived from the sizing model
    replication.type: SEGMENT
    knn: true
mappings:
  properties:
    embedding:
      type: knn_vector
      dimension: 768
```

## Results & Verification

| Metric                    | Baseline | After |  Change |
| ------------------------- | -------: | ----: | ------: |
| P99 query latency (peak)  |     1.00 |  0.58 |    −42% |
| Memory per indexed vector |     1.00 |  0.33 | 3× less |
| Clusters to operate       |     many |   one |       — |

**Verification:** production query logs replayed against a shadow cluster before each migration wave, with per-tenant P99 dashboards as the rollback signal.

## Lessons Learned

- **Failure mode:** an early shard plan over-sharded small tenants, and coordinator fan-out dominated their latency. Shard sizing has to be per tenant, not per platform.
- **What worked:** making P99 per tenant a release gate turned performance debates into data.
- **In hindsight:** build the shadow-traffic harness first. It found more issues than any load test.

## References

- [Inside Faiss Memory-Optimized Search](/posts/inside-faiss-memory-optimized-search/)
- [Evaluating Vector Quantization Trade-offs](/posts/evaluating-vector-quantization-trade-offs/)
