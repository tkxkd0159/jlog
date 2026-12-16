---
title: "Gap-Free Real-Time Change Feeds and Transactional Incident State on PostgreSQL"
description: "Eliminating PostgreSQL MVCC visibility gaps in Server-Sent Events streams with advisory-lock post-commit sequencing, partial-unique-index incident episodes, dispatch-time silences, and lease-fenced external workflows."
pubDatetime: 2026-12-08T00:00:00Z
type: deep-dive
tags:
  - postgresql
  - distributed-systems
  - go
  - observability
  - sse
featured: true
draft: false
---

Polling an auto-incrementing `BIGSERIAL` column in PostgreSQL looks like a clean way to build a real-time Server-Sent Events (SSE) stream—until two concurrent writers commit out of order. Under PostgreSQL's Multi-Version Concurrency Control (MVCC), sequence numbers are allocated *before* commit, not *at* commit. Any reader tracking `WHERE id > last_seen_id` can permanently skip an alert from a slower transaction that committed a few milliseconds late.

I designed and built a **stateful alert event orchestration platform** end-to-end (Go, PostgreSQL 17, `vmalert`, Alertmanager, mTLS, workload authorization, OIDC, SSE, Helm, and Argo CD) across two cloud platforms and three environments to serve a fleet of managed OpenSearch clusters. Below, I outline the end-to-end platform architecture and deep dive into the four hardest engineering mechanisms inside it: **post-commit sequencing for gap-free SSE**, **dispatch-time maintenance silences**, **transactional incident episode modeling**, and **lease-fenced external issue workflows**.

## End-to-end platform architecture

All alert rules and Helm configurations are deployed declaratively via GitOps (**Argo CD**) across multi-cloud environments. `vmalert` evaluates PromQL rules and routes grouped alerts through Alertmanager over **mTLS** with service-identity authorization into a Go alert hub backed by **PostgreSQL 17**. The hub persists transactional alert state and incident episodes, evaluates maintenance silences at dispatch time, delivers grouped notifications to **PagerDuty** and **Slack** (with OIDC-backed Jira escalation), streams live updates to the operations backoffice over resumable **SSE**, and exports its own pipeline telemetry via `vmagent` to Prometheus-compatible storage and Grafana.

```mermaid
flowchart LR
    Git["Git Repo<br/>Helm Charts · Alert Rules"] --> Argo["Argo CD"]
    Argo -.-> VM
    Metrics["Cloud & OpenSearch Metrics"] --> VM["vmalert<br/>PromQL Rules"]
    VM --> AM["Alertmanager<br/>Grouping & Dedup"]
    AM -->|"mTLS Webhook"| Ingest["Alert Ingestion (Go)"]
    Ingest -->|"Transactional Write"| DB[("PostgreSQL 17<br/>Alert State · Change Feed<br/>Episodes · Notifications")]
    DB --> Router["Dispatch-Time Silences<br/>& Routing"]
    Router --> Delivery["Notification Workers<br/>Retries & Reconciliation"]
    Delivery --> PD["PagerDuty"]
    Delivery --> Slack["Slack Threads & Jira"]
    DB -->|"Snapshot + Post-Commit SSE"| API["REST & Resumable SSE API"]
    API --> UI["Backoffice Live Views"]
    Auth["Workload Identity & OIDC"] -.-> AM
    Auth -.-> Ingest
```

## 1. Eliminating MVCC visibility gaps in real-time SSE

### The concurrent-commit race

Suppose Transaction `T1` starts first and allocates `id = 101` from a PostgreSQL sequence, while Transaction `T2` starts slightly later, allocates `id = 102`, and commits first:

```mermaid
sequenceDiagram
    participant T1 as Writer T1 (slow)
    participant T2 as Writer T2 (fast)
    participant DB as PostgreSQL
    participant SSE as SSE Tail Reader

    T1->>DB: BEGIN, INSERT change (id=101)
    T2->>DB: BEGIN, INSERT change (id=102), COMMIT
    SSE->>DB: SELECT * FROM changes WHERE id > 100
    DB-->>SSE: Returns id=102 (id=101 is still invisible!)
    Note over SSE: Advances cursor to last_seen_id = 102
    T1->>DB: COMMIT (id=101 is now visible, but < cursor 102)
    Note over SSE: Event 101 is permanently skipped
```

