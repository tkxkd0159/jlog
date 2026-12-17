---
title: "Mitigating a 150,000-Agent Kubernetes Control-Plane Outage"
description: "How scoped informer caches, fewer retries and jittered reconnects reduced pressure on a Kubernetes control plane serving roughly 150,000 external agents."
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

We operated a fleet of roughly **150,000 external host agents** using Kubernetes watches. When control-plane connections dropped, reconnects competed with polling and diagnostic requests. As the API servers ran short of memory, restarts displaced more clients and prolonged the outage.

The fleet size gives the scale of the deployment. It tells us neither how many Kubernetes nodes were in the cluster nor how many streams disconnected simultaneously. An agent can have several informers. The useful unit for capacity planning is the peak number of restarting watches per API server, together with the volume of data each needs to reload.

## Anatomy of a List/Watch reconnect storm

An informer needs an initial view and a way to follow changes. A disconnected watch can often resume from its last `resourceVersion`. If the version has expired (`410 Gone`), or a restarted process has lost its cache, the client must rebuild that view. A conventional LIST followed by WATCH is one way to do it. See the [Kubernetes API contract](https://kubernetes.io/docs/reference/using-api/api-concepts/) and [client-go v0.34 reflector](https://raw.githubusercontent.com/kubernetes/kubernetes/v1.34.0/staging/src/k8s.io/client-go/tools/cache/reflector.go).

```mermaid
flowchart TB
    Blip["Network disruption or API server restart"] --> Drop["Watch connections drop"]
    Drop --> Resume{"Usable cache and resourceVersion?"}
    Resume -->|Yes| Tail["Resume watch"]
    Resume -->|No| List["Rebuild initial state and watch"]
    List --> Mem["Serialization and memory pressure"]
    Tail --> Mem
    Drop --> Probes["Agent probes and polls keep retrying"]
    Probes --> Mem
    Mem --> OOM["API Server Saturation / OOM / 429 & 5xx Timeouts"]
    OOM --> Drop
```

1. **Unfiltered cluster-wide informers.** Default `controller-runtime` caches list and hold *every* object of a watched GroupVersionKind (GVK) in RAM—including heavy metadata (`metadata.managedFields`), large annotations, and objects belonging to unrelated hosts. On the API server side, serializing large `LIST` responses for thousands of concurrent clients multiplies memory allocation dramatically.
2. **Watch fan-out.** Even a successful resume leaves the server maintaining a stream and delivering matching changes. The risk grows with both subscriber count and update rate.
3. **Self-inflicted agent DDoS during outages.** When API calls began timing out, agents kept firing routine diagnostic probes, status polls, and tight retry loops—pouring extra load onto an already suffocating API server.

The incident established that retries and broad subscriptions amplified pressure. The split between warm resumes and full cache rebuilds is unresolved. To distinguish them in a future incident, I would align watch starts, expired-version responses, LIST bytes, throttling, heap usage and restarts per API server on one timeline. A spike in reconnects alone cannot establish a relist storm.

## Layer 1: Client-side defense with filtered `controller-runtime` caches

We first reduced the set of objects agents subscribed to and the amount of metadata they retained locally.

The following example requires a served CRD version whose schema defines `spec.hostName` as a string and declares it [selectable](https://kubernetes.io/docs/tasks/extend-kubernetes/custom-resources/custom-resource-definitions/). Custom resource field selectors became stable in Kubernetes 1.32. Include this fragment on the relevant entry under `spec.versions`.

```yaml
selectableFields:
  - jsonPath: .spec.hostName
```

For versions without that support, mirror the host identifier into a suitable label at write time and use a label selector. A client-side field index alone cannot filter server responses.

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

- **Server-side selectors** limit the initial response to the objects matching the host and managed labels. If a host owns $m$ instances, the response scales with $m$. The API server can still do additional work to find those matches.
- **Client-side transform** drops managed fields after transmission. This reduces retained heap and garbage collection pressure. It saves no network bytes.
- **Direct uncached reads for rare lookups:** For resources read infrequently (such as named `Secret`s), bypassing the informer cache via `mgr.GetAPIReader()` avoids establishing a cluster-wide Secret watch altogether.

## Layer 2: Defensive `kube-apiserver` backpressure and isolation

Server controls complement the client changes. These are deployment checks for a modern cluster. Their effect depends on the enabled features and configured priority levels.

| Guardrail | Mechanism | What It Protects Against |
| --- | --- | --- |
| **Inflight limits** | With [API Priority and Fairness](https://kubernetes.io/docs/concepts/cluster-administration/flow-control/) enabled, the API server sums `--max-requests-inflight` and `--max-mutating-requests-inflight` to set its concurrency budget | The defaults of 400 and 200 give 600 seats in total. Large requests may consume several seats. |
| **Priority and fairness** | Use `FlowSchema` and `PriorityLevelConfiguration` to separate agent requests from critical traffic | Queue or reject excess demand. Verify classification and seat usage under load. |
| **Watch bookmarks** | Request progress information even for quiet subscriptions | Can keep the resume position fresh. The server promises no interval or delivery. |
| **Streaming initial events** | When both client and server support it, initialize the cache through a watch | Avoid a single large LIST response while still transferring and storing the matching objects. |

One misleading flag is `--max-connection-bytes-per-sec`. In Kubernetes v1.34 the [pod streaming handlers](https://raw.githubusercontent.com/kubernetes/kubernetes/v1.34.0/pkg/registry/core/pod/rest/subresources.go) use this setting, while the [ordinary watch handler](https://raw.githubusercontent.com/kubernetes/kubernetes/v1.34.0/staging/src/k8s.io/apiserver/pkg/endpoints/handlers/watch.go) does not. I would budget watch load using measured event rates, payload sizes and subscriber counts.

## Layer 3: Breaking the self-inflicted DDoS loop in agents

Hardening the API server only works if clients behave responsibly when it pushes back. We redesigned Manager and Agent failure handling around three rules:

1. **Suppress non-essential probes during outages.** When control-plane connectivity degrades, agents pause non-critical telemetry polls and periodic status refreshes rather than queueing up redundant retries.
2. **Emit diagnostic events instead of silent retry loops.** Surfacing explicit degraded-connectivity diagnostics lets operators distinguish *"API server unreachable while workloads stay healthy"* from *"host or database failed"*—avoiding panic-driven restarts that amplify the reconnect storm.
3. **Jittered exponential backoff on reconnection.** Spread reconnect attempts across a window to reduce synchronized retries after recovery.

## Layer 4. Options for a larger agent fleet

Filtering reduces traffic, but direct subscriptions still consume connection state and require server-side fan-out. We evaluated two ways to move that work behind a bounded set of managers. These were architectural alternatives to the deployed direct-watch topology.

```mermaid
flowchart LR
    subgraph Current["Current: Direct API Server Watches"]
        K1["kube-apiserver"] <-->|"Scoped watches"| A1["Host Agents"]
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

- Scope each watch to its consumer and measure server response size separately from client heap.
- Keep essential maintenance traffic flowing while routine polls back off. Validate the priority classes with a reconnect load test.
- Consider a queue or gateway when fan-out dominates. Include message ordering, recovery after disconnects and the operational cost of another service in the decision.
