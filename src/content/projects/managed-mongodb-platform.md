---
title: "Managed MongoDB Platform"
description: "End-to-end architecture of a multi-tenant Managed MongoDB DBaaS on Kubernetes and cloud VMs with zero-downtime rolling upgrades, sharded-cluster PITR, mTLS/KEK rotation, and OCSP stapling."
type: professional
org: "LINE Plus"
role: "Lead Software Engineer"
impact: "Architected and built a managed MongoDB platform end-to-end with zero-downtime rolling upgrades, sharded-cluster PITR, automated mTLS/KEK rotation, and server-side OCSP stapling cutting K8s TLS bootstrap latency from ~10 s to sub-second."
startDate: "2025-05"
endDate: "2026-12"
domains:
  - DBaaS
  - Distributed Systems
  - Storage & Reliability
stack:
  - Go
  - Kubernetes Operators
  - MongoDB Go Driver v2
  - Server-Side Apply
  - OpenStack VMs
  - mTLS / x509
  - Object Storage
  - Prometheus
outcomes:
  - "Unified declarative lifecycle for replica sets, sharded clusters, analytics members, and access control"
  - "Cross-shard PITR with majority-committed oplog archiving, fenced writer epochs, and out-of-place restore"
  - "Reduced Kubernetes client TLS bootstrap latency from ~10 s to sub-second via server-side OCSP stapling"
tags:
  - mongodb
  - kubernetes
  - distributed-systems
  - storage
  - pitr
  - security
featured: true
draft: false
---

## Overview & TL;DR

A multi-tenant **Managed MongoDB DBaaS** running replica sets and sharded clusters on cloud VMs, orchestrated end-to-end by Go Kubernetes operators and VM-local systemd agents. Designed from scratch to automate topology provisioning, zero-downtime rolling upgrades, end-to-end mTLS/x509 and versioned KEK rotation, and sharded-cluster Point-in-Time Recovery (PITR).

## Problem Statement & Constraints

- **Complex multi-component state:** Sharded clusters combine stateless `mongos` routers, a Config Server Replica Set (CSRS), and multiple data-shard replica sets whose binaries, Feature Compatibility Version (FCV), and routing metadata must converge safely without breaking write majority.
- **Cross-shard recovery correctness:** Scheduled dumps alone cannot recover from application-level data corruption spanning multiple shards without risking uncommitted primary tails, shard-to-CSRS timestamp skew, or overwriting forensic evidence.
- **Private-network TLS latency:** Clients connecting from isolated Kubernetes pods experienced ~10 s initial connection latency due to blocked outbound OCSP responder queries during MongoDB Go driver handshakes.

## Role & Ownership

- **Led architecture & built end-to-end:** Designed and implemented Echo REST APIs, Kubernetes CRD schemas and Server-Side Apply ownership model, Go reconciliation controllers, VM-agent control flows, rolling-upgrade and maintenance serialization state machines, mTLS/x509/KEK security lifecycles, sharded-cluster PITR subsystem, and OCSP stapling rollout.
- **Layered integration:** Consumed the shared OpenStack infrastructure control plane for VM, volume, port-pool, and DNS lifecycle while keeping all MongoDB quorum and topology invariants inside the MongoDB operator.

## Architecture & Key Decisions

```mermaid
flowchart LR
    API["Echo Control-Plane API"] -->|"Server-Side Apply"| K8s["Kubernetes CRDs"]
    K8s <--> Op["MongoDB Operator (Go)"]
    Op -->|"Host / Volume / DNS CRs"| Infra["OpenStack Infra Control Plane"]
    Op -->|"mTLS (MongoDB Driver v2)"| Cluster["Managed MongoDB<br/>mongos · CSRS · Data Shards"]
    Op <--> Agent["VM Agents (systemd)<br/>Config · Cert Reload · Oplog Archiving"]
    Agent -->|"Conditional PUT (Encrypted)"| Obj[("Object Storage")]
    Agent -->|"Fenced writer_epoch"| Cat[("PITR Recovery Catalog")]
    Op & Agent --> KMS["PKI & Versioned KEKs"]
```

| Decision | Chosen | Alternative Rejected | Trade-Off Accepted |
| --- | --- | --- | --- |
| IaaS vs. DB boundary | Delegate VM/volume/DNS to shared infra control plane | Embed OpenStack APIs inside MongoDB operator | Cross-CR status coordination, gaining clean reuse and clear host vs. DB readiness |
| Upgrade convergence | Secondary-first hidden rollout + primary step-down + deferred FCV | Parallel upgrades or immediate FCV bump | Longer total upgrade duration in exchange for zero write-majority loss and safe rollback until convergence |
| Sharded PITR capture | Majority-committed `lastCommittedOpTime` archiving + monotonic `writer_epoch` fencing | Primary tailing without commit boundary | Slight archive freshness lag for strict elimination of rolled-back writes and split-brain corruption |
| TLS revocation in private K8s | Server-side OCSP stapling across managed fleet | Disabling client OCSP checks or opening egress | Server-side stapling lifecycle management, eliminating 10 s client stalls with zero security regression |

## Implementation Highlights

- **Declarative topology & access:** Supports voting members balanced across AZs, nonvoting analytics members, and authoritative database/user/role reconciliation guarded by Server-Side Apply field managers.
- **Four-layer PITR safety:** Combines secondary-preferred lease election (`15s` TTL / `5s` renewal), catalog `writer_epoch` fencing, conditional object creation in object storage, and contiguous chain validation across every shard and the CSRS, with out-of-place isolated cluster recovery.
- **Versioned envelope encryption:** Backup artifacts retain their KEK version metadata so rotating wrapping keys never breaks historical PITR restores.

## Results & Verification

- **Eliminated ~10 s TLS bootstrap stalls:** Server-side OCSP stapling cut initial Kubernetes pod connection latency from **~10 s to sub-second** across 3-`mongos` sharded clusters while keeping strict certificate revocation checks active.
- **Multi-layer test coverage:** Verified across Go/Testify unit suites, `envtest` CRD/SSA reconciliation tests, Testcontainers MongoDB driver v2 integration tests, and Ginkgo/Gomega end-to-end suites covering upgrades, rotations, and recovery flows.

## Lessons Learned

- **Distinguish infrastructure health from database quorum health:** Treating VM availability and replica-set majority health as separate conditions prevents premature member promotion or misdiagnosed failovers.
- **Serialize per-cluster maintenance:** Explicitly blocking upgrades from overlapping with backups or VM replacements removes an entire class of stuck-reconfig edge cases.

## References

- [Designing a Managed MongoDB Platform on Kubernetes and Cloud VMs](/posts/designing-a-managed-mongodb-platform-on-kubernetes/)
- [Designing Sharded-Cluster Point-in-Time Recovery for Managed MongoDB](/posts/designing-sharded-cluster-pitr-for-managed-mongodb/)
- [Debugging 10-Second MongoDB TLS Bootstrap Latency in Private Kubernetes](/posts/debugging-10s-mongodb-tls-bootstrap-latency-with-ocsp-stapling/)
