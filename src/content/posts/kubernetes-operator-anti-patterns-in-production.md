---
title: "Kubernetes Operator Anti-Patterns in Production DBaaS"
description: "Four recurring Kubernetes operator anti-patterns encountered across managed OpenSearch, MongoDB, and Redis platforms—and how Server-Side Apply, job/finalizer state machines, level-triggered Conditions, and scoped Secret reads fix them."
pubDatetime: 2026-12-10T00:00:00Z
updatedDatetime: 2026-12-17T00:00:00Z
type: engineering-insights
tags:
  - kubernetes
  - go
  - distributed-systems
  - reliability
  - security
featured: false
draft: false
---

Writing a Kubernetes operator that passes happy-path tests takes an afternoon. Operating stateful database operators (OpenSearch, MongoDB, Redis) in multi-tenant production exposes a very different class of bugs: controllers fighting over resource fields, leaked goroutines surviving reconciles, CI pipelines mistaking stale CR status for completed upgrades, and over-privileged Secret informers expanding cluster blast radius.

This post collects **four concrete Kubernetes operator anti-patterns** we hit and refactored across our DBaaS control planes, along with the `controller-runtime` and Kubernetes API conventions that replaced them.

## Anti-Pattern 1: Imperative `Update()` / client-side `Patch()` across multiple controllers

### What breaks in production

When multiple controllers, webhooks, or GitOps tools modify the same Custom Resource (CR) using read-modify-write `r.Update(ctx, obj)` or legacy client-side merge patches:

- With optimistic concurrency, an `Update` using a stale `resourceVersion` fails with a conflict. Simultaneous writers can keep retrying against stale cached reads.
- An accepted full replacement can still drop fields omitted from the submitted object. A merge patch without a version precondition can also overwrite another writer’s changes to the same field.

### The fix: Declarative Server-Side Apply (SSA) with explicit `FieldOwner`

