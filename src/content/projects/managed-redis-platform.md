---
title: "Managed Redis Platform"
description: "Multi-tenant Managed Redis DBaaS delivering Sentinel HA and Redis Cluster on cloud VMs with online slot-draining resharding, rolling OS/memory upgrades, encrypted topology recovery, and mTLS/KEK rotation."
type: professional
org: "LINE Plus"
role: "Senior Software Engineer"
impact: "Automated shard draining, replica-first resizes and encrypted topology restores for Redis Cluster and Sentinel deployments on cloud VMs."
startDate: "2025-01"
endDate: "2025-12"
domains:
  - DBaaS
  - Distributed Caching
  - Kubernetes Operators
stack:
  - Go
  - Redis Cluster & Sentinel
  - Kubernetes Operators
  - OpenStack
  - Object Storage
  - Prometheus, Loki, Grafana, Tempo
  - Argo CD
outcomes:
  - "Automated online Redis Cluster horizontal scaling via zero-weight slot draining and AZ-aware placement"
  - "Replica-first rolling OS upgrades and vertical memory resizing gated on physical VM readiness"
  - "Certificate rotation through overlapping trust windows and versioned key rewrapping"
tags:
  - redis
  - kubernetes
  - distributed-systems
  - storage
  - reliability
  - security
featured: false
draft: false
---

## Overview & TL;DR

I built Go operators, service APIs and host agents for Sentinel-based Redis and Redis Cluster. The platform coordinates online resharding, replica promotion, OS upgrades, instance resizing, backup restoration and key rotation.

## Problem Statement & Constraints

- **Stateful Cluster elasticity:** Scaling a live Redis Cluster horizontally requires rebalancing 16,384 hash slots without orphaned keys, slot gaps, AZ concentration, or deleting a departing shard while it still owns slots.
- **Vertical resize ordering hazards:** Raising Redis `maxmemory` *before* replacing a smaller VM risks immediate host OOM, while replacing primaries before replicas causes unnecessary failover churn.
- **Backup vs. usable cluster recovery:** Uploading RDB files alone does not prove recoverability; restoring a multi-shard Redis Cluster requires reconstructing master membership, exact slot ownership, replica attachment, and TTL integrity.

## Role & Ownership

- **Designed and developed:** Kubernetes CRD reconcilers (`controller-runtime`, `client-go`, `go-redis`), Echo provisioning/quota/approval APIs with operation-stage tracking, online slot-rebalancing workflows, rolling upgrade/resize state machines, encrypted replica-backup and Cluster-reconstruction pipelines, and mTLS/KEK rotation automation.

## Architecture & Key Decisions

```mermaid
flowchart LR
    Tenant["Tenant / Console"] -->|"Typed REST API"| API["Echo Service API<br/>Quotas · Async Op Tracking"]
    API --> K8s["Kubernetes CRDs"]
    K8s <--> Op["Redis Operator (Go)<br/>Sentinel & Cluster Reconciler"]
    Op -->|"VM / Volume / DNS CRs"| Infra["OpenStack Infra Control Plane"]
    Op -->|"mTLS Control"| Agents["VM Agents (systemd)<br/>Local Config · RDB Load · Exporters"]
    Op -->|"mTLS (go-redis)"| Redis["Redis Sentinel / Cluster<br/>Multi-AZ Primaries & Replicas"]
    Agents -->|"Encrypted RDB Artifacts"| S3[("S3 Backup Storage")]
```

| Decision | Chosen | Alternative Rejected | Trade-Off Accepted |
| --- | --- | --- | --- |
| Cluster scale-in | Give the departing primary zero target weight in the rebalancer, drain it and verify slot ownership | Remove it immediately | Clients may see redirects and transient errors during migration |
| Memory expansion | Resize replicas, promote a caught-up replica, resize the old primary, then raise `maxmemory` | Raise the limit on the original VMs | More stages and a failover interval |
| Backup verification | Restore encrypted replica snapshots into an isolated cluster and check topology, keys and expirations | Check file uploads alone | A drill needs its own capacity and timing budget |
| Service readiness contract | Track operation completion down to database-boundary readiness (VM → agent → replication → DNS → slot balance) | Marking operations done on HTTP acceptance or VM boot | Richer asynchronous operation state machine, cutting stalled-stage diagnosis time |

## Implementation Highlights

- **Replication-aware failover & maintenance:** Coordinates replica catch-up verification, controlled primary promotion, old-primary demotion, and Sentinel/Cluster quorum convergence across planned hypervisor maintenance and unplanned node replacements.
- **Certificate and key rotation.** Overlap trust windows and rewrap data keys under versioned wrapping keys. Check both new connections and established clients as the old trust material expires.
- **Automated delivery & verification:** Validated through Go/Testify unit suites, Ginkgo/Gomega end-to-end cluster tests, static analysis, and automated security scanning.

### Checks before removing capacity

- A zero target weight only tells the rebalancer where to move slots. Before deletion, check that primaries agree on all 16,384 assignments, no slots are migrating or importing, and the departing node owns none. [Redis Cluster](https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/) clients can encounter `ASK`, `MOVED` and `TRYAGAIN` during a move.
- For a downsize, verify the live dataset, fragmentation, replication buffers and persistence overhead fit on the smaller instance. Set a safe limit before moving the workload and defer the change if that requires unintended eviction.
- For a restore, compare per-shard capture positions with the slot map and account for migrations during capture. [Redis stores absolute expiry times](https://redis.io/docs/latest/commands/expire/). A key expiring at 12:05 should be absent when restoration finishes at 12:10. Measure elapsed time through client readiness against the recovery objective.

## Results & Verification

- **Lifecycle operations.** Clients continued sending traffic during shard changes, upgrades, resizes and rotations without manual CR edits. This observation does not quantify request failures, retries or the longest promotion pause.
- **Diagnosable self-service operations:** Tenants provision and scale clusters via typed APIs with quota/lifetime workflows while operators pinpoint exact blocking stages (VM, network, replication, DNS, or slot rebalance) from operation traces.

## Lessons Learned

- **Capacity added and redistribution completed are two different milestones:** Surfacing rebalance progress separately from VM readiness prevents tenants from assuming hot shards are relieved the instant new nodes boot.
- **Separate recovery time from data loss.** Track replica lag at capture independently of the time it takes to rebuild topology and restore traffic.

## References

- [Kubernetes Operator Anti-Patterns in Production DBaaS](/posts/kubernetes-operator-anti-patterns-in-production/)
