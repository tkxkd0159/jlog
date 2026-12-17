---
title: "Managed MongoDB Platform"
description: "Managed MongoDB on cloud VMs with Kubernetes operators, quorum-aware upgrades, versioned key rotation and sharded point-in-time recovery."
type: professional
org: "LINE Plus"
role: "Lead Software Engineer"
impact: "Automated quorum-aware rolling upgrades and point-in-time recovery across MongoDB shards and config servers."
startDate: "2025-05"
endDate: "2026-12"
domains:
  - DBaaS
  - Distributed Systems
  - Storage & Reliability
stack:
  - Go
  - Kubernetes Operators (Server-Side Apply)
  - MongoDB
  - OpenStack
  - Object Storage
  - Prometheus, Loki, Grafana, Tempo
  - Argo CD
outcomes:
  - "Unified declarative lifecycle for replica sets, sharded clusters, analytics members, and access control"
  - "Cross-shard PITR with majority-committed oplog archiving, fenced writer epochs, and out-of-place restore"
  - "Gated rolling upgrades on replication health and deferred feature compatibility changes until the cluster converged"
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

I built a multi-tenant MongoDB service for replica sets and sharded clusters on cloud VMs. Kubernetes operators coordinate maintenance with VM agents. They gate member changes on replication health, retain recovery history and rotate transport and wrapping keys.

## Problem Statement & Constraints

- **Complex multi-component state:** Sharded clusters combine stateless `mongos` routers, a Config Server Replica Set (CSRS), and multiple data-shard replica sets whose binaries, Feature Compatibility Version (FCV), and routing metadata must converge safely without breaking write majority.
- **Cross-shard recovery correctness:** Scheduled dumps alone cannot recover from application-level data corruption spanning multiple shards without risking uncommitted primary tails, shard-to-CSRS timestamp skew, or overwriting forensic evidence.
- **Private-network TLS timeouts.** In staging, a fresh Go client took about ten seconds to connect and complete its first ping. A network ACL silently dropped requests from private pods to the certificate authority’s OCSP responder.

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
| Rolling upgrade | Secondaries first, then primary handover and deferred FCV | Parallel upgrades | A voting majority can survive while writes pause during an election. Clients need an appropriate retry budget. |
| Sharded recovery | Majority-committed logs, history checks and fenced catalog writes | Archive an unchecked primary tail | The shared coverage window still requires routing and transaction validation |
| TLS revocation | Server-side OCSP stapling | Per-tenant egress exceptions | Servers need to refresh signed responses before expiry |

## Implementation Highlights

- **Declarative topology & access:** Supports voting members balanced across AZs, nonvoting analytics members, and authoritative database/user/role reconciliation guarded by Server-Side Apply field managers.
- **Four-layer PITR safety:** Combines secondary-preferred lease election (`15s` TTL / `5s` renewal), catalog `writer_epoch` fencing, conditional object creation in object storage, and contiguous chain validation across every shard and the CSRS, with out-of-place isolated cluster recovery.
- **Backup key rotation.** Record the KEK version and retain access to the old key, or verify rewrapping of every dependent artifact before retiring it.

## Results & Verification

- **TLS verification in staging.** The [handshake trace](/posts/debugging-10s-mongodb-tls-bootstrap-latency-with-ocsp-stapling/) showed one OCSP timeout during discovery and another on the first application connection. With stapling enabled, the routers supplied signed responses during TLS and clients could verify them locally under the existing ACL.
- **Verification scope.** Our integration and end-to-end suites exercise upgrades, rotations and recovery. A stronger recovery drill sets a target on either side of a cross-shard transfer and checks that the restored balances include both effects or neither. A successful backup alone cannot establish that result.

## Lessons Learned

- **Distinguish infrastructure health from database quorum health:** Treating VM availability and replica-set majority health as separate conditions prevents premature member promotion or misdiagnosed failovers.
- **Serialize per-cluster maintenance:** Explicitly blocking upgrades from overlapping with backups or VM replacements removes an entire class of stuck-reconfig edge cases.

## References

- [Designing a Managed MongoDB Platform on Kubernetes and Cloud VMs](/posts/designing-a-managed-mongodb-platform-on-kubernetes/)
- [Designing Sharded-Cluster Point-in-Time Recovery for Managed MongoDB](/posts/designing-sharded-cluster-pitr-for-managed-mongodb/)
- [Debugging 10-Second MongoDB TLS Bootstrap Latency in Private Kubernetes](/posts/debugging-10s-mongodb-tls-bootstrap-latency-with-ocsp-stapling/)
