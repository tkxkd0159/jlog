---
title: "Designing a Modular L2 Rollup on a Cosmos-Based L1"
description: "Decoupling execution from consensus and data availability on Finschia L1 using Rollkit, custom L1 Rollup/DA/Settlement modules, IBC native asset bridging, and protocol trade-off analysis."
pubDatetime: 2023-11-20T00:00:00Z
type: system-design
tags:
  - blockchain
  - rollup
  - distributed-systems
  - cosmos-sdk
  - ibc
featured: false
draft: false
---

Application-specific chains in the Cosmos ecosystem solve monolithic congestion by giving every app its own state machine—but forcing every new application to bootstrap its own validator set, economic security, and consensus operations creates massive overhead.

To let applications launch isolated execution environments (with native `token`, `collection`, and CosmWasm `wasm` support) while inheriting Layer 1 security, we designed and implemented a **Layer 2 (L2) Rollup framework** on top of the **Finschia** Layer 1 blockchain (Cosmos SDK) using **Rollkit**.

This post covers the modular L1/L2 architecture, the end-to-end batch submission and fraud-proof lifecycle, and the protocol-level trade-offs we analyzed around finality, sequencer centralization, and cross-chain MEV.

## Architecture: separating execution from DA and settlement

Rather than running full BFT consensus inside each application chain, each L2 rollup delegates **data availability (DA)** and **dispute settlement** to Finschia L1 while executing transactions independently inside an app-specific L2 runtime.

```mermaid
flowchart TB
    subgraph L2["Application-Specific L2 Rollup (finschia-rdk / Rollkit)"]
        Seq["Sequencer Full Node<br/>Mempool · Block Manager<br/>token / collection / wasm"]
        DA_Client["Custom Finschia DA Layer Client"]
        Prover["Prover / Challenger Node<br/>Re-execution & Fraud Proofs"]
        Obs["Observer Full Node<br/>State Replication & Query"]
    end

    subgraph L1["Finschia Layer 1 (Cosmos SDK + Ostracon BFT)"]
        subgraph L2Mod["L1 L2 Module"]
            Reg["Rollup Sub-Module<br/>Rollup Registry & Sequencer Binding"]
            DA["DA Sub-Module<br/>Canonical Chain (CC) · State Commitment Chain (SCC)<br/>Batch Queue & Block Reconstruction"]
            Settle["Settlement Sub-Module<br/>Challenge Verification & Dispute Resolution"]
        end
        IBC["IBC Module (ibc-transfer)<br/>Native FNSA Bridge"]
    end

    Users["L2 Users / dApps"] -->|"L2 txs (token, collection, wasm)"| Seq
    Users -->|"Bridge FNSA (ibc-transfer)"| IBC
    IBC <-->|"Mint / Burn IBC FNSA"| Seq

    Seq --> DA_Client
    DA_Client -->|"Append Batch tx"| DA
    DA -->|"Retrieve Batch"| Prover
    DA -->|"Retrieve Batch"| Obs
    Prover -->|"InitiateChallenge (fraud proof)"| Settle
    Reg -.->|"Authorized Sequencer Check"| DA
```

### Component responsibilities

| Layer / Component | Key Modules & Responsibilities |
| --- | --- |
| **Finschia L1 (`L2 Module`)** | Hosts three custom Cosmos SDK sub-modules: **Rollup** (rollup registration and sequencer binding), **DA** (batch ingestion, Canonical Chain `[CC]`, State Commitment Chain `[SCC]`, transaction queueing, and block reconstruction), and **Settlement** (optimistic fraud-proof verification and challenge resolution). Persists L2 transaction batches directly inside L1 blocks. |
| **L2 Execution SDK (`finschia-rdk` / Rollkit)** | Replaces Tendermint consensus with Rollkit so developers spin up application-specific L2 chains with Finschia's `token`, `collection`, and `wasm` (CosmWasm) modules out of the box. |
| **Sequencer & DA Layer Client** | Runs a dedicated sequencer per L2 application. Manages the L2 mempool and block manager, aggregates transactions into batches, and posts them to L1 via a custom **Finschia DA Layer Client**. |
| **L2 Node Topology** | Separates roles cleanly: **Sequencer** (ordering and batching), **Prover / Challenger** (retrieving committed batches from L1, re-executing state transitions, and submitting fraud proofs), and **Observer** (state replication and RPC serving). |
| **Cross-Layer Asset Bridging** | Uses **IBC (`ibc-transfer`)** to deposit L1 `FNSA` into each L2 (`A/FNSA`) so rollups share L1's native gas and utility token without inventing fragmented app tokens, complemented by L1 Oracle and Fault-Proof VM components. |

## End-to-end operational flow

