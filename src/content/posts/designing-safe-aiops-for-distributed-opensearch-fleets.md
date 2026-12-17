---
title: "Designing Safe Agent-Based AIOps for Distributed OpenSearch Fleets"
description: "Separating probabilistic LLM diagnosis from deterministic production execution with tiered HCAD anomaly detection, multi-window SLO burn-rate alerts, MCP query governors, and revision-bound policy gates."
pubDatetime: 2026-12-12T00:00:00Z
updatedDatetime: 2026-12-17T00:00:00Z
type: system-design
tags:
  - aiops
  - opensearch
  - distributed-systems
  - observability
  - sre
featured: true
draft: false
---

Operating a large fleet of OpenSearch clusters generates repetitive triage work: a latency spike arrives, and an on-call engineer spends twenty minutes correlating GC pauses, shard skew, thread-pool rejections, slow logs, and recent config changes before deciding whether to scale out or isolate a hot workload.

LLM-based investigation agents can compress that triage time, but connecting an agent directly to production clusters introduces two severe failure modes: **model outages silencing paging**, and **hallucinated or miscalibrated diagnoses turning into fleet-wide destructive mutations**. I designed and built this AIOps platform end-to-end—from telemetry ingestion, tiered anomaly detection, and SLO burn-rate alerting through Kafka incident correlation, bounded read-only investigation, revision-bound policy approval, checkpointed execution, and post-change recovery verification—around one non-negotiable principle: strictly separating **probabilistic diagnosis** from **deterministic authority to mutate production**.

## End-to-end architecture

The design separates detection, correlation and remediation. Paging has a direct path from the rules engine. All three stages can still be affected by a shared telemetry failure.

```mermaid
flowchart TB
    subgraph Fleet["OpenSearch Fleet"]
        C1["Cluster 1"]
        C2["Cluster 2"]
        CN["Cluster N"]
    end

    subgraph Signals["1. Deterministic & Statistical Detection"]
        Metrics["Central Metric Store"]
        Alerts["Rules & SLO Burn-Rate Alerts"]
        AIOpsOS[("Dedicated AIOps OpenSearch<br/>Logs, AD results & incident views")]
        AD["Tiered RCF / HCAD Detectors<br/>1 min Tier 1 · 10 min Tier 2"]
        OSAlert["OpenSearch Alerting<br/>Grade, confidence & freshness filter"]
    end

    subgraph Events["2. Event Intake & Correlation"]
        Intake["Event Intake API<br/>(Webhook → CloudEvents)"]
        SignalTopic[["Kafka: signals"]]
        Corr["Incident Correlator<br/>(Dedup / Group / Enrich)"]
        IncidentTopic[["Kafka: incidents"]]
    end

    subgraph Control["3. Durable Investigation & Execution"]
        State[("Transactional Workflow Store<br/>Incidents, plans, approvals,<br/>checkpoints, leases & outbox")]
        Orch["Orchestrator<br/>State machine & budgets"]
        AI["Investigation Agent<br/>(OpenSearch / Lucene / JVM)"]
        ObsMCP(["Observability MCP<br/>Read-only query governor"])
        Policy["Policy Gate<br/>Allow / Approve / Deny"]
        Human["On-Call Approval & Escalation"]
        Exec["Runbook Executor<br/>Checkpoints & reconciliation"]
        OpsMCP(["Ops MCP<br/>Sole production mutation gateway"])
        Verify["Post-Change Verification<br/>SLO & convergence checks"]
    end

    C1 & C2 & CN --> Metrics
    C1 & C2 & CN --> AIOpsOS
    Metrics --> Alerts --> Intake
    Alerts -->|"Fast or sustained burn"| Page["PagerDuty"]
    Alerts -->|"Slow burn"| Ticket["Jira ticket"]
    AIOpsOS --> AD --> AIOpsOS --> OSAlert
    OSAlert -->|"Tier 1"| Intake
    OSAlert -->|"Anomaly notification"| Channel["On-call channel or digest"]
    Intake --> SignalTopic --> Corr
    Corr -->|incident + outbox| State
    State -->|outbox publisher| IncidentTopic --> Orch
    Orch <--> State
    State -.->|async projection| AIOpsOS

    Orch -->|bounded budget| AI
    AI --> ObsMCP
    ObsMCP --> Metrics
    ObsMCP --> AIOpsOS
    AI -->|typed runbook proposal| Orch
    Orch --> Policy
    Policy <--> Human
    Policy -->|revision-bound decision| Orch
    Orch --> Exec
    Exec <--> State
    Exec --> OpsMCP -->|bounded mutations| Fleet
    Exec --> Orch
    Orch --> Verify --> ObsMCP
    Verify -->|close, compensate, or escalate| Orch
```

## Four non-negotiable architectural decisions

### 1. Keep detection and paging independent of the LLM

Rules and SLO burn-rate alerts decide paging urgency. Tier 1 anomalies notify the on-call channel and enter investigation. They do not themselves trigger the SLO page. An inference outage can delay diagnosis. A workflow-store outage can block correlation, approvals and execution. The direct paging path needs neither service, but it still depends on fresh metrics, rule evaluation and notification delivery.

