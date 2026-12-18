---
title: "Stateful Alert Event Orchestration Platform"
description: "Service-agnostic, multi-cloud Go and PostgreSQL alert orchestration platform with gap-free SSE live views, dispatch-time silences, transactional episode tracking, and crash-safe Jira escalation."
type: professional
org: "LINE Plus"
role: "Lead Software Engineer"
impact: "Solely architected and built a service-agnostic, multi-cloud PostgreSQL alert hub from scratch, sustaining gap-free live feeds and duplicate-free escalation through peak bursts of tens of thousands of alert events."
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
  - "Gap-free live SSE incident feeds across out-of-order commits during peak bursts of tens of thousands of alert events"
  - "Audit-complete dispatch-time silences with resolve bypass so pre-maintenance PagerDuty and Slack incidents close cleanly"
  - "Single-store PostgreSQL episode modeling and crash-safe Jira state machine preventing duplicate tickets on ambiguous timeouts"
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

As sole engineer, I designed and built a **service-agnostic** Go and PostgreSQL 17 alert orchestration platform from scratch across two clouds and three environments, absorbing peak bursts of tens of thousands of alert events during infrastructure incidents such as hypervisor outages. Implemented around pluggable ingestion, routing, and provider interfaces rather than hardcoded to a single product, the hub can onboard any service or platform (starting with large-scale managed database fleets)—recording durable incident episodes before evaluating dispatch-time silences, streaming gap-free live state over resumable SSE, and reconciling grouped Slack-to-Jira escalations across crashes and timeouts.

## Problem Statement & Constraints

- **Burst concurrency & MVCC visibility gaps:** During hypervisor or network incidents, concurrent writers ingest bursts of tens of thousands of alert events; naive PostgreSQL sequence polling skips slower out-of-order commits, while silence changes emit no Alertmanager events at all.
- **Maintenance blind spots:** Upstream Alertmanager silences drop webhooks before incidents are recorded and suppress resolution events needed to close pre-existing PagerDuty incidents and Slack threads.
- **Stateless resend noise & duplicate external tickets:** Periodic Alertmanager resends and shifting `startsAt` timestamps amplify writes and fracture incident counts, while blind retries after ambiguous Jira HTTP timeouts create duplicate tickets.

## Role & Ownership

- **Sole engineer (end-to-end architecture & implementation):** Designed and built the interface-driven Go ingestion/routing/notification/SSE core (decoupled from product-specific schemas for cross-platform reuse), multi-cloud GitOps pipeline (`vmalert`, Alertmanager, Helm, Argo CD, `vmagent`/Grafana self-observability), mTLS + workload identity + OIDC authentication, PostgreSQL 17 schema and concurrency invariants, and verification suites from scratch.

## Architecture & Key Decisions

```mermaid
flowchart LR
    Git["Git (Helm & Rules)"] --> Argo["Argo CD"]
    Argo -.-> VM["vmalert"]
    Metrics["Service & Cloud Metrics"] --> VM --> AM["Alertmanager"]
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
- **Product-agnostic interface boundaries:** Decoupled alert normalization, rule-catalog sourcing, silence matching, and downstream notification/ticketing adapters behind clean Go interfaces so new services and platforms integrate without altering core state machines.
- **Burst-lean ingestion & episode invariants:** Skipping change-feed writes on unchanged Alertmanager resends keeps the hot table down to three indexes, while a partial unique index enforces at most one open episode per fingerprint.

## Results & Verification

- **Burst-resilient ingestion & gap-free delivery:** Absorbed peak bursts of tens of thousands of alert events during hypervisor outages without deploying an external CDC broker. Deterministic concurrency and pagination-race suites verified zero missed updates across concurrent writers, out-of-order commits, and mid-snapshot state transitions.
- **Single-store operational analytics:** Modeling transactional episodes directly in PostgreSQL 17 avoided a separate OLAP store, serving seven-dimension 30-day incident reports in **185 ms** (**290 ms** with daily buckets) across a 600,000-episode multi-cluster dataset.
- **Crash-safe external workflows:** PostgreSQL-backed state-machine and HTTP fixture suites verified atomic rejection of overlapping Slack claims, lease-fenced worker attempts, and duplicate-free recovery across `UNKNOWN` Jira timeouts.

## Lessons Learned

- **Separate publication order from commit order.** A sequencer scanning two visible rows cannot tell which committed first. It can assign both positions before publishing the next batch.
- **Model ambiguity as a first-class state:** External APIs without idempotency keys need an explicit `UNKNOWN` state holding resource reservations until verified.

## References

- [Closing PostgreSQL Change-Feed Gaps in a Live Incident Dashboard](/posts/gap-free-change-feeds-and-transactional-incident-state-on-postgresql/)
