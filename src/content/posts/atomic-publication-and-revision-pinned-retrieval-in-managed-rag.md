---
title: "Atomic Source Publication and Revision-Pinned Retrieval in a Managed RAG Engine"
description: "Designing an event-driven multi-tenant RAG platform with cross-document snapshot consistency over OpenSearch, half-open visibility intervals in PostgreSQL, and cost-aware Redis Cluster rate limiting."
pubDatetime: 2026-12-15T00:00:00Z
type: system-design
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

Updating a document corpus inside a Retrieval-Augmented Generation (RAG) platform looks simple until two related documents change in the same sync. Suppose a knowledge base updates `policy.pdf` and `faq.pdf` together. If the ingestion pipeline advances each document's active version as soon as its chunks land in OpenSearch, an online query arriving mid-sync can retrieve passages from the **new** `policy.pdf` alongside the **old** `faq.pdf`. Even if both hits are validated in a single database transaction against each document's latest pointer, the result is still a torn read across the sync boundary.

I designed and built this multi-tenant **Managed RAG Engine** end-to-end—covering the Control/Data Plane Kubernetes architecture, federated multi-cluster delivery, event-driven 5-stage ingestion orchestration, model gateways, background maintenance plane, ACID source-level publication over OpenSearch, and cost-aware rate limiting on the online search path. This post walks through the full platform architecture and dives deep into its two hardest distributed-systems challenges: **atomic cross-document publication** and **weighted rate limiting**.

## End-to-end platform architecture

The platform is partitioned across three operational boundaries: a **Control Plane Kubernetes cluster** deployed via Argo CD that owns workflow state and scheduling, federated **Data Plane Kubernetes clusters** synchronized via **Karmada** running stateless stage workers and online search, and **external stateful services** (PostgreSQL StateDB & MetadataDB, Apache Pulsar, S3-compatible object storage, OpenSearch, and Redis).

```mermaid
flowchart TB
    Client["Client"]

    subgraph CP["Control Plane K8s"]
        API["control-api"]
        CPMeta["metadata-api (CP)"]
        JC["job-controller"]
        Sched["workload-scheduler"]
        KEDA["KEDA → Worker CR → worker-operator"]
        VDBOp["vectordb-operator"]
        Karmada["Karmada (Multi-Cluster Sync)"]
        Maint["Maintenance Jobs<br/>index-reconciler · artifact-gc · state-maintenance"]
    end

    subgraph DP["Data Plane K8s (Federated via Karmada)"]
        DPMeta["metadata-api (DP)"]
        Workers["Stage Workers<br/>source-sync · parse · chunk · embed · index"]
        Search["search-worker<br/>Retrieve & RetrieveAndGenerate"]
        EmbGW["embedding-gateway"]
        LLMGW["llm-gateway"]
    end

    subgraph Ext["External Stateful & Model Services"]
        StateDB[("PostgreSQL<br/>StateDB")]
        MetaDB[("PostgreSQL<br/>MetadataDB")]
        Pulsar[["Apache Pulsar"]]
        S3[("Object Storage<br/>S3")]
        OS[("VectorDB<br/>OpenSearch")]
        Redis[("Redis<br/>Pub Cache & Rate Limit")]
        Models["Embedding & LLM Providers"]
    end

    Client -->|REST| API
    Client -->|REST Search| Search
    API -->|Connect RPC| JC
    API --> CPMeta
    JC --> StateDB
    JC --> CPMeta
    JC -->|wake-up hint| Pulsar
    Sched --> StateDB
    Sched -->|leased commands| Pulsar
    Sched -->|desired replicas| KEDA
    KEDA --> Karmada
    Karmada -.->|sync deployments| DP

    Pulsar --> Workers
    Workers -->|claim / commit| JC
    Workers --> S3
    Workers --> EmbGW
    Workers --> OS

    Search --> DPMeta
    Search -->|pin revision / validate| JC
    Search --> Redis
    Search --> OS
    Search --> EmbGW
    Search --> LLMGW
    EmbGW --> Models
    LLMGW --> Models

    CPMeta --> MetaDB
    DPMeta --> MetaDB
    VDBOp --> OS
    Maint --> StateDB
    Maint --> OS
    Maint --> S3
```

