---
title: "Closing PostgreSQL Change-Feed Gaps in a Live Incident Dashboard"
description: "How post-commit sequencing, replay barriers and explicit Jira reconciliation keep an incident dashboard current across late commits, disconnects and lost responses."
pubDatetime: 2026-12-08T00:00:00Z
updatedDatetime: 2026-12-17T00:00:00Z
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

I built a service-agnostic alert orchestration hub across two clouds, structured around pluggable interfaces so managed database fleets and other internal platforms can share one stateful incident pipeline. Operators needed a current view of firing alerts even when a browser disconnected, a maintenance silence changed or a worker lost the response to a Jira request. These cases share a question. **What can we safely conclude from the last durable record?**

## End-to-end platform architecture

All alert rules and Helm configurations are deployed declaratively via GitOps (**Argo CD**) across multi-cloud environments. `vmalert` evaluates PromQL rules and routes grouped alerts through Alertmanager over **mTLS** with service-identity authorization into a Go alert hub backed by **PostgreSQL 17**. The hub persists transactional alert state and incident episodes, evaluates maintenance silences at dispatch time, delivers grouped notifications to **PagerDuty** and **Slack** (with OIDC-backed Jira escalation), streams live updates to the operations backoffice over resumable **SSE**, and exports its own pipeline telemetry via `vmagent` to Prometheus-compatible storage and Grafana.

```mermaid
flowchart LR
    Git["Git Repo<br/>Helm Charts · Alert Rules"] --> Argo["Argo CD"]
    Argo -.-> VM
    Metrics["Service & Cloud Metrics"] --> VM["vmalert<br/>PromQL Rules"]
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

## 1. Publishing changes without skipping late commits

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

The stream carries **invalidation notices**. Each notice identifies state to refresh. Our goal is for a dashboard to converge on current state. An audit consumer that needs every intermediate transition must read history separately.

1. **Record the change with the mutation.** The writer inserts an unnumbered notice in the same transaction that changes the alert or silence. A rollback removes both.
2. **Number visible rows.** A single background worker holds a [session advisory lock](https://www.postgresql.org/docs/17/explicit-locking.html) and runs each batch on the connection that owns it. One SQL statement selects committed rows with `seq IS NULL` in ascending insertion ID order, assigns `last_seq + row_number() OVER (ORDER BY id)` to a bounded batch, and advances a persistent cursor row by the number assigned. The assignments and cursor advance commit together.
3. **Wake the readers.** The worker sends a separate notification after numbering. A crash between the commit and notification delays delivery until the next wake-up or safety poll. The durable cursor survives pruning even when no history remains.

The sequence records **publication order**. Consider a cursor at 500 and the two writers above.

| Rows visible to the first numbering statement | Sequence 501 | Sequence 502 |
| --- | --- | --- |
| Only 102 | 102 | 101 once it commits and the next batch runs |
| Both, even if 102 committed first | 101 | 102 in the same batch if it fits |

[READ COMMITTED](https://www.postgresql.org/docs/17/transaction-iso.html) gives the statement a snapshot. Within that snapshot we choose ID order explicitly. A late commit always enters a future batch, so a reader cannot have advanced past its publication position.

**Connection affinity matters.** The worker keeps its connection through all batches and unlocks on that session. Losing the connection also removes its ability to number rows. Transaction pooling would break that assumption. A stalled worker leaves a growing backlog of unnumbered notices, which is a separate health signal from broker lag.

### How a paginated read meets a live stream

The dashboard reads pages in fingerprint order. Each page can see a different database snapshot. The server captures the global publication cursor **before page one** and repeats it on every page. Taking the cursor after the walk would lose changes to earlier pages.

```mermaid
sequenceDiagram
    participant UI as Dashboard
    participant API as Stream service
    participant DB as PostgreSQL
    participant B as Live broker
    API->>DB: Read cursor C before first page
    API-->>UI: Page containing B and D, cursor C
    Note over DB: A starts firing and B resolves
    UI->>API: Finish pages after D, retaining C
    UI->>API: Subscribe from C
    API->>B: Register scoped subscriber first
    API->>DB: Read global barrier H and retention floor
    API-->>UI: Replay matching notices in (C, H]
    UI->>API: Refetch current state of changed fingerprints
    API->>DB: Recheck retention against C
    API-->>UI: ready with checkpoint max(C, H)
    B-->>API: Buffered and live notices
    API-->>UI: Deliver positions above the checkpoint
