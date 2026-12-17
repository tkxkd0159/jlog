---
title: "Managed RAG Engine"
description: "End-to-end architecture and development of an event-driven multi-tenant RAG platform with ACID per-source publication revisions over OpenSearch and cost-aware Redis Cluster rate limiting."
type: professional
org: "LINE Plus"
role: "Lead Software Engineer"
impact: "Architected and built an event-driven multi-tenant RAG platform end-to-end with ACID cross-document snapshot consistency over OpenSearch and cost-aware Redis Cluster rate limiting."
startDate: "2026-09"
endDate: null
domains:
  - AI Infrastructure
  - Distributed Systems
  - Retrieval Architecture
stack:
  - Go
  - Kubernetes
  - Karmada
  - KEDA
  - Argo CD
  - Apache Pulsar
  - PostgreSQL
  - OpenSearch
  - S3
  - Redis
outcomes:
  - "Zero torn reads across multi-document syncs via PostgreSQL [valid_from, valid_to) publication revisions"
  - "Independent per-stage autoscaling (KEDA → Worker CR → Karmada) across federated Data Plane clusters"
  - "Weighted Redis Cluster Lua rate limiting with 25 ms timeout and replica-scaled local fallback"
tags:
  - rag
  - distributed-systems
  - opensearch
  - postgresql
  - redis
  - rate-limiting
featured: true
draft: false
---

## Overview & TL;DR

An end-to-end, multi-tenant **Managed RAG Engine** spanning ingestion orchestration, vector/hybrid indexing, online retrieval (`Retrieve`), and grounded answer synthesis (`RetrieveAndGenerate`). Designed across Control Plane and federated Data Plane Kubernetes clusters, the platform guarantees cross-document snapshot consistency over a shared OpenSearch index without full blue/green reindexing on every sync, while protecting GPU and vector backends with cost-aware rate limiting.

## Problem Statement & Constraints

- **Cross-document torn reads:** Advancing per-document active pointers immediately upon indexing allowed concurrent queries during a multi-document sync (e.g., `policy.pdf` + `faq.pdf`) to retrieve mixed old and new passages.
- **Heterogeneous stage bottlenecks:** Source sync, parsing, chunking, GPU embedding, and OpenSearch indexing scale along completely different resource curves and fail independently.
- **Uneven online query cost:** Flat RPS rate limits either over-penalize shallow vector lookups or fail to protect reranker and LLM backends against expensive hybrid + rerank + generation bursts.
- **Constraints:** No multi-document ACID transactions in OpenSearch; workers must never mutate workflow StateDB directly; limiter outages must never cascade into search outages.

## Role & Ownership

- **Led architecture & built end-to-end:** Designed and implemented the Control/Data Plane topology, GitOps/Karmada delivery model, 5-stage fenced ingestion workflow, StateDB atomic publication schema and cutover protocol, revision-pinned retrieval pipeline, model gateways, maintenance plane, and cost-aware rate limiter.
- **Core boundaries owned:** `job-controller` publication authority, `workload-scheduler` admission and KEDA scaling signals, `vectordb-operator` provisioning, and online `search-worker` consistency guarantees.

## Architecture & Key Decisions

```mermaid
flowchart TB
    Client["Clients"] -->|REST| API["control-api"]
    Client -->|Search| Search["search-worker<br/>(Retrieve & RetrieveAndGenerate)"]
    API --> JC["job-controller"]
    JC <--> StateDB[("PostgreSQL StateDB<br/>Workflow & Visibility Intervals")]
    JC -->|wake-up hint| Pulsar[["Apache Pulsar"]]
    Sched["workload-scheduler"] <--> StateDB
    Sched -->|leased commands| Pulsar
    Sched -->|desired replicas| KEDA["KEDA → Worker CR → Karmada"]
    Pulsar --> Workers["Data Plane Stage Workers<br/>sync · parse · chunk · embed · index"]
    Workers --> S3[("S3 Artifacts")]
    Workers --> OS[("OpenSearch")]
    Search --> JC
    Search --> Redis[("Redis<br/>Pub Cache & Rate Limit")]
    Search --> OS
    Search --> GW["embedding-gateway & llm-gateway"]
```

| Decision | Chosen | Alternative Rejected | Trade-Off Accepted |
| --- | --- | --- | --- |
| Cross-document consistency | StateDB `[valid_from, valid_to)` intervals + shared OpenSearch index | Blue/green index per incremental sync | Lightweight visibility validation on reads + modest overfetch during $T_{\text{grace}}$, avoiding full-index rewrites |
| Publication flag ordering | Promote `is_published=true` *before* StateDB cutover | Flip `is_published` after StateDB cutover | Brief dual-generation candidate overlap during $T_{\text{grace}}$, preventing silent false misses for newly pinned searches |
| Worker state boundary | Workers exchange S3 Arrow artifacts and commit via `job-controller` RPC | Direct worker DB writes | Extra RPC hop, gaining strict generation + lease epoch fencing and SHA-256 / row-count verification |
| Rate-limiter failure mode | 25 ms Redis timeout + initial fail-open + replica-scaled local fallback | Hard fail-closed on Redis errors | Approximate cluster-wide quota during brief Redis blips, eliminating limiter-induced search outages |

## Implementation Highlights

- **Pre-cutover promotion & CAS-fenced cutover:** `index-worker` stages chunks with `is_published=false`, promotes new generations to `true` via a durable `PROMOTE_GENERATION_INDEX` task after the sync barrier, and `job-controller` commits `[valid_from, valid_to)` intervals in one ACID transaction with zero OpenSearch calls inside the DB transaction.
- **Immutable revision-keyed caching:** `search-worker` pins `{data_source_id -> pinned_revision}` once at request entry; Redis caches `(scope, data_source_id, revision, document_id)` outcomes with bounded TTLs and zero invalidation races.
- **Cost-aware Token Bucket in Lua:** Computes per-request token cost from `top_k`, hybrid search, cross-encoder reranking (`+4`), and LLM generation (`+8`), executing atomically in Redis Cluster via `{tenant:<id>}` hash tags.

## Results & Verification

- **Strict read consistency:** Every returned passage strictly matches the request's pinned source revision across candidate validation, replenishment rounds, and `RetrieveAndGenerate`, preserving `503` if validation is unavailable and short-circuiting LLM calls when zero valid passages exist.
- **Fault containment:** Per-part chunking and independent `INDEX` / `PROMOTE` / `PURGE` tasks isolate transient failures to single parts, while `index-reconciler`, `artifact-gc`, and `state-maintenance` enforce bounded background cleanup.

## Lessons Learned

- **Separate candidate pre-filtering from visibility truth:** Treating OpenSearch's `is_published` strictly as a pre-filter and PostgreSQL intervals as the ACID authority cleanly solved both pre-cutover invisibility and in-flight cutover races.
- **Grace period must cover worst-case query lifetimes:** Sizing $T_{\text{grace}} > T_{\text{search\_timeout,max}} + \Delta_{\text{clock\_skew}}$ prevents retiring generations while long-running generation requests are still reading them.

## References

- [Atomic Source Publication and Revision-Pinned Retrieval in a Managed RAG Engine](/posts/atomic-publication-and-revision-pinned-retrieval-in-managed-rag/)
