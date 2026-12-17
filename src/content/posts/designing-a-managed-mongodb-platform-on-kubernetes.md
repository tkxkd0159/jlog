---
title: "Designing a Managed MongoDB Platform on Kubernetes and Cloud VMs"
description: "End-to-end architecture of a multi-tenant Managed MongoDB service: declarative Kubernetes operators with Server-Side Apply, failure-domain-aware rolling upgrades, zero-downtime mTLS and KEK rotation, and sharded-cluster PITR integration."
pubDatetime: 2026-11-20T00:00:00Z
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

Operating a single MongoDB replica set by hand is straightforward; operating a multi-tenant Managed MongoDB service—supporting both **replica sets** and **sharded clusters** on cloud VMs across availability zones with zero-downtime upgrades, automated certificate/key rotation, and point-in-time recovery—requires turning every database invariant into a reconciled control-plane state machine.

I designed and built this Managed MongoDB platform end-to-end: from the tenant-facing REST API and Kubernetes Custom Resource Definitions (CRDs), through the Go reconciliation controllers and VM-local agents, down to rolling-upgrade orchestration, security lifecycles, and continuous recovery integration. This post covers the complete platform architecture; the companion post [Designing Sharded-Cluster Point-in-Time Recovery for Managed MongoDB](/posts/designing-sharded-cluster-pitr-for-managed-mongodb/) dives deep into continuous oplog archiving and cross-shard restore mechanics.

## Core design goals

| Requirement | Failure Mode If Ignored | Architectural Control |
| --- | --- | --- |
| **Zero-downtime lifecycle changes** | Upgrading or resizing members in arbitrary order breaks write majority or stalls primaries | Ordered secondary-first updates, explicit primary step-down, majority-health gates, and FCV updates strictly after binary convergence |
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

Because all Kubernetes mutations use **Server-Side Apply (SSA)**, tenant spec edits, status updates, and security-rotation patches maintain explicit field ownership without conflicting writes.

## Declarative topology, member roles, and access control

Tenants manage replica sets, sharded clusters, scaling, and access entirely through declarative resources rather than operator-edited VM configs:

- **Role-specific members:** Supports standard voting data members alongside **nonvoting analytics members** (`votes: 0`, `priority: 0`, hidden/tagged) so analytical queries stay isolated from OLTP primaries without distorting election quorums.
- **Zone-aware voting and placement:** Enforces odd voting quorums balanced across availability zones. During rolling VM replacements, the infrastructure scheduler excludes the departing VM from placement counts while the MongoDB operator holds quorum invariants until the replacement catches up.
- **Authoritative database, user, and role reconciliation:** Custom resources reconcile MongoDB databases, custom roles, and tenant credentials directly via the MongoDB Go driver. Because the declared database set is authoritative, removal operations are explicitly guarded as destructive.
- **Topology-change coupling to PITR:** Adding or removing shards or triggering resharding alters cluster routing across boundaries that oplog replay cannot safely span; the operator coordinates with the recovery catalog to trigger a fresh PITR base-backup rebaseline whenever a topology epoch changes.

## Zero-downtime rolling upgrades and maintenance orchestration

Upgrading a live sharded cluster (or resizing/replacing underlying VMs) must preserve write availability (`w: "majority"`) and prevent overlapping maintenance from destabilizing a replica set.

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
        Op->>Sec: Temporarily hide member from client routing
        Op->>Sec: Upgrade binary / replace VM & verify parameters
        Op->>Sec: Wait for replication catch-up & majority health
        Op->>Sec: Restore member visibility
    end
    Op->>Pri: Verify all secondaries healthy & caught up
    Op->>Pri: Issue replSetStepDown (graceful primary handover)
    Note over Sec,Pri: Healthy upgraded secondary elected new Primary
    Op->>Pri: Hide former primary, upgrade/replace, verify catch-up & restore
    Op->>New: Verify binary convergence across ALL shards + CSRS + mongos
    Op->>New: Advance Feature Compatibility Version (FCV)
    opt Sharded Cluster Upgrade
        Op->>Bal: Re-enable balancer
    end
```

Key operational invariants enforced by the state machine:

1. **Mutual exclusion with backups and replacements:** Maintenance checks that no conflicting backup, resize, or host replacement is active on the target replica set before starting a rolling change.
2. **Temporary hiding before restart:** Marking a target member hidden drains read traffic cleanly before restarting or replacing its VM, avoiding abrupt connection resets for secondary-read workloads.
3. **Majority-health gates between every step:** The operator never proceeds to the next member until the cluster reports healthy majority voting state and bounded replication lag.
4. **Deferred FCV convergence:** In a sharded cluster, upgrading binaries on one shard while another shard or the CSRS is still on the prior version requires keeping `featureCompatibilityVersion` pinned to the older release. The operator advances FCV only after every `mongod`, CSRS member, and `mongos` converges on the target binary—keeping rollback viable until the final gate.

## End-to-end security: mTLS, x509, and versioned envelope encryption

Security is enforced independently across three layers—transport, stored credentials, and backup artifacts—so rotating any single layer never disrupts serving or historical recovery:

| Security Layer | Mechanism | Zero-Downtime Rotation Strategy |
| --- | --- | --- |
| **Service-to-service & DB transport** | **mTLS** across all component paths + **x509** internal MongoDB member identity | Automated certificate renewal with overlapping trust anchors and live TLS reload (`rotateCertificates` / controlled rollout) |
| **Stored DB & agent credentials** | **Envelope encryption** (DEKs wrapped by Secret Manager KEKs) | Versioned KEKs allow background DEK rewrapping without invalidating active credentials |
| **Backup & PITR objects** | Client-side encrypted base dumps and oplog chunks in object storage | Each artifact stores its wrapping key version metadata, ensuring historical backups remain decryptable across KEK rotations |

### Eliminating 10-second TLS bootstrap latency with server-side OCSP stapling

In private Kubernetes environments where pods lacked outbound internet egress, MongoDB Go driver clients experienced **~10 s initial connection latency** (compared to **~700 ms** locally) against 3-`mongos` sharded clusters. The driver's default active OCSP revocation check hit two sequential 5-second timeout contexts across initial ping and SDAM monitoring connections.

Rather than weakening security by disabling OCSP checks or punching outbound egress holes per tenant, we integrated **server-side OCSP stapling** directly into the Managed MongoDB platform lifecycle—fetching and caching signed OCSP responses server-side and stapling them during the TLS handshake. Initial connection latency dropped from **~10 s to sub-second** with zero client-side configuration changes. See [Debugging 10-Second MongoDB TLS Bootstrap Latency in Private Kubernetes](/posts/debugging-10s-mongodb-tls-bootstrap-latency-with-ocsp-stapling/) for the full SDAM and OCSP soft-fail investigation.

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
- **Operational serialization matters more than parallelism.** Early concurrency optimizations only help when a replica set is healthy; strict per-cluster maintenance locks preventing upgrades from colliding with backups or host replacements eliminated an entire class of subtle split-brain and stuck-reconfig incidents.
- **Keep old KEK versions discoverable by artifact metadata.** Coupling backup decryption to the "current" wrapping key silently breaks historical PITR the first time security rotates a KEK.