```

In this example, A sorts behind the pagination cursor and B has already appeared. Our end-to-end test deliberately creates both races. If their notices are numbered by H, replay adds A and removes B from the firing view. A change visible on a page but still awaiting numbering can arrive again after H. Refetching current state by key makes repeated notices safe. The client must serialize or version overlapping fetches for the same key.

The service subscribes **before** reading H so changes after H enter the live buffer while replay runs. It discards buffered positions through `max(C, H)`. Taking the maximum keeps the checkpoint from moving backward if a reconnect reaches a replica whose watermark trails the client.

A subscription keeps the same scope throughout replay and live delivery. Filtering only firing alerts on the wire would hide the resolution that removes B. Replay sends each matching notice, while live delivery can coalesce repeated changes to one fingerprint. Gaps in a scoped stream’s global sequence are normal. Changing scope requires a fresh snapshot.

Browser clients open a fresh stream with `?lastEventId=C`. A valid `Last-Event-ID` header takes precedence when supplied. Native [EventSource](https://html.spec.whatwg.org/multipage/server-sent-events.html) exposes no initial custom-header option, and automatic reconnection tracks receipt rather than completed work. Manage reconnection explicitly from the last processed checkpoint.

- Publish the staged view only after `ready` and the preceding refreshes complete. A failed replay closes without `ready`.
- A silence change keeps the stream open. Refresh mute state for held alerts and wait for at least the indicated silence revision before advancing the cursor. Neither this instruction nor `ready` carries an SSE ID.
- Overflow or retention overtaking the original cursor, including during replay, forces a new snapshot. Keep the last complete view until the replacement is ready.

### Write and index optimization

Alertmanager periodically resends unchanged firing alerts. Skipping change-feed writes when effective status and `startsAt` are unchanged cut write amplification sharply, and auditing query plans let us consolidate the hot alert-event table from **10 indexes down to 3**.

**Verification.** A precursor tail test missed **0 of 1,600 changes** under eight concurrent writers. That test exercised numbering. Separate regression cases cover the page walk above, out-of-order commits, scoped buffering and retention advancing during replay.

## 2. Dispatch-time maintenance silences

An upstream silence can suppress a webhook before our hub records it. That leaves a hole in the hub’s history. Muting every downstream message creates another problem. A PagerDuty incident or Slack thread announced before maintenance can stay open if we suppress its resolution.

We solved this by moving silence evaluation into the **dispatcher layer**:

- **Persist first, suppress at dispatch.** Every incoming alert and notification job is persisted first. Right before delivery, the dispatcher evaluates active silences using indexed glob matchers and records the exact matching `silence_id` on each suppressed job for full auditability.
- **Lifecycle-aware resolve bypass.** Resolve notifications for previously announced alerts bypass active silences so open PagerDuty incidents and Slack threads close cleanly.
- **Expiry reconciliation.** When a silence expires or is ended early, a reconciler checks still-firing alerts and requeues notifications once no active silence covers them.
- **Atomic immutable extensions & pre-fire rule catalog.** Extending a silence atomically expires the old row and inserts an immutable successor (with idempotent retry returning the existing successor if an HTTP response is lost). Sourcing the rule catalog directly from `vmalert` Helm inputs lets operators silence rules *before* they ever fire.

## 3. Transactional incident episode modeling and analytics

Raw alert-event tables make poor analytics sources: Alertmanager resends inflate event counts, current-state tables overwrite history, grouping by upstream `startsAt` fractures continuous incidents whenever upstream timestamps shift, and PromQL rule edits distort week-over-week trend comparisons.

We introduced an unpartitioned PostgreSQL **incident episode fact table** maintained atomically inside the alert-ingestion transaction:

- **At most one open episode per fingerprint.** We keep this fact table unpartitioned so a partial unique index can enforce the invariant globally. Here is a simplified schema.

```sql title="schema/alert_episodes.sql" {11-13}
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
- **Rule revisions and repair.** Each episode retains the rule-bundle digest. A bounded repair scan reconstructs closed episodes missed during a rolling upgrade. It checks for overlapping intervals because the first event inside the scan can fall in the middle of a real episode. The unique index alone only protects open episodes.

