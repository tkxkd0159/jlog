---
title: "Atomic Source Publication and Revision-Pinned Retrieval in a Managed RAG Engine"
description: "How PostgreSQL publishes a source revision, how search workers validate OpenSearch hits against it, and how a weighted Redis bucket handles uneven query costs."
pubDatetime: 2026-12-15T00:00:00Z
updatedDatetime: 2026-12-17T00:00:00Z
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

I built the ingestion and retrieval paths for this multi-tenant service. Two decisions shaped the design. We publish each source sync in one PostgreSQL transaction and check every returned passage against the pinned revision for that source. We also charge requests according to the work they trigger on the retrieval and generation paths.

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

## Publishing one source revision in PostgreSQL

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

Every chunk carries `{data_source_id, document_id, generation_id, is_published}`. The flag narrows the candidate pool. A true flag alone never authorizes a result, but a false flag can hide a valid hit before validation.

Ordering the OpenSearch flag flip relative to the StateDB transaction is critical:

1. **If new chunks flipped to `is_published=true` *after* StateDB cutover**, a search pinned to Revision `18` would filter on `is_published: true` and silently miss `Gen 108`—and overfetching cannot recover documents excluded by a filter.
2. **If old chunks flipped to `is_published=false` immediately at cutover**, an in-flight search still pinned to Revision `17` would miss `Gen 101` even though its chunks still exist in the index.

To close both windows, `job-controller` schedules indexing, promotion and retirement as separate durable tasks. All OpenSearch calls run outside PostgreSQL transactions. The diagram shows the checks I would require at each boundary, including how to handle a lost commit response.

```mermaid
sequenceDiagram
    autonumber
    participant JC as job-controller
    participant DB as PostgreSQL (StateDB)
    participant IW as index-worker
    participant OS as OpenSearch

    Note over JC,DB: Sync starts: create STAGING revision 18 (base=17)
    loop Per vector part (INDEX_VECTOR_ARTIFACT)
        IW->>OS: Stage chunks with create-only or version-guarded writes
        OS-->>IW: Per-item bulk results
        IW->>JC: Commit part only after verifying all items
    end

    Note over JC,DB: Check all indexed parts against sealed manifest
    JC->>IW: Schedule PROMOTE_GENERATION_INDEX (exact generation_ids)
    IW->>OS: Promote new chunks and refresh affected shards<br/>Keep old generations searchable
    IW->>JC: Report promotion and refresh results

    opt All promotions and refreshes confirmed
        JC->>DB: In one transaction require active_revision=17,<br/>update visibility intervals and set active_revision=18
        opt Commit response lost
            JC->>DB: Check revision history and active pointer
        end
    end

    alt Publication of revision 18 confirmed
        Note over JC,OS: Wait for the grace period after cutover
        JC->>IW: Schedule retirement of generations closed at revision 18
        IW->>OS: Delete retired generations by generation_id
    else Publication definitively failed
        JC->>IW: Purge only confirmed unreferenced staging data
    else Outcome still uncertain
        JC->>JC: Defer cleanup and reconcile
    end
```

- **Promotion.** Setting a generation’s flag to true twice is idempotent. A delayed staging upsert that writes false after promotion is a different operation. The controller’s lease check only fences controller commits. To close the storage race, use immutable generation-specific chunk IDs with create-only staging or enforce monotonic write versions at the index. Verify existing content on a create conflict. Check [individual bulk results](https://docs.opensearch.org/latest/api-reference/document-apis/bulk/) against the sealed manifest and require a successful refresh on the relevant shards before publication. A refresh cannot repair a failed write.
- **Ambiguous commit.** If the database response is lost, consult the durable revision history and pointer before cleanup. Another sync may have won the compare-and-swap. Revision 18 might also have committed and already been superseded. Keep any generation referenced by a published interval through its retention window. Leave uncertain cases for reconciliation.
- **Direct retirement after `T_grace`.** The grace period must exceed the longest allowed search lifetime plus clock skew.

$$
T_{\text{grace}} > T_{\text{search\_timeout,max}} + \Delta_{\text{clock\_skew}}
$$

Old generations remain `is_published=true` in OpenSearch and closed `source_document_visibility` intervals remain queryable in StateDB throughout $T_{\text{grace}}$. Once the watermark passes, `index-worker` deletes superseded generations directly by `generation_id` (skipping an intermediate `is_published=false` write unless extended index retention is required), while `state-maintenance` archives expired closed intervals and `artifact-gc` reclaims S3 artifacts.

## Revision-pinned retrieval and immutable caching

For both `Retrieve` and `RetrieveAndGenerate`, `search-worker` validates each candidate against the revision pinned for its source.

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
            JC-->>SW: Visible generation at pinned revision, including open intervals
            SW->>Redis: Cache immutable mapping with bounded TTL
        end
        SW->>SW: Retain hit only on exact generation_id match
    end
```

1. **Pin once at request entry.** A single StateDB-backed RPC resolves `{data_source_id -> pinned_revision}` for every data source in the target RAG. That exact map is reused across every validation batch, replenishment round, Redis lookup, and parent-passage expansion.
2. **Validate membership.** A hit must match the exact visible generation, using `valid_from <= $1 AND (valid_to IS NULL OR $1 < valid_to)` for the pinned revision. Each document must have at most one matching interval. A lookup that finds overlapping intervals is ambiguous and must fail validation.
3. **Zero-invalidation Redis caching.** Because visibility at a published `(scope, data_source_id, revision, document_id)` is **immutable**, cached visibility outcomes never suffer cutover race conditions and need no invalidation hooks—only bounded TTLs.
4. **Handle missing results.** If validation is unavailable and no passage group can be verified, return `503`. If only some groups validate, only verified passages are eligible. When retrieval completes without a valid passage, generation short-circuits with insufficient evidence.

### What a pinned revision cannot guarantee

A pinned revision constrains which passages may appear. It cannot guarantee a full Top-K result. Suppose all 20 candidate slots go to the retiring generation. A query pinned to the new revision discards all 20. A valid hit at rank 21 is still missing when the search budget runs out. An empty candidate result therefore says little about the corpus as a whole.

I would test this with a sync that changes both `policy.pdf` and `faq.pdf` and removes `appendix.pdf`. Hold one request open across cutover and start another just after it. The first may return old passages, the second only new or unchanged ones. Track mixed-generation results separately from the fraction of requested slots filled and recall against an index containing only the pinned revision.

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

The key `rl:tb:{tenant:<tenant_id>}` keeps related keys in one Redis Cluster slot. This example reads [Redis server time](https://redis.io/docs/latest/commands/time/) once per script. With a positive capacity and refill rate in tokens per second, the expiry in milliseconds is `max(60000, ceil(2000 * capacity / refill_rate))`. Refill, deduction and expiry run together.

```lua title="ratelimit/token_bucket.lua"
local key = KEYS[1]
local capacity = tonumber(ARGV[1])
local refill_rate = tonumber(ARGV[2])
local requested = tonumber(ARGV[3])
if not capacity or not refill_rate or not requested or
   capacity <= 0 or refill_rate <= 0 or requested <= 0 then
    return redis.error_reply("expected positive capacity, rate and cost")
end
local ttl_ms = math.max(60000, math.ceil(2000 * capacity / refill_rate))
local clock = redis.call("TIME")
local now_ms = tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)
local effective_ms = now_ms

