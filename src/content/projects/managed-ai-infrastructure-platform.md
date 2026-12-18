---
title: "Managed AI Infrastructure Platform"
description: "End-to-end Kubernetes AI infrastructure platform uniting RDMA and parallel-storage cluster assembly, topology-aware workload orchestration, tiered inference serving, and an intent-driven developer control plane."
type: professional
org: "LINE Plus"
role: "Senior Software Engineer"
impact: "Built a full-stack AI infrastructure platform uniting RDMA/storage cluster assembly, topology-aware training with automated checkpoint recovery, tiered inference serving, and an intent-driven developer control plane."
startDate: "2026-06"
endDate: null
domains:
  - AI Infrastructure
  - Workload Orchestration & Serving
  - Developer Control Planes
stack:
  - Kubernetes
  - Kueue
  - PyTorchJob / vLLM / Triton
  - RDMA (RoCE / InfiniBand)
  - Parallel File Storage
  - Prometheus(DCGM), Loki, Grafana, Tempo
  - Argo CD
outcomes:
  - "Full-stack cluster assembly spanning Kubernetes control planes, RDMA fabrics, shared parallel storage, operators, and DCGM telemetry"
  - "Topology-aware Kueue training orchestration with automated Xid/NVLink/RDMA fault isolation, node replacement, and checkpoint resume"
  - "Tiered L4 and HBM inference serving paired with an intent-driven developer control plane and native CRD/GitOps escape hatches"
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

Designed and built a **Managed AI Infrastructure Platform** combining four layers into one cohesive system: **full-stack infrastructure** (Kubernetes control planes, InfiniBand/RoCE RDMA fabrics, shared parallel file storage, and DCGM observability), **workload orchestration** (Kueue quota and topology-aware distributed training with automated hardware-fault recovery), **managed serving** (hardware-tiered LLM, VLM, and embedding inference with KV-cache-aware routing), and a **developer control plane** (interactive GPU spaces and intent-driven Studio/CLI/SDK workflows backed by native Kubernetes CRD and GitOps escape hatches).

## Problem Statement & Constraints

- **Fragmented supercomputing vs. MLOps layers:** ML researchers should declare datasets, recipes, GPU counts, and serving bounds—not hand-wire Kubernetes operators, NCCL/RDMA environment variables, Lustre mounts, or DCGM exporters.
- **Hardware fault blast radius on large training runs:** At multi-node scale, GPU Xid errors, NVLink degradation, or RDMA link drops stall entire synchronous training jobs unless unhealthy nodes are cordoned, replaced, and resumed automatically from checkpoints.
- **Leaky opaque abstractions:** Platforms that completely hide Kubernetes block mature platform teams from diagnosing pending scheduling constraints or integrating with existing Argo CD / Flux pipelines.

## Role & Ownership

- **Designed and developed across all four layers:** Automated full-stack cluster assembly (Kubernetes, RDMA, parallel storage, operators, DCGM telemetry), Kueue quota and topology-aware distributed training orchestration with checkpoint-based self-healing, hardware-tiered LLM/embedding inference serving, and the intent-driven developer control plane (Studio/CLI/SDK, interactive spaces, and scoped CRD/GitOps escape hatches).

## Architecture & Key Decisions

```mermaid
flowchart TB
    Users["ML Engineers (Studio / CLI / SDK)"] -->|"Intent Specs & Dev Spaces"| Portal["Developer Control Plane & Intent Translation"]
    Admins["Platform Admins (GitOps / kubectl)"] -->|"Native CRDs (Escape Hatch)"| K8s["Managed AI Kubernetes Cluster<br/>(RDMA Fabric · Parallel Storage · DCGM)"]
    Portal --> K8s

    subgraph Runtime["AI Orchestration & Serving Runtime"]
        Kueue["Kueue admission and topology assignment"]
        Pods["Kubernetes scheduling and pod readiness"]
        Train["Distributed Training<br/>PyTorchJob · FSDP / DeepSpeed · NCCL/RDMA"]
        Serve["Managed Inference Serving<br/>L4 Low-Power Pool · HBM A100/H100/B200 Pool"]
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
- **Hardware-tiered inference serving:** Model weight caching, GPU partitioning, KV-cache-aware routing, and rolling model replacement sustain high throughput and utilization across L4 and HBM serving pools.
- **Developer control plane & interactive-to-distributed handoff:** Persistent GPU JupyterLab/VS Code spaces share pre-mounted parallel storage and container runtimes with the Studio/SDK control plane so interactive prototypes promote directly into multi-node training or serving deployments.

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
