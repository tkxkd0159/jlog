---
title: "Designing a Managed MongoDB Platform on Kubernetes and Cloud VMs"
description: "How a Kubernetes control plane manages MongoDB on cloud VMs, from quorum-aware upgrades and certificate rotation to sharded recovery."
pubDatetime: 2026-11-20T00:00:00Z
updatedDatetime: 2026-12-17T00:00:00Z
type: system-design
tags:
  - mongodb
  - kubernetes
  - distributed-systems
  - storage
  - security
  - reliability
featured: true
draft: false
---

The hard part of upgrading a replica set is deciding when it is safe to take the next member offline. A replacement VM can be healthy while its database is behind, and a majority of healthy members can still be waiting for a primary election.

I designed and built this Managed MongoDB platform end-to-end: from the tenant-facing REST API and Kubernetes Custom Resource Definitions (CRDs), through the Go reconciliation controllers and VM-local agents, down to rolling-upgrade orchestration, security lifecycles, and continuous recovery integration. This post covers the complete platform architecture; the companion post [Designing Sharded-Cluster Point-in-Time Recovery for Managed MongoDB](/posts/designing-sharded-cluster-pitr-for-managed-mongodb/) dives deep into continuous oplog archiving and cross-shard restore mechanics.

## Core design goals

| Requirement | Failure Mode If Ignored | Architectural Control |
| --- | --- | --- |
| **Rolling maintenance** | Losing voting members can prevent elections and majority writes | Upgrade secondaries first, gate on health and allow for a primary election before touching the old primary |
| **Failure-domain resilience** | Rolling replacements temporarily stack voting members in one AZ or on one hypervisor | Departure-aware AZ/anti-affinity placement combined with zone-aware voting configuration and nonvoting analytics roles |
| **Declarative multi-controller safety** | Concurrent API updates and status reconcilers clobber each other's fields | Kubernetes **Server-Side Apply (SSA)** with explicit field-manager ownership boundaries |
| **End-to-end transport & key hygiene** | Plaintext internal paths or certificate/KEK rotations causing fleet handshakes to fail | Full **mTLS + x509** identity across all component paths, overlapping cert/KEK versions, and automated reload |
| **Clean separation of IaaS vs. DB semantics** | Database operators re-implementing OpenStack VM, volume, port, and DNS retries | Delegate compute/storage/DNS/bootstrap to a shared infrastructure control plane; keep MongoDB topology and quorum logic in the MongoDB operator |

## System architecture

The control plane runs in Kubernetes using Go (`controller-runtime`, `client-go`, MongoDB Go driver v2, Echo APIs), while MongoDB data nodes (`mongod`, Config Server Replica Sets, and `mongos` routers) run on OpenStack cloud VMs managed by lightweight systemd VM agents.

```mermaid
flowchart TB
    Tenant["Tenant / Console / CI"] -->|"REST (Echo APIs)"| API["MongoDB Control-Plane API<br/>Quota · Validation · Async Op Tracking"]
    API -->|"Server-Side Apply (CRDs)"| K8s["Kubernetes API<br/>Cluster · Member · Database/User/Role CRs"]

    subgraph Ops["Control Plane Controllers (Go)"]
        MongoOp["MongoDB Operator<br/>Replica Set & Sharded Topology<br/>Rolling Upgrades · Access · Security"]
        InfraOp["Shared Infrastructure Control Plane<br/>VMs · Volumes · Port Pools · DNS · Placement"]
        RecCtrl["Recovery & Backup Controller<br/>Base Backups · Catalog · Out-of-Place Restore"]
    end

    subgraph VMs["Cloud VM Data Plane (Multi-AZ)"]
        subgraph Sharded["Managed MongoDB Topology"]
            Mongos["mongos Routers<br/>(Stateless, OCSP Stapling)"]
            CSRS["Config Server Replica Set<br/>(CSRS)"]
            Shards["Data Shard Replica Sets<br/>(Voting + Nonvoting Analytics)"]
        end
        Agent["VM Agents (systemd)<br/>Local Config · Cert Reload · Oplog Archiving"]
    end

    subgraph Ext["Security, Storage & Observability"]
        Vault["Secret Manager / KMS<br/>Versioned KEKs & Envelope Encryption"]
        PKI["Workload Identity & PKI<br/>mTLS + x509 Certs"]
        Obj[("Object Storage<br/>Encrypted Base Backups & Oplogs")]
        Prom["Prometheus & Operation Traces"]
    end

    K8s <--> MongoOp
    MongoOp -->|"Declarative Host / Volume / DNS CRs"| InfraOp
    MongoOp -->|"mTLS (MongoDB Driver v2)"| Sharded
    MongoOp -->|"mTLS Control"| Agent
    InfraOp -->|"Provision & Bootstrap VMs"| VMs
    RecCtrl <--> K8s
    RecCtrl <--> Agent
    Agent -->|"Encrypted Chunks"| Obj
    MongoOp & Agent --> Vault
    MongoOp & Agent --> PKI
    MongoOp & Agent --> Prom
```

