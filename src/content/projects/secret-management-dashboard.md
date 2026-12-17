---
title: "Enterprise Secret Management Console & BFF"
description: "A React console and Go backend-for-frontend coordinate multi-step secret edits with optimistic concurrency checks, PostgreSQL locks and targeted cache updates."
type: professional
org: "LINE Plus"
role: "Senior Software Engineer"
impact: "Replaced a browser-extension editing workflow with an authorized console. Editing one row no longer triggered an immediate full-group reload."
startDate: "2026-09"
endDate: "2026-12"
domains:
  - Security Tooling
  - Backend-for-Frontend
  - Concurrency & Caching
stack:
  - Go
  - React & TypeScript
  - PostgreSQL
  - OIDC & Workload Identity
  - Vault / Secret Manager
  - Kubernetes (CSI)
  - Prometheus, Loki, Grafana, Tempo
  - Argo CD
outcomes:
  - "Eliminated unpacked Chrome-extension secret edits with OIDC + per-project RBAC-enforced Go BFF orchestration"
  - "Serialized edits per origin and rejected stale versions with HTTP 409"
  - "Reduced immediate group reloads after an edit from one to zero in browser fixtures"
tags:
  - security
  - go
  - postgresql
  - distributed-systems
  - platform-engineering
featured: false
draft: false
---

## Overview & TL;DR

I built a React console and Go backend-for-frontend (BFF) that replaced manual extension-based edits. Optimistic concurrency control (OCC) detects stale versions, PostgreSQL locks serialize cooperating writers, and the editing browser patches the changed row for read-your-writes (RYW) behavior.

## Problem Statement & Constraints

- **Fragile workflow & incomplete deletions:** Engineers previously relied on an unpacked Chrome extension or manual copy-paste to mutate secrets, and dashboard "deletions" only hid rows locally without removing the upstream secret origin.
- **Non-atomic upstream lifecycle:** Creating, updating, or deleting a secret required multi-step upstream calls (`add` → `activate` → `set-current` → `deactivate` → `DELETE`), exposing race conditions on concurrent edits and ambiguous states when network responses dropped mid-sequence.
- **Coarse cache invalidation:** Caching entire secret groups as single blobs forced full origin-list and per-secret value refetches on any edit, triggering redundant whole-group `GET`s immediately after every save.

## Role & Ownership

- **Designed and developed end-to-end feature set:** Corporate OIDC + workload-identity RBAC pipeline in Echo, OCC + PostgreSQL advisory-lock concurrency layer, create/edit/delete partial-failure state machines and audit persistence, split BFF `singleflight` TTL caches, React/TypeScript ETag-aware RYW cache patching, and Go/PostgreSQL/Vitest verification suites.

## Architecture & Key Decisions

```mermaid
flowchart LR
    UI["React / TypeScript Console<br/>ETag-Aware RYW Cache Patching"] -->|"OIDC Session"| BFF["Go (Echo) BFF<br/>Method-Mapped RBAC"]
    BFF <--> Cache["Two-Tier TTL Cache + singleflight<br/>Group Membership · Per-Origin Values"]
    BFF <-->|"Advisory Locks & Deletion Audit"| PG[("PostgreSQL")]
    BFF -->|"Scoped Service Identity<br/>Ordered Version Lifecycle"| SM["Upstream Secret Manager API"]
```

| Decision | Chosen | Alternative Rejected | Trade-Off Accepted |
| --- | --- | --- | --- |
| Write concurrency | Reject stale versions and serialize BFF writes with a per-origin PostgreSQL advisory lock | Last-write-wins | Other writers must participate in the same protocol to benefit |
| Ambiguous edit failures | Stage + activate + swap `current` pointer before deactivating old version; never blind-retry ambiguous `POST`s | Blind HTTP retries on timeout | Surfaces non-fatal cleanup warnings if old-version deactivation fails, avoiding duplicate version corruption |
| Cache granularity | Split BFF membership vs. per-origin caches (`singleflight` + eviction race guards) + client RYW row patching | Whole-group cache invalidation on edit | Explicit ETag clearing and stale-`304` guards on client, dropping post-edit group reloads from `1` to `0` |

## Implementation Highlights

- **Lost responses and deletion.** After a create timeout, the BFF checks metadata before deciding whether it can recover the new version. Deletion removes the upstream object and then records the audit in PostgreSQL. The BFF retries an audit failure independently.
- **Crash boundary.** An upstream deletion can succeed just before the process dies. Retrying an insertion in the same process cannot close that gap. A stronger design would persist intent before deletion and have a restartable reconciler verify the outcome before marking the audit complete.
- **Cache scope.** An eviction generation prevents an old in-flight result from refilling the shared cache. A reader already waiting for that result could still receive it. The immediate read-your-writes behavior applies to the editing browser’s patched row. A cross-client guarantee would also require checking the version before returning a coalesced result.

## Results & Verification

- **Zero redundant post-edit reloads:** Vitest boundary fixtures at the 120 s TTL edge verified **0 immediate group `GET`s** after edits (down from 1) while preserving normal expiry revalidation.
- **End-to-end failure testing:** Go HTTP fixture suites, ephemeral PostgreSQL integration tests, and browser smoke tests verified `409` stale-edit rejection, lost-response recovery, ordered deletion, and `singleflight` race protection.

## Lessons Learned

- **Coalescing without eviction epoch checks reintroduces stale reads:** Whenever `singleflight` fronts a mutable cache, writes must advance an eviction generation so in-flight misses cannot write back outdated values.
- **Separate availability from cleanup.** Swapping the active pointer first preserves a usable version. Failure to retire the previous version still needs follow-up.

## References

- [About — LINE Plus Experience](/about/)
