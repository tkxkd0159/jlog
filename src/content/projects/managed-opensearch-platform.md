---
title: "Managed OpenSearch Platform"
description: "Multi-tenant Managed OpenSearch control plane and Kubernetes operator delivering managed MCP enablement, least-privilege security, deterministic upgrades, snapshot safety, and Searchable Snapshots tiering."
type: professional
org: "LINE Plus"
role: "Senior Software Engineer"
impact: "Delivered 12 managed MCP tools and modeled a 54.4% reduction in monthly cold-tier infrastructure cost using Searchable Snapshots."
startDate: "2026-01"
endDate: "2026-12"
domains:
  - Search Infrastructure
  - DBaaS
  - Kubernetes Operators
stack:
  - Go
  - OpenSearch
  - Kubernetes Operators (Server-Side Apply)
  - Object Storage
  - NVMe Caching
  - Prometheus, Loki, Grafana, Tempo
  - Argo CD
outcomes:
  - "At 1:10 cache sizing, mean dashboard latency was 26–45% lower across three reported time windows than on the HDD cold tier"
  - "7 REST APIs and 12 schema-validated MCP tools reconciled end-to-end across API and Kubernetes operator"
  - "Pre-deletion snapshot checks, live-node upgrade verification and coalesced diagnostic requests"
tags:
  - opensearch
  - kubernetes
  - distributed-systems
  - storage
  - search-infrastructure
  - security
featured: false
draft: false
---

## Overview & TL;DR

I built Go services, Kubernetes operators and workers for a multi-tenant OpenSearch platform. My work covered managed Model Context Protocol (MCP) tools, scoped access, rolling upgrades, snapshot recovery and an evaluation of object-backed cold storage.

## Problem Statement & Constraints

- **Managed AI/MCP gap:** Tenants had no self-service way to enable MCP on OpenSearch clusters, validate tool input schemas, enforce network rules consistently, or diagnose partial tool registration failures.
- **Privilege & lifecycle hazards:** Legacy control-plane paths could silently fall back to a shared `superadmin` certificate and relied on cluster-wide Kubernetes `Secret` informers; rolling upgrades could mark complete prematurely on stale status, and unverified snapshot restores risked deleting source indices or crashing shared workers on panic.
- **Cold-tier cost & saturation failures:** HDD-backed Cold nodes stored 6 physical copies (`2 OpenSearch × 3 block storage`) and dropped out of cluster membership when write throughput saturated.

## Role & Ownership

- **Designed and developed:** Multi-tenant MCP REST APIs and operator reconciliation, least-privilege credential and Secret-access refactoring, rolling-upgrade live-node convergence gates, isolated snapshot-restore workers with DLQ handling, `singleflight` diagnostic endpoints, Searchable Snapshots evaluation/architecture, and upstream OpenSearch bug fixes.

## Architecture & Key Decisions

```mermaid
flowchart LR
    Tenant["Tenant / Console"] -->|"REST (7 MCP & Lifecycle APIs)"| API["Go Control-Plane API<br/>Schema Validation · singleflight Cache"]
    API -->|"CRDs (Server-Side Apply)"| Op["OpenSearch K8s Operator<br/>Scoped Named Secret Reads"]
    Op -->|"Live-Node Convergence Gates"| Hot["OpenSearch Hot Tier<br/>(NVMe SSD)"]
    Op -->|"Snapshot node role and cache sizing"| SS["Searchable Snapshot Tier<br/>(1:10 scenario)"]
    Workers["Isolated Restore Workers<br/>(Per-Cluster Retry / DLQ)"] -->|"Pre-Delete Snapshot Verify"| Obj[("Object Storage<br/>3-Copy Repository")]
    Hot -->|"Snapshot"| Obj -->|"Mount Index"| SS
```

| Decision | Chosen | Alternative Rejected | Trade-Off Accepted |
| --- | --- | --- | --- |
| Cold-tier design | Evaluate a 1:10 cache-to-mounted-data ratio | HDD cold tier or a smaller 1:20 cache | Requires snapshot orchestration and a pilot to validate remote-read costs and wide-window latency |
| K8s Secret access | Direct named `Secret` reads inside operator + dedicated credentials | Cluster-wide `controller-runtime` Secret informers + `superadmin` fallback | Per-reconcile targeted API reads, eliminating cluster-wide Secret RBAC blast radius |
| Upgrade completion | Live-node target-version checks + archived-settings & rebalance read-back | Trusting intermediate CR status fields | Stricter reconciliation checks before clearing upgrade markers, eliminating premature-complete races |
| Diagnostic polling | TTL cache + Go `singleflight` request coalescing (with operator bypass) | Direct unthrottled fan-out to cluster APIs | Seconds-level cached staleness by default, preventing diagnostic polling from overloading degraded clusters |

## Implementation Highlights

- **End-to-end Managed MCP Platform:** Implemented 7 REST APIs and a 12-tool catalog with strict JSON schema validation, consistent API/operator network access enforcement, decoupled baseline tool roles vs. tenant data grants, and per-tool activation diagnostics.
- **Restore safeguards.** Workers require a usable snapshot before deleting a source index and isolate per-cluster failures through retries and a dead-letter queue. A recovery drill should compare restored documents with the write cutoff and account separately for later writes.
- **Upstream OpenSearch contribution:** Fixed `SettingsUpdater` validation ([OpenSearch #23240](https://github.com/opensearch-project/OpenSearch/pull/23240)) so legacy `archived.*` settings left after upgrades no longer block `PUT /_cluster/settings` updates.

## Results & Verification

- **Measured latency and modeled cost.** With about 10 TB restored from a 30 TB test dataset, the 1:10 dashboard averages were 26–45% lower across the one-day, two-day and one-week comparisons. The separate 1,807 TB capacity model projected a monthly cost of 0.456× the cold baseline.
- **Observability & regression coverage:** Instrumented service-name labels across 6 Prometheus metric families and added retry/conflict regression suites across upgrade and restore state machines.

## Lessons Learned

- **Test the expensive query shapes.** At 1:20 the one-week, two-keyword query took 18.70 s versus 4.81 s on HDD. The model saved another 7.6 percentage points of baseline cost relative to 1:10.
- **Never fail open to superuser credentials:** Removing silent `superadmin` fallbacks surfaced misconfigured bindings immediately in testing instead of masking privilege escalations in production.

## References

- [Evaluating OpenSearch Searchable Snapshots for Cold Audit Logs](/posts/migrating-cold-nodes-to-opensearch-searchable-snapshots/)
- [Kubernetes Operator Anti-Patterns in Production DBaaS](/posts/kubernetes-operator-anti-patterns-in-production/)
- [Open Source Contributions](/contributions/#open-source)