### 2. Investigate correlated incidents, not raw alerts

During a JVM GC storm, one degraded OpenSearch cluster can simultaneously emit a p99 latency alert, heap-pressure warnings, and search thread-pool rejections. Kafka decouples signal ingestion from investigation so the **Incident Correlator** can deduplicate CloudEvents, group related signals by resource, symptom, and time window, and enrich them with topology and recent deployments.

The correlator persists the incident update and an outbox event in a single transaction. The **Orchestrator** owns the incident lifecycle and concurrency budget, preventing an alert storm from launching competing agents against the same cluster.

### 3. Separate probabilistic diagnosis from deterministic execution

The investigation agent only has access to **Observability MCP**—a read-only query gateway. Its job is to compare competing hypotheses against metrics, slow logs, anomaly results, and config snapshots, then output a **typed runbook proposal** backed by evidence (for example, distinguishing balanced traffic growth that justifies scale-out from a single hot shard or pathological query that does not).

The agent cannot execute shell commands, call Kubernetes APIs, or approve its own plan:

- **Policy Gate** evaluates the typed proposal against action allowlists/denylists, environment rules, blast-radius limits, and concurrency budgets, returning `allow`, `require_approval`, or `deny`.
- **Approval is bound to an exact plan revision and expiry.** If targets shift or live preconditions change before execution, the plan must be re-evaluated.
- **Ops MCP** is the sole production mutation gateway, wrapping reviewed effectors (restart, scale, settings update via Kubernetes CRs) with per-effector authorization, audit logging, and rate limits.

### 4. Protect the fleet from the automation itself

A buggy diagnostic loop or mistaken remediation can do more damage than the original incident:

- **Dedicated AIOps OpenSearch domain:** Investigation logs, slow logs, and anomaly-detection results live outside the production clusters being diagnosed.
- **Read governor.** Observability MCP bounds query time ranges, index scope, result size and concurrency to limit diagnostic load.
- **Mutation blast-radius controls:** Execution enforces per-cluster serialization, fleet-wide concurrency budgets, and cooldown timers so a single systemic misdiagnosis cannot trigger simultaneous restarts across the fleet.

## Dual-path detection design

### Tiered OpenSearch High-Cardinality Anomaly Detection (HCAD)

We use Random Cut Forest (RCF) models via OpenSearch HCAD to detect changes before an SLO breach. Two knobs matter. The entity key determines which streams get separate models. The interval determines how often the detector queries and scores them. Moving from clusters to services changes cardinality, while moving from one minute to ten reduces query frequency at the cost of later detection.

| Detector | Scope & Source | Entity Key | Features per Bucket | Interval / Delay |
| --- | --- | --- | --- | --- |
| `ad-tier1-access-logs` | ~20 critical clusters (`access-logs-*`) | `cluster_id` | `avg(latency_ms)`, `value_count(timestamp)` | 1 min / 1 min |
| `ad-tier2-access-logs` | Remaining services (`access-logs-*`) | `service_id` | `avg(latency_ms)`, `value_count(timestamp)` | 10 min / 2 min |
| `ad-tier1-infra-metrics` | ~20 critical clusters (`metrics-tier1-*`) | `cluster_id` | `avg(cpu_usage_pct)`, `avg(memory_usage_pct)` | 1 min / 1 min |

Mirroring only CPU and memory utilization for Tier 1 clusters keeps duplicate ingestion and ISM retention (7–14 days) tightly bounded, while the central metric store retains full-resolution telemetry for deep investigation.

```json title="ad-tier1-access-logs.json" {5-8,12-19}
{
  "name": "ad-tier1-access-logs",
  "time_field": "timestamp",
  "indices": ["access-logs-*"],
  "category_field": ["cluster_id"],
  "filter_query": { "term": { "service_tier": "tier1" } },
  "detection_interval": { "period": { "interval": 1, "unit": "Minutes" } },
  "window_delay": { "period": { "interval": 1, "unit": "Minutes" } },
  "feature_attributes": [
    {
      "feature_name": "avg_latency_ms",
      "feature_enabled": true,
      "aggregation_query": { "avg_latency_ms": { "avg": { "field": "latency_ms" } } }
    },
    {
      "feature_name": "access_log_volume",
      "feature_enabled": true,
      "aggregation_query": { "access_log_volume": { "value_count": { "field": "timestamp" } } }
    }
  ],
  "result_index": "opensearch-ad-plugin-result-aiops"
}
```

OpenSearch Alerting filters fresh results by **anomaly grade** (how unusual the observation is) and **confidence** (model support):

| Tier | Trigger Condition | Routing |
| --- | --- | --- |
| Tier 1 logs & infra | `anomaly_grade >= 0.7` AND `confidence >= 0.7` | On-call channel notification and AIOps intake |
| Tier 2 logs | `anomaly_grade >= 0.8` AND `confidence >= 0.7` | Standard monitoring channel / digest |

