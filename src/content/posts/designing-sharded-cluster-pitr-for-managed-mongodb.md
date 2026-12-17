---
title: "Designing Sharded-Cluster Point-in-Time Recovery for Managed MongoDB"
description: "How majority-committed oplog capture, writer fencing and a shared coverage window constrain out-of-place recovery of sharded MongoDB clusters."
pubDatetime: 2026-08-15T00:00:00Z
updatedDatetime: 2026-12-17T00:00:00Z
type: system-design
tags:
  - mongodb
  - distributed-systems
  - storage
  - pitr
  - reliability
featured: false
draft: false
---

Scheduled nightly dumps protect against total cluster loss, not a bad deployment that corrupts orders and payments across multiple shards at 14:32. Point-in-Time Recovery (PITR) for a **single replica set** is already tricky; extending it to a **sharded MongoDB cluster** adds cross-shard logical-time alignment, Config Server Replica Set (CSRS) routing consistency, distributed transaction atomicity, and continuous archiver failover.

I built this recovery subsystem as part of the [Managed MongoDB platform](/posts/designing-a-managed-mongodb-platform-on-kubernetes/). The first question during recovery is how far the logs extend on every replica set. The harder question is whether the data, routing metadata and transaction decisions can all describe the same point in time.

## Why naive sharded backups break PITR

Three naive approaches fail subtly when recovering a sharded cluster:

1. **Tailing a primary without a majority-commit boundary.** If an isolated former primary archives local uncommitted oplog entries before stepping down, those rolled-back writes pollute the durable recovery history.
2. **Advertising wall-clock heartbeats as restorable time.** A healthy archiver heartbeat does not guarantee a contiguous, durable oplog chain on an idle shard, nor does it ensure the CSRS and every data shard cover the requested logical timestamp.
3. **Restoring in place.** Overwriting the live cluster destroys forensic evidence of the corrupting write and turns a failed restore into an unrecoverable outage.

## Sharded PITR architecture

The platform separates continuous history capture (per-replica-set archiver agents) from cluster-wide recovery coordination (a central recovery catalog and out-of-place restore orchestrator). `mongos` routers are stateless and are recreated during recovery rather than backed up.

```mermaid
flowchart TB
    subgraph Cluster["Source Sharded MongoDB Cluster"]
        CSRS["Config Server Replica Set<br/>(CSRS)"]
        S1["Data Shard 1<br/>(Replica Set)"]
        SN["Data Shard N<br/>(Replica Set)"]
    end

    subgraph Agents["Per-Replica-Set Archiver Agents (Secondary-Preferred)"]
        AC["CSRS Archiver"]
        A1["Shard 1 Archiver"]
        AN["Shard N Archiver"]
    end

    subgraph Control["Recovery Control Plane"]
        Cat[("Recovery Catalog<br/>Base backups, chunk manifests,<br/>writer epochs & watermarks")]
        Orch["Restore Orchestrator"]
    end

    Obj[("Object Storage<br/>Encrypted Base Backups & Oplog Chunks")]
    Target["Isolated Target Cluster<br/>(Out-of-Place Restore + Validation)"]

    CSRS -->|"majority-committed oplog"| AC
    S1 -->|"majority-committed oplog"| A1
    SN -->|"majority-committed oplog"| AN

    AC & A1 & AN -->|"conditional PUT (encrypted chunks)"| Obj
    AC & A1 & AN -->|"fenced commit (writer_epoch)"| Cat

    Orch -->|"resolve common logical timestamp"| Cat
    Orch -->|"Intersect coverage and validate decisions"| Cat
    Obj -->|"base + bounded oplog replay"| Target
```

### 1. Majority-committed oplog capture

