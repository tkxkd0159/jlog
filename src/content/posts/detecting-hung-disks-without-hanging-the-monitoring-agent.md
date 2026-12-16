---
title: "Detecting Hung Disks Without Hanging the Monitoring Agent"
description: "Why Linux uninterruptible I/O sleep breaks in-process Go disk probes, and how self-re-exec subprocesses, anonymous stdout pipe sentinels, and parent-held flock contain stalled storage."
pubDatetime: 2026-05-18T00:00:00Z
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

When a cloud block volume stalls silently, every naive health check lies. The volume still appears attached in the cloud API, `/proc/mounts` still lists the filesystem as mounted read-write, and the database process is still alive in `ps`. Meanwhile, every real database write or journal flush sits blocked in kernel I/O wait forever.

To detect that failure mode, a host monitoring agent has to exercise the actual storage write-and-flush path. The trap is obvious once you hit it in production: **the diagnostic probe can hang on the exact same broken disk it is trying to diagnose.** If the probe runs inside the agent process, a hung disk does not just break the database—it hangs the monitoring agent itself.

This deep dive explains why Linux uninterruptible sleep (`D` state) breaks standard Go timeout patterns, and walks through the subprocess isolation, pipe-sentinel lifetime tracking, and `flock` exclusion design we built into our VM infrastructure agent.

## Why in-process Go probes fail under storage stalls

### 1. `write()` alone lies through the page cache

Creating a file or returning `0` from `write()` does not prove the underlying storage path is healthy. Dirty pages sit comfortably in the Linux page cache and return success to userspace immediately. A real probe must create a temporary file, write at least one byte, invoke **`fsync()`** to force data through the block layer, close the file, and unlink it.

### 2. Linux `D` state ignores Go contexts and `SIGKILL`

When a block device or backing storage target stops completing I/O, `fsync()` (or even `open()`/`unlink()` on a stalled journaled filesystem) puts the calling OS thread into **uninterruptible sleep (`TASK_UNINTERRUPTIBLE`, shown as `D` state)**.

Inside a Go binary, that breaks three common assumptions:

- **`context.WithTimeout` does not cancel a blocked filesystem syscall.** The Go runtime parks the OS thread (`M`) inside the kernel syscall and spawns another thread to keep other goroutines running.
- **Wrapping the call in a goroutine leaks threads and file descriptors.** Returning a timeout error to the caller leaves the blocked goroutine, its OS thread, and its open file descriptor trapped until storage recovers. On a periodic health-check loop, every polling cycle leaks another stuck thread.
- **Even `SIGKILL` waits for `D` state to clear.** Signals are delivered when a task leaves uninterruptible sleep; sending `SIGKILL` to a process stuck in kernel I/O does not immediately terminate it.

If the agent runs health checkers sequentially, a direct probe freezes the entire health-refresh loop—leaving HTTP health endpoints serving stale cached state while operators see a stalled database with zero storage-health signal.

## Subprocess isolation architecture

To keep the monitoring agent bounded and responsive even when a disk hangs indefinitely, we moved the write/fsync probe out of the agent process entirely while preserving strict overlap exclusion.