Three operational caveats matter in production:

1. **Validate on 7+ days of history first** (covering peak, off-peak, and weekend patterns) and calibrate `window_delay` against measured event-to-searchable pipeline lag.
2. **Monitor detector health independently.** Missing or low-confidence results do *not* prove cluster health; track stale results and initialization gaps separately.
3. **Watch JVM model heap.** Check `plugins.anomaly_detection.model_max_size_percent` (default `0.1` of JVM heap) when onboarding higher-cardinality Tier 2 entities—longer intervals reduce query load, not model memory.

### Multi-window, multi-burn-rate (MWMBR) SLO alerting

While HCAD surfaces unusual behavior (such as an off-peak traffic surge before errors occur), customer-impact paging is driven by request-based SLO burn rates. For an SLO target $S$ over a period $P$ (e.g., 30 days = 720 h):

$$
\text{Burn rate}(w) = \frac{\text{Bad events in } w \,/\, \text{Eligible events in } w}{1 - S}
$$

The [multi-window burn-rate method](https://sre.google/workbook/alerting-on-slos/) translates a target budget fraction $f$ into a threshold using the long window’s duration. For request-based SLIs this conversion assumes roughly uniform traffic.

$$
\text{Threshold} = f \times \frac{P}{W_{\text{long}}}
$$

Within each rule, require the long window **and** the short window to cross the same threshold. The short window checks whether the problem is still active. Either paging rule can trigger independently.

| Response | Burn-rate threshold | Long window | Short window | Budget at threshold with uniform traffic |
| --- | ---: | ---: | ---: | ---: |
| **Fast page** (PagerDuty) | 14.4× | 1 h | 5 min | 2% |
| **Sustained page** (PagerDuty) | 6× | 6 h | 30 min | 5% |
| **Slow-burn ticket** (Jira) | 1× | 3 days | 6 h | 10% |

For a 99.9% SLO, a 14.4× burn means a 1.44% error rate. The fast-page rule checks this over both an hour and five minutes.

The exact fraction of a full period’s request budget consumed in a window is its burn rate times its share of eligible requests. If that hour carries 1% of the month’s requests, a 14.4× burn consumes **14.4%** of the budget. The table’s 2% assumes the hour carries 1/720 of the requests. During an open month the final request count is still unknown.

With no eligible requests, the rate is undefined. Treat missing telemetry separately from idle traffic. At very low volume, one failure can cross both thresholds. Evaluate an event-count floor or synthetic availability check against the service’s tolerance for missed failures.

## Durable execution and verified recovery

Kafka's at-least-once delivery does not make external production mutations idempotent. Two execution invariants keep remediation safe under crashes, retries, and ambiguous API timeouts:

1. **Transactional workflow authority with state reconciliation.** Incident state, plan approvals, step checkpoints, and cluster leases live in a transactional workflow store (with asynchronous projections into AIOps OpenSearch for searchability). Every mutation reuses a stable operation identity; after an API timeout, the **Runbook Executor** reconciles live provider state before deciding whether retrying is safe.
2. **Close only after verified stabilization.** HTTP `200 OK` from an effector or a green cluster-health response is not recovery. The **Verification** step polls fresh latency, error-rate, and resource-convergence telemetry through Observability MCP across a stabilization window before closing the incident. If verification fails, the orchestrator executes a reviewed compensation action or escalates—recognizing that naive rollback (such as scaling back in mid-shard relocation) can be more dangerous than holding added capacity.

### Example runbook for an uncertain scale-out

Consider an illustrative approval to change a cluster from six data nodes to seven. These values explain the checks, without prescribing fleet-wide defaults.

1. Bind the plan to the resource UID, observed version, current count, exact target and expiry. If another update changes the resource before execution, stop and obtain a new decision.
2. At the mutation gateway, reject stale lease epochs and apply a conditional update against the expected resource version. Store the operation ID with the desired count in the same write. The target is **seven**, even on a retry. An unguarded increment could reach eight.
3. If the response is lost, read the resource. A matching operation ID and target move the executor to verification. A different owner or version requires reconciliation. Retry only if the original preconditions still hold and the conditional write prevents a late first attempt from applying twice.
4. For this example, require five consecutive one-minute windows below the runbook’s latency and error limits, with the newest sample no more than two minutes old, seven ready nodes and shard relocation complete. Missing data pauses verification. If the verification deadline expires, escalate before considering scale-in.

## Staged rollout discipline

These are graduation criteria for individual runbooks. A policy supporting autonomous actions does not establish which actions have reached that stage.

1. **Recommendation-only mode:** Collect evidence, propose typed runbooks, and compare proposals against human on-call decisions.
2. **Human-approved execution:** Execute reviewed runbooks through Ops MCP only after explicit revision-bound approval.
3. **Bounded autonomous execution:** Graduate narrow, low-blast-radius runbooks after tracking verified recovery rate, harmful-action rate, and operator effort reduction.
