---
title: "Designing a Modular L2 Rollup on a Cosmos-Based L1"
description: "What we built in a Rollkit proof of concept on Finschia, from publishing batches and state commitments to testing the boundaries of optimistic settlement."
pubDatetime: 2023-11-20T00:00:00Z
updatedDatetime: 2026-12-17T00:00:00Z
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

We wanted to launch application-specific execution environments without operating a new consensus network for every app. Our **proof of concept** used Rollkit for L2 execution and Finschia L1 for publishing transaction batches and state commitments.

I worked on the data availability (DA) path and its integration. The distinction that mattered most was between publishing enough information to reconstruct a batch and establishing which state root a withdrawal can trust. An L1 block can finalize the publication of an incorrect claim.

## Architecture: separating execution from DA and settlement

The diagram shows the proposed architecture. The prototype includes a dispute demonstration. Enforcing the result on a withdrawal is a separate protocol requirement.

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
            Settle["Settlement demo<br/>Dispute steps and outcome event"]
        end
        IBC["IBC Module (ibc-transfer)<br/>Native FNSA Bridge"]
    end

    Users["L2 Users / dApps"] -->|"L2 txs (token, collection, wasm)"| Seq
    Users -->|"Bridge FNSA (ibc-transfer)"| IBC
    IBC <-->|"Relayed IBC packets and acknowledgments"| Seq

    Seq --> DA_Client
    DA_Client -->|"Append CC and SCC batches"| DA
    DA -->|"Retrieve Batch"| Prover
    DA -->|"Retrieve Batch"| Obs
    Prover -->|"StartChallenge"| Settle
    Reg -.->|"Authorized Sequencer Check"| DA
```

### Component responsibilities

| Layer / Component | Key Modules & Responsibilities |
| --- | --- |
| **Finschia L1** | The registry binds rollups to sequencers. The DA module stores transaction batches in the Canonical Chain (CC) and commitments in the State Commitment Chain (SCC). The settlement demo handles challenges. |
| **L2 Execution SDK (`finschia-rdk` / Rollkit)** | Replaces Tendermint consensus with Rollkit so developers spin up application-specific L2 chains with Finschia's `token`, `collection`, and `wasm` (CosmWasm) modules out of the box. |
| **Sequencer & DA Layer Client** | Runs a dedicated sequencer per L2 application. Manages the L2 mempool and block manager, aggregates transactions into batches, and posts them to L1 via a custom **Finschia DA Layer Client**. |
| **L2 Node Topology** | Separates roles cleanly: **Sequencer** (ordering and batching), **Prover / Challenger** (retrieving committed batches from L1, re-executing state transitions, and submitting fraud proofs), and **Observer** (state replication and RPC serving). |
| **Asset bridging** | The proposed transfer path represents escrowed L1 FNSA as an IBC voucher on L2. A withdrawal needs a verifier that can identify an accepted L2 commitment. |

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
    User->>L1: Escrow FNSA and send transfer packet
    L1-->>L2: Relayer delivers packet and proof
    L2->>L2: Verify and mint voucher on success
    L2-->>L1: Relayer returns acknowledgment
    User->>L2: Submit token / collection / wasm transactions
    L2->>L2: Order transactions & build batch
    L2->>L1: AppendCCBatch with transaction data
    L2->>L1: AppendSCCBatch with state commitments
    Prover->>L1: Retrieve Batch from committed L1 block
    Prover->>Prover: Re-execute batch & verify state commitment
    opt Invalid state transition detected
        Prover->>L1: StartChallenge
        Note over Prover,L1: Narrow disputed steps with NsectChallenge
        Prover->>L1: FinishChallenge
        L1-->>Prover: Outcome event
    end
```

