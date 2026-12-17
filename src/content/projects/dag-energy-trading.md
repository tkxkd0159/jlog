---
title: "DAG-Based Real-Time P2P Energy Trading"
description: "For my master’s thesis at Korea University, I built a smart grid prototype for households to trade surplus electricity as it became available."
type: professional
org: "Korea University"
role: "Master’s Researcher"
impact: "Measured about 157 ms mean transaction confirmation time in a 20-validator simulation and designed a separate process for verifying electricity delivery."
startDate: "2021-03"
endDate: "2021-12"
domains:
  - Distributed Ledgers
  - Smart Grids
stack:
  - Python
  - Flask
  - WebSockets
  - LevelDB
  - SQLite
  - IPFS
  - OpenCV
outcomes:
  - "Built a peer-to-peer trading prototype with a DAG ledger and a grid simulator"
  - "Separated agreement on trade terms from evidence of physical delivery"
  - "Measured about 157 ms mean confirmation time with 20 simulated validators"
tags:
  - distributed-systems
  - consensus
  - dag
  - smart-grid
  - python
featured: false
draft: false
---

## Overview & TL;DR

A household with rooftop solar can sell surplus electricity to a neighbor. The ledger can record what they agreed to, but how does the buyer know the seller actually delivered it?

I built a trading prototype for my master’s thesis and designed a protocol with two distinct checks. Peers validate the transaction. A separate group of observers checks meter readings against the agreed terms.

## Problem Statement & Constraints

The amount of electricity available from a small generator can change after a day-ahead commitment. I wanted households to offer surplus power when it became available. A trade in one neighborhood should be able to enter the ledger while another neighborhood is processing an unrelated trade.

A second constraint was connectivity. If two regions temporarily lose contact, each can accumulate a local trading history. Reconnecting them raises a harder question than storing both histories. What if two buyers have claims on the same surplus?

## Role & Ownership

I designed the ledger and the Proof of Adaptive Authority (PoAA) protocol. I built the Python prototype, including the Flask interface, peer communication over WebSockets, account storage, the ledger and an OpenCV simulator for the grid and its network connections.

## Architecture & Key Decisions

```mermaid
flowchart TD
    Seller["Household with surplus power"] --> Offer["Signed offer in IPFS"]
    Offer -->|"Content identifier"| Ledger["DAG ledger"]
    Buyer["Buyer"] -->|"Purchase"| Ledger
    Peers["Transaction validators"] -->|"Signed votes"| Ledger
    Ledger --> Terms["Certificate of Energy Transfer"]
    Terms --> Verify["Delivery check"]
    Meter["Smart meter readings"] --> Verify
    Verify --> Outcome["Fulfillment or dispute"]
```

| Decision | Benefit | Trade-off |
| --- | --- | --- |
| Let each transaction reference earlier transactions in a directed acyclic graph | Independent trades can enter the graph concurrently | The graph can represent conflicting claims and needs a rule to resolve them |
| Put signed documents in IPFS and store their content identifiers in the ledger | Peers can check a retrieved document against the recorded identifier | Someone must keep the document available |
| Assign transaction validation and delivery verification to separate roles | Ledger participants can validate trades without direct access to meters | Settlement depends on the quality of the meter data and the observers |

## Implementation Highlights

**Following one trade.** A seller signs an Energy Trading Proposal. The marketplace indexes its content identifier so a buyer can find the offer and submit a purchase. Once the purchase is confirmed, a Certificate of Energy Transfer records the buyer’s claim. The proposal and the certificate each have their own identifier.

**Two roles in PoAA.** I called the transaction validators *taggers*. They sign an approval, rejection or pending decision. The *hub watchers* compare metering data with the contract when delivery is due. I proposed starting with a consortium of energy providers as watchers and opening the role to participants with an established trading history.

**Prototype storage.** I used LevelDB for the graph and SQLite for local account state. Keeping the graph separate let me model how transactions from disconnected regions could reference earlier trades when peers reconnected.

## Results & Verification

In a simulation with **20 validators**, I measured a mean transaction confirmation time of **about 157 ms**. The measurement ends at ledger confirmation. A buyer may have to wait until the delivery interval ends to verify the meter readings.

The prototype let me exercise the trading path and simulate regional disconnections. A utility deployment would also need to validate meter integration and resolve competing claims across partitions before settling a trade.

## Lessons Learned

A graph can retain both sides of a partition. It cannot decide which of two buyers should receive the last available unit of energy. I would test that case explicitly before using confirmation latency to judge a settlement protocol.

## References

- [energyDAG source code and simulator](https://github.com/tkxkd0159/energyDAG)
- [Master’s thesis and related publications](/contributions/#publications)
