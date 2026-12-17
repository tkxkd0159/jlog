---
title: "Kubernetes Operator Anti-Patterns in Production DBaaS"
description: "Four recurring Kubernetes operator anti-patterns encountered across managed OpenSearch, MongoDB, and Redis platforms—and how Server-Side Apply, job/finalizer state machines, level-triggered Conditions, and scoped Secret reads fix them."
pubDatetime: 2026-12-10T00:00:00Z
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

- Two controllers reading the same `resourceVersion` race and trigger cascading `409 Conflict` retries.
- Worse, a controller submitting a full object struct can **silently clobber fields** owned by another controller (for example, wiping annotations, scaling overrides, or peer-managed status fields).

### The fix: Declarative Server-Side Apply (SSA) with explicit `FieldOwner`

Switching to **Server-Side Apply** moves field-ownership tracking into `kube-apiserver` (`metadata.managedFields`). Each controller constructs a minimal apply configuration containing *only* the fields it owns and tags every write with a stable `client.FieldOwner`:

```go title="controllers/status_apply.go" {14-18}
func (r *ClusterReconciler) applyStatus(ctx context.Context, cr *dbv1.Cluster) error {
    patch := &dbv1.Cluster{
        TypeMeta: metav1.TypeMeta{
            APIVersion: dbv1.GroupVersion.String(),
            Kind:       "Cluster",
        },
        ObjectMeta: metav1.ObjectMeta{
            Name:      cr.Name,
            Namespace: cr.Namespace,
        },
        Status: dbv1.ClusterStatus{
            ObservedGeneration: cr.Generation,
            Conditions:         cr.Status.Conditions,
        },
    }
    return r.Status().Patch(ctx, patch, client.Apply,
        client.FieldOwner("dbaas-cluster-controller"),
        client.ForceOwnership,
    )
}
```

Two details make SSA work cleanly in production:

1. **Declare list-map markers on `Conditions`.** Adding `+listType=map` and `+listMapKey=type` to `[]metav1.Condition` lets `kube-apiserver` merge individual condition entries by `.type` instead of treating the entire slice as an atomic blob.
2. **Use `ForceOwnership` deliberately on controller-owned status.** For `spec` fields shared with users or GitOps, you want SSA conflict errors to surface ownership clashes. For controller-exclusive `status` fields, `client.ForceOwnership` prevents a one-off manual patch or renamed controller from wedging reconciliation.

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
- **Use finalizer-backed state machines** for teardown and multi-step workflows (like draining storage attachments or verifying snapshots before deleting source indices) so a pod crash mid-step resumes deterministically from persisted state.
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

Always stamp `ObservedGeneration = cr.Generation` on both status and each `metav1.Condition`. Without it, a pipeline that updates `spec.version` and immediately polls `Ready == True` will mistake the *previous* generation's readiness for a completed upgrade.

## Anti-Pattern 4: Cluster-wide Secret informers and `superadmin` fallbacks

### What breaks in production

By default, calling `r.Get(ctx, key, &corev1.Secret{})` through `controller-runtime`'s cached client transparently starts a **cluster-wide `List/Watch` informer on all `Secret` objects**. That creates two problems at once:

1. **Over-privileged RBAC:** The operator's `ClusterRole` now requires `list` and `watch` on *every* Secret across the cluster, dramatically widening the blast radius if the operator pod is compromised.
2. **Memory bloat and security exposure:** Every tenant's unrelated secrets sit cached in the operator's JVM/Go heap.

In our Managed OpenSearch control plane, we also uncovered a silent fallback path where the API could fall back to a shared `superadmin` certificate if dedicated tenant credentials failed to resolve.

### The fix: Direct named reads + least-privilege RBAC + zero fallback

- **Disable caching for Secrets (or use `mgr.GetAPIReader()`):** Configure `cache.Options{Client: client.Options{Cache: &client.CacheOptions{DisableFor: []client.Object{&corev1.Secret{}}}}}` so Secret lookups execute targeted `GET /api/v1/namespaces/<ns>/secrets/<name>` calls—allowing RBAC to be scoped strictly to `get` on named resources instead of cluster-wide `list`/`watch`.
- **Eliminate shared admin fallbacks:** Enforce dedicated per-cluster credentials across every client stack and fail loudly if they are missing rather than silently escalating to a shared superuser certificate.
- **Derive cluster health only from declared topology:** Ensure cluster phase aggregation evaluates strictly declared nonzero node groups and enforces engine invariants (such as requiring `search`-role nodes before enabling Searchable Snapshots).

## Takeaways

- **Treat `Reconcile()` as a pure, reentrant state-transition step.** If you write `go func()` inside a reconciler, you are bypassing every concurrency, backoff, and crash-recovery guarantee Kubernetes gives you.
- **Adopt Server-Side Apply and `ObservedGeneration` from day one.** Retrofitting field ownership after three controllers already share a CRD is far harder than starting with `client.FieldOwner` and `+listType=map` conditions.
- **Audit every hidden informer your client creates.** A single cached `r.Get()` on a `Secret` silently turns a least-privilege operator into a cluster-wide Secret mirror.
