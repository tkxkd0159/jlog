---
title: "Enterprise Secret Management Console & BFF"
description: "Authorized Go BFF and React/TypeScript secret-management console orchestrating non-atomic credential lifecycles with OCC, PostgreSQL advisory locks, durable deletion audits, and two-tier RYW caching."
type: professional
org: "LINE Plus"
role: "Senior Software Engineer"
impact: "Replaced a brittle Chrome-extension secret workflow with an OIDC/RBAC-authorized Go BFF and React console—enforcing OCC + PostgreSQL advisory-lock write safety and eliminating redundant post-edit group reloads (1 → 0)."
startDate: "2026-09"
endDate: "2026-12"
domains:
  - Security Tooling
  - Backend-for-Frontend
  - Concurrency & Caching
stack:
  - Go (Echo)
  - React & TypeScript
  - PostgreSQL
  - OIDC & Workload Identity
  - Vault / Secret Manager
  - Kubernetes (Helm, CSI, Argo CD)
outcomes:
  - "Eliminated unpacked Chrome-extension secret edits with OIDC + per-project RBAC-enforced Go BFF orchestration"
  - "Safe multi-step mutations over a non-atomic secret API via OCC (HTTP 409), PG advisory locks, and audit retries"
  - "0 immediate post-edit group reloads (down from 1) via split BFF singleflight caches and client-side RYW patching"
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

Designed and built an internal **Secret Management Web Console and Go Backend-for-Frontend (BFF)** for browsing, mutating, and auditing credentials across projects and secret groups. Replaced a fragile unpacked Chrome-extension workflow (and UI-only "soft hides") with authorized in-dashboard writes, concurrency-safe orchestration over a non-atomic upstream secret-manager API, durable deletion auditing in PostgreSQL, and two-tier Read-Your-Own-Writes (RYW) caching.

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
| Write concurrency | Optimistic Concurrency Control (`HTTP 409` on version mismatch) + per-origin PostgreSQL advisory locks | Last-write-wins or stateless BFF passthrough | Brief per-origin serialization during writes, preventing concurrent overwrites across non-atomic steps |
| Ambiguous edit failures | Stage + activate + swap `current` pointer before deactivating old version; never blind-retry ambiguous `POST`s | Blind HTTP retries on timeout | Surfaces non-fatal cleanup warnings if old-version deactivation fails, avoiding duplicate version corruption |
| Cache granularity | Split BFF membership vs. per-origin caches (`singleflight` + eviction race guards) + client RYW row patching | Whole-group cache invalidation on edit | Explicit ETag clearing and stale-`304` guards on client, dropping post-edit group reloads from `1` to `0` |

## Implementation Highlights

- **Lost-response recovery & ordered teardown:** On create timeouts, queries metadata to recover a sole created version (or runs isolated best-effort cleanup on retry exhaustion). On delete, enforces strict upstream teardown (`deactivate non-current → clear pointer → deactivate former current → DELETE`) and retries PostgreSQL audit insertion independently if the DB commit hiccups post-delete.
- **Race-safe `singleflight` eviction:** Guarded BFF cache fills so an already in-flight `singleflight` fetch started before an edit cannot repopulate a freshly evicted key with stale data.

## Results & Verification

- **Zero redundant post-edit reloads:** Vitest boundary fixtures at the 120 s TTL edge verified **0 immediate group `GET`s** after edits (down from 1) while preserving normal expiry revalidation.
- **End-to-end failure testing:** Go HTTP fixture suites, ephemeral PostgreSQL integration tests, and browser smoke tests verified `409` stale-edit rejection, lost-response recovery, ordered deletion, and `singleflight` race protection.

## Lessons Learned

- **Coalescing without eviction epoch checks reintroduces stale reads:** Whenever `singleflight` fronts a mutable cache, writes must advance an eviction generation so in-flight misses cannot write back outdated values.
- **Sequence pointer swaps for safe partial failure:** Advancing the active secret pointer *before* deactivating the superseded version turns a mid-flight network drop into a harmless cleanup warning instead of an outage.

## References

- [About — LINE Plus Experience](/about/)