Three structural boundaries keep the control and data planes decoupled:

- **Workers never touch StateDB directly.** Every processing worker (`source-sync`, `parse`, `chunk`, `embedding`, `index`) claims leased commands from `job-controller` over Connect RPC, exchanges payloads through immutable S3 artifacts (with Arrow readers verifying SHA-256 checksums and exact row counts against committed manifests), and commits artifact references back to `job-controller`. Both **document generation** and **dispatch lease epoch** fence every claim and commit, and per-part chunking lets transient embedding or indexing failures retry only the affected part.
- **Per-stage autoscaling & federated delivery.** `workload-scheduler` enforces project fairness, execution-class capacity, and dispatch leases (using periodic polling as a fallback if Pulsar wake-up hints are lost), while exporting per-stage desired worker counts to the metric store. **KEDA** reconciles those metrics onto `Worker` CRs, and `worker-operator` updates worker deployments in **Karmada**, which propagates replica changes across Data Plane clusters.
- **Dedicated provisioning, gateways, and maintenance plane.** `vectordb-operator` reconciles `VectorDBBinding` CRs and provisions physical OpenSearch indexes; `embedding-gateway` and `llm-gateway` centralize model-catalog snapshots, batching, admission control, rate limits, and circuit breaking; and scheduled maintenance jobs (`index-reconciler`, `artifact-gc`, `state-maintenance`) handle physical index audits, kill-switch-guarded S3 reclamation, and PostgreSQL partition/outbox housekeeping. Control Plane and Data Plane clusters each deploy a local `metadata-api` backed by shared MetadataDB for low-latency catalog reads.

## Atomic source publication over OpenSearch

OpenSearch does not provide multi-document ACID transactions across arbitrary chunks. The alternative—rebuilding an entire blue/green index on every incremental sync—turns small document updates into expensive full-index rewrites.

Instead, we keep **one shared physical OpenSearch index per RAG/corpus** (reserving blue/green aliasing for rare full-reindex migrations such as embedding model or schema changes) and make **PostgreSQL StateDB the single ACID authority** for cross-document visibility.

### Data model: half-open visibility intervals

Atomic publication is scoped per `(project_id, corpus_id, rag_id, data_source_id)` to isolate blast radius and accommodate heterogeneous sync cadences across sources. Three StateDB tables govern publication state:

| Table | Primary Key / Scope | Role |
| --- | --- | --- |
| `source_publication` | `(project_id, corpus_id, rag_id, data_source_id)` | Holds the single `active_revision` pointer for the data source. |
| `source_publication_revision` | `(..., data_source_id, revision)` | Records `base_revision`, `sync_job_id`, `status` (`STAGING`, `PUBLISHED`, `FAILED`, `SUPERSEDED`), and timestamps for CAS fencing and GC watermarks. |
| `source_document_visibility` | `(..., data_source_id, document_id, valid_from)` | Maps each `generation_id` to a half-open revision interval `[valid_from, valid_to)` (`valid_to IS NULL` means open-ended current visibility). |

Consider Revision `17` transitioning to Revision `18` when a sync updates `policy.pdf` (`Gen 101 → Gen 108`), leaves `faq.pdf` (`Gen 102`) untouched, and deletes `appendix.pdf` (`Gen 103`):

| Document | Visible at Rev 17 | Visible at Rev 18 | `source_document_visibility` rows after Rev 18 commit |
| --- | --- | --- | --- |
| `policy.pdf` | `Gen 101` | `Gen 108` | `Gen 101: [17, 18)` (closed), `Gen 108: [18, NULL)` (inserted) |
| `faq.pdf` | `Gen 102` | `Gen 102` | `Gen 102: [17, NULL)` (untouched — zero row churn) |
| `appendix.pdf` | `Gen 103` | Absent | `Gen 103: [17, 18)` (closed; no new row) |

