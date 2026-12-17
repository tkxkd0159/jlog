---
title: "How IBC Verifies Packet Delivery and Timeouts"
description: "Follow one ICS-20 transfer through ibc-go to see why a missing acknowledgment cannot justify a refund and which proofs can."
pubDatetime: 2026-12-17T00:00:00Z
type: deep-dive
tags:
  - ibc
  - cosmos-sdk
  - distributed-systems
  - blockchain
featured: false
draft: false
---

Chain A escrows 10 tokens. Chain B credits the recipient one block before the transfer expires. Then the relayer goes offline.

The deadline passes. A still has the sender’s tokens and no acknowledgment from B. Should A refund the sender?

**No.** The recipient can already spend the vouchers on B. A refund would release the tokens backing those vouchers. Yet A’s outstanding send looks exactly the same as it would if the packet had never reached B.

I worked on [Finschia’s interoperability with Cosmos SDK chains](/projects/finschia-blockchain-protocol/), including two-way transfer tests and fixes to the [Hermes relayer](/contributions/#open-source). When tracing a transfer across two chains, I find it useful to ask what each chain could prove if the relayer disappeared after the last transaction.

I’ll use the classic Inter-Blockchain Communication (IBC) protocol in [`ibc-go` v8.0.0](https://github.com/cosmos/ibc-go/tree/v8.0.0), with `07-tendermint` light clients and the ICS-20 fungible token transfer application. The packet numbers and heights below are a worked example.

## What the relayer carries

A relayer watches for events, queries state and submits transactions to the other chain. Anyone with the packet bytes and a suitable proof can take over. Each chain runs its own light client of the other chain to verify those proofs.

In a committee-based bridge, B might accept a transfer once enough committee members sign it. Here, B verifies what A committed to. That requires a trustworthy starting point for A’s light client, sound consensus on both chains and correct application code. A relayer can delay delivery. Its signature alone cannot authorize a mint.

![The Cosmos IBC stack on two chains, from the transfer application through channels and connections to light clients, proof verification and storage paths.](../../assets/posts/ibc/protocol-stack.png)

Read the diagram from the application down. The transfer module decides what to escrow or mint. A **port** selects the application, and a **channel** pairs its endpoints and tracks packet sequences. A **connection** identifies the clients and proof settings the two ends use. The **client** supplies a verified root against which the chain can check one specific key.

I’ll follow packet 42 by tracking three keys in the two chains’ [IBC stores](https://github.com/cosmos/ibc-go/blob/v8.0.0/modules/core/24-host/keys.go#L178-L227).

```text
A  commitments/ports/transfer/channels/channel-0/sequences/42
B  receipts/ports/transfer/channels/channel-1/sequences/42
B  acks/ports/transfer/channels/channel-1/sequences/42
```

A’s commitment records an outstanding send. B’s receipt records that IBC accepted the packet. B’s acknowledgment hash commits to the application’s result. Acceptance and success are separate decisions. B can accept a packet and return an application error, in which case A *should* refund the sender.

## How B gets a root it can trust

A Merkle proof is only useful if B already trusts the root it leads to. Otherwise a relayer could build a tree containing any transfer it wanted and supply both the proof and the root.

### From a trusted height to a signed header

[`MsgCreateClient`](https://github.com/cosmos/ibc-go/blob/v8.0.0/modules/core/02-client/keeper/client.go#L18-L55) installs an initial checkpoint. Choosing a client means accepting that starting point. The client ID, such as `07-tendermint-0`, is local to B. A uses its own client of B to verify acknowledgments and timeouts.

B stores three kinds of information about A.

| Record | What B uses it for |
| --- | --- |
| `ClientState` | Identify A and retain the latest height, trust threshold, trusting and unbonding periods, maximum clock drift and proof specifications. |
| `ConsensusState` at height `h` | Remember A’s timestamp, application root (`AppHash`) and hash of the validator set for `h + 1`. |
| Processing metadata for `h` | Remember B’s own height and time when it processed that consensus state. These determine when a connection delay has elapsed. |

To advance from a trusted height `h` to `k`, a relayer submits `MsgUpdateClient` with a signed header for `k`, the validators at `k` and the trusted validators for **`h + 1`**. Why the next set? The header at `h` already committed to its hash. B can check the supplied set against `NextValidatorsHash` without storing the entire set.

[The Tendermint client](https://github.com/cosmos/ibc-go/blob/v8.0.0/modules/light-clients/07-tendermint/update.go) calls [CometBFT’s light verifier](https://github.com/cometbft/cometbft/blob/v0.38.0/light/verifier.go#L19-L192). The trusted state must still be within its trusting period. The new header must advance time and height, stay within the clock drift bound and carry a commit signed by more than two thirds of the voting power at `k`.

- **Adjacent update, `k = h + 1`.** The new validator set must match the hash already committed at `h`.
- **Skipping update, `k > h + 1`.** B also counts signatures on the new commit using the *trusted set’s* voting weights. They must exceed the configured trust threshold, typically one third. If validator turnover leaves too little overlap, the relayer can try an intermediate height.

Even unanimous agreement among an unfamiliar set of validators tells B nothing about A. The overlap check ties that set’s decision back to validators B already has reason to trust.

### When updates stop working

A malformed header fails verification. [Evidence of conflicting valid headers or inconsistent time ordering](https://github.com/cosmos/ibc-go/blob/v8.0.0/modules/light-clients/07-tendermint/misbehaviour_handle.go) can freeze the client. A client that receives no updates [expires](https://github.com/cosmos/ibc-go/blob/v8.0.0/modules/light-clients/07-tendermint/client_state.go#L76-L155) when B’s block time reaches the latest trusted timestamp plus the trusting period. The trusting period must be shorter than A’s unbonding period.

An inactive client can stall refunds as well as new transfers. [Recovery](https://github.com/cosmos/ibc-go/blob/v8.0.0/modules/core/02-client/keeper/client.go#L156-L198) requires the configured authority and a compatible, active substitute at a higher height. It preserves the original client ID, so existing connections can keep using it.

A [planned chain upgrade](https://github.com/cosmos/ibc-go/blob/v8.0.0/modules/light-clients/07-tendermint/upgrade.go) takes a different path. B verifies proofs of the upgraded client and consensus states against the old root, retaining its own trust threshold, trusting period and clock drift limit. The upgrade installs a placeholder root. B needs a verified header from the new revision before it can check packet proofs there.

## Why IBC needs two handshakes

### A connection pairs two clients

B can now verify statements about A. It still needs to know which client on A will verify statements about B. The [connection handshake](https://github.com/cosmos/ibc-go/blob/v8.0.0/modules/core/03-connection/keeper/handshake.go) pairs those clients and agrees on a protocol version, supported ordering modes, commitment prefixes and a delay for packet proofs.

```mermaid
sequenceDiagram
    participant A as Chain A
    participant R as Relayer
    participant B as Chain B
    R->>A: ConnOpenInit
    Note over A: INIT
    A-->>R: Proofs of INIT and client state for B
    R->>B: ConnOpenTry
    Note over B: TRYOPEN
    B-->>R: Proofs of TRYOPEN and client state for A
    R->>A: ConnOpenAck
    Note over A: OPEN
    A-->>R: Proof of OPEN
    R->>B: ConnOpenConfirm
    Note over B: OPEN
```

During `ConnOpenTry`, B verifies three claims against a single root from A.

1. A stored the expected `INIT` connection end.
2. A stored a client for B with parameters that match B’s chain configuration.
3. That client contains a consensus state B can reconstruct from its own history.

This explains the two heights in the message. **`proofHeight` is on A**, where the relayer obtained the proofs. **`consensusHeight` is on B**, the historical height B uses to check A’s view of it. A makes the reciprocal checks during `ConnOpenAck`. The final proof lets B open its end knowing A has already opened its own.

A nonzero [connection delay](https://github.com/cosmos/ibc-go/blob/v8.0.0/modules/core/03-connection/keeper/verify.go#L198-L238) matters later. B measures the delay from when it processed the consensus state for the proof height. Both the required elapsed time and the derived block delay must pass. A valid packet proof can arrive too early even when the source block is old.

### A channel pairs two applications

Several channels can share a connection. The [channel handshake](https://github.com/cosmos/ibc-go/blob/v8.0.0/modules/core/04-channel/keeper/handshake.go) repeats the four steps, this time proving the peer’s channel end and calling the application at each step. The application negotiates a version and validates the ordering.

![ChannelOpenInit creates channel-0 on ibc-0. ChannelOpenTry creates channel-1 on ibc-1. ChannelOpenAck and ChannelOpenConfirm open both ends.](../../assets/posts/ibc/channel-handshake.png)

In this diagram A is `ibc-0` on the right and B is `ibc-1` on the left. A calls its end `transfer/channel-0`. B calls the same route `transfer/channel-1`. The channel IDs are local, which explains why the receipt key differs from the send key even though both refer to packet 42.

The [v8 transfer module](https://github.com/cosmos/ibc-go/blob/v8.0.0/modules/apps/transfer/ibc_module.go#L39-L165) requires an unordered channel and negotiates `ics20-1` for a plain transfer. Many denominations can travel over it because the packet payload identifies the token. The channel becomes part of the asset’s history when B mints a voucher.

There is also a local authorization check. The module binds its port and claims a [capability](https://github.com/cosmos/ibc-go/blob/v8.0.0/docs/docs/01-ibc/11-capability-module.md) for the channel during opening. `SendPacket` authenticates that capability. Knowing the two endpoint names is insufficient for another local module to send as `transfer`.

## What A actually commits to

Suppose A sends 10 units of its native `uatom` to B in packet 42. Set the timeout height to `0-500`, meaning revision 0, height 500 on **B**. Set the timestamp timeout to zero to disable it.

[ICS-20 escrows the tokens](https://github.com/cosmos/ibc-go/blob/v8.0.0/modules/apps/transfer/keeper/relay.go#L88-L141) in A’s account for this channel and calls [`SendPacket`](https://github.com/cosmos/ibc-go/blob/v8.0.0/modules/core/04-channel/keeper/packet.go#L23-L117). Core checks the open channel, capability and active client, rejects a deadline already reached in A’s view of B, then advances the send sequence and stores the commitment. Escrow and the send commit together.

The [commitment function](https://github.com/cosmos/ibc-go/blob/v8.0.0/modules/core/04-channel/types/packet.go#L15-L41) hashes a fixed 56-byte input. It contains three unsigned 64-bit integers in big-endian order followed by the 32-byte SHA-256 digest of the packet data.

Here is a reproducible test vector. The addresses are symbolic, and the input is the exact byte string shown.

```python
from hashlib import sha256
from struct import pack

data = b'{"amount":"10","denom":"uatom","receiver":"bob","sender":"alice"}'
# Timeout timestamp in nanoseconds, revision number, revision height
timeouts = pack(">QQQ", 0, 0, 500)
commitment = sha256(timeouts + sha256(data).digest()).hexdigest()
assert commitment == "bcbca6a895e2217a5caf88c71385c6e6e09b2fef9781ea1070fadc918639a8fb"
```

Try sending the same bytes with the same deadlines as packet 43. The commitment value is identical. **The sequence lives in the key.** A proof at `…/sequences/42` fails at `…/sequences/43`. Conversely, reserializing equivalent JSON with extra whitespace changes the value even if the key stays the same.

### From a send event to a proof

A’s `send_packet` event gives the relayer the packet bytes. To submit `MsgRecvPacket`, it also needs a proof that the expected value exists under A’s commitment key. B checks the remote endpoint against its channel, reconstructs the key and value, and applies A’s commitment prefix.

With the default Cosmos SDK [ICS-23 proof specifications](https://github.com/cosmos/ibc-go/blob/v8.0.0/modules/core/23-commitment/types/merkle.go), the first proof connects the key and value to the IBC store’s IAVL root. The next connects that store root to the application root in A’s verified header. For a proof of absence, the first step proves the key is missing and the second still proves inclusion of the store root.

The distinction between store height and header height matters here. If A executes the send in block 100, the resulting state first appears in the `AppHash` of header 101. [`QueryTendermintProof`](https://github.com/cosmos/ibc-go/blob/v8.0.0/modules/core/client/query.go#L25-L68) queries store version 100 and returns proof height 101. Pairing the proof with header 100 would verify against the state *before* the send.

## Why a receipt survives an application error

B can receive packet 42 through block 499. After checking the route, deadline and proof, [`RecvPacket`](https://github.com/cosmos/ibc-go/blob/v8.0.0/modules/core/04-channel/keeper/packet.go#L121-L257) checks for an existing receipt. On this unordered channel, a duplicate delivery stops before the application runs again. The first delivery writes the receipt and passes control to the transfer module.

The subtle part is in the [message handler](https://github.com/cosmos/ibc-go/blob/v8.0.0/modules/core/keeper/msg_server.go#L472-L505). It isolates the application callback’s writes from the receipt using a second cached context. Here is the relevant control flow, simplified.

```go
// Core has already recorded receipt in the enclosing transaction.
appCtx, applyWrites := ctx.CacheContext()
ack := app.OnRecvPacket(appCtx, packet, relayer)
if ack == nil || ack.Success() {
    applyWrites()
}
if ack != nil {
    return channelKeeper.WriteAcknowledgement(ctx, capability, packet, ack)
}
return nil
```

An error acknowledgment discards the callback’s changes. If the enclosing transaction commits, both the receipt and the hash of the error acknowledgment survive. A second relayer cannot retry the failed transfer as a fresh mint.

| B’s application result | State committed on B | How A settles |
| --- | --- | --- |
| Success | Receipt, vouchers and success acknowledgment hash | Verify the acknowledgment and leave the backing in escrow. |
| Application error | Receipt and error acknowledgment hash, no vouchers | Verify the error acknowledgment and release escrow to the sender. |
| Deferred acknowledgment | Receipt and callback writes, no acknowledgment yet | Wait for the application to write an acknowledgment. A timeout cannot resolve this case. |

The [plain transfer module](https://github.com/cosmos/ibc-go/blob/v8.0.0/modules/apps/transfer/ibc_module.go#L171-L226) returns a synchronous result. The last row explains why generic IBC relayers watch for `write_acknowledgement` separately from `recv_packet`.

On success, B prefixes the denomination with its local endpoint, giving the trace `transfer/channel-1/uatom`. The bank denomination is `ibc/` followed by the trace hash. [Sending the voucher back along that same route](https://github.com/cosmos/ibc-go/blob/v8.0.0/modules/apps/transfer/keeper/relay.go) burns it on B and releases the original tokens on A. Sending over a different channel would add another hop to the trace.

To complete the original send, a relayer submits `MsgAcknowledgement` with the packet, the acknowledgment bytes and proof of their SHA-256 digest under B’s `acks` key. [A checks its outstanding commitment](https://github.com/cosmos/ibc-go/blob/v8.0.0/modules/core/04-channel/keeper/packet.go#L417-L469), verifies B’s proof, deletes the commitment and runs the application callback in the same transaction. A can process that acknowledgment long after height 500.

## The last block before timeout

Return to the relayer outage. B’s header 500 commits to state after block 499, the last block in which B could have accepted packet 42. That one-block offset gives us a precise test.

| Evidence available to A | Can A process a timeout? |
| --- | --- |
| Proof of absence against header 499 | **No.** B could still receive the packet in block 499. |
| Proof of receipt against header 500 | **No.** B accepted the packet. A needs the acknowledgment to learn the result. |
| Proof of absence against header 500 | **Yes**, provided the commitment is still outstanding and the client and proof checks pass. B must reject delivery from block 500 onward. |

An early proof of absence leaves a window for future delivery. The deadline alone leaves open the possibility of past delivery. **The proof must show that the receipt was still absent when delivery became impossible.**

[`MsgTimeout`](https://github.com/cosmos/ibc-go/blob/v8.0.0/modules/core/04-channel/keeper/timeout.go#L24-L177) checks the destination proof height and its consensus timestamp. If both height and timestamp deadlines are enabled, reaching either one suffices. A’s wall clock cannot substitute for B’s consensus time. If B halts before the deadline and produces no qualifying header, A can remain stuck even as real time passes.

The proof of non-receipt depends on ordering.

- **Unordered.** A verifies non-membership of B’s receipt key for sequence 42. The channel remains usable.
- **Ordered.** B accepts only `nextSequenceRecv` and increments it on receipt. A proves that counter is at most 42. A value of 40 also rules out delivery of 42. A value of 43 proves B already received it. A successful timeout closes A’s channel end because B cannot skip the gap. Ordered acknowledgments have their own counter, `nextSequenceAck`.

In either case, a successful timeout transaction runs `OnTimeoutPacket` and removes A’s commitment. [ICS-20 uses the same refund function](https://github.com/cosmos/ibc-go/blob/v8.0.0/modules/apps/transfer/keeper/relay.go#L316-L366) for a timeout and an error acknowledgment. Once A has consumed the commitment, a second submission cannot trigger another refund.

For a channel whose remote end has already closed, [`TimeoutOnClose`](https://github.com/cosmos/ibc-go/blob/v8.0.0/modules/core/04-channel/keeper/timeout.go#L181-L285) can use proof of closure together with proof of non-receipt, even before the deadline. The transfer module itself rejects user-initiated `ChanCloseInit`.

## Which bytes survive middleware?

One more detail matters when reconstructing a missing acknowledgment. Middleware can change the bytes that core commits to.

![Two middleware layers wrap the base application. Sends and explicit acknowledgment writes move upward to IBC core, while callbacks move downward.](../../assets/posts/ibc/middleware-stack.png)

The [ibc-go middleware diagram](https://github.com/cosmos/ibc-go/blob/v8.0.0/docs/docs/01-ibc/04-middleware/01-overview.md) shows two directions. In Go, [`Middleware`](https://github.com/cosmos/ibc-go/blob/v8.0.0/modules/core/05-port/types/module.go#L110-L142) embeds `IBCModule` for callbacks and `ICS4Wrapper` for calls back into core.

Consider the [v8 test application’s fee middleware](https://github.com/cosmos/ibc-go/blob/v8.0.0/testing/simapp/app.go#L439-L507). It wires the transfer keeper to send through the fee keeper, then wraps the transfer module on the callback route.

```go
var transferStack porttypes.IBCModule
transferStack = transfer.NewIBCModule(app.TransferKeeper)
transferStack = ibcfee.NewIBCMiddleware(transferStack, app.IBCFeeKeeper)
ibcRouter.AddRoute(ibctransfertypes.ModuleName, transferStack)
```

On send, the call goes from transfer through fees to core. On receive, core calls the fee middleware, which calls transfer. When fees are enabled, the [fee middleware wraps the result](https://github.com/cosmos/ibc-go/blob/v8.0.0/modules/apps/29-fee/ibc_middleware.go#L215-L255) with relayer payment information before returning it to core. Hashing the inner ICS-20 result would give the wrong digest. The relayer needs the exact outer acknowledgment bytes.

## What I check when a transfer stalls

In [Hermes #3906](https://github.com/informalsystems/hermes/pull/3906), I limited how often the polling event source retries a failed RPC request for a block. Advancing the cursor restores progress for later heights. It can still leave events from the skipped height unprocessed.

That trade-off is why I start with the on-chain records when investigating a missing transfer.

1. **Check A’s commitment.** If it is gone, inspect A’s acknowledgment and timeout transactions to learn how the send settled. The missing key alone cannot distinguish success from a refund.
2. **Check B’s receipt and acknowledgment at the destination endpoint.** If the acknowledgment hash exists, recover the bytes from the write event or another indexed copy and verify the digest. The hash alone cannot reconstruct them.
3. **If B has no receipt, check the proof height and timestamp.** Recover the original packet bytes in either case. Before the deadline, relay the send. At or beyond it, obtain the non-receipt proof. Check that A’s client can verify the chosen height and that any connection delay has elapsed.

For packet 42, a receipt in B’s block 499 settles the question of timeout permanently. The remaining job is to get the acknowledgment back to A. No amount of waiting will turn that receipt into a proof of absence.
