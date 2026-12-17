---
title: "Stateful Alert Event Orchestration Platform"
description: "Go and PostgreSQL alert routing with resumable dashboard updates, dispatch-time silences, incident analytics and reconciliation of uncertain Jira requests."
type: professional
org: "LINE Plus"
role: "Lead Software Engineer"
impact: "The feed test missed 0 of 1,600 changes across eight writers. The default seven-dimension report took 185 ms for a 30-day slice of 44,753 synthetic episodes."
startDate: "2026-08"
endDate: "2026-12"
domains:
  - Observability
  - Distributed Systems
  - PostgreSQL Internals
stack:
  - Go
  - PostgreSQL 17
  - SSE
  - Alertmanager(+ vmalert)
  - PagerDuty, Slack
  - Jira
  - Prometheus, Loki, Grafana, Tempo
  - Argo CD
outcomes:
  - "0 of 1,600 events missed under 8 concurrent writers via advisory-lock post-commit SSE sequencing"
  - "Hot alert-event table consolidated from 10 indexes to 3 while skipping unchanged resend writes"
  - "185 ms for the default 30-day query in a 600,000-episode synthetic dataset on PostgreSQL 17.10"
tags:
  - postgresql
  - distributed-systems
  - go
  - observability
  - sse
featured: true
draft: false
---

## Overview & TL;DR

I built a Go alert hub for managed OpenSearch clusters across two clouds and three environments. The hub records incidents before deciding who to notify. Operators see live state through a resumable SSE feed and can group related episodes into a Jira issue from Slack.

## Problem Statement & Constraints

- **MVCC visibility gaps in live feeds:** Polling PostgreSQL sequences under concurrent writers silently skipped late-committing alerts, while silence updates emitted no Alertmanager events at all.
- **Maintenance blind spots.** Upstream suppression could prevent the hub from receiving alerts or closing previously announced incidents.
- **Noisy analytics & duplicate external tickets:** Alertmanager resends and shifting `startsAt` timestamps fractured incident counts, while ambiguous Jira HTTP timeouts caused blind retries to create duplicate tickets.

## Role & Ownership

- **Led architecture & built end-to-end:** Designed and implemented the GitOps multi-cloud pipeline (`vmalert`, Alertmanager, Helm, Argo CD, `vmagent`/Grafana self-observability), mTLS + workload identity + OIDC authentication, Go ingestion/routing/notification/SSE services, PostgreSQL 17 schema and concurrency controls, and verification benchmarks.

## Architecture & Key Decisions

```mermaid
flowchart LR
    Git["Git (Helm & Rules)"] --> Argo["Argo CD"]
    Argo -.-> VM["vmalert"]
    Metrics["OpenSearch & Cloud Metrics"] --> VM --> AM["Alertmanager"]
    AM -->|"mTLS Webhook"| Ingest["Go Alert Hub"]
    Ingest <--> DB[("PostgreSQL 17<br/>State · Change Feed · Episodes")]
    Ingest --> Notify["PagerDuty · Slack · Jira"]
    Ingest -->|"Snapshot + Post-Commit SSE"| UI["Backoffice Live Views"]
```

| Decision | Chosen | Alternative Rejected | Trade-Off Accepted |
| --- | --- | --- | --- |
| Live state | Number committed changes in ID-ordered batches under a session advisory lock | Poll a writer-assigned ID or introduce a CDC broker | Adds publication lag and requires a pinned database session |
| Maintenance silences | Dispatch-time indexed glob matching + resolve bypass + expiry requeue | Upstream Alertmanager silences | Retains suppressed jobs and allows resolutions for previously announced incidents. The dispatcher must track delivery history. |
| Episode identity | Partial unique index on open episodes | Application-level check | One open episode per fingerprint, with historical repair handled separately |
| Ambiguous Jira creates | Record the attempt before sending and retain reservations in `UNKNOWN` | Automatically retry on timeout | Recovery can block until the outcome is independently verified |

## Implementation Highlights

- **Snapshot and replay.** Capture a global cursor before page one. Subscribe before reading the replay barrier, refetch changed keys and publish after `ready` and outstanding refreshes. Scoped live delivery can coalesce repeated changes. Overflow or expired history requires a fresh snapshot.
- **Immutable silence extensions & pre-fire rule catalog:** Extensions atomically expire the old silence and insert an idempotent successor; sourcing rules from `vmalert` Helm inputs enables pre-fire silencing.
- **Composite auto-resolution:** Linked Jira issues auto-resolve only after observed recovery of *all* reserved episodes.

## Results & Verification

- **Concurrency test.** A precursor tail test missed **0 of 1,600 changes** under eight concurrent writers. A separate end-to-end case inserts an alert behind the page cursor and resolves an already scanned alert. Replay reconciles both. We also reduced hot-table indexes from ten to three.
- **Synthetic benchmark.** On PostgreSQL 17.10, a 30-day slice of 44,753 episodes from 600,000 across 400 clusters and 400 days took **177 ms** for five dimensions, **185 ms** for seven and **290 ms** for seven plus daily buckets.
- **Workflow safety:** PostgreSQL-backed HTTP and fixture tests verified overlapping claim rejection, lost-response recovery, lease fencing, and separated browser/service auth flows.

## Lessons Learned

- **Separate publication order from commit order.** A sequencer scanning two visible rows cannot tell which committed first. It can assign both positions before publishing the next batch.
- **Model ambiguity as a first-class state:** External APIs without idempotency keys need an explicit `UNKNOWN` state holding resource reservations until verified.

## References

- [Closing PostgreSQL Change-Feed Gaps in a Live Incident Dashboard](/posts/gap-free-change-feeds-and-transactional-incident-state-on-postgresql/)