[Server-Side Apply](https://kubernetes.io/docs/reference/using-api/server-side-apply/) tracks field ownership in `metadata.managedFields`. In this example the cluster controller owns only the `Ready` condition on the status subresource. It computes readiness from the observed generation and live state. Other controllers publish their own condition types.

```go title="controllers/status_apply.go"
func (r *ClusterReconciler) applyReady(
    ctx context.Context, cr *dbv1.Cluster, ready metav1.Condition,
) error {
    ready.Type = "Ready"
    ready.ObservedGeneration = cr.Generation
    patch := &unstructured.Unstructured{}
    patch.SetGroupVersionKind(dbv1.GroupVersion.WithKind("Cluster"))
    patch.SetNamespace(cr.Namespace)
    patch.SetName(cr.Name)
    condition, err := runtime.DefaultUnstructuredConverter.ToUnstructured(&ready)
    if err != nil {
        return err
    }
    patch.Object["status"] = map[string]any{
        "conditions": []any{condition},
    }
    return r.Status().Patch(ctx, patch, client.Apply,
        client.FieldOwner("dbaas-cluster-ready"))
}
```

Here `runtime` is `k8s.io/apimachinery/pkg/runtime`. The caller supplies a complete, freshly evaluated condition, including its reason and transition time. An unstructured patch avoids serializing unrelated zero-valued status fields. Use a stable manager name per ownership boundary. Omitting a field that this manager previously owned can relinquish or delete it.

Two details make SSA work cleanly in production:

1. **Declare list-map markers on `Conditions`.** Adding `+listType=map` and `+listMapKey=type` to `[]metav1.Condition` lets `kube-apiserver` merge individual condition entries by `.type` instead of treating the entire slice as an atomic blob.
2. **Surface unexpected ownership conflicts.** Forcing ownership transfers fields on conflict. Restrict it to migrations or fields that are explicitly exclusive. A useful regression test pauses this controller after its read, lets another manager change `BackupReady`, then applies `Ready`. The peer’s value and ownership must survive.

## Anti-Pattern 2: Spawning unmanaged goroutines inside `Reconcile()`

### What breaks in production

Database operations—taking a snapshot, restoring a 10 TB index, or running a rolling upgrade—take minutes or hours. A tempting shortcut is launching `go r.runUpgrade(cr)` inside `Reconcile()` and immediately returning `ctrl.Result{}`:

- **Broken reentrancy:** The next watch event enters `Reconcile()` while the first goroutine is still mutating the cluster, launching concurrent conflicting operations.
- **Lost errors and backoff:** `controller-runtime`'s workqueue never sees errors from a detached goroutine, defeating exponential backoff and rate limiting.
- **Crash amnesia:** If the operator pod restarts or loses leader election mid-operation, the goroutine disappears with no durable record of partial state.

### The fix: Reentrant state machines + Kubernetes `Jobs` + finalizers

Every `Reconcile()` invocation must be **idempotent, bounded, and single-step**:

```mermaid
flowchart LR
    Rec["Reconcile(req)"] --> Check{"Long-running work<br/>needed?"}
    Check -- "No (fast control op)" --> Mutate["Apply declarative state<br/>& return RequeueAfter / err"]
    Check -- "Yes (backup/restore/upgrade)" --> Job{"Owned K8s Job /<br/>Step State exists?"}
    Job -- "No" --> Create["Persist step state / create Job<br/>with ownerRef & finalizer"]
    Job -- "Running" --> Wait["Update Condition=Progressing<br/>& return (watch wakes on Job change)"]
    Job -- "Succeeded" --> Verify["Verify live-node convergence<br/>& advance state machine"]
    Job -- "Failed" --> Retry["Surface error / bounded retry<br/>via workqueue backoff"]
```

- **Delegate heavy async work to Kubernetes `Jobs`** (or dedicated durable workers) owned by the CR, letting `Owns(&batchv1.Job{})` wake `Reconcile()` automatically when job state transitions.
- **Persist progress before returning.** A finalizer keeps the object available during teardown. Use durable operation IDs and idempotent steps to recover when a [Job](https://kubernetes.io/docs/concepts/workloads/controllers/job/) completes just before the controller restarts.
- **Gate upgrade completion on live-node verification, not stale CR status.** In our Managed OpenSearch operator, stale status could prematurely mark a rolling upgrade complete while nodes or cluster settings were still converging. Gating completion on live target-version checks across active nodes, acknowledged removal of archived settings, and read-back of effective shard-rebalancing state eliminated premature-complete races.

## Anti-Pattern 3: Conflating Kubernetes `Events` and `Conditions`

### What breaks in production

Operators often log lifecycle milestones only to stdout—or cram transient error strings into a single `status.phase` field. Downstream CI/CD pipelines and peer controllers then scrape brittle phase strings or misread a healthy-looking `Ready` flag that still reflects an *older* `spec` generation.

### The fix: Edge-triggered `Events` + level-triggered `Conditions` + `ObservedGeneration`

Kubernetes API conventions separate observability for **humans** from state contracts for **machines**:

| Signal | Trigger Model | Persistence | Primary Consumer | Example |
| --- | --- | --- | --- | --- |
| **Kubernetes `Events`** | **Edge-triggered** (instantaneous state transition) | Ephemeral (TTL-pruned, ~1 h default) | Operators debugging timelines via `kubectl describe` | `PrimaryStepDownStarted`, `SnapshotVerified`, `RollingUpgradeBlocked` emitted along the resource ownership chain |
| **`status.conditions` (`metav1.Condition`)** | **Level-triggered** (current truth right now) | Persistent on CR status | CI/CD gates (`kubectl wait`), peer operators, admission checks | `Type: Ready`, `Status: True/False/Unknown`, `Reason`, `ObservedGeneration` |

Set `observedGeneration` when evaluating **that condition**. Updating every condition’s generation after a spec edit makes stale results look fresh. A readiness gate should require both `Ready=True` and a matching generation. If the resource exposes a top-level observed generation, define which reconciliation it represents. [kubectl v1.34](https://raw.githubusercontent.com/kubernetes/kubernetes/v1.34.0/staging/src/k8s.io/kubectl/pkg/cmd/wait/condition.go) checks the condition generation first and falls back to the status generation when present.

## Anti-Pattern 4: Cluster-wide Secret informers and `superadmin` fallbacks

### What breaks in production

A cached `Get` for a Secret can lazily start an informer. With the default cluster-wide cache scope and sufficient permissions, that can mean listing and watching Secrets across all namespaces.

1. **RBAC scope.** That informer needs list and watch permissions across its configured scope. A controller authorized only for named reads can fail to synchronize it.
2. **Memory footprint.** Every matching Secret occupies space in the Go heap.

In our Managed OpenSearch control plane, we also uncovered a silent fallback path where the API could fall back to a shared `superadmin` certificate if dedicated tenant credentials failed to resolve.

### The fix: Direct named reads + least-privilege RBAC + zero fallback

- **Read named Secrets directly.** Use `mgr.GetAPIReader()` for the lookup or configure `ctrl.Options{Client: client.Options{Cache: &client.CacheOptions{DisableFor: []client.Object{&corev1.Secret{}}}}}`. In controller-runtime v0.22, [manager options](https://raw.githubusercontent.com/kubernetes-sigs/controller-runtime/v0.22.0/pkg/manager/manager.go) hold the client configuration, and [DisableFor](https://raw.githubusercontent.com/kubernetes-sigs/controller-runtime/v0.22.0/pkg/client/client.go) controls its read path. Review explicit watches separately and scope RBAC to the required names and namespaces.
- **Eliminate shared admin fallbacks:** Enforce dedicated per-cluster credentials across every client stack and fail loudly if they are missing rather than silently escalating to a shared superuser certificate.

## Takeaways

- **Keep reconciliation bounded and reentrant.** Detached work can outlive its reconcile and escape the queue’s retry policy.
- **Adopt Server-Side Apply and `ObservedGeneration` from day one.** Retrofitting field ownership after three controllers already share a CRD is far harder than starting with `client.FieldOwner` and `+listType=map` conditions.
- **Check which informers actually run.** Look at cache scope, explicit watches and RBAC together before estimating memory or access requirements.
