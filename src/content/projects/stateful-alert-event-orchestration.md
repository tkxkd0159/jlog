---
title: "Stateful Alert Event Orchestration Platform"
description: "End-to-end Go and PostgreSQL 17 alert routing, gap-free SSE streaming, dispatch-time maintenance silences, incident episode analytics, and idempotent Slack-to-Jira orchestration."
type: professional
org: "LINE Plus"
role: "Lead Software Engineer"
impact: "Eliminated MVCC SSE gaps (0/1,600 missed under 8 concurrent writers), cut hot-table indexes from 10 to 3, and delivered 185 ms 7-dimension analytics over 600K incident episodes."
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
  - vmalert
  - Alertmanager
  - mTLS
  - OIDC
  - Helm
  - Argo CD
  - PagerDuty
  - Slack
  - Jira
outcomes:
  - "0 of 1,600 events missed under 8 concurrent writers via advisory-lock post-commit SSE sequencing"
  - "Hot alert-event table consolidated from 10 indexes to 3 while skipping unchanged resend writes"
  - "185 ms 7-dimension analytics latency across 600,000 benchmarked episodes on PostgreSQL 17.10"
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

An end-to-end **stateful alert routing and incident orchestration platform** serving a multi-cloud fleet of managed OpenSearch clusters across two cloud platforms and three environments. Built in Go and PostgreSQL 17, it ingests grouped Alertmanager webhooks over mTLS, persists transactional alert and incident-episode state, evaluates lifecycle-aware maintenance silences at dispatch time, delivers notifications to PagerDuty and Slack (with OIDC-backed Jira escalation), and streams gap-free live state to the backoffice via resumable SSE.

## Problem Statement & Constraints

- **MVCC visibility gaps in live feeds:** Polling PostgreSQL sequences under concurrent writers silently skipped late-committing alerts, while silence updates emitted no Alertmanager events at all.
- **Upstream silence blind spots:** Silencing alerts in Alertmanager dropped webhooks completely—erasing history and risking dropped `resolved` notifications for already-paged incidents.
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
| Gap-free change feed | Post-commit sequencing via PostgreSQL advisory lock | Direct `BIGSERIAL` cursor polling or external CDC broker | Single-holder sequencer tick latency (~ms), eliminating MVCC skips without extra infrastructure |
| Maintenance silences | Dispatch-time indexed glob matching + resolve bypass + expiry requeue | Upstream Alertmanager silences | Persists suppressed jobs in DB, preserving full alert history and in-flight resolve delivery |
| Episode invariant | Partial unique index (`WHERE closed_at IS NULL`) in PostgreSQL | Application-level lock/check or external OLAP store | Enforces at-most-one open episode per fingerprint at the storage engine with sub-300 ms analytics |
| Ambiguous Jira timeouts | Lease-fenced workers + explicit `UNKNOWN` reconciliation state | Blind HTTP retries | Requires operator confirmation on rare timeouts, guaranteeing zero duplicate Jira issues |

## Implementation Highlights

- **Resumable Snapshot + Replay SSE:** Clients take a paginated snapshot, replay from `Last-Event-ID`, receive a `ready` boundary, apply pre-buffer scope filtering, and rebuild cleanly on retention overrun.
- **Immutable silence extensions & pre-fire rule catalog:** Extensions atomically expire the old silence and insert an idempotent successor; sourcing rules from `vmalert` Helm inputs enables pre-fire silencing.
- **Composite auto-resolution:** Linked Jira issues auto-resolve only after observed recovery of *all* reserved episodes.

## Results & Verification

- **Concurrency correctness:** Precursor post-commit tail test missed **0 of 1,600 events** under 8 concurrent writers; hot event-table indexes dropped from **10 to 3**.
- **Analytics performance (PostgreSQL 17.10, 600K episodes / 400 clusters / 400 days):** 30-day slice (44,753 episodes) completed in **177 ms** (5 dimensions), **185 ms** (default 7 dimensions), and **290 ms** (7 dimensions + daily buckets).
- **Workflow safety:** PostgreSQL-backed HTTP and fixture tests verified overlapping claim rejection, lost-response recovery, lease fencing, and separated browser/service auth flows.

## Lessons Learned

- **Sequences reflect allocation order, not commit visibility:** Any PostgreSQL change stream relying on `id > cursor` will drop events under concurrency unless sequencing happens *after* commit.
- **Model ambiguity as a first-class state:** External APIs without idempotency keys need an explicit `UNKNOWN` state holding resource reservations until verified.

## References

- [Gap-Free Real-Time Change Feeds and Transactional Incident State on PostgreSQL](/posts/gap-free-change-feeds-and-transactional-incident-state-on-postgresql/)