Unchanged documents require zero rows to be copied or updated at cutover, so commit cost scales only with the delta of a sync rather than corpus size.

### Why promotion must happen before StateDB cutover

Every chunk written to OpenSearch carries `{data_source_id, document_id, generation_id, is_published}`. Here `is_published` is strictly a **best-effort candidate pre-filter** so staged or retired chunks do not crowd Top-K retrieval slots—it is *not* the source of truth for visibility.

Ordering the OpenSearch flag flip relative to the StateDB transaction is critical:

1. **If new chunks flipped to `is_published=true` *after* StateDB cutover**, a search pinned to Revision `18` would filter on `is_published: true` and silently miss `Gen 108`—and overfetching cannot recover documents excluded by a filter.
2. **If old chunks flipped to `is_published=false` immediately at cutover**, an in-flight search still pinned to Revision `17` would miss `Gen 101` even though its chunks still exist in the index.

To close both windows while keeping **all OpenSearch calls strictly outside PostgreSQL transactions**, `job-controller` splits `index-worker` work into three durable, idempotent stages:

```mermaid
sequenceDiagram
    autonumber
    participant JC as job-controller
    participant DB as PostgreSQL (StateDB)
    participant IW as index-worker
    participant OS as OpenSearch

    Note over JC,DB: Sync starts: create STAGING revision 18 (base=17)
    loop Per vector part (INDEX_VECTOR_ARTIFACT)
        IW->>OS: Bulk upsert chunks (is_published=false)
        IW->>JC: Commit part completion
    end

    Note over JC,DB: Sync barrier: manifest sealed & all changed parts indexed
    JC->>IW: Schedule PROMOTE_GENERATION_INDEX (exact generation_ids)
    IW->>OS: Set new generation_ids is_published=true & confirm _refresh<br/>(keep old generations is_published=true)
    IW->>JC: Report promotion searchable

    alt Promotion confirmed
        JC->>DB: Single ACID Tx (no OpenSearch calls):<br/>CAS(active_rev == 17) → close [valid_from, 18),<br/>open [18, NULL), set active_revision=18 (starts T_grace)
    else Failure / cancellation / CAS fence loss
        JC->>DB: Mark revision 18 FAILED (revision 17 remains active)
        JC->>IW: Schedule PURGE_GENERATION_INDEX for unpublished staged generations
    end

    Note over JC,OS: After cutover + T_grace (> max_search_timeout + clock_skew)
    JC->>IW: Schedule PURGE_GENERATION_INDEX (old generation_ids)
    IW->>OS: Delete old generations directly by generation_id
```

- **Durability and idempotency:** If `index-worker` flips staged generations to `true` and crashes before acknowledging, re-executing `PROMOTE_GENERATION_INDEX` is idempotent. If promotion succeeds but the subsequent StateDB cutover fails or loses its CAS fence (`active_revision != base_revision`), `job-controller` confirms the revision was never published and schedules `PURGE_GENERATION_INDEX` to remove the orphaned generations.
- **Direct retirement after `T_grace`:** The grace period $T_{\text{grace}}$ is bounded strictly above the maximum online search deadline plus a clock-skew margin:

$$
T_{\text{grace}} > T_{\text{search\_timeout,max}} + \Delta_{\text{clock\_skew}}
$$

Old generations remain `is_published=true` in OpenSearch and closed `source_document_visibility` intervals remain queryable in StateDB throughout $T_{\text{grace}}$. Once the watermark passes, `index-worker` deletes superseded generations directly by `generation_id` (skipping an intermediate `is_published=false` write unless extended index retention is required), while `state-maintenance` archives expired closed intervals and `artifact-gc` reclaims S3 artifacts.

## Revision-pinned retrieval and immutable caching

