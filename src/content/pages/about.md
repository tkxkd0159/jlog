---
title: "About"
description: "Senior Software Engineer designing end-to-end distributed systems, managed database platforms (DBaaS), AI & RAG infrastructure, and cloud-native observability platforms."
---

## Professional Summary

I design and operate distributed systems and stateful infrastructure end-to-end—from managed database platforms (MongoDB, OpenSearch, Redis) and Kubernetes operators to multi-tenant RAG engines, agent-based AIOps, alert orchestration, and consensus/security systems. I care most about systems that stay boring under load: explicit invariants enforced at the storage boundary, clear blast-radius containment, measurable trade-offs, and failure modes thought through before they page on-call.

My default approach is to measure first, keep the architecture as simple as the correctness constraints allow, and write down the alternatives rejected and why.

## Areas of Expertise

- **Distributed Systems**: BFT consensus and VRF proposer election, L2 rollups and IBC interoperability, PostgreSQL MVCC change feeds, transactional state machines, lease fencing, and sharded-cluster PITR.
- **DBaaS & Storage**: Kubernetes operators (`controller-runtime`, Server-Side Apply), Managed MongoDB / OpenSearch / Redis control planes, OpenStack VM provisioning, Searchable Snapshots tiering, and Linux storage diagnostics.
- **AI & RAG Infrastructure**: end-to-end Managed RAG pipelines (event-driven ingestion, ACID publication revisions, hybrid retrieval, cost-aware rate limiting), agent-based AIOps, and multi-tenant MCP platforms.
- **Platform & Reliability**: multi-cluster Kubernetes delivery (Argo CD, Karmada, KEDA), stateful alert orchestration, tiered anomaly detection and SLO burn-rate alerting, zero-trust security (mTLS, RBAC, HD-KMS, envelope encryption, OCSP stapling), and DevSecOps.

## Work Experience

### Senior Software Engineer · LINE Plus

_Dec 2024 – Present_

