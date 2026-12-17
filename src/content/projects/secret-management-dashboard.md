---
title: "Secret Management Console"
description: "I built a React console and Go backend for teams to manage versioned secrets across projects, resolve conflicting edits and review deletion history."
type: professional
org: "LINE Plus"
role: "Senior Software Engineer"
impact: "Engineers can rotate a shared secret without silently overwriting another console edit and see whether the previous version was retired."
startDate: "2026-09"
endDate: "2026-12"
domains:
  - Security Tooling
  - Concurrency Control
  - Caching
stack:
  - Go
  - React
  - TypeScript
  - PostgreSQL
  - OpenID Connect
  - Kubernetes
outcomes:
  - "Enforced permissions for each operation on a project’s secret groups"
  - "Rejected stale edits with HTTP 409 and serialized edits and deletions per secret"
  - "Displayed the saved row without reloading the entire group, even at cache expiry in browser tests"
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

Two engineers open the same secret. One rotates it. The other saves a change from a tab that still shows the previous version. The console rejects the second save and asks the engineer to reopen the secret. Without that check, an innocent edit could undo the rotation.

I built the console so teams could create, rotate and delete secrets within their project permissions. The Go backend coordinates each change across a versioned secret manager and PostgreSQL. The React client shows the confirmed result and flags any cleanup that still needs attention.

## Problem Statement & Constraints

The secret manager exposed separate operations to add a version, activate it, make it current and retire its predecessor. A timeout could leave the caller unsure which steps had succeeded. Even a successful switch could leave the previous version active.

Deletion had a second requirement. Operators needed to know who had removed a secret and when. The secret manager and the database holding that history could fail independently.

## Role & Ownership

I built the React editor and the Go backend. The backend authenticates engineers through OpenID Connect and checks the requested operation against their permissions for the project and secret group. I also implemented the write protocol, deletion history and cache invalidation on both sides of the API.

## Architecture & Key Decisions

```mermaid
flowchart TD
    UI["React console"] -->|"User identity and requested change"| API["Go backend"]
    API -->|"Check action on project and group"| Policy["Access policy"]
    API -->|"Lock one secret and record deletions"| PG[("PostgreSQL")]
    API -->|"Project identity"| SM["Versioned secret manager"]
    API --> Cache["Group membership and individual values"]
```

| Decision | Effect | Limit |
| --- | --- | --- |
| Check the user’s permission for each operation, then call the secret manager with a project identity | A team can grant read and write access separately | The backend must enforce the user’s scope on every request |
| Combine a PostgreSQL advisory lock with an expected version and secret ID | Console replicas serialize writes to one secret and detect stale forms | The lock only coordinates writers that participate in the protocol |
| Switch the current version before retiring the previous one | A cleanup failure leaves the new version available | Both versions can remain active until cleanup succeeds |
| Cache group membership separately from each value | Editing a value leaves unrelated entries intact | Old reads can finish after a write and need explicit handling |

## Implementation Highlights

**Why both a lock and a version check?** The lock covers a save, but an editor can stay open for hours. Under the lock, the backend checks the current version and the secret ID against the form. It adds the new version, checks the current version again, then activates the new version and makes it current. If retiring the previous version fails, the response reports a successful switch with a cleanup warning.

**A lost response means different things on create and edit.** For a newly created secret with a unique name, the backend can recover a lost response by looking for the sole version. An existing secret can already have many versions. If adding one times out, the backend stops because repeating the request could create another version.

**Deletion spans two systems.** The backend acquires the same lock and inserts an uncommitted audit row to check that the database accepts the write. It then removes the upstream secret, updates the row with the confirmed details and commits. If the commit fails after confirmation, the backend retries the audit insert independently. A unique key makes the retry safe even if the first commit succeeded.

**A slow read can undo a fast write.** The Go backend uses `singleflight` to share one upstream read among simultaneous cache misses. If an edit evicts the entry while that read is running, the backend advances a generation counter and calls `Forget`. The old read can finish for its existing callers, but it cannot refill the cache. New callers start a fresh read.

The browser handles the same race separately. It patches the cached row from the save response, clears the group’s old ETag and ignores late responses to list requests that started before the save.

## Results & Verification

- Go HTTP tests covered a lost create response, stale edits returning HTTP 409, and the order of version changes during rotation and deletion. PostgreSQL integration tests exercised the deletion history.
- In a Vitest fixture, the group cache expired at 120 seconds while the form was open. Returning to the list after saving took **zero immediate group requests**, down from one. The next read revalidated the list. With no cached list, the browser fetched it normally.
- Separate tests completed an older list request after the save with both HTTP 200 and 304. The edited row retained its new value in both cases.

## Lessons Learned

The editing browser can show the confirmed row immediately. A stronger guarantee across clients would require checking the version before returning a shared read to each caller.

The deletion audit also has a crash window. If the process dies after the upstream deletion and before the database commit, the pending row can roll back. To close that gap, I would persist the intent first and have a restartable worker reconcile it against the secret manager.

## References

- [PostgreSQL advisory locks](https://www.postgresql.org/docs/current/explicit-locking.html#ADVISORY-LOCKS)
- [My work at LINE Plus](/about/#work-experience)