1. **Rollup registration on L1:** An administrator invokes `create-rollup` and `register-sequencer` against the L1 `Rollup` sub-module, binding the authorized sequencer identity to the rollup namespace.
2. **Funding.** Under [ICS-20](https://raw.githubusercontent.com/cosmos/ibc/main/spec/app/ics-020-fungible-token-transfer/README.md), the source escrows native tokens and a relayer delivers the packet and proof. The destination verifies the packet against its IBC client and mints vouchers on successful receipt. A verified error acknowledgment or a valid timeout proof permits a refund. A delayed acknowledgment alone is insufficient.
3. **Two separate writes.** The [DA handlers](https://raw.githubusercontent.com/Finschia/finschia-sdk/0e8b532b14f737776e002b02934a44547fdd3825/x/or/da/keeper/msg_server.go) accept `AppendCCBatch` and `AppendSCCBatch` separately. If transaction data arrives before its corresponding commitment, an observer can reconstruct execution but must wait before comparing roots. Track the two frontiers independently.
4. **Challenge demonstration.** The [settlement handlers](https://raw.githubusercontent.com/Finschia/finschia-sdk/0e8b532b14f737776e002b02934a44547fdd3825/x/or/settlement/keeper/msg_server.go) start from a fixed demo state, narrow the disputed execution interval and emit an outcome event. The demonstration does not establish a production withdrawal path. Such a path must bind the challenge to an actual prior commitment, reject invalid successors, and make the resulting accepted root authoritative for the bridge.

## Protocol-level research and architectural trade-offs

Building the PoC exposed four fundamental design tensions that shape any production L2 roadmap:

### 1. Bridge security boundaries vs. sovereign liveness

A Tendermint light client can verify finalized Finschia headers and the inclusion of an L1 commitment. It cannot infer that the L2 execution behind a posted root was correct. For the reverse path, the L1 verifier must accept withdrawal proofs only against settled L2 roots and suspend claims against contested roots. That integration remains a design requirement here.

Even if a sequencer keeps producing blocks, interrupted deposits can prevent users from funding gas. Continued block production alone says little about the bridge’s effect on users.

### 2. Finality latency vs. L1 throughput cost

Batch submission cadence directly trades off user-visible finality against L1 block-space cost:

| Strategy | Soft Finality | Hard Finality | L1 Load & Cost |
| --- | --- | --- | --- |
| Per block | Sequencer receipt | L1 inclusion, challenge period and resolution of any dispute | Frequent submissions |
| Every 5–10 minutes, illustrative | Sequencer receipt | Additional wait for the batch before the same settlement process | Can amortize fixed submission overhead |

A sequencer receipt is provisional. A liquidity provider can advance funds while settlement is pending, assuming the delay and dispute risk. The underlying root still needs to settle.

### 3. Sequencer centralization and censorship resistance

A single sequencer simplifies ordering. If it stops or declines to include a transaction, posting a request to a queue alone does not move the L2 state forward.

We evaluated three distinct mechanisms.

- **Forced inclusion.** An L1 inbox needs a deadline and an enforced rule for processing overdue entries. If the sequencer stops, another party also needs authority to advance the chain.
- **Sequencer rotation.** Auctions or a committee can change who orders transactions. Specify how a replacement takes over and obtains pending data.
- **DA committees.** Moving data off L1 can lower submission cost but adds a data availability assumption. It does not by itself rotate sequencers.

### 4. Cross-L1/L2 atomicity and shared sequencing

Decomposing one L1 into multiple rollups breaks synchronous composability—arbitrage and multi-step workflows across L1 and Rollups A and B can no longer execute atomically in a single block, creating **Cross-MEV** fragmentation.

| Sequencing Model | What You Gain | Trade-Off Accepted |
| --- | --- | --- |
| **Dedicated per-rollup sequencer** | Full sovereignty, isolated failure domains, easy migration | No native cross-rollup atomic ordering |
| Shared sequencer | Coordinated ordering and possible inclusion guarantees across rollups | Rollups still need a common commit or rollback rule to guarantee atomic execution |

For example, a sequencer can include a debit on A and a credit on B in one ordered bundle. If B rejects the credit during execution, ordering alone cannot reverse the debit on A.

## Takeaways

- Separate the highest available batch, the highest posted state commitment and the highest settled root. Report all three to a bridge operator.
- Test a delayed commitment, a disputed root and an offline sequencer before drawing conclusions about withdrawal safety or liveness.
