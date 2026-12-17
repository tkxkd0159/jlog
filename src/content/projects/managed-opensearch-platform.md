---
title: "Managed OpenSearch Platform"
description: "Multi-tenant Managed OpenSearch control plane and Kubernetes operator delivering managed MCP enablement, least-privilege security, deterministic upgrades, snapshot safety, and Searchable Snapshots tiering."
type: professional
org: "LINE Plus"
role: "Senior Software Engineer"
impact: "Built Go control-plane services and Kubernetes operators for multi-tenant OpenSearch, delivering a 12-tool managed MCP platform and cutting cold-storage cost by 54.4% with 25–45% faster queries via Searchable Snapshots."
startDate: "2026-01"
endDate: "2026-12"
domains:
  - Search Infrastructure
  - DBaaS
  - Kubernetes Operators
stack:
  - Go
  - OpenSearch
  - Kubernetes Operators
  - Server-Side Apply
  - S3 Object Storage
  - NVMe Caching
  - Prometheus
outcomes:
  - "54.4% lower monthly cold-tier infrastructure cost and 25–45% faster query latency at 1:10 NVMe cache ratio"
  - "7 REST APIs and 12 schema-validated MCP tools reconciled end-to-end across API and Kubernetes operator"
  - "Zero-loss snapshot restores, live-node rolling-upgrade convergence gates, and singleflight diagnostic protection"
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

Built and operated Go control-plane services, Kubernetes operators, and background workers for a multi-tenant **Managed OpenSearch Platform**. Work spanned self-service Model Context Protocol (MCP) enablement, zero-trust RBAC hardening, stateful rolling-upgrade and snapshot-restore safety, `singleflight`-protected diagnostics, and replacing 6-copy HDD Cold nodes with object-backed **Searchable Snapshots**.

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
    Op -->|"Topology & Search Role"| SS["Searchable Snapshot Tier<br/>(1:10 NVMe Cache)"]
    Workers["Isolated Restore Workers<br/>(Per-Cluster Retry / DLQ)"] -->|"Pre-Delete Snapshot Verify"| Obj[("Object Storage<br/>3-Copy Repository")]
    Hot -->|"Snapshot"| Obj -->|"Mount Index"| SS
```

| Decision | Chosen | Alternative Rejected | Trade-Off Accepted |
| --- | --- | --- | --- |
| Cold-tier replacement | Searchable Snapshots with `1:10` NVMe cache ratio on object storage (3 copies) | HDD-backed Cold nodes (6 copies) or `1:20` aggressive cache ratio | Explicit snapshot-and-mount orchestration step, cutting monthly cost by 54.4% while avoiding `1:20` cache thrashing |
| K8s Secret access | Direct named `Secret` reads inside operator + dedicated credentials | Cluster-wide `controller-runtime` Secret informers + `superadmin` fallback | Per-reconcile targeted API reads, eliminating cluster-wide Secret RBAC blast radius |
| Upgrade completion | Live-node target-version checks + archived-settings & rebalance read-back | Trusting intermediate CR status fields | Stricter reconciliation checks before clearing upgrade markers, eliminating premature-complete races |
| Diagnostic polling | TTL cache + Go `singleflight` request coalescing (with operator bypass) | Direct unthrottled fan-out to cluster APIs | Seconds-level cached staleness by default, preventing diagnostic polling from overloading degraded clusters |

## Implementation Highlights

- **End-to-end Managed MCP Platform:** Implemented 7 REST APIs and a 12-tool catalog with strict JSON schema validation, consistent API/operator network access enforcement, decoupled baseline tool roles vs. tenant data grants, and per-tool activation diagnostics.
- **Zero-loss snapshot restores & fault containment:** Enforced pre-deletion checks requiring a confirmed usable snapshot before removing source indices, and isolated worker panics per cluster into retry/dead-letter queues (DLQ).
- **Upstream OpenSearch contribution:** Fixed `SettingsUpdater` validation ([OpenSearch #23240](https://github.com/opensearch-project/OpenSearch/pull/23240)) so legacy `archived.*` settings left after upgrades no longer block `PUT /_cluster/settings` updates.

## Results & Verification

- **Petabyte-scale storage benchmark (~1B records/day, 30 TB test set, ~1.8 PB fleet model):** The `1:10` NVMe cache ratio reduced monthly infrastructure cost by **54.4%** while beating HDD Cold-tier query latency by **25–45%** and gracefully throttling instead of dropping nodes at max write throughput.
- **Observability & regression coverage:** Instrumented service-name labels across 6 Prometheus metric families and added retry/conflict regression suites across upgrade and restore state machines.

## Lessons Learned

- **Watch the working-set cliff on cached object storage:** Moving from `1:10` to `1:20` saved only an extra 7.6 percentage points of cost while triggering 4× multi-keyword latency spikes due to local NVMe cache thrashing.
- **Never fail open to superuser credentials:** Removing silent `superadmin` fallbacks surfaced misconfigured bindings immediately in testing instead of masking privilege escalations in production.

## References

- [Replacing Cold Storage Nodes with OpenSearch Searchable Snapshots](/posts/migrating-cold-nodes-to-opensearch-searchable-snapshots/)
- [Kubernetes Operator Anti-Patterns in Production DBaaS](/posts/kubernetes-operator-anti-patterns-in-production/)
- [Open Source Contributions](/contributions/#open-source)
