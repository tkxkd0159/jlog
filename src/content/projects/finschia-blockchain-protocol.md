---
title: "Finschia L1/L2 Blockchain Protocol, Consensus & Interoperability"
description: "Core protocol engineering across Finschia Layer 1 (48 merged SDK PRs), Ostracon VRF-based BFT consensus, cross-chain IBC interoperability, and a Rollkit-based Layer 2 optimistic rollup framework."
type: professional
org: "LINE Next"
role: "Software Engineer"
impact: "Engineered VRF-based BFT proposer election in Ostracon, authored 48 merged PRs in finschia-sdk, delivered bidirectional IBC interoperability with standard Cosmos chains, and built Finschia's modular L2 rollup framework."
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
  - IBC (ibc-go)
  - Rollkit
  - CosmWasm
  - gRPC / Protobuf
outcomes:
  - "Eliminated BFT proposer predictability via chained VRF election while preserving Tendermint PoLC fast finality"
  - "48 merged PRs in finschia-sdk (x/fbridge, gas refunds, dynamic block gas, PGO/AutoFDO, gRPC refactor) + CertiK audit lead"
  - "Delivered bidirectional Cosmos IBC interoperability (upstream Hermes/Cosmos PRs) and a modular Rollkit L2 rollup stack"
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

1. **Ostracon VRF-Based BFT Consensus:** Replaced deterministic Tendermint Round-Robin proposer selection with Verifiable Random Function (VRF) election to neutralize targeted DDoS and censorship while retaining `PoLC` fast finality.
2. **Finschia Core L1 (`finschia-sdk`):** Authored **48 merged PRs** spanning cross-chain bridging (`x/fbridge`), fee/gas economics, Go PGO/AutoFDO compiler optimization, and gRPC server architecture, and led the external **CertiK** security audit.
3. **Cross-Chain IBC Interoperability:** Integrated `ibc-go` and patched protocol/relayer incompatibilities across `finschia-sdk`, `Ostracon`, and the Rust `Hermes` relayer to enable trust-minimized ICS-20 transfers with vanilla Cosmos SDK chains.
4. **Finschia L2 Rollup Framework:** Built an optimistic Layer 2 rollup stack on Rollkit (`finschia-rdk`) anchored to custom L1 Data Availability, Canonical/State Commitment Chain, and fraud-proof Settlement modules.

## Problem Statement & Constraints

- **Proposer predictability in BFT consensus:** Standard Tendermint's deterministic Round-Robin schedule exposes upcoming block proposers in advance, inviting targeted DDoS and transaction censorship.
- **L1 fee friction & node performance:** Upfront non-refundable gas limits penalized users for conservative fee estimation, static `max_block_gas` required manual governance tuning under traffic swings, and node binaries left production inlining/devirtualization gains on the table.
- **Non-standard stack breaking IBC:** Divergences in `Ostracon` consensus headers/public keys and `finschia-sdk` RPC/event schemas broke off-the-shelf `07-tendermint` light clients and standard Cosmos relayers.
- **App-chain bootstrapping overhead:** Launching isolated execution environments for `token`, `collection`, and CosmWasm apps needed L1-inherited data availability and native `FNSA` gas bridging without spinning up separate validator sets.

## Role & Ownership

- **Consensus & L1 core development:** Designed and implemented VRF proposer election in Ostracon; implemented `x/fbridge`, post-execution unused gas refunds, dynamic max block gas adjustment, `lbm-proxy` permissioned `TxFilterDecorator`, concurrent `grpc-gateway` refactoring, and Go 1.20 PGO/AutoFDO pipelines; led the CertiK audit and contributed upstream bug fixes to `cosmos/cosmos-sdk`.
- **IBC & L2 Rollup engineering:** Resolved Ostracon/Finschia light-client, protobuf, and event-parser mismatches; contributed upstream patches to `informalsystems/hermes`; built the L1 `L2 Module` (`Rollup`, `DA`, `Settlement`), custom Rollkit DA Layer Client, IBC native token bridge flow, and multi-chain E2E test harnesses; conducted protocol research on finality, forced inclusion, and shared sequencing.

## Architecture & Key Decisions

