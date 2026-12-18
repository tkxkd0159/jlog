---
title: "Designing Cross-Chain Liquid Staking for Supernova"
description: "How I built Supernova to issue liquid staking shares, compound rewards across Cosmos chains and offer two exits with different prices and settlement times."
pubDatetime: 2023-02-15T00:00:00Z
type: system-design
tags:
  - liquid-staking
  - distributed-systems
  - cosmos-sdk
  - ibc
  - go
  - cosmwasm
  - blockchain
featured: false
draft: false
---

Suppose a staking pool holds 1,000 ATOM against 1,000 shares. The pool earns another 10 ATOM on Cosmos Hub. One block before Supernova learns about those rewards, you deposit 101 ATOM.

Both chains confirm every transaction. If I issue you 101 shares at the last published rate, **I’ve paid you almost one ATOM that somebody else earned.**

I designed and built [Supernova](/projects/supernova/) end to end. I wrote the Cosmos SDK appchain that issued the shares, connected it to the chains where the assets were staked and built the workflows for compounding, trading and redeeming those shares. The hardest part was deciding when Supernova knew enough to change a user’s balance.

Our team won the [Interoperability track at HackAtom Seoul 2022](https://www.buidl.asia/hackatomseoul2022). The 6,250 ATOM prize was worth about US\$50,000 at the organizer’s valuation. We ran [two public testnets and closed the project before mainnet](https://medium.com/supernovazone/supernova-closing-announcement-a42ed1f4e5fe). I’ll use illustrative ATOM balances to show who owns what after each transaction.

## One delegation and two ways to use it

[The problem we started with](https://medium.com/supernovazone/introducing-supernova-a3eae1707100) was that a token holder could earn staking rewards by delegating ATOM to a validator, or put that ATOM into a liquidity pool. Once delegated, the same coins were unavailable for trading. To compound the rewards manually, the holder also had to come back, withdraw them, pay transaction fees and delegate again.

I pooled the delegations so one transaction could reinvest rewards for many holders. The pool kept its ATOM staked on the Hub. Supernova issued a transferable claim on the pool. You could keep the claim, sell it or supply it to a swap pool to earn trading fees.

That last part mattered. If the only buyer for your claim was the protocol itself, you still had to wait for the validator’s unbonding period to get your liquidity back.

### What moves between chains

| Asset | ATOM example | What it represents |
| --- | --- | --- |
| Native asset | ATOM on Cosmos Hub | Coins the pool can delegate, receive as rewards or spend on the host chain |
| Wrapped asset (wAsset) | wATOM on Supernova | A voucher for ATOM transferred across chains |
| Staking share (snAsset) | snATOM on Supernova | A transferable fraction of the ATOM pool, which we called a shadow token |

One wATOM on the direct route corresponds to one escrowed ATOM. The amount of ATOM behind one snATOM changes as the pool earns rewards or suffers losses. A third number, the amount of wATOM a buyer will give you **right now**, depends on the market.

### Who controls the stake?

I used one Interchain Account (ICA) and one validator per host chain in the initial design. The ICA was the delegator. The validator participated in consensus and earned rewards for the pool. Supernova tracked the individual claims on that pooled position.

Pooling has a cost. A thousand independent depositors can concentrate their stake behind one validator. Suppose honest validators control 60% of voting power and faulty validators control 40%. The honest side has a majority, yet it falls short of the [more than two thirds required for a Tendermint commit](https://github.com/tendermint/tendermint/blob/v0.34.24/spec/README.md#L63-L74). Keeping more ATOM staked helps only if we also pay attention to who controls it.

## The boundary between Supernova and the host chain

I used Go for the core chain and the event-driven bot, Docker for packaging and CosmWasm for the swap contract. I kept the share ledger on Supernova because minting, transferring and burning snATOM all change ownership there. The Hub remained authoritative for the ICA’s spendable ATOM, delegations, accrued rewards and unbonding entries.

```mermaid
flowchart TD
    U["Holder"] <-->|"Deposit, claim or redeem"| S["Supernova staking module"]
    U <-->|"Trade shares"| P["CosmWasm swap pool"]
    B["Go bot"] -->|"Request work and report backing"| S
    S <-->|"ICS-20 transfers"| A["Pool account on the Hub"]
    S -->|"ICS-27 instructions"| A
    A <-->|"Delegate, collect rewards or unbond"| H["Hub staking and distribution"]
    H -.->|"Observe stake and rewards"| B
```

Two applications of Inter-Blockchain Communication (IBC) did different jobs.

- **[ICS-20 moved the coins](https://raw.githubusercontent.com/cosmos/ibc/main/spec/app/ics-020-fungible-token-transfer/README.md).** Sending ATOM from the Hub to Supernova escrowed the native coins and minted vouchers. Returning the vouchers along the same route burned them on Supernova and released ATOM to the designated Hub account.
- **[ICS-27 controlled the account](https://raw.githubusercontent.com/cosmos/ibc/main/spec/app/ics-027-interchain-accounts/README.md).** Supernova registered an account on the Hub and sent instructions through an IBC channel. The bot could initiate work without holding a private key for that account. The [host authenticated the ICA and checked the allowed message types](https://github.com/cosmos/ibc-go/blob/v4.2.0/modules/apps/27-interchain-accounts/host/keeper/relay.go#L91-L115).

Relayers carried packets and proofs between the chains. The receiving application returned an acknowledgment, which could contain [a successful result or an error](https://github.com/cosmos/ibc-go/blob/v4.2.0/modules/apps/27-interchain-accounts/host/ibc_module.go#L103-L123). The sending chain [verified that result against its outstanding packet](https://github.com/cosmos/ibc-go/blob/v4.2.0/modules/core/04-channel/keeper/packet.go#L441-L494).

A successful delegation acknowledgment answers “Did the Hub execute this instruction?” It doesn’t tell Supernova how much the entire pool owns after other deposits, rewards or validator penalties. For that I used an oracle, a bot that periodically observed the host position and reported its backing to Supernova. The share calculation depended on the accuracy and timing of those reports.

| Decision | Alternative | Consequence |
| --- | --- | --- |
| Control a pooled ICA from Supernova | Have each user manage a separate delegation | One reward operation serves many holders, who also share the account’s withdrawal limits |
| Wait for the next valuation before minting | Issue shares as soon as delegation succeeds | New arrivals wait, and earlier holders keep the rewards from their interval |
| Combine withdrawals into batches | Undelegate once per user | A burst of requests can use one unbonding entry, at the cost of waiting for the batch |
| Give sellers a separate swap pool | Make every exit go through redemption | Sellers can exit immediately if liquidity providers accept the price and inventory risk |

## Why a deposit of 101 ATOM buys 100 shares

Return to the deposit just before the oracle update. If I mint at the old rate of one ATOM per share, the pool ends up with 1,111 ATOM backing 1,101 shares. Your 101 shares are now worth

$$
101 \times \frac{1{,}111}{1{,}101} \approx 101.917\ \text{ATOM}.
$$

Existing holders have a claim on only 1,009.083 of the 1,010 ATOM they owned before you arrived. The shortfall is precisely your windfall. A longer gap between oracle updates lets more unreported rewards accumulate. Updating more frequently shrinks the usual gap but still leaves a last block before each update.

### Lazy minting

I wanted each interval’s gain or loss to accrue to the stake present for the whole interval. If a deposit is staked during oracle version $t$, its owner can claim shares at $t+1$ or later, once both cross-chain operations have succeeded. We called this **lazy minting**.

Let $V$ be the settled backing attributable to the existing $S$ shares. Exclude new principal awaiting shares and amounts already owed to withdrawing holders. For a new deposit $D$, the exchange rate $q$ and the number of shares to issue $m$ are

$$
q = \frac{V}{S}, \qquad m = \frac{D}{q}.
$$

For a funded pool with positive backing, ignoring fees and rounding, I can check the result with one equality.

$$
\frac{V+D}{S+m} = \frac{V}{S}.
$$

**Issuing the shares must leave the value of every existing share unchanged.** The ledger below shows how that works if you claim at the first eligible update.

| Event | Backing for existing shares (ATOM) | Pending ATOM | snATOM supply | ATOM per snATOM |
| --- | ---: | ---: | ---: | ---: |
| Last published rate | 1,000 | 0 | 1,000 | 1.00 |
| Settle the 10 ATOM reward | 1,010 | 101 | 1,000 | 1.01 |
| Mint 100 shares for you | 1,111 | 0 | 1,100 | 1.01 |
| Compound another 11 ATOM one interval later | 1,122 | 0 | 1,100 | 1.02 |

The pending 101 ATOM can already be delegated on the Hub. If I divide the entire remote stake by the old share count, I mistake your principal for yield. Separating the two gives you $101 / 1.01 = 100$ snATOM. One interval later those shares represent 102 ATOM. You earned one ATOM and the original holders kept the first ten.

The same rule works in reverse. Suppose the Hub penalizes the validator and the original 1,000 ATOM falls to 990. Someone arriving with 99 ATOM should get 100 shares at 0.99 each. Minting only 99 at the stale rate would make that depositor absorb part of a loss that happened before they joined.

### Two acknowledgments and a new valuation

Start with 101 wATOM in your wallet on Supernova. To stake it, I first have to return it to the Hub with the pool’s ICA as the recipient. Only then can the ICA delegate it.

```mermaid
sequenceDiagram
    participant U as Depositor
    participant S as Supernova
    participant B as Go bot
    participant H as Cosmos Hub
    U->>S: Deposit 101 wATOM
    S->>H: Return vouchers to fund the ICA
    H-->>S: Transfer succeeded
    B->>S: Request delegation
    S->>H: Delegate 101 ATOM via ICA
    H-->>S: Delegation succeeded
    B->>H: Read stake and rewards
    B->>S: Publish next valuation
    U->>S: Claim
    S-->>U: Issue 100 snATOM
```

Each condition rules out a different mistake. Without the transfer result, the ICA might never have received the deposit. Without the delegation result, the ATOM might still be sitting idle. Without a new valuation, I could give you part of the previous interval’s return.

A useful test is to let the transfer succeed during version 40, advance the oracle to 41, then execute the delegation. A check against the version when you clicked **Deposit** would already pass. But the observation at 41 predates the delegation. The relevant interval starts with staking. In this example I’d expect the claim to wait for version 42 and check that the observation covers the delegation.

### What happens when a reply goes missing?

Consider the difference between resending a proof and submitting a new financial instruction. IBC identifies an outstanding packet by its source port, channel and sequence. Sending another delegation creates a different packet. If the first delegation succeeded and the ICA has enough pooled ATOM, the second can succeed too.

| Last known result | Where the funds may be | What I’d check before proceeding |
| --- | --- | --- |
| Transfer sent, no acknowledgment | In transit or already in the ICA | Resolve the original packet |
| Transfer failed or timed out with proof | Refunded to the sending account on Supernova | Match the refund to the pending deposit |
| Transfer succeeded, delegation failed | Available on the Hub | Reconcile the ICA balance and retry only the failed operation |
| Delegation succeeded, oracle stalled | Already earning rewards | Keep the claim pending until the valuation catches up |
| Wallet lost the claim response | Shares may already be in the wallet | Check whether the deposit has been consumed |

A local timer gives me no basis for releasing funds. For an ordinary [IBC timeout](https://github.com/cosmos/ibc-go/blob/v4.2.0/modules/core/04-channel/keeper/timeout.go#L63-L125), the sender needs evidence from the destination that the deadline passed without delivery. [ICS-20 refunds a proven timeout or an error acknowledgment](https://github.com/cosmos/ibc-go/blob/v4.2.0/modules/apps/transfer/keeper/relay.go#L374-L402). A failed ICA delegation leaves the earlier, successful transfer intact.

I covered the underlying [packet proofs and timeout rules](/posts/how-ibc-verifies-packet-delivery-and-timeouts/) separately. The application-level consequence is that each deposit needs to be traceable across both packets and the eventual share claim.

## Compounding across more than ten chains

I ran three kinds of work concurrently in the Go bot. Asset brokerage reacted to deposits and withdrawals. Reward collection reinvested earnings on each host chain. Price aggregation continuously collected market data. While one chain was confirming a delegation, another could be ready to return an unbonded balance.

A single loop that waited for each remote acknowledgment would have made every chain wait for the slowest one. The event-driven design let me start independent transactions across more than ten blockchains at a time. I could cut the delay between an event and the next submission. Each host still determined when a transaction committed.

I also kept two prices separate. A market quote told me what a seller could get for snATOM. The staking exchange rate told me how much ATOM backed each share. A fresh quote could arrive while the oracle was offline. Using it to price a mint would let a temporary shortage of swap liquidity change how much of the delegation belonged to new depositors.

### Withdrawing and reinvesting in one transaction

Take the 11 ATOM of rewards in the last row of the ledger. To reinvest them for every holder at once, we [combined withdrawal and delegation in one host transaction](https://medium.com/supernovazone/supernova-closing-announcement-a42ed1f4e5fe).

```mermaid
sequenceDiagram
    participant B as Go bot
    participant S as Supernova
    participant H as Cosmos Hub
    B->>S: Request compounding
    S->>H: Submit one ICA transaction
    H->>H: Withdraw delegation rewards
    H->>H: Delegate 11 ATOM
    H-->>S: Both messages succeeded
    B->>H: Read the new position
    B->>S: Report 1,122 ATOM of backing
```

The [ICA host in `ibc-go` v4.2.0](https://github.com/cosmos/ibc-go/blob/v4.2.0/modules/apps/27-interchain-accounts/host/keeper/relay.go#L41-L89) executes the messages in order against a cached state. It commits the writes only when both succeed. If delegation fails, withdrawal rolls back too. If both succeed and the acknowledgment gets delayed, the Hub already has the new delegation. Supernova still needs the updated valuation.

There’s a detail hidden in “delegate the rewards.” The SDK’s [`MsgDelegate` takes an explicit amount](https://github.com/cosmos/cosmos-sdk/blob/v0.45.9/proto/cosmos/staking/v1beta1/tx.proto#L81-L92). The [distribution module calculates the payout at execution and truncates fractional base units](https://github.com/cosmos/cosmos-sdk/blob/v0.45.9/x/distribution/keeper/delegation.go#L139-L181). An earlier estimate can leave a residual balance or request more than is available.

With a shared account, even a successful transaction deserves a second look. If the bot expects 11 ATOM but the withdrawal produces 10, an idle ATOM from another deposit could cover the difference. A successful acknowledgment proves the messages ran. I’d reconcile the change in both liquid and delegated balances before attributing the entire increase to rewards.

### Compounding while Supernova is offline

A Supernova upgrade or a broken IBC channel needn’t stop a live Hub from paying rewards. I designed a second route that starts on the Hub. It requires an authorization set up **before** the interruption.

The pool account grants a keeper permission to perform particular actions on its behalf. Here a keeper means an authorized operator, potentially a multisig or an account controlled by a decentralized autonomous organization. The [Cosmos SDK `authz` module](https://github.com/cosmos/cosmos-sdk/blob/v0.45.9/x/authz/spec/01_concepts.md) supports grants scoped to message types and staking grants restricted to particular validators.

```mermaid
sequenceDiagram
    participant K as Keeper
    participant H as Cosmos Hub
    participant S as Supernova
    Note over H,S: Controller path unavailable
    K->>H: Execute under existing grants
    H->>H: Check grants and withdraw rewards
    H->>H: Delegate the authorized amount
    H-->>K: Host transaction result
    Note over H,S: Supernova resumes
    H-->>S: Bot reports the reconciled position
```

The keeper submits [`MsgExec` on the Hub](https://github.com/cosmos/cosmos-sdk/blob/v0.45.9/x/authz/spec/03_messages.md). A missing, revoked or expired grant prevents execution. With a valid grant, compounding can proceed while minting on Supernova remains unavailable. A halted Hub stops both routes.

The handoff back to normal operation deserves care. A delayed ICA result and a keeper transaction may both change the same account. I’d first reconcile the completed transactions, the remaining rewards and the delegated balance, then publish a fresh valuation before resuming automated compounding.

## Why redemptions ran in batches

Your 100 snATOM now represent 102 ATOM. You can redeem them even if you bought the shares from someone else. The holder surrenders the shares on Supernova, and Supernova burns them and records a withdrawal claim. That claim must stay separate from the backing of the remaining shares.

Take the ledger immediately after the burn. There are 1,000 snATOM left and 102 ATOM owed to you. The Hub might still report 1,122 ATOM delegated until the next batch starts. Subtracting your claim leaves the right rate for everyone else.

$$
\frac{1{,}122 - 102}{1{,}100 - 100} = 1.02.
$$

Counting all 1,122 ATOM would suddenly raise the rate to 1.122 without the pool earning anything. This is the same accounting mistake as counting pending deposits, this time on the way out.

### How many requests can one account submit?

The SDK [limits concurrent unbonding entries for each delegator and validator pair](https://github.com/cosmos/cosmos-sdk/blob/v0.45.9/x/staking/keeper/delegation.go#L264-L274). If the limit is ten, ten small withdrawals could block an eleventh even when the pool has more than enough stake to pay everyone. This is a queueing problem before it becomes a liquidity problem.

I grouped requests into one undelegation per nonempty batch for the pair. Let $U$ be the unbonding period, $M$ the entry limit and $B$ the interval between batches. If each slot frees up exactly at maturity, a continuous stream of nonempty batches occupies $\lceil U/B \rceil$ slots. The capacity constraint is

$$
\left\lceil \frac{U}{B} \right\rceil \le M
\quad\Longleftrightarrow\quad
U \le BM.
$$

For a schedule in whole days, measure $U$ in days and round the minimum interval up. A user who just missed a batch waits nearly a full interval before unbonding even starts. At the shortest feasible interval, that gives the following planning estimate.

$$
B_{\min}=\left\lceil\frac{U}{M}\right\rceil,
\qquad W_{\max}=B_{\min}+U.
$$

For a 21-day unbonding period, here’s what happens if users keep filling every batch.

| Interval | Overlapping entries | With 7 slots | With 10 slots |
| --- | ---: | --- | --- |
| 1 day | 21 | Full before maturity | Full before maturity |
| 2 days | 11 | Full before maturity | Full before maturity |
| 3 days | 7 | Exactly at capacity | 3 spare slots |

With a ten-entry limit and a two-day schedule, the account submits on days 0, 2, 4 and so on through day 18. The eleventh batch arrives on day 20. The first entry won’t mature until day 21. Adding workers can’t create that missing slot.

The three-day schedule gives a nominal wait of **up to 24 days**. With three ICAs taking turns, the pool could start a batch every day while each account still submits every third day. Each would need enough delegated stake for its assigned withdrawals. Otherwise a free slot on one account does nothing for an overloaded account.

### Following a batch back to Supernova

```mermaid
sequenceDiagram
    participant U as Holder
    participant S as Supernova
    participant H as Cosmos Hub
    U->>S: Redeem 100 snATOM
    S->>S: Burn shares and record claim
    Note over S: Collect withdrawals for this batch
    S->>H: Undelegate the batch via ICA
    H-->>S: Unbonding started
    Note over H: Wait for maturity
    S->>H: Instruct ICA to send released ATOM
    H-->>S: ICA initiated the transfer
    H->>S: Deliver the ICS-20 packet
    S-->>H: Acknowledge receipt
    U->>S: Collect the funded claim
    S-->>U: Pay 102 wATOM
```

The bot initiates two ICA calls. The first [creates the unbonding entry](https://github.com/cosmos/cosmos-sdk/blob/v0.45.9/x/staking/keeper/delegation.go#L801-L834). After the Hub [processes mature entries at the end of a block](https://github.com/cosmos/cosmos-sdk/blob/v0.45.9/x/staking/keeper/val_state_change.go#L34-L57), the second starts an ICS-20 transfer back to Supernova.

The ICA acknowledgment and the incoming transfer can reach Supernova in either order. The acknowledgment confirms that the Hub initiated the transfer. The transfer actually funds the claims. If it times out, the refund goes to the sending account on the Hub. The shares have already been burned, so the user’s unpaid claim must survive that failure.

The 24 days cover batching and unbonding only. A slot maturing in the current block can still be occupied when transactions execute. Chain halts, delayed relays and a missed batch can all extend the wait. The [second testnet](https://medium.com/supernovazone/how-to-drink-champagne-2-b9d5fa899926) used a two-hour batch interval and a twelve-hour unbonding period so users could exercise both stages.

### When less ATOM comes back

There are two ways the 102 ATOM estimate can be too high. The validator may already have lost stake when Supernova prices the burn against an old observation. Or the Hub can [slash an unbonding entry for an earlier validator infraction](https://github.com/cosmos/cosmos-sdk/blob/v0.45.9/x/staking/keeper/slash.go#L173-L210) before it matures.

Suppose a batch owes two holders 102 and 204 ATOM, but only 303 of the expected 306 arrive. Paying the first holder in full leaves the second with 201. Sharing the loss proportionally yields 101 and 202. I’d specify that policy before promising a fixed redemption value. Satisfying the slot bound prevents one cause of withdrawal delays. It can’t guarantee solvency during a run.

## What an emergency withdrawal can recover

The same host-side authorization mechanism can support a more consequential operation if Supernova stays unavailable. A keeper with the necessary grants can withdraw rewards, request undelegation of the pooled stake and collect the principal once it matures.

```mermaid
sequenceDiagram
    participant K as Keeper
    participant H as Cosmos Hub
    K->>H: Withdraw accrued rewards
    H-->>K: Rewards available for recovery
    K->>H: Undelegate remaining stake
    H-->>K: Unbonding entry created
    Note over K,H: Hub unbonding period still applies
    K->>H: Transfer released principal under grant
    H-->>K: Confirm recovered balance
```

I’d separate the authority to reinvest from permission to move principal. An emergency exit also has to respect the Hub’s entry limit and account for batches already unbonding.

Even after the keeper recovers the coins, the Hub sees one pooled account. It can’t identify the current snATOM holders, pending deposits or holders whose shares were burned yesterday. Settling with users requires a consistent record of those claims and a way to prevent a second payout when Supernova resumes. The fallback preserves a way to act on the host chain. Its trust and availability requirements are different from a normal redemption.

## Selling a share while the ATOM stays staked

Go back to the moment before you burn your 100 snATOM. If you need wATOM today, another holder can take the position off your hands. I implemented the swap as a CosmWasm contract on Supernova so a wallet, router or aggregator could trade against the same reserves.

```mermaid
flowchart TD
    U["Holder with 100 snATOM"] -->|"Redeem"| R["Burn 100 shares"]
    U -->|"Sell"| S["Send 100 shares to the swap pool"]
    R -->|"Batch and unbond"| H["Hub releases ATOM"]
    H -->|"IBC transfer"| C["Claim wATOM on Supernova"]
    S -->|"Shares stay in circulation"| P["Pool pays wATOM from reserves"]
```

The swap changes who holds the shares. It leaves the Hub delegation and total snATOM supply untouched. The seller receives wATOM on Supernova in the swap transaction. Getting native ATOM into a Hub wallet still takes a separate IBC transfer.

Liquidity providers supply both sides of the market and earn fees. When everyone wants wATOM, they accumulate snATOM and give up liquid reserves. A buyer willing to wait can buy discounted shares and redeem them later. That arbitrage ties the two prices together only to the extent that the buyer can bear the delay, fees, slashing risk and uncertainty about redemption.

### Why a fixed one-to-one quote goes stale

Suppose compounding eventually raises the backing to 1.10 ATOM per snATOM. Consider a pool with $x$ snATOM and $y$ wATOM. Start with five million units of each and take the simplest possible rule, $x+y=10{,}000{,}000$.

Selling 100 snATOM always returns 100 wATOM while the pool has enough inventory. Even if I move the balances to roughly 4,761,905 snATOM and 5,238,095 wATOM, so that $y/x$ is now 1.10, the slope stays at $-1$. A holder gives up a claim on 110 ATOM to receive 100 wATOM. The 10-unit difference comes from the fixed quote, even before fees.

A stable swap only approximates that behavior near balance. The issue is where to place the part of the curve with low slippage. To a liquidity provider, keeping it near 1.00 while the staking exchange rate increases can mean repeatedly selling the appreciating asset too cheaply. Fees have to compete with the loss relative to holding both assets outside the pool, often called impermanent loss.

### The Staked Swap proposal

Our [first testnet](https://medium.com/supernovazone/how-to-drink-champagne-eac89625330) used a constant product model. The [second testnet guide](https://medium.com/supernovazone/how-to-drink-champagne-2-b9d5fa899926) described a stable swap. We started with an adjustable amplification parameter $A$ set to 1 to target behavior close to constant product. The **Staked Swap** below was a proposed refinement. The numbers are calculated examples.

I’ll compare three curves. In each case $k$ is the value of that curve at the starting reserves, held constant during the trade.

| Curve | Invariant | What sets the price near balance? |
| --- | --- | --- |
| Constant product | $xy=k$ | The reserve ratio $y/x$ |
| Simplified stable curve | $x^3y+xy^3=k$ | Near $x=y$, a small sale returns about one wATOM per snATOM |
| Staked Swap | $(px)^3y+(px)y^3=k$ | Near $px=y$, a small sale returns about $p$ wATOM per snATOM |

The last curve measures the staked side in units of the underlying asset. Write $z=px$. The expression $z^3y+zy^3$ is symmetric in $z$ and $y$. At $z=y$, a small increase in $z$ requires an equal decrease in $y$. Since $dz=p\,dx$ for a fixed $p$, the marginal quote is $-dy/dx=p$.

The two parameters have different jobs. Amplification controls how tightly a stable swap trades around its target. The factor $p$ moves the target as rewards compound. Starting from parity, a simple estimate for a nominal rate $r$ compounded $n$ times per period over $t$ periods is

$$
p = \left(1+\frac{r}{n}\right)^{nt}.
$$

That estimate assumes a constant rate and successful compounding. A validator penalty can reduce backing while the formula continues to rise. I’d want to reconcile $p$ against observed backing and recompute $k$ from the current reserves whenever $p$ changes. A formula for one trade doesn’t specify how to update the pool between trades.

### How much does a seller actually receive?

Start every trade with 1,000 snATOM and 1,100 wATOM. Set $p=1.10$ and ignore fees. For a sale of $d$ snATOM, replace $x$ with $x+d$, solve the invariant for the new positive reserve $y'$ and pay the seller $y-y'$. Divide by $d$ for the average price.

![Average wATOM per snATOM as the sale grows from zero to 500 shares. The Staked Swap quote falls from 1.10 to 1.0397, the simplified stable quote ends at 0.9675 and constant product ends at 0.7333.](../../assets/posts/supernova/swap-quotes.png)

*The left edge shows the marginal quote for a vanishingly small sale. Each point starts with the same reserves.*

| snATOM sold | Backing (ATOM) | Constant product (wATOM) | Simple stable (wATOM) | Staked Swap (wATOM) |
| ---: | ---: | ---: | ---: | ---: |
| 10 | 11 | 10.89 | 10.00 | 11.00 |
| 100 | 110 | 100.00 | 100.00 | 109.95 |
| 500 | 550 | 366.67 | 483.73 | 519.86 |

For 100 shares, the constant product pool has $k=1{,}100{,}000$. After the trade it holds 1,100 snATOM and $1{,}100{,}000/1{,}100=1{,}000$ wATOM, so the seller gets 100. The simplified stable curve yields the same result here because the two reserves have exchanged places and its invariant is symmetric.

For the 500-share sale, look at what’s left for the **next** seller. Every pool now holds 1,500 snATOM. Constant product still has 733.33 wATOM. Staked Swap has only 580.14. A tighter quote puts more of the immediate liquidity burden on the providers.

## What the testnets changed

On the [second testnet](https://medium.com/supernovazone/champagne2-highlights-and-updates-baa6f44a9b12), 6,146 users from 107 countries tried Supernova. The most useful feedback for the minting design was about a button.

Users signed a staking transaction and saw it complete. Then they waited for the next valuation, came back, clicked **Claim** and signed again. We had a good reason to wait for the valuation. We had given users a second job simply because we needed a second transaction.

We proposed triggering the claim automatically once the deposit qualified. If manual claims remain available, the two paths can race. I’d have both consume the same deposit in the transaction that issues the shares. That preserves the accounting rule even if an automatic claim arrives just as someone clicks the button.

## What I’d change before expanding the pool

The testnets covered staking, claiming, unbonding, swaps and providing liquidity. The following extensions were design proposals. Each depended on a different property of the pooled position.

### Proving the backing and accepting existing delegations

I wanted to replace the trusted oracle report with an interchain query. A relayer would return the requested host state, the height of the observation and a proof against a state root that Supernova’s IBC client could verify. That would let different relayers supply evidence for the same delegation.

A proof of a balance at height 500 is still a proof about height 500. If the delegation executed at 501, the observation is too early. The share ledger would still have to match each observation to the deposits and withdrawals it covers.

A second extension was to integrate a Liquid Staking Module on the host. A holder who had already delegated to a different validator could tokenize that position and bring the voucher into Supernova without unbonding and starting again. The pool would then have to track each voucher’s validator, exchange rate and exposure to slashing. One aggregate balance could hide which delegation took a loss.

### Borrowing against snATOM

We considered an overcollateralized stablecoin targeting one US dollar. A borrower would lock snATOM in a collateralized debt position, mint less than its collateral value in stablecoins and repay the debt to release the shares. The ATOM behind the collateral could continue earning rewards while the debt was outstanding.

The hard number is the liquidation value. For 500 snATOM, the example gives me 550 ATOM of backing, 519.86 wATOM on the proposed curve and 366.67 wATOM on constant product. To cover dollar debt today, I also need a price for wATOM in dollars and enough market depth to sell it. The exchange rate I use for minting shares can overstate what a liquidator could recover immediately.

### Who gets to vote?

One validator per chain also concentrates governance power. In the [Cosmos SDK tally](https://github.com/cosmos/cosmos-sdk/blob/v0.45.9/x/gov/keeper/tally.go#L36-L85), a delegator voting directly takes its share out of the validator’s vote. In our pool the ICA was the delegator. A transfer of snATOM on Supernova didn’t register the new holder as a Hub delegator.

We proposed a custom governance module that would let holders of NOVA, Supernova’s native token, direct the pool’s validator votes. A bot would subscribe to proposals on each host and mirror them on Supernova.

```mermaid
sequenceDiagram
    participant H as Host chain
    participant S as Supernova
    participant V as NOVA holders
    H-->>S: Bot mirrors proposal and deadline
    S->>V: Open the local vote
    V->>S: Cast votes
    Note over S: Close 24 hours before host deadline
    S-->>H: Pool validator submits the result
    H-->>S: Check the recorded vote
```

The local deadline would follow each host’s closing time. With a 14-day voting period that leaves at most 13 days locally. With a five-day period it leaves four. A delay in mirroring the proposal shortens either window further.

We also considered letting participants offer incentives for particular votes, sometimes called governance bribes. NOVA voters, snATOM owners and the people funding those incentives could be three different groups. I’d make the incentive, local tally and final host vote independently visible so a depositor could see how the voting power behind their stake was used.

## The two balances I’d check first

Back at the exchange rate of 1.02 ATOM per snATOM, suppose 100 snATOM leave your wallet. Here’s what each transaction changes before the next withdrawal batch runs.

| On-chain state | Before | After selling 100 snATOM | After redeeming 100 snATOM |
| --- | ---: | ---: | ---: |
| snATOM in your wallet | 100 | 0 | 0 |
| snATOM supply | 1,100 | 1,100 | 1,000 |
| ATOM still delegated on the Hub | 1,122 | 1,122 | 1,122 |
| ATOM owed to you in a withdrawal claim | 0 | 0 | 102 |
| ATOM backing outstanding shares | 1,122 | 1,122 | 1,020 |

To tell the two apart, I’d check the transaction on Supernova. A sale transfers the 100 shares to the swap pool. A redemption burns them and creates a claim for 102 ATOM. If the same transaction transferred the shares and created the withdrawal claim, I’d have promised the same stake twice.
