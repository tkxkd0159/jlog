---
title: "AIOps for Distributed OpenSearch Fleets"
description: "End-to-end agent-based investigation and remediation platform separating probabilistic LLM diagnosis from deterministic production execution across managed OpenSearch clusters."
type: professional
org: "LINE Plus"
role: "Lead Software Engineer"
impact: "Architected and built an end-to-end AIOps platform combining tiered OpenSearch HCAD/RCF anomaly detection, MWMBR SLO burn-rate alerting, MCP query/mutation boundaries, and revision-bound policy gates."
startDate: "2026-01"
endDate: null
domains:
  - AIOps
  - Distributed Systems
  - SRE Automation
stack:
  - OpenSearch HCAD / RCF
  - Kafka
  - CloudEvents
  - Observability MCP
  - Ops MCP
  - Kubernetes
  - Transactional Workflow Store
outcomes:
  - "Zero paging dependency on LLM availability by isolating SLO burn-rate & HCAD detection from investigation"
  - "Strict diagnosis-vs-mutation boundary via read-only Observability MCP, revision-bound Policy Gate, and Ops MCP"
  - "Tiered RCF/HCAD detection (~20 Tier 1 clusters at 1 min, Tier 2 at 10 min) paired with 14.4×/6×/1× MWMBR SLO rules"
tags:
  - aiops
  - opensearch
  - distributed-systems
  - observability
  - sre
featured: true
draft: false
---

## Overview & TL;DR

An end-to-end **agent-based AIOps platform** designed to automate multi-signal triage and safely govern remediation across a fleet of managed OpenSearch clusters. Rather than giving an LLM direct access to production APIs, the architecture strictly separates **independent detection**, **correlated incident intake**, **read-only probabilistic diagnosis**, and **deterministic policy-gated execution with post-change recovery verification**.

## Problem Statement & Constraints

- **Repetitive manual triage:** Diagnosing OpenSearch latency spikes requires correlating JVM GC pauses, shard skew, thread-pool rejections, slow logs, and recent changes across separate telemetry stores.
- **Unacceptable LLM blast radius:** Connecting an agent directly to production risks silencing critical paging during model outages or letting one misdiagnosis trigger simultaneous restarts across the fleet.
- **Non-idempotent remediation:** At-least-once Kafka delivery does not make external Kubernetes or OpenSearch mutations idempotent under worker restarts or API timeouts.

## Role & Ownership

- **Led architecture & built end-to-end:** Designed and implemented the three-stage platform (tiered HCAD + MWMBR SLO detection, Kafka CloudEvents correlation with transactional outbox, Orchestrator state machine, Observability MCP read governor, Policy Gate, checkpointed Runbook Executor, Ops MCP effector boundary, and SLO recovery verification).

## Architecture & Key Decisions

```mermaid
flowchart LR
    Fleet["OpenSearch Fleet"] --> Det["Tiered HCAD/RCF (1m/10m)<br/>& MWMBR SLO Alerts"]
    Det --> Kafka[["Kafka (signals → incidents)"]]
    Kafka --> Corr["Correlator + Outbox"] --> State[("Transactional<br/>Workflow Store")]
    State <--> Orch["Orchestrator"]
    Orch --> Agent["Investigation Agent"] --> ObsMCP(["Observability MCP<br/>(Read-Only Governor)"])
    Orch --> Policy["Policy Gate &<br/>Human Approval"]
    Policy --> Exec["Runbook Executor"] --> OpsMCP(["Ops MCP<br/>(Sole Mutation Gateway)"]) --> Fleet
    Orch --> Verify["SLO & Convergence<br/>Verification"] --> ObsMCP
```

| Decision | Chosen | Alternative Rejected | Trade-Off Accepted |
| --- | --- | --- | --- |
| Detection & paging | Independent MWMBR SLO alerts + tiered HCAD/RCF | LLM-in-the-loop alerting | Separate detector/alert pipeline to maintain, keeping paging 100% available during model outages |
| Unit of investigation | Correlated incidents via Kafka + transactional outbox | One agent per raw alert | Small correlation window delay, preventing alert storms from spawning competing agents |
| Mutation authority | Typed runbook proposals → revision-bound Policy Gate → Ops MCP | Free-form agent tool execution | Slower expansion per runbook, eliminating unauthorized or arbitrary production mutations |
| Telemetry isolation | Dedicated AIOps OpenSearch domain + bounded read governor | Querying affected production clusters directly | Extra storage footprint for mirrored Tier 1 KPIs, protecting degraded clusters from diagnostic overload |

## Implementation Highlights

- **Tiered HCAD sizing:** 1-minute buckets for ~20 critical Tier 1 clusters (access logs + mirrored CPU/memory with short ISM retention) and 10-minute buckets for Tier 2 services, filtered by grade/confidence thresholds (`>= 0.7/0.7` Tier 1, `>= 0.8/0.7` Tier 2).
- **MWMBR SLO burn-rate policy:** Evaluates dual rolling windows (`14.4×` over 1 h / 5 min for fast pages, `6×` over 6 h / 30 min for sustained pages, `1×` over 3 d / 6 h for slow-burn tickets).
- **Reconciliation & stabilization:** Checkpointed execution reuses stable operation identities, reconciles live provider state after timeouts before retrying, and closes incidents only after fresh latency/error-rate convergence across a stabilization window.

## Results & Verification

- **Staged autonomy roadmap:** Progresses per runbook from recommendation-only validation against on-call decisions, to human-approved execution, to bounded autonomous execution tracked by verified recovery rate, harmful-action rate, and operator effort.
- **Fleet safety invariants:** Per-cluster serialization, fleet-wide concurrency caps, cooldowns, and separate detector-health monitoring ensure neither silent detector failure nor runaway automation can compromise fleet availability.

## Lessons Learned

- **API `200 OK` is not recovery:** Closing an incident before observing stabilized customer SLIs hides partial remediations; naive rollback (like scaling back in during shard relocation) can be riskier than holding added capacity.
- **Model memory tracks entity cardinality, not interval:** Stretching Tier 2 intervals lowers query load, while JVM heap (`model_max_size_percent`) still scales with active service count.

## References

- [Designing Safe Agent-Based AIOps for Distributed OpenSearch Fleets](/posts/designing-safe-aiops-for-distributed-opensearch-fleets/)
