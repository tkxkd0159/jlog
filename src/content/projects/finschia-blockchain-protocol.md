---
title: "Finschia L1/L2 Blockchain Protocol, Consensus & Interoperability"
description: "Finschia consensus, 48 merged SDK pull requests, bidirectional Cosmos IBC tests and a Rollkit proof of concept."
type: professional
org: "LINE Next"
role: "Software Engineer"
impact: "Authored 48 merged Finschia SDK pull requests, tested bidirectional ICS-20 transfers and implemented batch and state commitment support for a Rollkit proof of concept."
startDate: "2022-01"
endDate: "2024-07"
domains:
  - Distributed Consensus
  - Blockchain Protocols
  - Cross-Chain & Layer-2 Systems
stack:
  - Go
  - Rust (Hermes Relayer)
  - Cosmos SDK (finschia-sdk)
  - Ostracon BFT (VRF)
  - IBC
  - Rollkit
  - CosmWasm
  - gRPC / Protobuf
outcomes:
  - "Developed VRF-based proposer election to limit advance knowledge of future leaders in Tendermint-style BFT"
  - "48 merged SDK pull requests across bridging, fee handling, server architecture and tooling"
  - "Verified bidirectional transfers with standard Cosmos SDK chains and contributed upstream Hermes fixes"
tags:
  - consensus
  - blockchain
  - distributed-systems
  - go
  - ibc
  - rollup
  - cosmos-sdk
  - cryptography
featured: false
draft: false
---

## Overview & TL;DR

Engineered core consensus, Layer 1 state-machine modules, cross-chain interoperability, and Layer 2 scaling across the **Finschia** blockchain ecosystem:

1. **Ostracon VRF-Based BFT Consensus:** Developed an internal VRF-based alternative to weighted round-robin scheduling. The design goal was to shorten the time a future leader is identifiable while preserving the voting and locking rules.
2. **Finschia SDK.** My 48 merged pull requests span bridging, gas accounting, server changes, tooling and backports.
3. **Cross-Chain IBC Interoperability:** Integrated `ibc-go` and patched protocol/relayer incompatibilities across `finschia-sdk`, `Ostracon`, and the Rust `Hermes` relayer to enable trust-minimized ICS-20 transfers with vanilla Cosmos SDK chains.
4. **L2 proof of concept.** Our team integrated Rollkit execution with L1 batch publication, a rollup registry and a settlement demonstration.

## Problem Statement & Constraints

- **Proposer predictability in BFT consensus:** Standard Tendermint's deterministic Round-Robin schedule exposes upcoming block proposers in advance, inviting targeted DDoS and transaction censorship.
- **L1 fee friction & node performance:** Upfront non-refundable gas limits penalized users for conservative fee estimation, static `max_block_gas` required manual governance tuning under traffic swings, and node binaries left production inlining/devirtualization gains on the table.
- **Non-standard stack breaking IBC:** Divergences in `Ostracon` consensus headers/public keys and `finschia-sdk` RPC/event schemas broke off-the-shelf `07-tendermint` light clients and standard Cosmos relayers.
- **App-chain bootstrapping overhead:** Launching isolated execution environments for `token`, `collection`, and CosmWasm apps needed L1-inherited data availability and native `FNSA` gas bridging without spinning up separate validator sets.

## Role & Ownership

