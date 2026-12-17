---
title: "About"
description: "Senior Software Engineer leading end-to-end architecture, implementation, and operation across distributed systems, stateful database platforms, AI retrieval infrastructure, and reliability engineering."
---

## Professional Summary

I lead the end-to-end architecture, implementation, and operation of distributed systems and stateful cloud platforms—spanning managed database-as-a-service (DBaaS) engines, multi-tenant retrieval-augmented generation (RAG) pipelines, autonomous incident systems, and cryptographic consensus protocols.

I focus on systems that stay predictable under contention and partial failure: enforcing strict state-machine invariants at storage boundaries, isolating blast radius across multi-tenant control and data planes, and grounding architectural trade-offs in empirical measurement.

## Areas of Expertise

- **Distributed Systems & Consensus**: Byzantine and crash-fault-tolerant state machines, verifiable randomness, light-client cross-chain verification, multi-version concurrency control (MVCC), lease fencing, and distributed transaction recovery.
- **Stateful Infrastructure & Storage**: Declarative DBaaS control planes across document, search, and in-memory engines, quorum-preserving topology mutations, point-in-time recovery, and object-backed tiered storage with local non-volatile caching.
- **AI & Retrieval Infrastructure**: Event-driven ingestion and vector indexing pipelines, snapshot-isolated hybrid retrieval, cost-weighted token-bucket admission control, and bounded agentic operations.
- **Platform Reliability & Security**: Fleet-scale control-plane scalability, gap-free real-time event streaming, multi-window error-budget burn-rate alerting, hierarchical deterministic key management, envelope encryption, and shift-left security automation.

## Work Experience

### Senior Software Engineer · LINE Plus

_Dec 2024 – Present_

- **Multi-Tenant Managed RAG Platform (Led End-to-End):** Architected and built a federated control- and data-plane retrieval platform featuring fenced multi-stage ingestion, snapshot-isolated cross-document publication over eventually consistent vector indexes, and cost-weighted distributed admission control with local degraded-mode fallback. ([Case Study](/projects/managed-rag-engine/))
- **Managed Document DBaaS Platform (Led End-to-End):** Architected and developed a declarative control plane and host-agent runtime for replicated and sharded document clusters—delivering quorum-preserving rolling upgrades, cross-shard point-in-time recovery from majority-committed replication logs, zero-downtime mutual-TLS and envelope-key rotation, and server-side certificate revocation stapling that cut client TLS bootstrap latency from ~10 s to sub-second. ([Case Study](/projects/managed-mongodb-platform/))
- **Autonomous Fleet Diagnostics & Remediation (Led End-to-End):** Architected and built an agentic operations platform strictly separating probabilistic diagnosis from deterministic production mutations—combining tiered unsupervised anomaly detection, multi-window SLO burn-rate alerting, transactional event correlation, and revision-bound policy gates with post-change convergence verification. ([Case Study](/projects/aiops-opensearch-fleet/))
- **Stateful Alert & Incident Orchestration (Led End-to-End):** Architected and built a multi-cloud alert routing and real-time event-streaming platform, eliminating MVCC out-of-order commit gaps via post-commit serialization (0 missed events under concurrent writers), preserving incident lifecycles through dispatch-time silencing, and delivering sub-200 ms multi-dimensional episode analytics alongside lease-fenced external workflow automation. ([Case Study](/projects/stateful-alert-event-orchestration/))
- **Distributed Search, In-Memory DBaaS & Cloud Provisioning:** Designed and implemented declarative cluster operators, reusable virtual-machine and network provisioning controllers, and GPU/AI cluster orchestration—cutting cold-tier search storage cost by 54% while improving query latency by 25–45% via object-backed cached snapshots, mitigating reconnect storms across ~150,000 host agents, and isolating kernel uninterruptible-sleep disk probes. ([Search Platform](/projects/managed-opensearch-platform/) · [In-Memory DBaaS](/projects/managed-redis-platform/) · [Cloud Control Plane](/projects/cloud-infrastructure-control-plane/) · [AI Cloud Platform](/projects/managed-ai-cloud-platform/))
- **Security Automation, Secret Orchestration & Open Source:** Built a concurrency-safe secret-management backend-for-frontend with optimistic locking and two-tier coalesced caching, established a multi-stage shift-left static, dynamic, and kernel-runtime security pipeline, and contributed upstream fixes to open-source search and database drivers. ([Secret Console](/projects/secret-management-dashboard/) · [Contributions](/contributions/#open-source))

### Software Engineer · LINE Next

_Jan 2022 – Nov 2024_

- **Layer-1/Layer-2 Blockchain Protocol, Consensus & Interoperability:** Designed and implemented verifiable-randomness proposer election for Byzantine Fault Tolerant consensus to neutralize leader-predictability attacks, delivered 48 merged core state-machine and fee-economics improvements, built an optimistic Layer-2 rollup data-availability and dispute-settlement framework, and engineered light-client cross-chain interoperability with upstream relayer contributions. ([Case Study](/projects/finschia-blockchain-protocol/) · [Contributions](/contributions/#open-source))
- **Multi-Tenant Cryptographic Key Management & Digital-Asset Launchpad:** Designed and developed a control/data-plane separated hierarchical deterministic key management system using envelope encryption, asymmetric token verification, per-identity signing authorization, and instant token revocation with zero plaintext keys at rest, alongside gas-optimized multi-stage minting and programmable royalty-enforcement smart contracts. ([Case Study](/projects/dapp-portal/))


### Intern (Vehicle Design) · Hyundai Motor Company

_Jul 2018 – Aug 2018_

- Designed underbody structure
- Designed exterior system such as bumper


### Founder (UAV Engineer) · Stealth Startup

_Jan 2017 – Feb 2018_

- Founded AeroBlend to build a blended wing body UAV platform that combined the runway independence of VTOL with the cruise efficiency of CTOL aircraft. 
- Led airframe design, flight-dynamics modeling, simulation, autopilot integration, PID tuning, and real-world flight testing to improve stability, control performance, and operational range under adverse conditions.


### Army Tactical Command Information System Operator · Republic of Korea Army (Signal Corps)

_Jan 2014 – Oct 2015_

- Continuously monitoring for security vulnerabilities
- Initial response to security incidents and recovery/resolution
- Security incident postmortem
- Maintenance and management of thousands of devices within the division
- In charge of deploying a military-only intranet in times of emergency

## Education

**M.S. in Computer Science**, Korea University, 2021

**B.S. in Mechanical & Aerospace Engineering**, Konkuk University, 2019