```mermaid
flowchart TB
    Agent["VM Agent (non-root)<br/>Health-Check Coordinator"]

    subgraph PerDev["Concurrent Per-Device Workers"]
        Lock["1. Acquire nonblocking flock<br/>(keyed by mountpoint, held by parent)"]
        Pipe["2. Create anonymous stdout pipe<br/>(EOF sentinel for true child lifetime)"]
        Exec["3. Re-exec self via sudo -n<br/>agent --probe-write /mountpoint"]
        Wait["4. Bound wait: min(5s, ctx.Deadline)"]
    end

    subgraph Child["Isolated Probe Process (root-scoped)"]
        Check["Validate invocation and mountpath"]
        IO["temp file → write(1B) → fsync() → close() → unlink()"]
    end

    subgraph TimeoutPath["On Timeout (Disk Hung in D State)"]
        Kill["Kill process group + 2s reap window"]
        Report["Return FAILED immediately<br/>(other health checks proceed)"]
        Sentinel["Background reaper blocks on pipe EOF<br/>holds flock until kernel releases child"]
    end

    Agent --> Lock --> Pipe --> Exec --> Wait
    Exec --> Check --> IO
    Wait -->|"Completed within 5s"| Release["Close pipe and release flock → OK / Error"]
    Wait -->|"Timed out"| Kill --> Report
    Kill --> Sentinel
    Sentinel -->|"Pipe EOF (child truly exited)"| Release2["Release flock"]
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

The agent immediately publishes the mount failure and finishes the rest of its health cycle—even if the kernel has not yet released the blocked child from `D` state.

### 3. Track true probe lifetime with an anonymous stdout pipe sentinel

There is a subtle bug with `sudo` + process-group signaling: **terminating or reaping the `sudo` launcher process does not prove that the root-owned probe child actually exited.** If the child is stuck in `D` state, `sudo` may exit or fail to reap while the underlying probe process still exists in the kernel.

To observe the child's *actual* exit without needing root privileges to signal or poll it, the parent passes an **anonymous stdout pipe** into the child process:

- As long as the child process (or any descendant holding stdout) remains alive in the kernel—including while stuck in `D` state—the write end of the pipe stays open.
- The instant the kernel finally finishes the I/O wait and terminates the child, the kernel closes all of its file descriptors, delivering an immediate **EOF** on the parent's read end of the pipe.
- On timeout, the parent hands cleanup ownership to a lightweight background waiter blocked on that sentinel pipe.

### 4. Retain `flock` exclusion until the sentinel closes

Without overlap control, a hung disk polled every 15 seconds would spawn four new stuck `D`-state processes every minute until the host ran out of PIDs or file descriptors.

We guard every mountpoint with a **nonblocking `flock`** owned by the **parent agent**:

- Why the parent owns the lock: `sudo` normally closes inherited nonstandard file descriptors, so handing a lock FD to the child is unreliable.
- Why it stays held after timeout: When a probe times out, the parent transfers the lock FD to the background sentinel waiter. Subsequent health cycles attempting `flock(LOCK_EX | LOCK_NB)` see an active hung probe immediately—reporting the mount as still failing *without* launching another blocked subprocess.
- The lock is released only when the stdout pipe reaches EOF, proving the previous child has genuinely exited the kernel.

### 5. Probe devices concurrently and avoid redundant work

If a host mounts multiple block volumes and one stalls, sequential probing adds a full 5-second timeout per broken device:

- **Concurrent per-device probing** runs independent block devices in parallel so one hung volume cannot delay healthy devices.
- **Per-device result sharing:** Multiple mountpoints backed by the same reported block device share a single definitive probe outcome instead of probing the same disk repeatedly.
- **Permission fallback:** If one mount on a device cannot be probed due to permissions, the checker falls back to another writable mount on that same device while preserving the `skipped` classification for the original mount.

### 6. Separate storage faults from configuration errors

False-critical disk alarms train operators to ignore storage alerts. The probe explicitly classifies outcomes instead of collapsing every non-zero exit into "disk dead":

| Condition | Classification | Rationale |
| --- | --- | --- |
| Write + `fsync` + unlink succeeds | **Healthy** | End-to-end durable write path verified |
| Probe timeout or I/O error (`EIO`, `EROFS` on RW mount) | **Critical Failure** | Active storage stall or filesystem remounted read-only on error |
| Mount already listed read-only in mount table | **Reported (no write probe)** | Intentional read-only mount is not a write fault |
| Permission / `sudo -n` authorization failure | **Skipped** | Configuration issue, not proof of damaged storage |

## Operational boundaries and limitations

Being explicit about what userspace isolation *can* and *cannot* guarantee prevents operational surprises:

- **What it guarantees:** While the parent agent stays running, at most one probe process can exist per mountpoint, unrelated health checks remain responsive during a storage hang, and recovery cleanly releases the `flock` once the kernel unblocks the child.
- **Cross-restart visibility:** The agent records process-group IDs so a restarted agent can detect surviving root-owned probe processes that it can no longer signal directly. Today that cross-restart check is advisory (logged for operators) rather than a hard restart-persistent exclusion lock.
- **Userspace cannot unstick kernel I/O:** Subprocess isolation contains the blast radius of the health check; it does not repair the underlying block volume or force a `D`-state task to exit before the storage path or node replacement resolves it.

## Verification

Unit and integration tests cover concurrent multi-device probing, per-device result reuse, permission-error fallback across sibling mounts, exit-code error classification (`EROFS` vs. permission denied), temporary-file cleanup, nonblocking `flock` contention, and sentinel-pipe EOF lock release. For production qualification, the remaining check is injecting an actual block-layer stall (e.g., via `dm-flakey` or storage-path blackholing) to measure end-to-end detection latency and verify zero agent health-loop degradation under real `D`-state waits.
