---
title: "Supernova"
description: "I designed and built a Cosmos appchain where users could trade shares of staked assets while rewards compounded on the original chains."
type: personal
org: "Personal"
role: "Protocol Designer and Developer"
impact: "I built Supernova end to end. Our liquid staking protocol won first place in the Interoperability track at HackAtom Seoul 2022 (about US$50,000)."
startDate: "2022-03"
endDate: "2023-02"
domains:
  - Liquid Staking
  - Blockchain Interoperability
stack:
  - Go (core and bot)
  - Docker
  - Cosmos SDK
  - IBC
  - Interchain Accounts
  - CosmWasm
outcomes:
  - "Coordinated staking workflows across more than 10 blockchains concurrently"
  - "Won the Interoperability track at HackAtom Seoul 2022 (about US$50,000)"
  - "Reached 6,146 users on the second of two public testnets"
tags:
  - liquid-staking
  - cosmos-sdk
  - ibc
  - go
  - blockchain
featured: false
draft: false
---

## Overview & TL;DR

On our [second testnet](https://medium.com/supernovazone/how-to-drink-champagne-2-b9d5fa899926), you could finish staking ATOM, close the confirmation dialog and still have no snATOM to spend. We delayed issuing those shares because the pool might have earned rewards that Supernova hadn’t recorded yet. Minting at the old rate would give you some of the previous stakers’ earnings.

I built Supernova end to end, from the staking protocol and chain software to the swap and withdrawal flows we tested with users. The [system design post](/posts/designing-cross-chain-liquid-staking-for-supernova/) follows a 101 ATOM deposit through that wait, shows why it buys 100 shares in the example and compares the two ways to cash out.

## Problem Statement & Constraints

The [idea behind Supernova](https://medium.com/supernovazone/introducing-supernova-a3eae1707100) was to let a staker use the value of a delegation without having to unwind it. For ATOM, that meant keeping the stake on Cosmos Hub and issuing a transferable share on Supernova.

The Hub knew how much ATOM was delegated. Supernova knew who held the shares. A deposit, a change in the value of the stake and a request to redeem shares could all cross in flight. And because the pool delegated through a shared account, users also shared the Hub’s [limit on simultaneous unbonding entries](https://github.com/cosmos/cosmos-sdk/blob/v0.45.9/x/staking/keeper/delegation.go#L264-L274).

## Role & Ownership

I owned the protocol design and implementation through both public testnets. I built the Cosmos SDK appchain, integrated token transfers and Interchain Accounts, and implemented the share accounting that connected deposits, reward compounding, swaps and batched withdrawals.

I also built the event-driven bot for real-time asset brokerage, automated compounding and continuous price aggregation. It coordinated work across more than ten blockchains concurrently. I used Go for the chain and bot, Docker for packaging and CosmWasm for the swap contract.

## Architecture & Key Decisions

Supernova controlled an [Interchain Account](https://raw.githubusercontent.com/cosmos/ibc/main/spec/app/ics-027-interchain-accounts/README.md) on each host chain. The bot initiated operations through Supernova. Relayers carried packets and proofs between chains. The host chain executed the staking transactions.

In the ATOM pool, wATOM represents ATOM transferred to Supernova. Each snATOM represents a share of the stake on the Hub.

```mermaid
flowchart TD
    User["Staker"] <-->|"Deposit or redeem"| App["Supernova appchain"]
    User <-->|"Trade snATOM for wATOM"| Swap["Swap pool on Supernova"]
    Bot["Go bot"] -->|"Request staking and update oracle"| App
    App <-->|"IBC transfers"| Hub["Cosmos Hub"]
    App -->|"Control via IBC"| Account["Pool account on the Hub"]
    Account -->|"Delegate or unbond"| Hub
    Hub -.->|"Stake and rewards"| Bot
```

| Decision | Benefit | Cost |
| --- | --- | --- |
| Wait for both acknowledgments and a new valuation before minting | Earlier stakers keep the rewards from their interval | New depositors wait to use their shares |
| Batch redemptions through a shared account | Many requests consume one unbonding entry per batch and validator | A user who misses a batch waits for the next one |
| Offer a separate swap pool | A holder can sell shares while the ATOM stays delegated | The price depends on how much liquidity the pool has |

## Implementation Highlights

**Deposits.** I separated staking from share issuance. Supernova checked that the transfer and delegation had both succeeded, then waited for a new valuation of the pool. A fresh market quote alone couldn’t tell me how much ATOM backed each share.

**Compounding.** The bot requested a reward withdrawal and a new delegation in one host-chain transaction. The next valuation reflected the additional stake, so a holder could earn more ATOM without receiving more snATOM.

**Exits.** I gave holders two paths. Redeeming burned the shares and created a claim on a batch of unbonding ATOM. Selling sent the shares to a swap contract that paid wATOM from its own reserves. Only the first path reduced the delegation on the Hub.

## Results & Verification

Our team took first place in the [Interoperability track at HackAtom Seoul 2022](https://www.buidl.asia/hackatomseoul2022). We received the Interchain Prize of [6,250 ATOM](https://medium.com/supernovazone/faq-from-discord-dcd0a5279028), valued by the organizer at about US\$50,000.

We ran two public testnets. [The second drew 6,146 users from 107 countries](https://medium.com/supernovazone/champagne2-highlights-and-updates-baa6f44a9b12). Participants tried staking, claiming, redeeming and swapping. In February 2023, [the team closed the project](https://medium.com/supernovazone/supernova-closing-announcement-a42ed1f4e5fe) before launching mainnet.

## Lessons Learned

Users told us it was inconvenient to come back and click **Claim**. We needed a fresh valuation, but the user didn’t need to be there when it arrived. The team proposed claiming automatically once the deposit qualified.

## References

- [Designing Cross-Chain Liquid Staking for Supernova](/posts/designing-cross-chain-liquid-staking-for-supernova/)
- [Second testnet results and user feedback](https://medium.com/supernovazone/champagne2-highlights-and-updates-baa6f44a9b12)