In our legacy alert feed, reproducing this required nothing more than two concurrent writers. Separately, silence and mute mutations emitted no Alertmanager webhook events at all, leaving the backoffice stale whenever operators muted alerts.

### Post-commit sequencing with a PostgreSQL advisory lock

To guarantee a strictly monotonic, gap-free cursor without introducing a separate event broker, we decoupled **change recording** from **sequence assignment**:

1. **Record lightweight change rows inside the state mutation transaction.** Alert state updates and silence mutations both insert an unsequenced row (`seq IS NULL`) into the change feed inside the same ACID transaction that mutates state.
2. **Assign monotonic sequences *only* to committed, visible rows.** A single sequencer loop acquires a PostgreSQL **advisory lock** (`pg_try_advisory_lock`) so at most one worker assigns sequence numbers at a time. It queries `WHERE seq IS NULL` (which under `READ COMMITTED` sees *only* already-committed transactions) and assigns strictly increasing `seq` values in commit-visibility order.
3. **Late-committing transactions get higher sequence numbers.** In the example above, `T2` commits first and receives `seq = 501`; when `T1` commits milliseconds later, it becomes visible to the next sequencer tick and receives `seq = 502`. No reader advancing its cursor by `seq` can ever skip `T1`.

### Resumable snapshot + replay protocol

Live browsers disconnect, sleep, and reconnect across deployments. The SSE API enforces a strict cursor protocol:

1. Client fetches a paginated initial snapshot and records the high-water `seq`.
2. Client opens the SSE stream with `Last-Event-ID: <seq>`, replaying missed change records before receiving a `ready` marker and transitioning to live delivery.
3. **Pre-buffer scope filtering** filters events to the client's project/environment scope *before* buffering them per connection, preventing unrelated fleet chatter from overflowing slow clients.
4. **Retention-overrun detection:** If a client's cursor falls behind the table's pruned retention watermark, the server emits an explicit resync directive forcing a clean snapshot rebuild instead of silently dropping events.

### Write and index optimization

Alertmanager periodically resends unchanged firing alerts. Skipping change-feed writes when effective status and `startsAt` are unchanged cut write amplification sharply, and auditing query plans let us consolidate the hot alert-event table from **10 indexes down to 3**.

**Verification:** Under a concurrency harness running **8 concurrent writers**, the post-commit sequencer missed **0 of 1,600 events**. Regression tests verify out-of-order commits, scoped buffering, and retention advancing mid-replay.

## 2. Dispatch-time maintenance silences

Silencing alerts upstream in Alertmanager creates a severe operational blind spot: Alertmanager drops silenced webhooks completely, erasing alert history and leaving the backoffice blind during maintenance windows. Conversely, naively muting every downstream notification inside the alert hub breaks incident lifecycles—if an alert already paged PagerDuty or posted to Slack *before* a silence was created, its `resolved` notification must still be delivered because Alertmanager will not resend resolves later.

We solved this by moving silence evaluation into the **dispatcher layer**:

- **Persist first, suppress at dispatch.** Every incoming alert and notification job is persisted first. Right before delivery, the dispatcher evaluates active silences using indexed glob matchers and records the exact matching `silence_id` on each suppressed job for full auditability.
- **Lifecycle-aware resolve bypass.** Resolve notifications for previously announced alerts bypass active silences so open PagerDuty incidents and Slack threads close cleanly.
- **Expiry reconciliation.** When a silence expires or is ended early, a reconciler checks still-firing alerts and requeues notifications once no active silence covers them.
- **Atomic immutable extensions & pre-fire rule catalog.** Extending a silence atomically expires the old row and inserts an immutable successor (with idempotent retry returning the existing successor if an HTTP response is lost). Sourcing the rule catalog directly from `vmalert` Helm inputs lets operators silence rules *before* they ever fire.

## 3. Transactional incident episode modeling and analytics

Raw alert-event tables make poor analytics sources: Alertmanager resends inflate event counts, current-state tables overwrite history, grouping by upstream `startsAt` fractures continuous incidents whenever upstream timestamps shift, and PromQL rule edits distort week-over-week trend comparisons.

We introduced an unpartitioned PostgreSQL **incident episode fact table** maintained atomically inside the alert-ingestion transaction:

- **One open episode per fingerprint—enforced by the database.** A PostgreSQL **partial unique index** guarantees the invariant at the storage engine level rather than relying on application-level checks:

