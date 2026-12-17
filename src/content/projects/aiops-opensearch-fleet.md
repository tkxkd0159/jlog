---
title: "AIOps for DBaaS"
description: "End-to-end agent-based investigation and remediation platform separating probabilistic LLM diagnosis from deterministic production execution across managed OpenSearch clusters."
type: professional
org: "LINE Plus"
role: "Lead Software Engineer"
impact: "Kept SLO paging independent of model availability and routed proposed changes through revision-bound approval and verification."
startDate: "2026-01"
endDate: null
domains:
  - AIOps
  - Distributed Systems
  - SRE Automation
stack:
  - OpenSearch
  - Kafka
  - CloudEvent
  - MCP
  - Kubernetes
  - Transactional Workflow Store
  - Prometheus, Loki, Grafana, Tempo
  - Argo CD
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
    Det -->|"SLO pages"| Page["PagerDuty"]
    Det --> Signals[["Kafka signals"]]
    Signals --> Corr["Correlator"] --> State[("Workflow store and outbox")]
    State --> Publisher["Outbox publisher"] --> Incidents[["Kafka incidents"]] --> Orch["Orchestrator"]
    State <--> Orch
    Orch --> Agent["Investigation Agent"] --> ObsMCP(["Observability MCP<br/>(Read-Only Governor)"])
    Orch --> Policy["Policy Gate &<br/>Human Approval"]
    Policy --> Exec["Runbook Executor"] --> OpsMCP(["Ops MCP<br/>(Sole Mutation Gateway)"]) --> Fleet
    Orch --> Verify["SLO & Convergence<br/>Verification"] --> ObsMCP
```

| Decision | Chosen | Alternative Rejected | Trade-Off Accepted |
| --- | --- | --- | --- |
| Detection and paging | Direct SLO pages and separate anomaly notifications | Require model inference for paging | The paging path makes no model calls and still depends on telemetry and delivery |
| Unit of investigation | Correlated incidents via Kafka + transactional outbox | One agent per raw alert | Small correlation window delay, preventing alert storms from spawning competing agents |
| Mutation authority | Typed proposals, revision-bound decisions and Ops MCP | Free-form agent execution | Each runbook needs its own reviewed preconditions and recovery path |
| Telemetry isolation | Dedicated AIOps OpenSearch domain + bounded read governor | Querying affected production clusters directly | Extra storage footprint for mirrored Tier 1 KPIs, protecting degraded clusters from diagnostic overload |

## Implementation Highlights

- **Tiered HCAD sizing:** 1-minute buckets for ~20 critical Tier 1 clusters (access logs + mirrored CPU/memory with short ISM retention) and 10-minute buckets for Tier 2 services, filtered by grade/confidence thresholds (`>= 0.7/0.7` Tier 1, `>= 0.8/0.7` Tier 2).
- **MWMBR SLO burn-rate policy:** Evaluates dual rolling windows (`14.4×` over 1 h / 5 min for fast pages, `6×` over 6 h / 30 min for sustained pages, `1×` over 3 d / 6 h for slow-burn tickets).
- **Reconciliation & stabilization:** Checkpointed execution reuses stable operation identities, reconciles live provider state after timeouts before retrying, and closes incidents only after fresh latency/error-rate convergence across a stabilization window.

## Results & Verification

- **Paging dependency.** Rules send customer-impact pages without waiting for inference or the workflow store. A useful outage drill disables each dependency separately and verifies that a qualifying burn still reaches on-call while affected workflows stop.
- **Execution acceptance test.** Simulate losing the response to an approved scale-out. The executor should recognize the same operation on the resource and verify convergence without adding another node. If the target changed, it should stop for a new policy decision.

## Lessons Learned

- **API `200 OK` is not recovery:** Closing an incident before observing stabilized customer SLIs hides partial remediations; naive rollback (like scaling back in during shard relocation) can be riskier than holding added capacity.
- **Size detectors by active entities.** A longer interval reduces query frequency. It does not by itself reduce the number of models held in memory.
- **Expand authority per runbook.** Compare recommendations with human decisions before allowing approved execution. For autonomous execution, require recovery and harmful-action counts with the number of actions reviewed. These are rollout criteria, not measured fleet outcomes.

## References

- [Designing Safe Agent-Based AIOps for Distributed OpenSearch Fleets](/posts/designing-safe-aiops-for-distributed-opensearch-fleets/)
