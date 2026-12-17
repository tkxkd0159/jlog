---
title: "Managed Redis Platform"
description: "Multi-tenant Managed Redis DBaaS delivering Sentinel HA and Redis Cluster on cloud VMs with online slot-draining resharding, rolling OS/memory upgrades, encrypted topology recovery, and mTLS/KEK rotation."
type: professional
org: "LINE Plus"
role: "Senior Software Engineer"
impact: "Built Kubernetes operators, service APIs, and VM agents for Sentinel HA and Redis Cluster on cloud VMs—automating online slot-draining resharding, zero-disruption rolling resizes, encrypted topology restores, and live mTLS/KEK rotation."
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
  - Echo
  - OpenStack VMs
  - mTLS
  - S3 Object Storage
  - Prometheus
outcomes:
  - "Automated online Redis Cluster horizontal scaling via zero-weight slot draining and AZ-aware placement"
  - "Replica-first rolling OS upgrades and vertical memory resizing gated on physical VM readiness"
  - "End-to-end mTLS across all component paths with zero-downtime certificate and envelope-KEK rotation"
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

Built and operated Go Kubernetes operators, Echo control-plane APIs, and Linux/systemd VM agents delivering **Sentinel-based HA Redis** and **Redis Cluster** on cloud VMs. The platform automates self-service provisioning, replication-aware failover, online Cluster resharding, rolling OS upgrades and vertical resizing, encrypted backup/topology restoration, and zero-downtime mTLS and credential-wrapping key rotation.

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
| Cluster scale-in safety | Assign departing masters zero weight, drain all hash slots, verify 0 owned slots before deletion | Immediate node removal with reactive failover | Longer scale-in completion window, guaranteeing zero slot-coverage gaps |
| Vertical resize sequence | Replace replicas first → promote converged replica → replace old primary → raise `maxmemory` last | Apply target `maxmemory` upfront in config | Multi-phase reconciliation, eliminating physical RAM overcommit on pre-resize VMs |
| Backup source & verification | Replica-sourced encrypted RDB snapshots + isolated Cluster topology/key/TTL recovery drills | Primary snapshots or unverified file uploads | Extra isolated drill automation, keeping backup I/O off primaries and proving end-to-end RTO |
| Service readiness contract | Track operation completion down to database-boundary readiness (VM → agent → replication → DNS → slot balance) | Marking operations done on HTTP acceptance or VM boot | Richer asynchronous operation state machine, cutting stalled-stage diagnosis time |

## Implementation Highlights

- **Replication-aware failover & maintenance:** Coordinates replica catch-up verification, controlled primary promotion, old-primary demotion, and Sentinel/Cluster quorum convergence across planned hypervisor maintenance and unplanned node replacements.
- **Zero-downtime mTLS and KEK rotation:** Secures every control-plane, VM-agent, storage, and Redis path with mTLS and workload identity authorization, using overlapping trust windows and versioned envelope-encryption key rewrapping so rotations cause zero handshake drops.
- **Automated delivery & verification:** Validated through Go/Testify unit suites, Ginkgo/Gomega end-to-end cluster tests, static analysis, and automated security scanning.

## Results & Verification

- **Online lifecycle safety:** Sustained client traffic across online shard additions/removals, OS image upgrades, vertical instance resizes, and live certificate/KEK rotations without manual CR edits.
- **Diagnosable self-service operations:** Tenants provision and scale clusters via typed APIs with quota/lifetime workflows while operators pinpoint exact blocking stages (VM, network, replication, DNS, or slot rebalance) from operation traces.

## Lessons Learned

- **Capacity added and redistribution completed are two different milestones:** Surfacing rebalance progress separately from VM readiness prevents tenants from assuming hot shards are relieved the instant new nodes boot.
- **Never couple asynchronous replication history to impossible RPO promises:** Framing zero-incident operational durability alongside honest asynchronous-replication boundaries keeps tenant SLAs technically sound.

## References

- [Kubernetes Operator Anti-Patterns in Production DBaaS](/posts/kubernetes-operator-anti-patterns-in-production/)
