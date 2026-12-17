---
title: "Cloud Infrastructure Provisioning Control Plane"
description: "Reusable OpenStack-based Kubernetes control plane reconciling compute, storage, preallocated port pools, DNS, departure-aware placement, and subprocess-isolated host storage diagnostics."
type: professional
org: "LINE Plus"
role: "Senior Software Engineer"
impact: "Automated five manual onboarding steps for DBaaS hosts and moved storage probes out of the monitoring process."
startDate: "2025-02"
endDate: "2026-06"
domains:
  - Cloud Infrastructure
  - Kubernetes Control Planes
  - Systems Reliability
stack:
  - Go
  - Kubernetes
  - OpenStack
  - Linux
  - Prometheus, Loki, Grafana, Tempo
  - Argo CD
outcomes:
  - "Standardized zero-touch mTLS host onboarding, eliminating manual setup steps from 5 to 0"
  - "Added preallocated network port pools with conflict-aware claims for bursts of VM requests"
  - "Isolated disk probes with child processes and parent-held mountpoint locks"
tags:
  - kubernetes
  - go
  - linux
  - storage
  - observability
  - reliability
featured: false
draft: false
---

## Overview & TL;DR

Designed and developed a **reusable cloud infrastructure control plane** on Kubernetes and OpenStack consumed by multiple internal DBaaS platforms (MongoDB, Redis, OpenSearch). By reconciling VMs, block/shared volumes, preallocated network port pools, DNS, load balancers, failure-domain placement, quotas, and host bootstrap behind declarative Kubernetes CRDs, it cleanly decouples cloud IaaS lifecycle mechanics from database-engine operators.

## Problem Statement & Constraints

- **Duplicated IaaS logic & stranded resources:** Embedding raw OpenStack calls inside each database operator duplicated retry logic and leaked orphan VMs, volumes, ports, and DNS records when controllers crashed mid-create.
- **Provisioning tail spikes & transitional AZ skew:** On-demand network port creation slowed burst VM provisioning, while rolling database node replacements risked stacking surviving replicas in one availability zone if departing VMs were miscounted.
- **Provider API amplification & silent storage hangs:** Concurrent reconcilers refreshing expired OpenStack tokens could trigger auth storms, and in-process disk health checks risked hanging the host monitoring agent indefinitely when block volumes entered Linux uninterruptible I/O sleep (`D` state).

## Role & Ownership

- **Designed and developed:** Declarative Go Kubernetes controllers (`controller-runtime`, Gophercloud provider interfaces), preallocated network port-pool claim/release state machines, departure-aware AZ/anti-affinity scheduler, finalizer-backed orphan cleanup, deduplicated provider token refresh and rate limiters, Tempo stage-level operation tracing, mTLS host-agent bootstrap, and subprocess-isolated disk write/`fsync` probes.

## Architecture & Key Decisions

```mermaid
flowchart TB
    Consumers["Consuming DBaaS Operators<br/>(MongoDB · Redis · OpenSearch)"] -->|"Declarative Host / Storage / Network CRs"| K8s["Kubernetes API"]
    K8s <--> Ctrl["Infrastructure Reconcilers (Go)<br/>Placement · Port Pool · Finalizer Cleanup"]
    Ctrl -->|"Rate-Limited + Deduplicated Auth"| OS["OpenStack APIs<br/>Compute · Block Storage · Network · DNS"]
    Ctrl <-->|"mTLS + Workload Identity"| Agent["Host Agent (systemd, non-root)<br/>Bootstrap · Collector Mgmt · Health Checks"]
    Agent -->|"sudo -n --probe-write + Pipe Sentinel + flock"| Disk["Isolated Disk Write/fsync Subprocess"]
    Ctrl --> Obs["Prometheus Metrics · Tempo Stage Traces · Terminal Snapshots"]
```

| Decision | Chosen | Alternative Rejected | Trade-Off Accepted |
| --- | --- | --- | --- |
| Port acquisition | Preallocate ports with conflict-aware claims and ownership-checked release | Create ports synchronously | Idle inventory consumes quota. A pool miss still needs provisioning. |
| Rolling replacement placement | Departure-aware AZ scoring + persisted scheduling decisions + in-flight group coordination | Steady-state inventory counts only | Extra reservation state tracking, preventing temporary AZ/host concentration mid-replacement |
| Hung storage detection | Isolated subprocess, stdout pipe and parent-held mountpoint lock | In-process filesystem probe | Bounds the parent wait. Exclusion relies on the probe retaining the pipe descriptor. |
| Provider resilience | Shared client reuse + per-client deduplicated token refresh + bounded request rate limits | Uncoordinated per-reconcile re-authentication | Queued backpressure during provider slowdowns, eliminating 401 token-refresh storms |

## Implementation Highlights

- **Retry-safe resource ownership & cleanup:** Finalizers, explicit port-claim ownership checks, storage-detachment verification, and soft-delete retention recover cleanly from lost create responses without accidentally releasing another server's resources.
- **Stage-aware diagnostics:** Prerequisite-aware Tempo operation traces, bounded terminal snapshots, and known-issue classification distinguish OpenStack API outages, storage-attachment stalls, agent failures, and database readiness—avoiding false VM-death alerts when only the cloud API is degraded.
- **Zero-touch secure host onboarding:** Automates workload identity issuance, mTLS peer verification, versioned RPM/artifact delivery, systemd unit setup, and CI resource-drift checks.

## Results & Verification

- **Operational automation:** Reduced manual host onboarding setup steps from **5 to 0** while sharing one hardened IaaS control plane across database engines.
- **Failure testing.** Tests cover concurrent claims, post-create crashes, token-refresh deduplication and lock release when the last pipe writer closes. Measuring health-loop delay during a real block-layer stall remains a separate qualification step.

## Lessons Learned

- **Test the launcher contract.** Reaping a launcher does not establish probe exit. Pipe EOF tracks the last writer, so the probe must retain its descriptor for the full storage operation.
- **Schedule transitions, not just steady states:** Placement policies most often break *during* rolling replacements while old and new VMs coexist.

## References

- [Detecting Hung Disks Without Hanging the Monitoring Agent](/posts/detecting-hung-disks-without-hanging-the-monitoring-agent/)
- [Mitigating a 150,000-Agent Kubernetes Control-Plane Outage](/posts/mitigating-a-150k-agent-kubernetes-control-plane-outage/)
