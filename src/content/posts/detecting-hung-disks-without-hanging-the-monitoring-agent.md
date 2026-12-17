---
title: "Detecting Hung Disks Without Hanging the Monitoring Agent"
description: "Why Linux uninterruptible I/O sleep breaks in-process Go disk probes, and how self-re-exec subprocesses, anonymous stdout pipe sentinels, and parent-held flock contain stalled storage."
pubDatetime: 2026-05-18T00:00:00Z
updatedDatetime: 2026-12-17T00:00:00Z
type: deep-dive
tags:
  - linux
  - go
  - storage
  - observability
  - reliability
featured: false
draft: false
---

A stalled cloud volume can still appear attached, mounted read-write and in use by a live database process. Those signals describe configuration. They say little about whether a new journal flush will complete.

To detect that failure mode, a host monitoring agent has to exercise the actual storage write-and-flush path. The trap is obvious once you hit it in production: **the diagnostic probe can hang on the exact same broken disk it is trying to diagnose.** If the probe runs inside the agent process, a hung disk does not just break the database—it hangs the monitoring agent itself.

This deep dive explains why Linux uninterruptible sleep (`D` state) breaks standard Go timeout patterns, and walks through the subprocess isolation, pipe-sentinel lifetime tracking, and `flock` exclusion design we built into our VM infrastructure agent.

## Why in-process Go probes fail under storage stalls

### 1. `write()` alone lies through the page cache

