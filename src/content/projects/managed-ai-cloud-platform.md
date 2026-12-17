---
title: "Managed AI Cloud Platform"
description: "Managed Kubernetes GPU cluster and AI workload platform combining zero-touch provisioning, Kueue topology-aware gang scheduling, self-healing GPU/RDMA nodes, tiered inference routing, and native K8s escape hatches."
type: professional
org: "LINE Plus"
role: "Senior Software Engineer"
impact: "Architected and built a managed Kubernetes GPU platform uniting zero-touch RDMA/storage cluster provisioning, topology-aware gang scheduling, checkpoint auto-resume, and tiered GPU inference routing."
startDate: "2026-06"
endDate: null
domains:
  - AI Infrastructure
  - GPU Orchestration
  - Kubernetes Platforms
stack:
  - Kubernetes
  - Kueue
  - PyTorchJob / vLLM / Triton
  - RDMA (RoCE / InfiniBand)
  - Parallel File Storage
  - DCGM & Prometheus
  - Argo CD
outcomes:
  - "Zero-touch GPU cluster stack assembly spanning K8s control planes, RDMA fabrics, shared parallel storage, and operators"
  - "Maximized training goodput via Xid/NVLink deep health checks, automatic node replacement, and checkpoint auto-resume"
  - "Progressive-disclosure UX pairing intent-driven SDK/Studio workflows with native CRD and GitOps escape hatches"
tags:
  - ai-infrastructure
  - kubernetes
  - distributed-systems
  - platform-engineering
  - reliability
featured: false
draft: false
---

## Overview & TL;DR

A fully managed **Kubernetes-based AI Cluster and Workload Platform** supporting multi-node distributed training, high-throughput LLM/VLM/embedding inference, and interactive GPU development spaces. The platform abstracts Kubernetes, RDMA networking (InfiniBand / RoCE), and parallel file storage behind intent-driven workflows while exposing native Kubernetes CRDs and GitOps hooks as first-class escape hatches.

## Problem Statement & Constraints

- **Fragmented supercomputing vs. MLOps layers:** ML researchers should declare datasets, recipes, GPU counts, and serving bounds—not hand-wire Kubernetes operators, NCCL/RDMA environment variables, Lustre mounts, or DCGM exporters.
- **Hardware fault blast radius on large training runs:** At multi-node scale, GPU Xid errors, NVLink degradation, or RDMA link drops stall entire synchronous training jobs unless unhealthy nodes are cordoned, replaced, and resumed automatically from checkpoints.
- **Leaky opaque abstractions:** Platforms that completely hide Kubernetes block mature platform teams from diagnosing pending scheduling constraints or integrating with existing Argo CD / Flux pipelines.

## Role & Ownership

- **Designed and developed:** Zero-touch GPU cluster lifecycle assembly, intent-driven training/inference/workspace abstractions, Kueue hierarchical quota and topology-aware gang-scheduling integration, hardware health-check and checkpoint auto-resume workflows, workload-tiered GPU routing architecture, and scoped native Kubernetes escape-hatch controls.

## Architecture & Key Decisions

```mermaid
flowchart TB
    Users["ML Engineers (Studio / CLI / SDK)"] -->|"Intent Specs"| Portal["Intent Translation & Control Plane"]
    Admins["Platform Admins (GitOps / kubectl)"] -->|"Native CRDs (Escape Hatch)"| K8s["Managed GPU Kubernetes Cluster"]
    Portal --> K8s

    subgraph Runtime["Automated GPU Cluster Runtime"]
        Kueue["Kueue Quotas &<br/>Topology-Aware Gang Scheduler"]
        Train["Distributed Training<br/>PyTorchJob · FSDP / DeepSpeed · NCCL/RDMA"]
        Serve["Managed Inference Router<br/>L4 Low-Power Pool · HBM A100/H100/B200 Pool"]
        Heal["Self-Healing Agents<br/>DCGM / Xid / RDMA Checks → Drain & Auto-Resume"]
    end

    K8s --> Kueue --> Train & Serve
    Heal --> K8s
```

| Decision | Chosen | Alternative Rejected | Trade-Off Accepted |
| --- | --- | --- | --- |
| User abstraction model | Intent-driven Portal/SDK + progressive-disclosure K8s CRD escape hatch | Fully opaque SaaS wrapper or raw DIY Kubernetes | Stricter CRD RBAC boundaries to maintain, unblocking both ML researchers and enterprise GitOps teams |
| Distributed job scheduling | Kueue hierarchical quotas + NVLink/RDMA topology-aware gang scheduling | Default per-pod Kubernetes scheduling | Jobs wait for atomic all-or-nothing gang capacity, eliminating partial-allocation deadlocks and stragglers |
| Inference hardware tiering | Route OCR/small embeddings/light LLMs to low-power L4 pools; heavy VLMs/long-context LLMs to HBM pools | Homogeneous flagship HBM GPUs for all traffic | Multi-pool routing logic, dramatically improving cost/watt on light media and embedding workloads |

## Implementation Highlights

- **Automated goodput recovery:** Background agents monitor GPU Xid faults, NVLink degradation, thermal throttling, RDMA link health, and storage latency—automatically cordoning/replacing faulty nodes and rescheduling training jobs from their latest checkpoint.
- **Managed serving optimizations:** Configures model weight caching, MIG/time-slicing GPU partitioning, KV-cache-aware request routing, and zero-downtime rolling model rollouts.
- **Interactive-to-distributed handoff:** Persistent GPU JupyterLab/VS Code "Spaces" share pre-mounted parallel storage and container runtimes so interactive prototypes promote directly into multi-node training jobs.

## Results & Verification

- **Single-action cluster & workload readiness:** Eliminated manual prerequisite setup (no BYO-cluster or manual Helm wiring) across GPU, network, storage, training, inference, and DCGM/Prometheus telemetry stacks.
- **Predictable multi-tenant governance:** Enforced team-level GPU quotas, priority preemption, private network isolation, and scoped diagnostic/CRD escape-hatch permissions.

## Lessons Learned

- **Goodput beats raw FLOPS:** On multi-node training clusters, automated fault detection and checkpoint auto-resume recover far more real training progress than micro-optimizing single-node utilization alone.
- **Never trap advanced users inside your UI:** Supporting native `PyTorchJob`, `InferenceService`, and `ClusterQueue` manifests alongside the SDK turned platform teams from critics into adopters.

## References

- [About — LINE Plus Experience](/about/)
