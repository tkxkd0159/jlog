---
title: "Managed AI Cloud Platform"
description: "Managed Kubernetes GPU clusters with Kueue admission, topology-aware placement, GPU health checks, checkpoint recovery and inference routing."
type: professional
org: "LINE Plus"
role: "Senior Software Engineer"
impact: "Automated GPU cluster setup, integrated topology-aware workload admission and connected node replacement to checkpoint-based training recovery."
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
  - Prometheus(DCGM), Loki, Grafana, Tempo
  - Argo CD
outcomes:
  - "Zero-touch GPU cluster stack assembly spanning K8s control planes, RDMA fabrics, shared parallel storage, and operators"
  - "Automated GPU health checks, node replacement and checkpoint-based training recovery"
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

- **Designed and developed** GPU cluster assembly, training and inference workflows, Kueue quota and topology integration, checkpoint recovery, hardware-aware inference routing and scoped access to native Kubernetes resources.

## Architecture & Key Decisions

```mermaid
flowchart TB
    Users["ML Engineers (Studio / CLI / SDK)"] -->|"Intent Specs"| Portal["Intent Translation & Control Plane"]
    Admins["Platform Admins (GitOps / kubectl)"] -->|"Native CRDs (Escape Hatch)"| K8s["Managed GPU Kubernetes Cluster"]
    Portal --> K8s

    subgraph Runtime["Automated GPU Cluster Runtime"]
        Kueue["Kueue admission and topology assignment"]
        Pods["Kubernetes scheduling and pod readiness"]
        Train["Distributed Training<br/>PyTorchJob · FSDP / DeepSpeed · NCCL/RDMA"]
        Serve["Managed Inference Router<br/>L4 Low-Power Pool · HBM A100/H100/B200 Pool"]
        Heal["Self-Healing Agents<br/>DCGM / Xid / RDMA Checks → Drain & Auto-Resume"]
    end

    K8s --> Kueue --> Pods --> Train
    K8s --> Serve
    Heal --> K8s
```

| Decision | Chosen | Alternative Rejected | Trade-Off Accepted |
| --- | --- | --- | --- |
| User abstraction model | Intent-driven Portal/SDK + progressive-disclosure K8s CRD escape hatch | Fully opaque SaaS wrapper or raw DIY Kubernetes | Stricter CRD RBAC boundaries to maintain, unblocking both ML researchers and enterprise GitOps teams |
| Distributed training | Kueue quota admission and topology assignment, followed by pod scheduling | Independent pod requests without workload admission | Admission can succeed while a rank remains pending. The job still needs a readiness deadline. |
| Inference hardware | Route lighter OCR and embedding workloads to L4 pools and larger models to high-memory GPUs | One GPU class for all requests | More placement rules and separate capacity planning per pool |

## Implementation Highlights

- **Automated goodput recovery:** Background agents monitor GPU Xid faults, NVLink degradation, thermal throttling, RDMA link health, and storage latency—automatically cordoning/replacing faulty nodes and rescheduling training jobs from their latest checkpoint.
- **Serving.** Model weight caching, GPU partitioning, KV-cache-aware routing and rolling model replacement support the inference pools.
- **Interactive-to-distributed handoff:** Persistent GPU JupyterLab/VS Code "Spaces" share pre-mounted parallel storage and container runtimes so interactive prototypes promote directly into multi-node training jobs.

### When the last rank cannot start

[Kueue topology-aware scheduling](https://kueue.sigs.k8s.io/docs/concepts/topology_aware_scheduling/) assigns a workload to topology domains. Even with quota reserved, Kubernetes must bind pods and the training runtime must establish communication among ranks. A pending final pod can leave every other GPU waiting. With [waitForPodsReady](https://kueue.sigs.k8s.io/docs/tasks/manage/setup_wait_for_pods_ready/) configured, a readiness timeout can evict and requeue the workload. This behavior depends on release and configuration. Admission alone offers no simultaneous-start guarantee.

## Results & Verification

- **Single-action cluster & workload readiness:** Eliminated manual prerequisite setup (no BYO-cluster or manual Helm wiring) across GPU, network, storage, training, inference, and DCGM/Prometheus telemetry stacks.
- **Predictable multi-tenant governance:** Enforced team-level GPU quotas, priority preemption, private network isolation, and scoped diagnostic/CRD escape-hatch permissions.

## Lessons Learned

- **Measure completed work.** If a node fails after a checkpoint, record the last durable step, failure time, replacement readiness and first new step after replay. Compare net completed steps per allocated GPU-hour across runs. For inference, compare cost and energy per completed request at the same latency target.
- **Keep native interfaces available.** Platform teams can inspect pending jobs and use existing GitOps workflows alongside the SDK.

## References

- [Kueue workload readiness](https://kueue.sigs.k8s.io/docs/tasks/manage/setup_wait_for_pods_ready/)
