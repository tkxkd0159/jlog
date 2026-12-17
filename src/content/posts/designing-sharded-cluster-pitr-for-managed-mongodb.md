---
title: "Designing Sharded-Cluster Point-in-Time Recovery for Managed MongoDB"
description: "Coordinating majority-committed oplog archiving, fenced writer epochs, global safe-restore watermarks, and out-of-place cluster recovery across sharded MongoDB deployments."
pubDatetime: 2026-08-15T00:00:00Z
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

This post covers the architecture and correctness invariants behind the sharded-cluster PITR subsystem of the Managed MongoDB platform I designed and built end-to-end (see [Designing a Managed MongoDB Platform on Kubernetes and Cloud VMs](/posts/designing-a-managed-mongodb-platform-on-kubernetes/) for the broader control-plane, rolling-upgrade, and security architecture), along with a production TLS connection-latency bottleneck resolved via OCSP stapling.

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
    Orch -->|"provision isolated VMs & restore"| Target
    Obj -->|"base + bounded oplog replay"| Target
```

### 1. Majority-committed oplog capture

Dedicated archiver agents tail `local.oplog.rs` for each data shard and the CSRS, preferring secondary members to keep read load off primaries. Crucially, each agent buffers entries locally and **archives only through the replica set's observed `lastCommittedOpTime`**. Uncommitted writes on a partitioned primary never cross into durable recovery storage.

To avoid stalling the cluster-wide watermark when a shard receives no user writes, idle shards advance through actual committed no-op coverage rather than trusting an agent's wall-clock heartbeat.

### 2. Four distinct safety mechanisms for continuous archiving

A common mistake in distributed archivers is conflating leader election with storage safety. In this design, four separate mechanisms guard against four distinct failure modes:

| Failure Mode | Mechanism | What It Guarantees |
| --- | --- | --- |
| Multiple agents archiving the same shard | **Lease election** (`15s` TTL / `5s` renewal) | Selects a single active secondary-preferred archiver per replica set. |
| Stale paused writer waking up after lease loss | **Monotonic `writer_epoch` fencing** in the catalog | The catalog rejects chunk commits carrying an outdated `writer_epoch`, even if the old agent still believes it holds the lease. |
| Concurrent upload colliding on an object path | **Conditional object creation** in object storage | Prevents a late or retried upload from silently overwriting an already-written chunk object. |
| Silent gap from storage outage or local oplog wrap | **Contiguous chain validation** | Only an unbroken, verified sequence of chunk boundaries advances the advertised restore watermark. |

When an active archiver crashes, loses its lease, or its local MongoDB node is promoted to primary, the replacement agent resumes strictly from the last durable catalog checkpoint, waits for its local oplog to cover that checkpoint, and publishes under a strictly higher `writer_epoch`.

### 3. Global safe-restore window and logical timestamps

A cluster-wide PITR target is never just a wall-clock string. MongoDB oplog entries are ordered by BSON `Timestamp(t, i)` (seconds + ordinal increment), and multiple mutations frequently share the same second.

The recovery catalog computes the **global safe-restore window** $[T_{\text{start}}, T_{\text{end}}]$ across the CSRS and every shard $s \in \mathcal{S}$:

$$
T_{\text{start}} = \max_{s \in \mathcal{S} \cup \{\text{CSRS}\}} T_{\text{base}}(s), \qquad
T_{\text{end}} = \min_{s \in \mathcal{S} \cup \{\text{CSRS}\}} T_{\text{contiguous\_watermark}}(s)
$$

- **Window enforcement:** Any missing chunk on a single shard, missing CSRS coverage, or incompatible topology epoch restricts the advertised window. Requests targeting an uncovered gap are rejected upfront rather than failing mid-restore.
- **Topology changes:** Adding/removing shards or resharding shifts cluster routing metadata across boundaries that simple oplog replay cannot safely span. The catalog enforces a **new base-backup rebaseline** across topology epochs and prevents restore plans from crossing an unsupported boundary.

### 4. Out-of-place recovery and consistency subtleties

Recovery provisions a brand-new isolated cluster, loads base backups, replays oplog history up to the exact resolved logical timestamp, updates cluster identity and routing metadata through the supported restore procedure, and runs application + routing validation before any controlled endpoint cutover. The corrupted source cluster remains intact for forensics.

Two subtle correctness boundaries must be respected in any sharded MongoDB PITR implementation:

- **Base-backup consistency vs. online disruption.** Logical `mongodump` and physical snapshots / `$backupCursor` represent fundamentally different consistency models. Stopping the balancer alone does not make a naive sharded `mongodump` globally consistent across active writes; physical cluster snapshots or coordinated fencing must establish the base boundary.
- **Distributed transactions across the stop timestamp.** Stopping replay at a common logical timestamp is not sufficient on its own for prepared multi-shard transactions. Using raw `applyOps` without transaction-aware state resolution can leave one shard committed and another orphaned; prepared participants must resolve strictly according to the durable transaction coordinator decision rather than being blanket-aborted at the replay cutoff.

## Balancing freshness, retention, and object-storage cost

Continuous archiving exposes an explicit freshness-versus-cost curve. Our baseline operational policy separates durable base frequency, local safety margin, and chunk flush granularity:

| Parameter | Baseline Policy | Design Rationale |
| --- | --- | --- |
| Base backup interval | `24 h` | Bounds maximum oplog replay volume during recovery (RTO). |
| Local oplog retention target | `48 h` | Absorbs multi-hour object-storage outages before history wraps and forces a rebaseline. |
| Chunk flush threshold | `10 s` or `8 MB` | Bounds normal-operation archive lag without generating excessive small-object PUTs on high-write shards. |
| Archiver lease TTL / renewal | `15 s` / `5 s` | Fast failover on agent crash without false handovers during short GC pauses. |

Crucially, **a 10-second flush buffer is not an unconditional 10-second RPO guarantee**. True durable archive freshness is governed by the sum of majority-commit delay, secondary replication lag, flush interval, upload + catalog commit time, idle-shard no-op cadence, failover handover, and backlog drain during storage slowdowns. Measuring the global frontier `now - safe_restore_timestamp` under both write bursts and injected storage slowdowns keeps the RPO honest.

## Security lifecycle: mTLS and versioned backup encryption

All service-component traffic—database membership, archiver agents, orchestration control plane, catalog, and storage paths—runs over **mTLS** with automated certificate renewal. Backup objects and database credentials are protected with envelope encryption where **Data Encryption Keys (DEKs)** are wrapped by versioned **Key Encryption Keys (KEKs)**.

Retaining the KEK version identifier alongside each encrypted backup artifact ensures that rotating the active wrapping key never breaks restoration of older base backups or oplog chunks inside the retention window.

## Sidebar: eliminating 10-second TLS bootstrap latency with OCSP stapling

While operating the managed MongoDB platform in private Kubernetes environments, clients connecting to staging sharded clusters experienced **~10 seconds of initial connection latency**, compared to **~700 ms** from local machines.

Tracing the MongoDB Go Driver connection handshake revealed the root cause:

1. Server certificates carried an **OCSP (Online Certificate Status Protocol)** responder URL, and the Go driver performs active OCSP verification during TLS handshakes by default.
2. Private Kubernetes pods blocked outbound egress to the external OCSP responder.
3. Because a 3-`mongos` sharded cluster opens initial ping and SDAM topology-monitoring connections across multiple goroutines, the driver hit **two sequential 5-second OCSP timeout contexts** before falling back (`5s + 5s ≈ 10s`).

Disabling OCSP verification on clients or punching outbound egress holes from every tenant cluster would weaken revocation hygiene and expand network blast radius. Instead, we deployed **server-side OCSP stapling** across the managed MongoDB fleet: the server periodically fetches and caches the CA-signed OCSP response and staples it directly into the TLS handshake. Client connection latency dropped from **~10 s to sub-second** while preserving strict certificate revocation checking with zero client-side workarounds. See [Debugging 10-Second MongoDB TLS Bootstrap Latency in Private Kubernetes](/posts/debugging-10s-mongodb-tls-bootstrap-latency-with-ocsp-stapling/) for the detailed root-cause breakdown.

## Verification checklist for production readiness

Rather than treating "scheduled backups succeeded" as proof of recoverability, sharded PITR must be validated continuously against concrete failure cases:

- **Near-incident precision:** Inject a known corrupting write, restore to the exact logical timestamp immediately preceding it, and verify zero post-target writes appear—including when multiple oplog entries share the same second.
- **Cross-shard transaction atomicity:** Restore immediately before and after a multi-shard commit decision and confirm both sides are present or both are absent.
- **Chunk migration boundaries:** Restore across active chunk ownership transfers and verify CSRS routing metadata matches shard ownership with zero missing or duplicate documents.
- **Stale-writer fencing:** Pause the active archiver past its 15 s lease TTL, elect a standby, unpause the stale process, and verify that stale catalog commits are rejected and orphan uploads are reclaimed.