```sql title="schema/alert_episodes.sql" {7-9}
CREATE TABLE alert_episodes (
    id                 BIGSERIAL PRIMARY KEY,
    fingerprint        TEXT NOT NULL,
    rule_bundle_digest TEXT NOT NULL,
    opened_at          TIMESTAMPTZ NOT NULL,
    closed_at          TIMESTAMPTZ,
    close_reason       TEXT
);

-- Enforces at most one open episode per alert fingerprint.
CREATE UNIQUE INDEX idx_alert_episodes_one_open
    ON alert_episodes (fingerprint)
    WHERE closed_at IS NULL;
```

- **Observed timestamps and synthetic-close exclusion.** Episodes open and close using the hub's own observed timestamps (ignoring noisy Alertmanager resends and excluding synthetic expiry closes from genuine recoveries).
- **Rule-revision awareness and rolling-upgrade repair.** Each episode records the active rule-bundle digest so analytics queries flag buckets spanning rule changes. An idempotent repair pass reconstructs episodes across rolling-upgrade gaps without risking duplicate inserts.

### Benchmark on PostgreSQL 17.10

We benchmarked the analytics API on PostgreSQL 17.10 against **600,000 synthetic episodes** spanning **400 clusters over 400 days**, slicing a **30-day window (44,753 episodes)**:

| Query Shape | Latency (PostgreSQL 17.10) |
| --- | ---: |
| 5 grouping dimensions | **177 ms** |
| Default 7 grouping dimensions | **185 ms** |
| 7 grouping dimensions + daily time buckets | **290 ms** |

Sub-300 ms latency on an unpartitioned table at 600K episodes eliminated the need for an external OLAP store or pre-aggregated rollups for operational reporting.

## 4. Idempotent Slack-to-Jira workflow under ambiguous failures

Allowing on-call engineers to link multiple firing episodes to a single Jira issue from Slack exposes two classic distributed failure modes:

1. **Overlapping concurrent claims:** Two engineers click "Create Jira" on overlapping sets of episodes at the same time.
2. **Ambiguous HTTP timeouts:** The worker sends `POST /rest/api/2/issue` to Jira, the connection drops before the response arrives, and a blind retry creates a duplicate ticket.

We modeled the workflow as a durable state machine in PostgreSQL:

```mermaid
stateDiagram-v2
    [*] --> RESERVED: OIDC confirm + atomic episode reservation + idempotency key
    RESERVED --> CLAIMED: Worker acquires time-bounded lease + lease_token
    CLAIMED --> LINKED: Jira returns issue key (verified lease_token)
    CLAIMED --> UNKNOWN: Ambiguous HTTP timeout / network error (holds reservations)
    UNKNOWN --> LINKED: Admin verifies & attaches existing Jira key
    UNKNOWN --> REJECTED: Admin confirms no ticket created (releases reservations)
    LINKED --> AUTO_RESOLVED: Observed recovery of ALL linked episodes
```

- **Atomic reservation & idempotency:** Slack deep-links bind to exact episode IDs behind corporate OIDC confirmation. A single PostgreSQL transaction persists the idempotency key and reserves every selected episode, rejecting overlapping claims cleanly.
- **Lease-fenced workers:** Background workers claim pending commands under a time-bounded lease and must present their active **lease token** to commit outcomes, preventing a stalled worker from overwriting a reassigned command.
- **Explicit `UNKNOWN` reconciliation state:** Rather than blindly retrying a non-idempotent external `POST` after an ambiguous failure, the command transitions to `UNKNOWN` while **retaining its episode reservations**. No duplicate ticket can be created; an operator verifies whether Jira created the issue and attaches the key (or releases the reservation).
- **Composite auto-resolution:** Linked Jira issues auto-resolve only after observed recovery of *all* attached episodes.

## Takeaways

- **PostgreSQL sequences are not commit-ordered.** Any change feed built on `id > cursor` under concurrent writers will eventually drop events unless sequence assignment happens *after* commit visibility.
- **Let the database enforce core state invariants.** A partial unique index (`WHERE closed_at IS NULL`) and transactional episode reservations eliminate entire classes of race conditions with minimal code.
- **Model ambiguity explicitly.** External APIs that lack idempotency keys require an `UNKNOWN` state and human/reconciliation closure—blind retries trade rare timeouts for guaranteed duplicates.