- **Consensus and core SDK.** I developed internal VRF proposer election, implemented bridge transfers, unused gas refunds and dynamic block gas limits, and worked on the gRPC gateway and Go profile-guided builds. I also coordinated the external CertiK audit.
- **Interoperability and rollups.** I worked on light-client compatibility, upstream relayer fixes, the Rollkit DA client, IBC transfer flows and multi-chain tests. My L1 contributions included [Canonical Chain batches](https://github.com/Finschia/finschia-sdk/pull/1088) and [State Commitment Chain support](https://github.com/Finschia/finschia-sdk/pull/1100). Other team members authored the [registry](https://github.com/Finschia/finschia-sdk/pull/1034) and [settlement module](https://github.com/Finschia/finschia-sdk/pull/1048).

## Architecture & Key Decisions

```mermaid
flowchart TB
    subgraph L2["L2 proof of concept (Rollkit)"]
        Seq["L2 Sequencer<br/>token · collection · CosmWasm"]
        Prover["L2 Prover / Challenger<br/>Batch Re-Execution & Fraud Proofs"]
    end

    subgraph L1["Finschia Layer 1 (finschia-sdk)"]
        L2Mod["L1 registry, DA and settlement demo"]
        Core["Core Modules<br/>x/fbridge · Gas Refund · Dynamic Block Gas"]
        IBC["IBC (ibc-go · 07-tendermint)"]
        Ostracon["Ostracon BFT Consensus<br/>VRF Election + PoLC Locking"]
    end

    Ext["Standard Cosmos SDK Chains<br/>(via Patched Hermes Relayer)"]

    Seq -->|"Append Batch (DA Client)"| L2Mod
    Prover -->|"Retrieve batch and start challenge"| L2Mod
    Seq <-->|"Native FNSA (ibc-transfer)"| IBC
    IBC <-->|"Bidirectional ICS-20 Packets"| Ext
    L2Mod & Core & IBC --> Ostracon
```

| Decision | Chosen | Alternative Rejected | Trade-Off Accepted |
| --- | --- | --- | --- |
| Proposer selection | Verifiable randomness for leader selection | Deterministic weighted round-robin | Limits schedule lookahead at the cost of proof verification and more variable gaps between turns |
| L1 gas UX & throughput | Post-execution unused gas refund + congestion-driven dynamic `max_block_gas` | Static governance-only block gas and full limit burn | Slight per-tx accounting overhead, eliminating overestimation penalties and manual governance lag |
| IBC compatibility strategy | Align Ostracon protobuf pubkeys/PEG event parser + upstream fault-tolerant Hermes relayer patches | Maintaining a closed, Finschia-only relayer fork | Deeper cross-repo protocol debugging, enabling standard ecosystem relayers to bridge Finschia and Cosmos chains |
| L2 data availability and gas | Publish batches and state commitments on L1, represent FNSA on L2 through IBC | Separate L2 assets and off-chain storage | L1 publication costs block space. Withdrawal safety also requires enforcing dispute outcomes. |

## Implementation Highlights

- **AutoFDO production build loop:** Collected live 30 s CPU `pprof` profiles from production nodes under representative traffic, merged them into `default.pgo`, and built releases with `go build -pgo=auto` to continuously align compiler inlining with real workloads.
- **Upstream Cosmos & Hermes fixes:** Enforced strict `--offline` transaction signing in Cosmos SDK ([cosmos-sdk #15123](https://github.com/cosmos/cosmos-sdk/pull/15123)), reported `gaskv` iterator double-charge/under-charge discrepancies ([#15854](https://github.com/cosmos/cosmos-sdk/issues/15854)), and merged bounded block event-sourcing retry recovery and CometBFT 0.34 pull-mode fixes into Hermes ([hermes #3906](https://github.com/informalsystems/hermes/pull/3906), [#3911](https://github.com/informalsystems/hermes/pull/3911)).

## Results & Verification

- **[48 merged SDK pull requests](https://github.com/Finschia/finschia-sdk/pulls?q=is%3Apr+author%3Atkxkd0159+is%3Amerged)** across the SDK, including [bridge transfers](https://github.com/Finschia/finschia-sdk/pull/1347) and the [gRPC server refactor](https://github.com/Finschia/finschia-sdk/pull/1418). The count includes build and maintenance work.
- **Repeatable multi-chain E2E verification:** Automated local/CI harnesses running Finschia alongside vanilla Cosmos SDK chains (`gaia` / `simd`) validating `07-tendermint` client updates, 4-way channel handshakes, bidirectional ICS-20 transfers, acknowledgements, and packet timeouts.

## Lessons Learned

- **Separate eligibility from finality.** A proposer proof establishes who can propose. Validators still need the block, the applicable lock evidence and a voting quorum to commit it.
- **Protocol forks pay compound tax at interoperability boundaries:** Every subtle divergence in protobuf key registration or Tendermint query grammar surfaces immediately when cryptographic light clients and external relayers verify state.

## References

- [Choosing a Tendermint Proposer with a Threshold VRF (reference design)](/posts/vrf-based-proposer-election-in-bft-consensus/)
- [How IBC Verifies Packet Delivery and Timeouts](/posts/how-ibc-verifies-packet-delivery-and-timeouts/)
- [Designing a Modular L2 Rollup on a Cosmos-Based L1](/posts/designing-a-modular-l2-rollup-on-cosmos-l1/)
- [Open Source Contributions](/contributions/#open-source)