On the read path, `search-worker` enforces snapshot consistency across both `Retrieve` and `RetrieveAndGenerate`:

```mermaid
sequenceDiagram
    autonumber
    participant SW as search-worker
    participant JC as job-controller
    participant OS as OpenSearch
    participant Redis as Redis Cache

    SW->>JC: Pin active revisions for RAG data sources (once at entry)
    JC-->>SW: {data_source_id -> pinned_revision}
    SW->>OS: Query sparse/dense (filter is_published=true + overfetch)
    OS-->>SW: Candidate hits {data_source_id, document_id, generation_id}

    loop Validate & replenish within budget (reusing pinned_revision)
        SW->>Redis: Get (scope, data_source_id, pinned_revision, document_id)
        alt Cache miss
            SW->>JC: BatchGetPublicationState(data_source_id, pinned_revision, [doc_ids])
            JC-->>SW: Visible generation_id via valid_from <= rev < valid_to
            SW->>Redis: Cache immutable mapping with bounded TTL
        end
        SW->>SW: Retain hit only on exact generation_id match
    end
```

1. **Pin once at request entry.** A single StateDB-backed RPC resolves `{data_source_id -> pinned_revision}` for every data source in the target RAG. That exact map is reused across every validation batch, replenishment round, Redis lookup, and parent-passage expansion.
2. **Absorb overlap competition with bounded overfetch.** Between pre-cutover promotion and `cutover + T_grace`, both `Gen 101` and `Gen 108` have `is_published=true`. Searches pinned to Revision `17` keep `Gen 101` and discard `Gen 108`; searches pinned to Revision `18` keep `Gen 108` and discard `Gen 101`. Modest overfetching plus budgeted replenishment absorbs the temporary slot competition while guaranteeing that **every returned hit matches the pinned revision**.
3. **Zero-invalidation Redis caching.** Because visibility at a published `(scope, data_source_id, revision, document_id)` is **immutable**, cached visibility outcomes never suffer cutover race conditions and need no invalidation hooks—only bounded TTLs.
4. **Explicit degradation semantics.** If publication validation is unavailable and leaves zero validated passage groups, `search-worker` preserves a `503 Service Unavailable` rather than serving unverified hits. If retrieval succeeds with zero valid passages, `RetrieveAndGenerate` short-circuits with an insufficient-evidence response without invoking the LLM.

## Cost-aware tiered rate limiting

Online RAG queries have wildly uneven compute footprints: a shallow `top_k=10` vector lookup costs a fraction of a `top_k=50` hybrid search with cross-encoder reranking and grounded LLM generation. Flat RPS limits either throttle cheap queries prematurely or allow expensive bursts to saturate vector nodes and GPU inference pools.

To bound real backend load, the search ingress layer applies a **weighted Token Bucket** backed by Redis Cluster with a local in-memory fallback.

### Cost model and tier quotas

Each request computes an upfront token cost from its execution features:

$$
\text{cost} = 1 + \left\lceil \frac{\max(0, \text{top\_k} - 10)}{20} \right\rceil + \mathbb{1}_{\text{hybrid}} + 4 \cdot \mathbb{1}_{\text{rerank}} + 8 \cdot \mathbb{1}_{\text{generate}}
$$

| Tier | Capacity (Max Burst) | Refill Rate (Tokens / s) | Sustained Budget |
| --- | ---: | ---: | ---: |
| Free | 30 | 5 | 300 cost-units / min |
| Pro | 200 | 40 | 2,400 cost-units / min |
| Enterprise | 1,000 | 200 | 12,000 cost-units / min |

Single requests whose computed cost exceeds the tier's `capacity` are rejected immediately so an oversized request cannot starve or wedge a bucket.

### Atomic Lua execution with Redis Cluster hash tags