### Benchmark on PostgreSQL 17.10

We benchmarked the analytics API on PostgreSQL 17.10 against **600,000 synthetic episodes** spanning **400 clusters over 400 days**, slicing a **30-day window (44,753 episodes)**:

| Query Shape | Latency (PostgreSQL 17.10) |
| --- | ---: |
| 5 grouping dimensions | **177 ms** |
| Default 7 grouping dimensions | **185 ms** |
| 7 grouping dimensions + daily time buckets | **290 ms** |

These timings were enough to keep our operational reports on PostgreSQL. They describe this synthetic slice. They do not establish a latency percentile under concurrent ingestion. The table records only clusters that alerted, so it supports incident rankings but lacks a denominator for fleet-wide rates.

## 4. Recovering an ambiguous Jira create

Allowing on-call engineers to link multiple firing episodes to a single Jira issue from Slack exposes two classic distributed failure modes:

1. **Overlapping concurrent claims:** Two engineers click "Create Jira" on overlapping sets of episodes at the same time.
2. **Ambiguous HTTP timeouts:** The worker sends `POST /rest/api/2/issue` to Jira, the connection drops before the response arrives, and a blind retry creates a duplicate ticket.

We modeled the workflow as a durable state machine in PostgreSQL:

```mermaid
stateDiagram-v2
    [*] --> QUEUED: Reserve episodes and record request
    QUEUED --> CREATING: Commit attempt number and worker lease
    CREATING --> SUCCEEDED: Link verified result under active lease
    CREATING --> FAILED: Rejection or rate limit
    CREATING --> UNKNOWN: Ambiguous response or expired lease
    UNKNOWN --> SUCCEEDED: Verify and attach existing issue
    UNKNOWN --> QUEUED: Verify no issue and previous attempt stopped
```

- **Atomic reservation & idempotency:** Slack deep-links bind to exact episode IDs behind corporate OIDC confirmation. A single PostgreSQL transaction persists the idempotency key and reserves every selected episode, rejecting overlapping claims cleanly.
- **Claim before sending.** A worker commits `CREATING`, an attempt number and a time-limited lease before issuing the external request. Recording the result requires the matching unexpired lease. This fences local writes. It cannot retract a request Jira has already received.
- **Classify the response.** Our worker marks a create rejected with HTTP `400` or throttled with `429` as `FAILED`. It treats a `5xx` or unreadable success response as `UNKNOWN`. These are application policies. A server error can arrive after Jira has created the issue.
- **Preserve ambiguity across crashes.** Suppose Jira accepts the create and the worker dies before storing the issue key. The expired attempt moves to `UNKNOWN` and retains its episode reservations. The same state covers an ambiguous transport failure. A stale worker cannot commit a late success.
- **Reconcile against the exact attempt.** An administrator can nominate an existing issue. The service retrieves it from the pinned tracker and checks its identity, destination, type, request and attempt markers, and expected content before attaching it. To retry from `UNKNOWN`, the verifier must establish for that request, attempt and tracker instance that no issue was created **and** that the prior attempt can no longer execute. Without an approved verifier the retry stays blocked. An empty search alone proves neither condition.
- **Keep closure separate.** Once linked, an issue becomes eligible for automatic resolution only after all linked episodes have observed recovery.

The trade-off is a potentially long-lived reservation. We avoid blind retries after uncertain creates. Incorrect external evidence can still lead to a duplicate.

## Takeaways

- **Choose the serialization point.** Allocating a sequence before commit lets a reader skip a late writer. A shared counter row updated inside each writer transaction would serialize writers through commit. Our background worker instead adds publication lag.
- **Let the database enforce core state invariants.** A partial unique index (`WHERE closed_at IS NULL`) and transactional episode reservations eliminate entire classes of race conditions with minimal code.
- **Track what the client has applied.** A frame reaching the browser, a refresh completing and a ticket being accepted are three distinct events. Only advance each checkpoint on evidence appropriate to that operation.