if requested > capacity then
    return {0, 0, -1}
end

local data = redis.call("HMGET", key, "tokens", "last_refill_ms")
local tokens = tonumber(data[1])
local last_refill_ms = tonumber(data[2])

if tokens == nil or last_refill_ms == nil then
    tokens = capacity
else
    effective_ms = math.max(now_ms, last_refill_ms)
    local elapsed_sec = (effective_ms - last_refill_ms) / 1000.0
    tokens = math.min(capacity, tokens + elapsed_sec * refill_rate)
end

local allowed, retry_after_ms = 0, 0
if tokens >= requested then
    tokens = tokens - requested
    allowed = 1
else
    retry_after_ms = effective_ms - now_ms +
        math.ceil((requested - tokens) * 1000 / refill_rate)
end

redis.call("HSET", key, "tokens", tostring(tokens), "last_refill_ms", tostring(effective_ms))
redis.call("PEXPIRE", key, ttl_ms + effective_ms - now_ms)
return {allowed, math.floor(tokens), retry_after_ms}
```

**Clock regression test.** Drain the bucket at 10,000 ms. If the clock reads 9,000 and then 10,000, neither call should earn tokens. Clamping only the elapsed interval would let the first call move the stored timestamp backward and the second earn the same second again. Keep the prior timestamp through a regression and include the wait for the clock to catch up in both the retry delay and expiry. A forward clock jump can still refill up to capacity.

### Bounded degradation when Redis stalls

The limiter trades quota precision for availability when Redis is slow.

1. **Strict per-call timeout (25 ms)** with tight Redis client dial/read/write timeouts and `MaxRetries: 1` so stalled shards cannot exhaust HTTP worker goroutines.
2. **Initial fail-open + timed local fallback.** On the first Redis error or timeout, the limiter allows the in-flight request (preventing false `429` spikes on transient hiccups) and flips the replica into a short fallback window (5 s).
3. **Replica-local protection.** During fallback we divide rate and burst by an estimated replica count and apply a minimum rate of 0.5 tokens/s per replica. We clip the charge to the local burst so expensive requests can still run.

The Free tier illustrates the trade-off. Twenty replicas at the rate floor can admit ten units per second against a normal budget of five. A hybrid K=50 query with reranking and generation costs 16 units before clipping. The first fail-open requests and cost clipping can widen the gap further. Independent concurrency limits at the model gateways still matter.

## Architectural trade-offs

| Decision | Chosen | Alternative Rejected | Trade-off Accepted |
| --- | --- | --- | --- |
| Publication consistency | StateDB `[valid_from, valid_to)` intervals + shared OpenSearch index | Blue/green index per sync | Extra visibility validation RPC/cache lookup on reads and modest overfetch during $T_{\text{grace}}$, in exchange for incremental indexing without full rewrites |
| Publication scope | Per data source | RAG-wide barrier across all sources | Heterogeneous sync schedules stay independent; cross-source atomic snapshots require an optional upper barrier |
| Flag ordering | Promote before pointer change and delay retirement | Flip flags at cutover | Preserves eligibility across the change but old and new generations compete for candidate slots |
| Limiter outage | Initial fail-open, then replica-local buckets | Reject on Redis errors | Degraded service can exceed the global budget |

## What I would evolve next

- **Adaptive overfetch.** Track overlap from the start of promotion until purge, including failed promotions awaiting cleanup. A recent-cutover flag alone misses those cases.
- **Track ready replicas.** Refresh the fallback estimate during autoscaling and measure overshoot. Replica counts cannot compensate for uneven traffic, the refill floor or clipped charges.