### Clean boundary between infrastructure and database readiness

A VM existing in OpenStack does not mean a MongoDB member is ready to serve traffic. Splitting responsibility across two control planes keeps each layer composable:

- **Infrastructure layer owns host readiness:** OpenStack VM creation, preallocated network port claiming, block volume attachment, DNS registration, departure-aware AZ placement, and VM agent bootstrap over mTLS.
- **MongoDB operator owns database invariants:** `replSetInitiate` / `replSetReconfig`, voting/priority assignment, shard registration (`addShard`), `mongos` wiring, Feature Compatibility Version (FCV) gating, database/user/role reconciliation, and operation-level completion tracking.

[Server-Side Apply](https://kubernetes.io/docs/reference/using-api/server-side-apply/) records field ownership. The API owns tenant intent and reconcilers own their respective status fields. If two managers request different values for the same field, the conflict needs resolution before the operation can proceed.

## Declarative topology, member roles, and access control

Tenants manage replica sets, sharded clusters, scaling, and access entirely through declarative resources rather than operator-edited VM configs:

- **Analytics routing.** Nonvoting members use `votes: 0` and `priority: 0`. For read-preference routing, use visible tagged secondaries. A [hidden member](https://www.mongodb.com/docs/manual/core/replica-set-hidden-member/) must have priority zero and cannot serve queries through `mongos`. Direct shard reads can return inconsistent data, so hiding a member is unsuitable for routing sharded analytics.
- **Zone-aware voting and placement:** Enforces odd voting quorums balanced across availability zones. During rolling VM replacements, the infrastructure scheduler excludes the departing VM from placement counts while the MongoDB operator holds quorum invariants until the replacement catches up.
- **Authoritative database, user, and role reconciliation:** Custom resources reconcile MongoDB databases, custom roles, and tenant credentials directly via the MongoDB Go driver. Because the declared database set is authoritative, removal operations are explicitly guarded as destructive.
- **Topology-change coupling to PITR:** Adding or removing shards or triggering resharding alters cluster routing across boundaries that oplog replay cannot safely span; the operator coordinates with the recovery catalog to trigger a fresh PITR base-backup rebaseline whenever a topology epoch changes.

## Rolling upgrades and the election interval

We preserve a voting majority and check replication lag at each step. [MongoDB documents a period during primary step-down when writes fail](https://www.mongodb.com/docs/manual/reference/command/replSetStepDown/). Retryable operations may hide a brief interruption. A transaction interrupted by the election can require a whole-transaction retry. A maintenance test should record the longest gap between successful writes, failed operations and the client retry budget.

The diagram shows the member-level loop. For example, the [MongoDB 7.0 to 8.0 sharded upgrade](https://www.mongodb.com/docs/manual/release-notes/8.0-upgrade-sharded-cluster/) rolls the config server replica set first, then the shards and finally the routers. Apply the replica-set loop to each set, and verify the exact upgrade path for the versions in use.

```mermaid
sequenceDiagram
    autonumber
    participant Op as MongoDB Operator
    participant Bal as Sharded Balancer
    participant Sec as Secondary Members
    participant Pri as Primary Member
    participant New as Replacement / Upgraded Member

    Op->>Op: Check maintenance lock (no overlapping backup/replacement)
    opt Sharded Cluster Upgrade
        Op->>Bal: Suspend balancer & wait for active migrations to drain
    end
    loop For each Secondary (one at a time)
        Op->>Sec: Remove from normal read selection and check active reads
        Op->>Sec: Upgrade binary / replace VM & verify parameters
        Op->>Sec: Wait for replication catch-up & majority health
        Op->>Sec: Restore member visibility
    end
    Op->>Pri: Verify all secondaries healthy & caught up
    Op->>Pri: Issue replSetStepDown (graceful primary handover)
    Note over Sec,Pri: Wait for a writable primary, pause if election fails
    Op->>Pri: Upgrade former primary after handover and verify catch-up
    Op->>New: Verify binary convergence across ALL shards + CSRS + mongos
    Op->>New: Advance Feature Compatibility Version (FCV)
    opt Sharded Cluster Upgrade
        Op->>Bal: Re-enable balancer
    end
```

Key operational invariants enforced by the state machine:

1. **Serialize maintenance.** Hold the maintenance lock while changing membership. A read of the current operation status alone cannot exclude two overlapping starts.
2. **Separate discovery from draining.** Hiding a secondary changes what clients discover. Existing reads may still be active. A safe rollout checks active work and replication health, retains the original priority and visibility, and restores both after catch-up.
3. **Stop if no eligible successor exists.** A majority containing only unelectable secondaries cannot complete a handover. Check for an eligible caught-up secondary before step-down and confirm the new primary before continuing.
4. **Defer FCV.** Advance the feature compatibility version only after all relevant binaries converge. Downgrade support depends on the release pair, edition and features already used.

## End-to-end security: mTLS, x509, and versioned envelope encryption

We rotate transport credentials, stored credentials and backup wrapping keys separately. Each path has a different overlap requirement.

| Security layer | Mechanism | Rotation strategy |
| --- | --- | --- |
| **Service-to-service & DB transport** | **mTLS** across all component paths + **x509** internal MongoDB member identity | Automated certificate renewal with overlapping trust anchors and live TLS reload (`rotateCertificates` / controlled rollout) |
| **Stored DB & agent credentials** | **Envelope encryption** (DEKs wrapped by Secret Manager KEKs) | Versioned KEKs allow background DEK rewrapping without invalidating active credentials |
| **Backup and PITR objects** | Client-side encrypted base backups and log chunks | Record the wrapping key version and keep it usable by the restore service for the retention window, or rewrap and verify every dependent key before retirement |

### Eliminating 10-second TLS bootstrap latency with server-side OCSP stapling

Against a staging cluster with three routers, our initial Go client connection and ping took about 10 seconds from a private pod and 700 ms locally. Monitoring and the first application checkout each waited on an unreachable responder. After the servers started stapling signed responses, the staging pod averaged under one second without changing tenant configuration. The [OCSP investigation](/posts/debugging-10s-mongodb-tls-bootstrap-latency-with-ocsp-stapling/) explains the two waits.

## Continuous recovery integration and verification

Every managed cluster integrates directly with the platform's backup and continuous PITR subsystem:

- **Periodic base backups + continuous majority-committed oplog archiving** across all data shards and the CSRS, fenced by monotonic writer epochs and conditional object writes.
- **Out-of-place cluster restoration** into freshly provisioned isolated VMs to validate application data and CSRS routing metadata before any endpoint cutover.
- **Full details:** See [Designing Sharded-Cluster Point-in-Time Recovery for Managed MongoDB](/posts/designing-sharded-cluster-pitr-for-managed-mongodb/) for the global safe-restore window math, writer-epoch fencing, and transaction-aware recovery constraints.

### Multi-layer testing pyramid

Because database lifecycle bugs are expensive in production, every operator change is verified across four layers:

- **Go / Testify unit tests** for state-machine transitions, quorum validation, and quota logic.
- **`envtest` controller tests** validating CRD schemas, SSA field ownership, and reconciliation idempotency against a real Kubernetes API server.
- **Testcontainers integration tests** exercising real MongoDB Go driver v2 commands against live containers.
- **Ginkgo / Gomega end-to-end suites** verifying cluster provisioning, rolling upgrades, certificate rotation, and backup/restore flows.

## Lessons learned

- **Ready VM $\neq$ Ready database.** Modeling infrastructure readiness and MongoDB replication/quorum readiness as distinct status conditions prevented operators from promoting uninitialized members or misdiagnosing storage/agent faults as MongoDB crashes.
- **Serialize maintenance per cluster.** The operator needs one consistent view of the operation that owns the next topology change.
- **Verify old keys with an actual restore.** An artifact’s key version identifies what to request. The restore service must still be able to use that version.
