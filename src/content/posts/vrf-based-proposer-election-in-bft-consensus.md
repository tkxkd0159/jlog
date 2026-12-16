---
title: "Eliminating Proposer Predictability in Tendermint BFT Consensus with VRF"
description: "How Ostracon replaces Tendermint's deterministic Round-Robin proposer schedule with a Verifiable Random Function (VRF), preventing targeted DDoS and content grinding while preserving PoLC fast finality."
pubDatetime: 2022-10-15T00:00:00Z
type: deep-dive
tags:
  - consensus
  - distributed-systems
  - cryptography
  - blockchain
  - go
featured: false
draft: false
---

Tendermint BFT solved several scalability and operational limitations of classical PBFT: it unified leader rotation into its normal round loop instead of maintaining a separate view-change protocol, natively supported dynamic Proof-of-Stake (PoS) validator sets weighted by Voting Power, replaced all-to-all broadcast with gossip, and introduced **Proof-of-Lock-Change (PoLC)** locking to recover rapidly across failed rounds.

Yet standard Tendermint retains one structural vulnerability: **proposer selection is deterministic Round-Robin**. Any observer can compute the exact validator scheduled to propose block $h+1, h+2, \dots, h+k$ well in advance.

In **Ostracon** (the BFT consensus engine powering Finschia), we replaced deterministic Round-Robin proposer selection with a **Verifiable Random Function (VRF)**—making upcoming block proposers cryptographically unpredictable while preserving stake-proportional fairness, public verifiability, and Tendermint's `PoLC`-accelerated finality.

## Why deterministic Round-Robin is an attack surface

Because Tendermint's proposer priority queue depends solely on public validator Voting Power (`VP`) and deterministic arithmetic, advance schedule knowledge enables two practical attacks:

1. **Targeted DDoS attacks:** An attacker does not need to overwhelm the entire validator set—only the single validator scheduled to propose the next block, rotating the attack block-by-block to stall liveness or force continuous round timeouts.
2. **Targeted coercion and censorship:** Knowing the proposer schedule ahead of time lowers the cost of bribing or pressuring specific validators to censor transactions or manipulate ordering.

A **Verifiable Random Function (VRF)** breaks that predictability: a validator can evaluate the VRF privately using its secret key to produce a pseudorandom output $\beta$ and a cryptographic proof $\pi$. Before $\pi$ is revealed, no external party can predict $\beta$; once broadcast, every peer can deterministically verify that $\beta$ was honestly derived from the shared seed using that validator's public key.

## Preserving Tendermint's `PoLC` locking and finality

Replacing proposer election must not break Tendermint's core safety and liveness machinery (`Propose → Prevote → Precommit → Commit`):

- **Locking (`PoLC`):** If a block gathers $2/3+$ `Prevotes` in round $r$ but fails to collect $2/3+$ `Precommits` (e.g., due to a transient partition or latency spike), validators lock onto that block.
- **Fast cross-round convergence:** In round $r+1$, locked validators immediately `Prevote` for the locked block without redundant validation, allowing consensus to finalize quickly once network conditions stabilize.

Ostracon preserves the entire `Propose → Prevote → Precommit → Commit` voting pipeline and `PoLC` lock semantics unchanged, swapping only how the proposer for `(height, round)` is elected.

## The VRF-based proposer election protocol

```mermaid
sequenceDiagram
    autonumber
    participant All as All Active Validators (n)
    participant Win as Winning Proposer
    participant Peers as Peer Validators

    Note over All: Block n-1 committed with winning VRF output β_{n-1}
    All->>All: Derive shared seed α_n = Hash(β_{n-1} || round)
    All->>All: Evaluate (β_i, π_i) = VRF_Prove(SK_i, α_n)
    All->>All: Compute stake-weighted score S_i = β_i × VP_i
    All-->>All: Exchange (β_i, π_i) and verify VRF_Verify(PK_i, α_n, π_i) == True
    Note over Win: Validator with max(β_i × VP_i) wins election
    Win->>Peers: Propose(Block_n, β_win, π_win)
    Peers->>Peers: Verify Hash(π_win) == β_win & VRF_Verify(PK_win, α_n, π_win)
    Peers-->>All: Standard Tendermint Prevote → Precommit → Commit (with PoLC)
```

### Roles and cryptographic primitives