- **Managed RAG Engine (End-to-End Design):** Designed A-to-Z an event-driven multi-tenant RAG platform across Control/Data Plane Kubernetes (Argo CD, Karmada, KEDA, Apache Pulsar, PostgreSQL, OpenSearch, S3, Redis)—spanning 5-stage fenced ingestion workers, model gateways, maintenance jobs, ACID per-source publication revisions (`[valid_from, valid_to)` visibility intervals, pre-cutover promotion, revision-pinned retrieval), and cost-aware Redis Cluster Lua rate limiting with replica-scaled local fallback. ([System Design](/posts/atomic-publication-and-revision-pinned-retrieval-in-managed-rag/))
- **Managed MongoDB Platform (End-to-End Design):** Designed A-to-Z a managed MongoDB service for replica sets and sharded clusters on Kubernetes and cloud VMs (Go, MongoDB Go driver v2, Server-Side Apply)—covering declarative topology, role-specific member, and database/RBAC reconciliation, zero-downtime rolling upgrades (primary step-down, temporary hiding, balancer suspension, FCV convergence), end-to-end mTLS/x509 and versioned KEK rotation, sharded-cluster PITR with majority-committed oplog archiving and fenced writer epochs, and server-side OCSP stapling cutting Kubernetes TLS bootstrap latency from **~10 s to sub-second**. ([Platform System Design](/posts/designing-a-managed-mongodb-platform-on-kubernetes/) · [PITR System Design](/posts/designing-sharded-cluster-pitr-for-managed-mongodb/))
- **AIOps for Distributed OpenSearch Fleets (End-to-End Design):** Designed A-to-Z an agent-based investigation and remediation platform separating probabilistic LLM diagnosis from deterministic production execution—combining tiered OpenSearch HCAD/RCF anomaly detection (~20 Tier 1 clusters at 1 min, Tier 2 at 10 min), MWMBR SLO burn-rate alerting (`14.4×`, `6×`, `1×`), Kafka incident correlation with transactional outbox, read-only Observability MCP query governors, revision-bound Policy Gates, Ops MCP mutation effectors, and post-change SLO recovery verification. ([System Design](/posts/designing-safe-aiops-for-distributed-opensearch-fleets/))
- **Stateful Alert Event Orchestration (End-to-End Design):** Designed and built A-to-Z a multi-cloud Go and PostgreSQL 17 alert orchestration platform (`vmalert`, Alertmanager, mTLS, workload auth, OIDC, SSE, Argo CD) eliminating MVCC concurrent-commit gaps in live SSE streams via advisory-lock post-commit sequencing (**0 of 1,600 events missed** under 8 concurrent writers; hot-table indexes reduced **10 → 3**), dispatch-time maintenance silences, partial-unique-index incident episodes (**185 ms** 7-dimension analytics over 600K benchmarked episodes), and lease-fenced idempotent Slack-to-Jira workflows. ([Deep Dive](/posts/gap-free-change-feeds-and-transactional-incident-state-on-postgresql/))
- **Managed OpenSearch & Storage Architecture:** Owned Go control-plane services and Kubernetes operators for multi-tenant OpenSearch—delivering a managed MCP platform (7 REST APIs, 12 tools), least-privilege RBAC (removing shared superadmin fallbacks and cluster-wide Secret informers), deterministic rolling-upgrade convergence gates, pre-deletion snapshot verification, and `singleflight`-protected diagnostics. Evaluated migrating HDD Cold nodes to **Searchable Snapshots** on ~1B records/day audit logs, demonstrating **54.4% lower monthly cost** and **25–45% faster query latency** at a 1:10 NVMe cache ratio. ([Deep Dive](/posts/migrating-cold-nodes-to-opensearch-searchable-snapshots/))
- **Managed Redis, OpenStack Control Plane & Host Observability:** Engineered Managed Redis lifecycle automation (online Cluster resharding, rolling OS upgrades/vertical resizing, encrypted backup/topology restore, mTLS + KEK rotation) and a reusable OpenStack provisioning control plane (preallocated port pools, departure-aware placement, retry-safe cleanup). Mitigated Kubernetes API-server outages across **~150,000 agents** via filtered `controller-runtime` caches, backpressure tuning, and Server-Side Apply, and built subprocess-isolated write/`fsync` probes using anonymous stdout pipe EOF sentinels and parent-held `flock` to detect hung `D`-state disks without stalling the monitoring agent. ([Deep Dive](/posts/detecting-hung-disks-without-hanging-the-monitoring-agent/))
- **Platform Security, DevSecOps & Upstream Contributions:** Designed a credit-optimized multi-stage DevSecOps pipeline (Gitleaks, Snyk Enterprise SAST/SCA, Trivy, SonarQube, Nuclei, OWASP ZAP, Kubescape, Falco), built an authorized Go BFF secret-management dashboard with OCC/advisory-lock write safety and race-safe `singleflight` + client-side RYW caching (**0 redundant post-edit group fetches**), and merged upstream fixes into [OpenSearch](/contributions/#open-source) and [mongodb-js](/contributions/#open-source).

### Software Engineer · LINE Next

_Jan 2022 – Nov 2024_

- **DApp Portal HD-KMS:** Designed and built a production multi-tenant Hierarchical Deterministic Key Management System (Kotlin, Ktor, HashiCorp Vault Transit, MySQL) using BIP-32/BIP-44 hardened account derivation, Control/Data Plane separation, ES256 JWTs with RFC 7517 JWKS and `jti` instant revocation, target-scoped per-address permissions, and dual-port observability isolation with zero plaintext keys at rest. ([System Design](/posts/designing-a-multi-tenant-hd-kms/))
- **Finschia L2 Rollup Framework:** Architected and implemented a modular L2 Rollup framework on top of Finschia L1 (Cosmos SDK + Rollkit)—building L1 Rollup/DA/Settlement modules (Canonical Chain, State Commitment Chain, optimistic fraud-proof challenges), a custom Rollkit DA Layer Client, and IBC (`ibc-transfer`) native asset bridging, alongside protocol research on finality trade-offs, forced-inclusion censorship resistance, and shared sequencing. ([System Design](/posts/designing-a-modular-l2-rollup-on-cosmos-l1/))
- **Ostracon VRF-Based BFT Consensus:** Designed and implemented Verifiable Random Function (VRF) proposer election for Ostracon (Tendermint-derived BFT consensus), replacing deterministic Round-Robin with chained VRF seed derivation and stake-weighted scoring (`beta * VP`) to mitigate targeted DDoS and content grinding while preserving `PoLC` locking and fast finality. ([Deep Dive](/posts/vrf-based-proposer-election-in-bft-consensus/))
- **Finschia Core L1 & IBC Interoperability:** Authored **48 merged PRs** across `finschia-sdk` (`x/fbridge` cross-chain bridge, unused gas refunds, dynamic max block gas, Go PGO/AutoFDO optimization pipeline, concurrent `grpc-gateway` refactoring), led the CertiK blockchain security audit, and delivered bidirectional IBC (`ibc-go`) interoperability between Finschia (`finschia-sdk` / `Ostracon`) and vanilla Cosmos SDK chains—contributing upstream patches to [Hermes](/contributions/#open-source) and [Cosmos SDK](/contributions/#open-source).
- **NFT Launchpad Smart Contracts (`DropRouter`):** Architected `ERC721A` drop contracts supporting Public, Merkle-proof Allow List, Token-Gated, and gas-efficient server-side signed mints, flexible optional/enforced on-chain royalties up to 10% (ERC-2981 + `StrictAuthorizedTransferSecurityRegistry`), automated fee routing, and IPFS reveal caching.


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