For a one-byte probe, a successful [write(2)](https://man7.org/linux/man-pages/man2/write.2.html) returns **1**. That byte can still be in the page cache. Our probe creates a temporary file, checks the write count, calls [fsync(2)](https://man7.org/linux/man-pages/man2/fsync.2.html), checks close errors and removes the file. A successful sample shows that this path completed at that moment. It cannot establish sustained throughput or crash durability of the directory entry, which requires a separate directory sync.

### 2. A deadline cannot cancel every filesystem wait

On a stalled device, `fsync()` or a metadata operation can block the calling thread in a kernel wait. Linux reports some of these waits as `D`. The label alone does not distinguish a strictly uninterruptible wait from a [killable wait](https://raw.githubusercontent.com/torvalds/linux/master/include/linux/sched.h).

Inside a Go binary, that breaks three common assumptions:

- **`context.WithTimeout` does not cancel a blocked filesystem syscall.** The Go runtime parks the OS thread (`M`) inside the kernel syscall and spawns another thread to keep other goroutines running.
- **Wrapping the call in a goroutine leaks threads and file descriptors.** Returning a timeout error to the caller leaves the blocked goroutine, its OS thread, and its open file descriptor trapped until storage recovers. On a periodic health-check loop, every polling cycle leaks another stuck thread.
- **A signal is no completion guarantee.** A task in a strictly uninterruptible wait can remain blocked after `SIGKILL`. A killable wait can respond to a fatal signal.

If the agent runs health checkers sequentially, a direct probe freezes the entire health-refresh loop—leaving HTTP health endpoints serving stale cached state while operators see a stalled database with zero storage-health signal.

## Subprocess isolation architecture

To keep the monitoring agent bounded and responsive even when a disk hangs indefinitely, we moved the write/fsync probe out of the agent process entirely while preserving strict overlap exclusion.

```mermaid
flowchart TB
    Agent["VM Agent (non-root)<br/>Health-Check Coordinator"]

    subgraph PerDev["Concurrent Per-Device Workers"]
        Lock["1. Acquire nonblocking flock<br/>(keyed by mountpoint, held by parent)"]
        Pipe["2. Create anonymous pipe for probe stdout"]
        Exec["3. Re-exec self via sudo -n<br/>agent --probe-write /mountpoint"]
        Wait["4. Bound wait: min(5s, ctx.Deadline)"]
    end

    subgraph Child["Isolated Probe Process (root-scoped)"]
        Check["Validate invocation and mountpath"]
        IO["temp file → write(1B) → fsync() → close() → unlink()"]
    end

    subgraph TimeoutPath["On Timeout (Disk Hung in D State)"]
        Kill["Kill process group + 2s reap window"]
        Report["Report timeout after bounded reap wait"]
        Sentinel["Background waiter retains lock until pipe EOF"]
    end

    Agent --> Lock --> Pipe --> Exec --> Wait
    Exec --> Check --> IO
    Wait -->|"Completed within 5s"| Release["Close pipe and release flock → OK / Error"]
    Wait -->|"Timed out"| Kill --> Report
    Kill --> Sentinel
    Sentinel -->|"No pipe writers remain"| Release2["Release flock"]
```

### 1. Re-execute the agent binary under restricted `sudo -n`

Rather than running the entire long-lived agent as `root`, the agent stays unprivileged and invokes its own binary in a tightly restricted self-probe mode:

```bash
sudo -n /usr/local/bin/server-agent --probe-write /var/lib/data
```

- `-n` (non-interactive) guarantees `sudo` never blocks waiting for a password prompt; misconfigured sudoers rules fail immediately.
- The child validates its own invocation flags and target mount path before performing the temporary-file write, `fsync`, close, and cleanup sequence.

### 2. Bound the parent-side wait

Each probe runs under a **5-second deadline** (shortened if the caller's context expires sooner). If the deadline expires, the parent signals the launched **process group** and waits up to **2 additional seconds** for reaping before returning a timeout result to the health coordinator.

The coordinator can report a timeout after up to seven seconds of waiting after launch, even if the probe remains blocked. Launch time and the rest of the health cycle add to end-to-end detection latency.

### 3. Track ownership of the pipe’s write end

There is a subtle bug with `sudo` + process-group signaling: **terminating or reaping the `sudo` launcher process does not prove that the root-owned probe child actually exited.** If the child is stuck in `D` state, `sudo` may exit or fail to reap while the underlying probe process still exists in the kernel.

The parent connects an anonymous pipe to the launched process’s stdout and closes its own write descriptor after launch. The launcher must pass that descriptor through to the actual probe. The parent remains responsible for reaping its direct child. On timeout a background waiter takes responsibility for the pipe and lock.

[Pipe EOF](https://man7.org/linux/man-pages/man7/pipe.7.html) means that all write descriptors have closed and any buffered bytes have drained. There are two ways that can differ from probe exit.

- If the probe redirects or closes stdout before finishing I/O, EOF can arrive too early. The probe must retain stdout throughout the operation.
- If another descendant inherits stdout, EOF can arrive after the probe exits. The lock then stays held longer than needed.

I would test both cases through the actual launcher. A test that simply closes the last writer verifies pipe behavior but cannot establish descriptor inheritance on the deployed host.

### 4. Retain `flock` exclusion until the sentinel closes

Without overlap control, a hung disk polled every 15 seconds would spawn four new stuck `D`-state processes every minute until the host ran out of PIDs or file descriptors.

We guard every mountpoint with a **nonblocking `flock`** owned by the **parent agent**:

- Why the parent owns the lock: `sudo` normally closes inherited nonstandard file descriptors, so handing a lock FD to the child is unreliable.
- **After timeout**, the waiter holds the parent’s lock descriptor. An independent [nonblocking flock](https://man7.org/linux/man-pages/man2/flock.2.html) on the same lock file detects the outstanding probe without starting a second one. Keep that lock file on a healthy filesystem.
- **On EOF**, the waiter releases the lock. Exclusion depends on the descriptor-lifetime contract above.

### 5. Probe devices concurrently and avoid redundant work

If a host mounts multiple block volumes and one stalls, sequential probing adds a full 5-second timeout per broken device:

- **Concurrent per-device probing** avoids adding multiple timeout windows in sequence. A health cycle waiting for all results can still take as long as the slowest probe.
- **Per-device result sharing** avoids duplicate work in a cycle. The lock key remains the mountpoint. Two aliases for the same device can have different locks, so this does not provide device-wide exclusion between cycles.
- **Permission fallback:** If one mount on a device cannot be probed due to permissions, the checker falls back to another writable mount on that same device while preserving the `skipped` classification for the original mount.

### 6. Separate storage faults from configuration errors

False-critical disk alarms train operators to ignore storage alerts. The probe explicitly classifies outcomes instead of collapsing every non-zero exit into "disk dead":

| Condition | Classification | Rationale |
| --- | --- | --- |
| Write, flush, close and cleanup complete | **Healthy** | The sampled write and flush completed |
| Probe timeout or I/O error (`EIO`, `EROFS` on RW mount) | **Critical Failure** | Active storage stall or filesystem remounted read-only on error |
| Mount already listed read-only | **Reported without writing** | Compare with expected mode to distinguish an intentional mount from a fault |
| Permission / `sudo -n` authorization failure | **Skipped** | Configuration issue, not proof of damaged storage |

## Operational boundaries and limitations

Being explicit about what userspace isolation *can* and *cannot* guarantee prevents operational surprises:

- **Exclusion boundary.** While the parent remains alive and the probe retains stdout, the mountpoint lock prevents overlapping attempts on that path. Other checks can proceed after the bounded wait.
- **Cross-restart visibility:** The agent records process-group IDs so a restarted agent can detect surviving root-owned probe processes that it can no longer signal directly. Today that cross-restart check is advisory (logged for operators) rather than a hard restart-persistent exclusion lock.
- **Recovery boundary.** Process isolation limits the effect on the monitoring loop. Only recovery of the underlying I/O path or node replacement resolves a persistent storage stall.

## Verification

Unit and integration tests cover concurrent multi-device probing, per-device result reuse, permission-error fallback across sibling mounts, exit-code error classification (`EROFS` vs. permission denied), temporary-file cleanup, nonblocking `flock` contention, and sentinel-pipe EOF lock release. For production qualification, the remaining check is injecting an actual block-layer stall (e.g., via `dm-flakey` or storage-path blackholing) to measure end-to-end detection latency and verify zero agent health-loop degradation under real `D`-state waits.
