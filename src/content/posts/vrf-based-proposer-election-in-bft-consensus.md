---
title: "Choosing a Tendermint Proposer with a Threshold VRF"
description: "How to draw one stake-weighted proposer per round, limit advance notice, and keep a missing randomness proof from splitting the vote."
pubDatetime: 2022-10-15T00:00:00Z
updatedDatetime: 2026-12-17T00:00:00Z
type: deep-dive
tags:
  - consensus
  - distributed-systems
  - cryptography
  - blockchain
featured: false
draft: false
---

Give two validators voting powers of 2 and 1. Have each draw a uniform random number, multiply it by its voting power, and give the proposal to the higher score. How often does the larger validator win?

**Three quarters of the time.** Its share of the voting power is only two thirds. A perfectly implemented verifiable random function (VRF) can prove both draws and still leave us with a biased election.

There is a second problem. Suppose three peers receive different subsets of the draws before the proposal deadline. Each can verify every proof it received. None can prove it saw the winner.

In my work on proposer election for Tendermint-style consensus, the design question was how to limit advance knowledge of the leader while letting every peer verify the same choice. This article presents the **reference design I would use** under that constraint. It describes a proposed protocol. The internal implementation and its performance are outside the scope of this article.

## What should stay unpredictable?

[Tendermint’s weighted round-robin scheduler](https://docs.tendermint.com/master/spec/consensus/proposer-selection.html) gives validators a smooth allocation of turns. With a fixed validator set and the current priorities, anyone can project the schedule forward. That predictability is useful for debugging and gives an observer advance notice of which validator will lead.

I would pay for fresh randomness once per round if limiting that notice mattered more than minimizing round latency. The design has three requirements.

1. Before enough participants release shares for height $h$ and round $r$, an observer should learn no more about the winner than the public voting weights imply.
2. Once a proof is available, any two honest peers with the same committed state must select the same proposer, even if they received different sets of shares.
3. Over independent draws, validator $i$ should win with probability $w_i / W$, where $W$ is the total voting power. A run of consecutive wins is possible.

The leader becomes public as soon as someone reconstructs the proof. A fast collector can learn the result before its peers. The design limits advance notice and gives up round-robin’s bounded waiting time.

## Why multiplying a VRF output by stake fails

Let $U$ and $V$ be independent uniform draws on $[0,1)$. The smaller validator wins only when $V > 2U$. For $U$ above one half, it has no chance. Integrating over the remaining draws gives

$$
\Pr[V > 2U] = \int_0^{1/2}(1-2u)\,du = \frac14.
$$

Waiting longer for proofs cannot repair this distribution. Waiting for *all* proofs introduces a separate liveness problem because one offline validator can stall the round. A deadline lets the round proceed but leaves the peers with different candidate sets.

I would instead ask all participants to help compute **one common draw**. The individual contributions carry no proposer score.

## One proof for each round

A [VRF](https://www.rfc-editor.org/rfc/rfc9381) binds an input and a public key to a verifiable pseudorandom output. A threshold VRF distributes the ability to produce that output across a committee. I assume a scheme with a unique output per key and input, verifiable partial evaluations, and unpredictability below threshold. RFC 9381 specifies single-key suites. The threshold construction needs its own security analysis and test vectors. The [DFINITY random beacon](https://arxiv.org/abs/1805.04548) is a useful design reference for distributed randomness.

For a concrete fault model, take a committee of $3f+1$ participants with one share each. Require $2f+1$ distinct valid shares and assume at most $f$ faulty participants. Even if all faulty participants withhold their shares, the honest ones can complete the draw once they enter the round and can communicate. Even if all faulty participants cooperate privately, they still need shares from at least $f+1$ honest participants.

**That assumption counts committee seats.** Tendermint’s fault bound counts voting power. A large number of small validators can control many seats with little stake. Both bounds must hold independently for this design. If the deployment can justify only the voting-power bound, the committee model needs to change before adoption.

Before an epoch starts, participants complete distributed key generation and commit the group public key, verification shares and activation height. The chain also fixes how to obtain the active validator set for each height. Hold its membership, weights and ordering constant through all rounds of that height.

### Bind the proof to the election

Use a versioned, length-delimited encoding of the following fields, with fixed integer widths and byte order defined by the protocol.

```text
input = encode("proposer/v1", chain_id, epoch_key_id, height, round, validator_set_digest)
```

The digest commits to canonical validator IDs and voting weights in ascending ID order. Every peer derives it from the same finalized state. Exclude the proposed block, its timestamp and transaction order. Changing the candidate block then cannot change this round’s draw. Membership changes and key selection remain separate sources of influence, so their activation rules must be fixed before the draw.

Honest committee members release a share **only after entering the round** under the consensus rules. A request from a peer is insufficient evidence to advance the round. Generating shares for every future round in advance would expose the schedule again.

```mermaid
sequenceDiagram
    participant C as Committee members
    participant A as Any collector
    participant P as Selected proposer
    participant V as Other validators
    C->>C: Enter height h and round r
    C->>A: Publish verifiable shares for the same input
    A->>A: Verify and combine distinct shares at threshold
    A->>P: Relay proof
    A->>V: Relay proof
    P->>P: Verify output and compute weighted ticket
    P->>V: Signed proposal with round proof
    V->>V: Verify proof, proposer, block and lock conditions
    V->>P: Gossip prevotes under the consensus rules
```

The collector is a role any peer can perform. A collector that goes offline should cost time, never give someone a choice between two valid outcomes. Have participants relay shares to redundant collectors and make verified shares available to peers if collection stalls. Combine distinct signer indices only. Every verifier derives the output from the verified group proof using the scheme’s prescribed operation. Hashing an arrival-ordered list of shares would make the result depend on network timing.

## Turn the common draw into a proposer

Assign each validator a half-open interval of integer tickets. With weights 2, 3 and 5, the ten tickets divide as follows.

| Validator | Voting power | Tickets | Probability |
| --- | ---: | --- | ---: |
| A | 2 | 0, 1 | 20% |
| B | 3 | 2, 3, 4 | 30% |
| C | 5 | 5, 6, 7, 8, 9 | 50% |

The first cumulative weight **strictly greater** than the ticket identifies the owner. Ticket 5 belongs to C. A prefix-sum array built once per height supports a binary search each round.

A small example exposes the modulo trap. Four random bits give 16 values. Reducing them modulo 10 gives tickets 0 through 5 two preimages each and tickets 6 through 9 only one. Discard 10 through 15 and draw again from the same deterministic stream. Each accepted ticket now has one preimage.

Here is a runnable reference for the sampling step. It takes the already verified VRF output. The domain label, counter encoding and digest width are part of this example’s protocol.

```python
from bisect import bisect_right
from hashlib import sha256
from itertools import accumulate

def proposer_index(weights, output):
    if not weights or any(type(w) is not int or w <= 0 for w in weights):
        raise ValueError("expected positive integer voting powers")
    ends = list(accumulate(weights))
    total = ends[-1]
    if total >= 1 << 64:
        raise ValueError("total voting power exceeds protocol limit")

    space = 1 << 256
    limit = space - space % total
    for counter in range(1 << 32):
        data = b"ticket/v1" + counter.to_bytes(4, "big") + output
        x = int.from_bytes(sha256(data).digest(), "big")
        if x < limit:
            return bisect_right(ends, x % total)
    raise RuntimeError("ticket stream exhausted")

# Synthetic sampler input. Counter 0 yields ticket 2, the first ticket of B.
assert proposer_index([2, 3, 5], bytes(32)) == 1
```

The accepted range contains an integer number of complete ticket sets. Under the uniform hash-stream assumption, every ticket has equal probability conditional on acceptance. A validator owns exactly $w_i$ tickets, which gives its desired share. With the stated weight bound, rejection probability per attempt is below $2^{-192}$. A retry increments the counter locally. It requires no new committee messages. Implementations must agree on the error path too and never substitute a local random draw.

## When the proof and the block arrive out of order

Consider four equal-power validators. Three have verified the proof selecting B. The fourth receives B’s block first. If it immediately applies its local round-robin fallback, the network now has two rules for who may propose. Instead, let the proposal carry the proof so even a lagging validator can check B independently.

A valid proof authorizes B to **propose**. It gives B no additional voting power. The [Tendermint voting rules](https://docs.tendermint.com/master/spec/consensus/consensus.html) still govern whether a validator may support that block.

| Observation | Local action |
| --- | --- |
| Proof missing or invalid at the proposal deadline | Follow the normal timeout and prevote rules, including any existing lock. Never choose another proposer for this round. |
| Valid proof and a conflicting proposal while locked on A’s block | Retain the lock unless the protocol’s proof-of-lock-change conditions permit unlocking. A new proposer alone changes nothing. |
| More than two thirds of voting power prevote the same valid, available block in this round | Lock or relock on that block at precommit and precommit it. A peer missing the block cannot treat the proof as block data. |
| More than two thirds of voting power precommit the same block in the same height and round | Enter commit and obtain and validate any missing block data before applying it. |
| Round advances without a commit | Preserve the consensus lock state. Use a fresh round input for the next proposer proof. |

A later proposer may need to repropose an earlier block. Carry the new election proof in the signed round proposal, outside the block identity. Otherwise rotating the proposer could change the hash of the very block validators are locked on.

## What the additional communication buys

| Source of randomness | Earliest schedule visibility | Cost on the proposal path |
| --- | --- | --- |
| Weighted round-robin | Future turns can be projected while membership and priorities are known | Local computation |
| One beacon output per height | All retry-round leaders at that height can be derived once the output is known | One threshold evaluation per height |
| Fresh threshold output per round | Each leader becomes computable when enough shares are available for that round | Share collection and verification on every retry |

For a network where one height of exposure is acceptable, I would choose the middle row. For a network that also needs to conceal retry leaders, the per-round design earns its extra latency. Sending every share to every participant takes quadratic transmissions. A fixed number of collectors reduces normal-path share submissions to linear in committee size, at the cost of a recovery path when collectors are slow.

The added step changes the liveness argument. After network stabilization, the proposal timeout must eventually accommodate round-entry skew, share propagation, combination, proof distribution and block delivery. A persistent loss of the committee threshold can stall progress even with enough voting power online. Key handover needs an agreed activation rule and recovery procedure. A local fallback during a partition would defeat agreement on eligibility.

Even with timely proofs, the wait for an honest leader is probabilistic. Suppose the faulty validators hold a fixed fraction $q < 1/3$ of voting power and draws are independent. The probability that all of the next $k$ leaders are faulty is $q^k$. For three rounds that is below $1/27$. This bounds one cause of delay. It says nothing about the probability of missing a commit because a share, proposal or vote arrived late.

## What I would verify before deployment

- **Cross-implementation vectors.** Freeze the encoded election input, group key, verified output, accepted counter, ticket and proposer ID. Verify identical results with different valid share subsets and delivery orders. Exercise the rejection branch with a reduced-width test stream.
- **Consensus traces.** Delay the proof past one validator’s timeout, withhold the selected proposal, and carry a lock through a round change. Check that no two honest validators commit different blocks at one height. A trace suite complements a formal safety and liveness argument.
- **Availability and cost.** Compare round-robin, per-height and per-round draws at the same committee size under normal load and delayed shares. Record time to threshold, proof verification time, missed proposal rounds and p50/p99 time to commit.
- **Fairness.** Count selected leaders separately from committed blocks. A validator can win its expected share of draws and still miss proposals because of network delay. Combining those counters would hide whether the sampler or delivery path caused the discrepancy.

The most useful invariant is simple to test. Hold the committed state, height and round fixed. Vary which honest peer reconstructs the proof, the order of shares and the proposed transactions. Every peer that accepts a proof must still name the same proposer.