```mermaid
flowchart TB
    subgraph L2["Finschia L2 Rollups (finschia-rdk / Rollkit)"]
        Seq["L2 Sequencer<br/>token · collection · CosmWasm"]
        Prover["L2 Prover / Challenger<br/>Batch Re-Execution & Fraud Proofs"]
    end

    subgraph L1["Finschia Layer 1 (finschia-sdk)"]
        L2Mod["L1 L2 Module<br/>Rollup Registry · DA (CC/SCC) · Settlement"]
        Core["Core Modules<br/>x/fbridge · Gas Refund · Dynamic Block Gas"]
        IBC["IBC (ibc-go · 07-tendermint)"]
        Ostracon["Ostracon BFT Consensus<br/>Chained VRF Election + PoLC Locking"]
    end

    Ext["Standard Cosmos SDK Chains<br/>(via Patched Hermes Relayer)"]

    Seq -->|"Append Batch (DA Client)"| L2Mod
    Prover -->|"Retrieve Batch / InitiateChallenge"| L2Mod
    Seq <-->|"Native FNSA (ibc-transfer)"| IBC
    IBC <-->|"Bidirectional ICS-20 Packets"| Ext
    L2Mod & Core & IBC --> Ostracon
```

| Decision | Chosen | Alternative Rejected | Trade-Off Accepted |
| --- | --- | --- | --- |
| VRF seed derivation | Chain solely from prior winning VRF output: $\alpha_n = \operatorname{Hash}(\beta_{n-1} \parallel \text{round})$, weighted by `beta * VP` | Hashing mutable previous block headers or keeping Round-Robin | Pre-propose EC verification and $O(N^2)$ broadcast overhead, completely eliminating proposer content grinding and schedule predictability |
| L1 gas UX & throughput | Post-execution unused gas refund + congestion-driven dynamic `max_block_gas` | Static governance-only block gas and full limit burn | Slight per-tx accounting overhead, eliminating overestimation penalties and manual governance lag |
| IBC compatibility strategy | Align Ostracon protobuf pubkeys/PEG event parser + upstream fault-tolerant Hermes relayer patches | Maintaining a closed, Finschia-only relayer fork | Deeper cross-repo protocol debugging, enabling standard ecosystem relayers to bridge Finschia and Cosmos chains |
| L2 data availability & gas | Persist L2 batches in L1 `DA` module (`CC`/`SCC`) + bridge native `FNSA` via `ibc-transfer` | Standalone L2 gas tokens and off-chain custody bridges | L1 block-space cost scales with batch frequency, inheriting L1 DA/settlement security and unified token UX |

## Implementation Highlights

- **AutoFDO production build loop:** Collected live 30 s CPU `pprof` profiles from production nodes under representative traffic, merged them into `default.pgo`, and built releases with `go build -pgo=auto` to continuously align compiler inlining with real workloads.
- **Upstream Cosmos & Hermes fixes:** Enforced strict `--offline` transaction signing in Cosmos SDK ([cosmos-sdk #15123](https://github.com/cosmos/cosmos-sdk/pull/15123)), reported `gaskv` iterator double-charge/under-charge discrepancies ([#15854](https://github.com/cosmos/cosmos-sdk/issues/15854)), and merged bounded block event-sourcing retry recovery and CometBFT 0.34 pull-mode fixes into Hermes ([hermes #3906](https://github.com/informalsystems/hermes/pull/3906), [#3911](https://github.com/informalsystems/hermes/pull/3911)).

## Results & Verification

- **48 merged PRs in `finschia-sdk`**, plus merged contributions in `Finschia/ostracon`, `informalsystems/hermes`, and `cosmos/cosmos-sdk`, backed by completed CertiK security auditing.
- **Repeatable multi-chain E2E verification:** Automated local/CI harnesses running Finschia alongside vanilla Cosmos SDK chains (`gaia` / `simd`) validating `07-tendermint` client updates, 4-way channel handshakes, bidirectional ICS-20 transfers, acknowledgements, and packet timeouts.

## Lessons Learned

- **Decouple randomness seeds from mutable block data:** Any VRF seed derived from transaction hashes or timestamps lets the current proposer grind variations to bias the next election; chaining unique VRF proofs closes that vector cleanly.
- **Protocol forks pay compound tax at interoperability boundaries:** Every subtle divergence in protobuf key registration or Tendermint query grammar surfaces immediately when cryptographic light clients and external relayers verify state.

## References

- [Eliminating Proposer Predictability in Tendermint BFT Consensus with VRF](/posts/vrf-based-proposer-election-in-bft-consensus/)
- [Designing a Modular L2 Rollup on a Cosmos-Based L1](/posts/designing-a-modular-l2-rollup-on-cosmos-l1/)
- [Open Source Contributions](/contributions/#open-source)