```mermaid
sequenceDiagram
    autonumber
    participant Admin as Rollup Admin
    participant User as L2 User
    participant L2 as L2 Sequencer (Rollkit)
    participant L1 as Finschia L1 (L2 Module + IBC)
    participant Prover as L2 Prover / Challenger

    Admin->>L1: create-rollup & register-sequencer (Rollup sub-module)
    User->>L1: ibc-transfer FNSA to L2
    L1-->>L2: Mint IBC-denominated FNSA on L2
    User->>L2: Submit token / collection / wasm transactions
    L2->>L2: Order transactions & build batch
    L2->>L1: Append Batch via Finschia DA Layer Client (CC + SCC)
    Prover->>L1: Retrieve Batch from committed L1 block
    Prover->>Prover: Re-execute batch & verify state commitment
    opt Invalid state transition detected
        Prover->>L1: InitiateChallenge (fraud proof to Settlement sub-module)
    end
```

1. **Rollup registration on L1:** An administrator invokes `create-rollup` and `register-sequencer` against the L1 `Rollup` sub-module, binding the authorized sequencer identity to the rollup namespace.
2. **Initialization and native asset deposit:** The L2 launches with CLI workflows matching Finschia L1, and users bridge native `FNSA` via `ibc-transfer` to fund L2 execution.
3. **Execution and DA batching:** The Sequencer executes `token`, `collection`, and `wasm` transactions locally, batches them, and submits `Append Batch` through the custom DA Layer Client into L1's Canonical Chain (`CC`) and State Commitment Chain (`SCC`).
4. **Independent verification and dispute resolution:** Prover nodes pull committed batches directly from L1 blocks (`Retrieve Batch`), reconstruct blocks, re-execute state transitions, and submit `InitiateChallenge` to the L1 `Settlement` sub-module if a state root diverges.

## Protocol-level research and architectural trade-offs

Building the PoC exposed four fundamental design tensions that shape any production L2 roadmap:

### 1. Bridge security boundaries vs. sovereign liveness

Rollup bridges anchor L1's authoritative view of L2 state. Separating bridge settlement from L2 execution clarifies the failure blast radius: if a bridge vulnerability or social-consensus fork occurs, the damage is bounded to **bridged external assets** rather than destroying the L2 chain's native state or its ability to continue producing blocks.

### 2. Finality latency vs. L1 throughput cost

Batch submission cadence directly trades off user-visible finality against L1 block-space cost:

| Strategy | Soft Finality | Hard Finality | L1 Load & Cost |
| --- | --- | --- | --- |
| **Per-block batching** | Instant (sequencer receipt) | L1 commit + optimistic challenge window | High L1 DA consumption and fee overhead |
| **5–10 min batched commits** | Instant (sequencer receipt) | Delayed until batch posts + challenge window (e.g., 7 days optimistic) | Amortized L1 footprint and compression gains |

In optimistic designs, fast sequencer soft-confirmations give low-latency UX, while hard economic finality for L2 → L1 withdrawals remains bounded by the fraud-proof challenge window (unless paired with validity/ZK proofs or liquidity bridges).

### 3. Sequencer centralization and censorship resistance

A single dedicated sequencer per rollup gives sub-second ordering and simple operations, but introduces two serious risks: **liveness stalls** if the sequencer crashes, and **transaction censorship** if the operator refuses to include specific addresses.

We evaluated three progressive decentralization tiers:

- **L1 forced-inclusion queues:** Allow users to submit L2 transactions directly through an L1 inbox contract/module that the sequencer *must* include within a bounded L1 block window, guaranteeing censorship resistance even under a single sequencer.
- **Sequencer / MEV auctions:** Rotate sequencing rights competitively rather than assigning a static monopolist.
- **Decentralized PoA / DAC committees:** Spread liveness across a committee (analogous to Arbitrum Nova AnyTrust or StarkEx DAC) when application throughput requires lower DA cost than pure L1 calldata.

### 4. Cross-L1/L2 atomicity and shared sequencing

Decomposing one L1 into multiple rollups breaks synchronous composability—arbitrage and multi-step workflows across L1 and Rollups A and B can no longer execute atomically in a single block, creating **Cross-MEV** fragmentation.

| Sequencing Model | What You Gain | Trade-Off Accepted |
| --- | --- | --- |
| **Dedicated per-rollup sequencer** | Full sovereignty, isolated failure domains, easy migration | No native cross-rollup atomic ordering |
| **Shared sequencer layer** | Stateless cross-rollup ordering and synchronous bundle atomicity | MEV extraction concentrates at the shared sequencer layer; rollups face ecosystem lock-in when migrating away |

## Takeaways

- **Modularizing a Cosmos L1 works cleanly when DA and settlement are first-class SDK modules.** Modeling Canonical Chain (`CC`), State Commitment Chain (`SCC`), and Rollup registry directly in L1 state—paired with IBC for native `FNSA` bridging—eliminates bespoke custody contracts while letting L2 developers reuse existing `token`, `collection`, and CosmWasm modules.
- **Sequencer decentralization is a spectrum, not a binary.** Shipping with a single sequencer plus an L1 forced-inclusion escape hatch captures most of the censorship-resistance guarantee without inheriting shared-sequencer lock-in prematurely.