Dedicated archivers tail `local.oplog.rs` for each shard and the CSRS, preferring secondaries. An agent buffers entries and uses its member’s [lastCommittedOpTime](https://www.mongodb.com/docs/manual/reference/command/replSetGetStatus/) as an upper bound. The bound applies to that replication history. A commit point observed after a rollback cannot validate buffered entries from the old branch.

The continuity check needs both the checkpoint timestamp and its term. On a history change, discard unverified buffered entries and locate the last durable checkpoint on the current branch before resuming. If the local node is behind, wait for catch-up. If its [oplog](https://www.mongodb.com/docs/manual/core/replica-set-oplog/) has rolled past the checkpoint, waiting cannot recover the missing link. Seek another verified source or stop advancing the window and take a new base.

To avoid stalling the cluster-wide watermark when a shard receives no user writes, idle shards advance through actual committed no-op coverage rather than trusting an agent's wall-clock heartbeat.

### 2. Four distinct safety mechanisms for continuous archiving

A common mistake in distributed archivers is conflating leader election with storage safety. In this design, four separate mechanisms guard against four distinct failure modes:

| Failure Mode | Mechanism | What It Guarantees |
| --- | --- | --- |
| Multiple agents archiving the same shard | **Lease election** (`15s` TTL / `5s` renewal) | Selects a single active secondary-preferred archiver per replica set. |
| Stale paused writer waking up after lease loss | **Monotonic `writer_epoch` fencing** in the catalog | The catalog rejects chunk commits carrying an outdated `writer_epoch`, even if the old agent still believes it holds the lease. |
| Concurrent upload colliding on an object path | **Conditional object creation** in object storage | Prevents a late or retried upload from silently overwriting an already-written chunk object. |
| Silent gap from storage outage or local oplog wrap | **Contiguous chain validation** | Only an unbroken, verified sequence of chunk boundaries advances the advertised restore watermark. |

When an archiver loses its lease, its replacement starts from the last durable catalog checkpoint under a higher `writer_epoch`. The epoch controls who can publish. It does not establish which history is valid.

### 3. Intersecting the candidate restore windows

A cluster-wide PITR target is never just a wall-clock string. MongoDB oplog entries are ordered by BSON `Timestamp(t, i)` (seconds + ordinal increment), and multiple mutations frequently share the same second.

For a compatible set of bases, the catalog intersects the contiguous ranges for the CSRS and every shard. The result is a **candidate coverage window**.

$$
T_{\text{start}} = \max_{s \in \mathcal{S} \cup \{\text{CSRS}\}} T_{\text{base}}(s), \qquad
T_{\text{end}} = \min_{s \in \mathcal{S} \cup \{\text{CSRS}\}} T_{\text{contiguous\_watermark}}(s)
$$

- **Window enforcement.** Reject the plan if $T_{\text{start}} > T_{\text{end}}$. A gap ends the usable range for that base even if later chunks exist. A timestamp inside the intersection still needs a consistent base, routing metadata and transaction evidence.
- **Topology changes:** Adding/removing shards or resharding shifts cluster routing metadata across boundaries that simple oplog replay cannot safely span. The catalog enforces a **new base-backup rebaseline** across topology epochs and prevents restore plans from crossing an unsupported boundary.

### 4. Out-of-place recovery and consistency subtleties

Recovery provisions an isolated cluster, loads compatible base backups and plans transaction-aware replay. Updating cluster identity and routing metadata follows the [restore procedure for the target deployment](https://www.mongodb.com/docs/manual/tutorial/restore-sharded-cluster/). Application and routing checks must pass before endpoint cutover. The source remains intact for investigation.

Two subtle correctness boundaries must be respected in any sharded MongoDB PITR implementation:

- **Base-backup consistency vs. online disruption.** Logical `mongodump` and physical snapshots / `$backupCursor` represent fundamentally different consistency models. Stopping the balancer alone does not make a naive sharded `mongodump` globally consistent across active writes; physical cluster snapshots or coordinated fencing must establish the base boundary.
- **Distributed transactions.** The logical commit timestamp and the oplog entries recording the decision can differ. The [MongoDB 8.0 transaction coordinator](https://raw.githubusercontent.com/mongodb/mongo/r8.0.0/src/mongo/db/s/transaction_coordinator.cpp) persists the decision before sending commit instructions to participants.

Consider a transfer between two shards. Let C be its logical commit timestamp. The following is a recovery test case.

```mermaid
sequenceDiagram
    participant A as Shard A
    participant K as Coordinator
    participant B as Shard B
    A->>K: Prepared debit
    B->>K: Prepared credit
    K->>K: Choose C and persist commit decision
    K->>A: Commit at C
    A->>A: Record debit commit in oplog
    Note over A,B: Replay cutoff can fall between participant records
    K->>B: Delayed commit at C
    B->>B: Record credit commit in oplog
```

For an inclusive target before C, neither effect belongs in the recovered state. At or after C, a confirmed commit requires **both** effects, even if the credit’s local commit record arrived later. An abort contributes neither. The planner may need evidence beyond the requested timestamp to resolve prepared participants. Reading that evidence does not authorize replay of unrelated later writes. If the restore tooling cannot establish the outcome and reconstruct both sides, reject the target.

The same principle applies to a chunk migration. Compare the CSRS owner at the target with the source and destination shard inventories and query through `mongos`. Assert that the routed result contains every expected key exactly once. Count any orphan copies separately. Adding raw counts across shards can double-count a migrating range.

## Balancing freshness, retention, and object-storage cost

Continuous archiving exposes an explicit freshness-versus-cost curve. Our baseline operational policy separates durable base frequency, local safety margin, and chunk flush granularity:

| Parameter | Baseline Policy | Design Rationale |
| --- | --- | --- |
| Base backup interval | `24 h` | Limits nominal replay age after successful backups. Write rate and replay throughput determine elapsed time. |
| Local oplog retention target | `48 h` | Absorbs multi-hour object-storage outages before history wraps and forces a rebaseline. |
| Chunk flush threshold | `10 s` or `8 MB` | Bounds normal-operation archive lag without generating excessive small-object PUTs on high-write shards. |
| Archiver lease TTL / renewal | `15 s` / `5 s` | Fast failover on agent crash without false handovers during short GC pauses. |

Crucially, **a 10-second flush buffer is not an unconditional 10-second RPO guarantee**. True durable archive freshness is governed by the sum of majority-commit delay, secondary replication lag, flush interval, upload + catalog commit time, idle-shard no-op cadence, failover handover, and backlog drain during storage slowdowns. Measuring the global frontier `now - safe_restore_timestamp` under both write bursts and injected storage slowdowns keeps the RPO honest.

## Security lifecycle: mTLS and versioned backup encryption

All service-component traffic—database membership, archiver agents, orchestration control plane, catalog, and storage paths—runs over **mTLS** with automated certificate renewal. Backup objects and database credentials are protected with envelope encryption where **Data Encryption Keys (DEKs)** are wrapped by versioned **Key Encryption Keys (KEKs)**.

Each artifact identifies its KEK version. Keep the corresponding version available to the restore service until all dependent backups expire or are successfully rewrapped. A rotation drill should restore the oldest retained base and replay newer chunks encrypted under a different version.

## Verification checklist for production readiness

Rather than treating "scheduled backups succeeded" as proof of recoverability, sharded PITR must be validated continuously against concrete failure cases:

- **Near-incident precision:** Inject a known corrupting write, restore to the exact logical timestamp immediately preceding it, and verify zero post-target writes appear—including when multiple oplog entries share the same second.
- **Cross-shard transaction atomicity:** Restore immediately before and after a multi-shard commit decision and confirm both sides are present or both are absent.
- **Chunk migration boundaries:** Restore across active chunk ownership transfers and verify CSRS routing metadata matches shard ownership with zero missing or duplicate documents.
- **Stale-writer fencing:** Pause the active archiver past its 15 s lease TTL, elect a standby, unpause the stale process, and verify that stale catalog commits are rejected and orphan uploads are reclaimed.