| Role | Inputs Held | Responsibility |
| --- | --- | --- |
| **Prover** | `SK` (private key), $\alpha$, $\beta$, $\pi$ | Evaluates `VRF_Prove(SK, alpha)` to produce unpredictable output $\beta$ and proof $\pi$ satisfying $\text{Hash}(\pi) = \beta$. |
| **Verifier** | `PK` (public key), $\alpha$, $\beta$, $\pi$ | Checks $\text{Hash}(\pi) = \beta$ and `VRF_Verify(PK, alpha, pi) == True`. |

### Step 1: Chained seed derivation (eliminating content grinding)

A critical subtlety in VRF consensus is choosing the seed $\alpha_n$. If $\alpha_n$ were derived from the **previous block header hash**, the proposer of block $n-1$ could **grind** the seed—repeatedly reordering transactions or tweaking timestamps inside block $n-1$ until the resulting block hash produced a favorable $\alpha_n$ that re-elected itself in block $n$.

To eliminate content-based grinding completely, the VRF seed is decoupled from mutable block contents by chaining solely from the **previous elected proposer's VRF output $\beta_{n-1}$**:

$$
\alpha_n = \operatorname{Hash}(\beta_{n-1} \parallel \text{round})
$$

- **Shared deterministic seed:** Once block $n-1$ commits, every validator extracts the single winning $\beta_{n-1}$ from the block and computes the identical $\alpha_n$ for `(height n, round)`.
- **Uniqueness and tamper resistance:** Because a VRF output $\beta_{n-1}$ is cryptographically unique for a given $(SK, \alpha_{n-1})$, mutating transactions or block metadata has zero effect on $\beta_{n-1}$—closing the content-grinding vector entirely.

### Step 2: Local VRF evaluation and peer verification

Each validator initializes its keypair `(SK, PK)` via `VrfKeygenFromSeed`, assuming every node in the active validator set knows the public keys `PK` of its peers:

1. **Prove:** Each validator evaluates $(\beta_i, \pi_i) = \operatorname{VRF\_Prove}(SK_i, \alpha_n)$.
2. **Verify:** Peer validators verify both consistency and authenticity:

$$
\operatorname{Hash}(\pi_i) = \beta_i \quad \land \quad \operatorname{VRF\_Verify}(PK_i, \alpha_n, \pi_i) = \text{True}
$$

### Step 3: Stake-weighted proposer election

Raw VRF outputs $\beta_i$ are uniformly distributed regardless of stake. To preserve PoS economic alignment, each validator's output is weighted by its Voting Power ($\text{VP}_i$):

$$
\text{Weighted Score}_i = \beta_i \cdot \text{VP}_i
$$

The validator achieving $\arg\max_i (\beta_i \cdot \text{VP}_i)$ is elected as the block proposer for that round.

## Architectural trade-offs vs. Tendermint Round-Robin

Cryptographic unpredictability is not free. Replacing Round-Robin introduces three explicit costs that must be accounted for when sizing validator sets and block-time targets:

| Dimension | Tendermint Round-Robin | VRF-Based Election (`max(β × VP)`) |
| --- | --- | --- |
| **Consensus CPU overhead** | Negligible (integer priority addition and comparison) | Elliptic-curve proof generation (`VRF_Prove`) and peer verification (`VRF_Verify`) at every height/round |
| **Network communication & block time** | Zero extra pre-propose messages | Exchanging $(\beta_i, \pi_i)$ before `Propose` adds a communication phase with $O(N^2)$ verification/message overhead, increasing block latency as validator count $N$ grows |
| **Short-term fairness** | Strictly deterministic, smooth stake-proportional cadence over short windows | Converges to Voting Power asymptotically, but exhibits short-term statistical variance (consecutive wins or brief starvation windows) |

## Takeaways

- **Seed selection makes or breaks VRF security.** Hashing mutable block headers invites proposer grinding; chaining solely on the previous unique VRF output $\beta_{n-1}$ plus round index closes that loophole.
- **Layer VRF strictly on proposer selection.** Keeping Tendermint's `Propose → Prevote → Precommit → Commit` state machine and `PoLC` locking intact retains proven BFT safety and fast finality while neutralizing preemptive DDoS against upcoming leaders.
- **Budget for $N$ before choosing all-to-all VRF election.** For bounded PoS validator sets, elliptic-curve verification and pre-propose exchange stay practical; scaling to thousands of validators requires switching from `max(β × VP)` broadcast to threshold-based cryptographic sortition (where only validators below a stake-weighted threshold reveal themselves).