Bucket keys use Redis Cluster hash tags—`rl:tb:{tenant:<tenant_id>}`—ensuring deterministic slot placement and allowing future multi-key extensions under the same tenant without `CROSSSLOT` errors. Refill, deduction, and memory-hygiene `PEXPIRE` (`max(60s, ceil(2 * capacity / refill_rate))`) execute in one round-trip via Lua:

```lua title="ratelimit/token_bucket.lua" {6-8,18-24}
local key = KEYS[1]
local capacity = tonumber(ARGV[1])
local refill_rate = tonumber(ARGV[2])
local now_ms = tonumber(ARGV[3])
local requested = tonumber(ARGV[4])
local ttl_ms = tonumber(ARGV[5])

if requested > capacity then
    return {0, 0, -1}
end

local data = redis.call("HMGET", key, "tokens", "last_refill_ms")
local tokens = tonumber(data[1])
local last_refill_ms = tonumber(data[2])

if tokens == nil or last_refill_ms == nil then
    tokens = capacity
else
    local elapsed_sec = math.max(0, now_ms - last_refill_ms) / 1000.0
    tokens = math.min(capacity, tokens + elapsed_sec * refill_rate)
end

local allowed, retry_after_ms = 0, 0
if tokens >= requested then
    tokens = tokens - requested
    allowed = 1
elseif refill_rate > 0 then
    retry_after_ms = math.ceil(((requested - tokens) / refill_rate) * 1000.0)
end

redis.call("HSET", key, "tokens", tostring(tokens), "last_refill_ms", tostring(now_ms))
if ttl_ms > 0 then
    redis.call("PEXPIRE", key, ttl_ms)
end
return {allowed, math.floor(tokens), retry_after_ms}
```

### Bounded degradation when Redis stalls

Rate limiting must never turn a Redis blip into a search outage:

1. **Strict per-call timeout (25 ms)** with tight Redis client dial/read/write timeouts and `MaxRetries: 1` so stalled shards cannot exhaust HTTP worker goroutines.
2. **Initial fail-open + timed local fallback.** On the first Redis error or timeout, the limiter allows the in-flight request (preventing false `429` spikes on transient hiccups) and flips the replica into a short fallback window (5 s).
3. **Replica-scaled in-memory protection.** During the fallback window, requests bypass Redis and evaluate against a per-tenant `golang.org/x/time/rate.Limiter` whose rate and burst are divided by the estimated API replica count (`max(0.5, refill_rate / replicas)`), capping per-request cost to local burst so expensive queries are not permanently deadlocked while degraded.

## Architectural trade-offs

| Decision | Chosen | Alternative Rejected | Trade-off Accepted |
| --- | --- | --- | --- |
| Publication consistency | StateDB `[valid_from, valid_to)` intervals + shared OpenSearch index | Blue/green index per sync | Extra visibility validation RPC/cache lookup on reads and modest overfetch during $T_{\text{grace}}$, in exchange for incremental indexing without full rewrites |
| Publication scope | Per data source | RAG-wide barrier across all sources | Heterogeneous sync schedules stay independent; cross-source atomic snapshots require an optional upper barrier |
| Pre-cutover vs post-cutover flag flip | Promote `is_published=true` *before* StateDB cutover | Flip `is_published` after cutover | Temporary dual-generation candidate competition during overlap, eliminating silent false misses for newly pinned searches |
| Rate-limiter failure mode | Initial fail-open + local replica-scaled fallback | Hard fail-closed on Redis error | Approximate cluster-wide limit during short Redis outages, eliminating limiter-induced search outages |

## What I would evolve next

- **Adaptive overfetch during active cutovers.** Today's static overfetch factor pays a small candidate-expansion cost even when no data source is within a cutover or $T_{\text{grace}}$ window. Exposing a lightweight `has_recent_cutover` bit alongside the pinned revision map lets steady-state queries skip overfetch completely.
- **Dynamic replica count in fallback mode.** Reading the live ready-replica count from cluster metadata instead of a static `estimatedNodes` parameter keeps degraded-mode local quotas accurate under KEDA/HPA autoscaling bursts.
