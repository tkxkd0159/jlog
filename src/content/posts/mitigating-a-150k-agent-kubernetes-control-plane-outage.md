---
title: "Mitigating a 150,000-Agent Kubernetes Control-Plane Outage"
description: "Postmortem and architectural lessons from a List/Watch reconnect storm across ~150,000 agents—combining controller-runtime cache scoping, kube-apiserver backpressure, agent self-DDoS suppression, and decoupled fleet topologies."
pubDatetime: 2026-12-17T00:00:00Z
type: engineering-insights
tags:
  - kubernetes
  - distributed-systems
  - go
  - reliability
  - scalability
featured: false
draft: false
---

Kubernetes' **List/Watch** model is effortless at a few hundred nodes and brutal at **150,000 agents**. When a transient network blip or control-plane hiccup disconnects a large fleet simultaneously, every agent's informer cache attempts to re-synchronize at the exact same moment. The resulting surge of full `LIST` calls and long-running `WATCH` streams does not merely slow the cluster down—it creates a **positive feedback loop** where the control plane OOMs, drops remaining connections, and forces the entire fleet to reconnect all over again.

This post breaks down the root causes we diagnosed during control-plane outages across ~150,000 agents, the client-side and `kube-apiserver` mitigations that stabilized production, and why horizontal growth beyond 150K+ nodes ultimately requires moving agent communication off direct API-server watches.

## Anatomy of a List/Watch reconnect storm

Under standard `controller-runtime` defaults, an informer watching a resource issues an initial `LIST` to populate its local in-memory cache, then opens a `WATCH` stream from the returned `resourceVersion`. At small scale, the cost is invisible. Across ~150,000 agents, three hidden amplifiers turn a brief disruption into a sustained outage:

```mermaid
flowchart TB
    Blip["Transient API Server / Network Disruption"] --> Drop["~150,000 Agents Lose Watch Streams"]
    Drop --> List["Simultaneous Unfiltered LIST + Re-Watch Surge"]
    List --> Mem["kube-apiserver CPU & Serialization Memory Spike"]
    List --> Probes["Non-Essential Agent Probes & Polling Keep Retrying"]
    Probes --> Mem
    Mem --> OOM["API Server Saturation / OOM / 429 & 5xx Timeouts"]
    OOM --> Drop
```

1. **Unfiltered cluster-wide informers.** Default `controller-runtime` caches list and hold *every* object of a watched GroupVersionKind (GVK) in RAM—including heavy metadata (`metadata.managedFields`), large annotations, and objects belonging to unrelated hosts. On the API server side, serializing large `LIST` responses for thousands of concurrent clients multiplies memory allocation dramatically.
2. **Uncapped long-running watch streams.** Without per-connection bandwidth limits or request isolation, aggressive watchers saturate API server buffers and starve critical system loops.
3. **Self-inflicted agent DDoS during outages.** When API calls began timing out, agents kept firing routine diagnostic probes, status polls, and tight retry loops—pouring extra load onto an already suffocating API server.

## Layer 1: Client-side defense with filtered `controller-runtime` caches

The fastest, highest-leverage fix happened *outside* `kube-apiserver`: stopping managers and agents from asking for objects and fields they never use.

Instead of relying on a cluster-wide default cache, we replaced it with scoped `cache.Options` (`NewCache`) using `ByObject` selectors and `Transform` functions:

```go title="manager/cache_options.go" {5-18}
mgr, err := ctrl.NewManager(cfg, ctrl.Options{
    Scheme: scheme,
    Cache: cache.Options{
        ByObject: map[client.Object]cache.ByObject{
            // Scope agent watches strictly to the host or managed label set.
            &dbv1.Instance{}: {
                Label: labels.SelectorFromSet(labels.Set{"managed-by": "dbaas"}),
                Field: fields.OneTermEqualSelector("spec.hostName", hostName),
                // Strip heavy unused fields before committing to the informer cache.
                Transform: func(obj any) (any, error) {
                    inst, ok := obj.(*dbv1.Instance)
                    if !ok {
                        return obj, nil
                    }
                    inst.ManagedFields = nil
                    return inst, nil
                },
            },
        },
    },
})
```

Why both levers matter:

- **`ByObject` Field & Label selectors** shrink what `kube-apiserver` has to serialize and transmit on every `LIST` and `WATCH` event—turning an $O(\text{fleet})$ payload per agent into an $O(1)$ per-host watch.
- **`Transform` (`cache.TransformFunc`)** drops `ManagedFields` and unused fields before objects enter the client's local cache, slashing operator heap usage and GC pressure on managers handling thousands of resources.
- **Direct uncached reads for rare lookups:** For resources read infrequently (such as named `Secret`s), bypassing the informer cache via `mgr.GetAPIReader()` avoids establishing a cluster-wide Secret watch altogether.

## Layer 2: Defensive `kube-apiserver` backpressure and isolation

Client fixes reduce steady-state and reconnect load, but the control plane still needs hard server-side guardrails so a misbehaving deployment or fleet restart cannot knock it offline:

| Guardrail | Mechanism | What It Protects Against |
| --- | --- | --- |
| **`--max-requests-inflight` & `--max-mutating-requests-inflight`** | Bounds concurrent non-mutating (default `400`) and mutating (default `200`) requests in flight | Prevents unbounded request goroutines and memory exhaustion during `LIST` bursts |
| **`--max-connection-bytes-per-sec`** | Throttles bytes/sec per individual long-running connection (specifically `WATCH` streams; default `0` / unlimited) | Prevents a wave of heavy watch streams from saturating API server network and serialization buffers |
| **API Priority and Fairness (APF)** | Classifies clients via `FlowSchema` into isolated `PriorityLevelConfiguration` queues (GA in Kubernetes 1.29+) | Ensures custom agent/operator `LIST` bursts queue or receive `429` without starving `kubelet` heartbeats or system controllers |
| **Watch Bookmarks & WatchList** | Periodic lightweight `resourceVersion` bookmarks + streaming initial lists from the watch cache | Avoids full re-`LIST` on short disconnects (Bookmarks) and keeps initial list memory $O(1)$ instead of monolithic serialization (WatchList) |

Tuning `--max-requests-inflight` and `--max-connection-bytes-per-sec` gives the API server an explicit safety valve: shedding excess traffic cleanly with backpressure is infinitely better than accepting every request and crashing into a restart loop.

## Layer 3: Breaking the self-inflicted DDoS loop in agents

Hardening the API server only works if clients behave responsibly when it pushes back. We redesigned Manager and Agent failure handling around three rules:

1. **Suppress non-essential probes during outages.** When control-plane connectivity degrades, agents pause non-critical telemetry polls and periodic status refreshes rather than queueing up redundant retries.
2. **Emit diagnostic events instead of silent retry loops.** Surfacing explicit degraded-connectivity diagnostics lets operators distinguish *"API server unreachable while workloads stay healthy"* from *"host or database failed"*—avoiding panic-driven restarts that amplify the reconnect storm.
3. **Jittered exponential backoff on reconnection.** Spreading reconnect attempts across a jittered window prevents synchronized retry waves from hitting the API server at the exact same second after recovery.

## Layer 4: Architectural evolution beyond 150K+ nodes

Even with filtered caches, APF, Watch Bookmarks, and backoff, **using `kube-apiserver` as a direct message bus for 150,000+ external host agents stretches Kubernetes beyond its sweet spot**. Every agent still terminates TLS, holds an open HTTP/2 stream, and competes for control-plane memory and watch-cache fan-out.

To support horizontal fleet growth beyond 150K+ nodes, we evaluated decoupling host-agent communication from `kube-apiserver` entirely:

```mermaid
flowchart LR
    subgraph Current["Current: Direct API Server Watches"]
        K1["kube-apiserver"] <-->|"150K+ List/Watch streams"| A1["Host Agents"]
    end

    subgraph Next["Target: Decoupled Fleet Control Plane"]
        K2["kube-apiserver<br/>(Desired State / CRDs)"] <--> Mgr["Fleet Managers<br/>(Bounded Replicas)"]
        Mgr -->|"Desired-state commands"| MQ[["Message Queue<br/>(Partitioned Topics)"]]
        MQ -->|"Topic consumption"| A2["150K+ Host Agents"]
        A2 -->|"Batched heartbeats / pull"| Mgr
    end
```

| Topology | Strengths | Trade-Offs |
| --- | --- | --- |
| **Direct `kube-apiserver` List/Watch** | Zero extra brokers; native RBAC and CRD semantics | API server becomes the fleet fan-out bottleneck; blast radius of reconnect storms hits cluster control plane |
| **Decoupled MQ topic consumption** | Horizontal partition scaling for 150K+ agents; natural buffering during control-plane maintenance | Adds broker operations; requires explicit sequence/version fencing for out-of-order or redelivered messages |
| **Manager-driven push/pull gateway** | Stateless horizontally scalable edge tier absorbs 150K+ TLS/gRPC connections; batches status writes back to Kubernetes | Requires connection-routing or sticky-session design and careful lease/heartbeat budgeting |

## Takeaways

- **Default informers are a scaling trap.** Always configure `controller-runtime` `cache.Options` (`ByObject` selectors + `Transform` stripping `ManagedFields`) before a fleet grows into tens of thousands of resources.
- **Backpressure beats OOM every time.** Combine `--max-requests-inflight`, `--max-connection-bytes-per-sec`, and APF `FlowSchema` isolation so custom agents can never starve core cluster health.
- **Teach agents to stay quiet when the control plane hurts.** Suppressing non-essential polling during API errors breaks the retry-storm feedback loop.
- **Stop treating `kube-apiserver` as a 150K-client pub/sub broker.** Keep Kubernetes as the declarative source of truth for bounded managers, and push fleet-scale fan-out to a dedicated MQ or stateless gateway layer.
