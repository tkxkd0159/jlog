---
title: "About"
description: "Senior Software Engineer building managed databases, retrieval infrastructure and distributed control planes."
---

At LINE Plus, I build managed databases, distributed control planes and retrieval infrastructure for AI applications.

I’m interested in distributed systems, database internals and infrastructure reliability. I’m especially drawn to questions about what a system can still guarantee when some of its components fail.

I write about the [design decisions, production incidents and experiments](/posts/) that shape my engineering judgment.

## Engineering Philosophy

**Design for failure.** Before adding a retry, I ask what happens if the first attempt succeeded but the reply never arrived. Then I ask what happens if [every client retries at once](/posts/mitigating-a-150k-agent-kubernetes-control-plane-outage/).

**Look beneath the abstraction.** I enjoy tracing unexpected behavior through the source code of the systems I use. Sometimes the fix belongs upstream, as it did with [OpenSearch and MongoDB’s DNS SRV resolver](/contributions/#open-source).

**Make correctness explicit.** I try to state each guarantee from the caller’s perspective. If a document changes halfway through a search, [which version can the query return](/posts/atomic-publication-and-revision-pinned-retrieval-in-managed-rag/)?

**Measure before committing.** I look for an experiment that could change my mind. When evaluating [OpenSearch searchable snapshots](/posts/migrating-cold-nodes-to-opensearch-searchable-snapshots/), I wanted to know how much local cache it would take to match our existing dashboard latency.

## Areas of Expertise

- **Distributed systems and consensus.** Fault tolerance, consensus protocols and distributed transaction recovery.
- **Databases and storage.** Managed database platforms, point-in-time recovery and tiered storage.
- **AI and retrieval infrastructure.** Managed AI infrastructure, distributed training and inference serving, and multi-tenant retrieval pipelines.
- **Platform engineering and reliability.** Kubernetes control planes, observability and incident response.

## Work Experience

### Senior Software Engineer · LINE Plus

_Dec 2024 – Present_

- **[Managed RAG](/projects/managed-rag-engine/).** I led architecture and end-to-end development of a multi-tenant RAG platform scaling to **tens of millions of documents** across federated Kubernetes clusters, solving cross-document torn reads over OpenSearch via [PostgreSQL-backed atomic publication and revision-pinned retrieval](/posts/atomic-publication-and-revision-pinned-retrieval-in-managed-rag/). I also separated ingestion into five independently autoscaled stages (KEDA and Karmada) and built a cost-aware rate limiter (25 ms timeout with local fallback) to protect GPU and LLM backends without letting limiter failures cascade into search.
- **[AIOps for DBaaS](/projects/aiops-opensearch-fleet/).** I led architecture and end-to-end development of an agent-based triage and remediation platform across **thousands of managed OpenSearch clusters**, reducing human-in-the-loop (HITL) time by **80%** while ensuring probabilistic LLM diagnosis can never silence paging or trigger unsafe mutations. I isolated MWMBR SLO paging and tiered anomaly detection (~20 Tier 1 clusters at 1-minute resolution) from model availability, [enforced a strict read-only vs. policy-gated execution boundary](/posts/designing-safe-aiops-for-distributed-opensearch-fleets/) with revision-bound approvals, and added checkpointed reconciliation that verifies SLI recovery rather than trusting `200 OK`.
- **[Managed MongoDB](/projects/managed-mongodb-platform/).** I led development of the platform, including [quorum-aware upgrades](/posts/designing-a-managed-mongodb-platform-on-kubernetes/) and [point-in-time recovery across shards](/posts/designing-sharded-cluster-pitr-for-managed-mongodb/). I traced a [ten-second connection stall in staging](/posts/debugging-10s-mongodb-tls-bootstrap-latency-with-ocsp-stapling/) to a network ACL that silently dropped OCSP requests. We enabled server-side stapling so clients could verify certificate status without contacting the responder.
- **[Managed OpenSearch](/projects/managed-opensearch-platform/).** I built operator workflows for upgrades and snapshot recovery. In my [searchable snapshots evaluation](/posts/migrating-cold-nodes-to-opensearch-searchable-snapshots/), a 1:10 cache-to-data ratio yielded **26–45% lower mean dashboard latency** than the HDD cold tier across three time windows. My fleet model projected **54.4% lower monthly infrastructure costs** for that tier.
- **[Managed Redis](/projects/managed-redis-platform/).** I built operators and host agents for Redis Cluster and Sentinel. I automated online resharding, OS upgrades and memory resizing, with replicas updated before primaries.
- **[Cloud infrastructure control plane](/projects/cloud-infrastructure-control-plane/).** I designed and built a service-agnostic Kubernetes/OpenStack control plane that provisions and reconciles VMs, storage, and networking from declarative Custom Resources—powering our managed database platforms and extensible to any internal service—while replacing SSH push scripts with zero-touch mTLS host onboarding and continuous drift reconciliation. At the fleet layer, I isolated storage probes so [Linux `D`-state volume stalls cannot hang host monitoring](/posts/detecting-hung-disks-without-hanging-the-monitoring-agent/) and mitigated a [~150,000-agent Kubernetes control-plane outage](/posts/mitigating-a-150k-agent-kubernetes-control-plane-outage/) caused by watch reconnect storms.
- **[Alert orchestration](/projects/stateful-alert-event-orchestration/).** As sole engineer, I designed and built a service-agnostic, multi-cloud alert and incident orchestration platform from scratch around pluggable interfaces so any product or platform can integrate, absorbing peak bursts of **tens of thousands of alert events** during hypervisor outages. Using PostgreSQL 17 alone, it turns noisy Alertmanager streams into durable incident episodes and audit-complete maintenance silences, guaranteeing [gap-free live SSE views across out-of-order commits](/posts/gap-free-change-feeds-and-transactional-incident-state-on-postgresql/) and duplicate-free PagerDuty, Slack, and Jira escalation under ambiguous timeouts.
- **[Managed AI Infrastructure Platform](/projects/managed-ai-infrastructure-platform/).** I designed and built an end-to-end Kubernetes AI platform uniting full-stack GPU cluster assembly (RDMA fabrics, parallel storage, operators, and DCGM telemetry), workload orchestration, inference serving, and an intent-driven developer control plane with native CRD/GitOps escape hatches. To protect multi-node training goodput and GPU utilization, I integrated Kueue quota and topology-aware admission, automated node replacement and checkpoint recovery on Xid/NVLink/RDMA faults, and routed inference across tiered L4 and HBM (A100/H100/B200) pools with KV-cache-aware serving.
- **[DevSecOps pipeline](/posts/devsecops-from-commit-to-production/).** I designed a four-stage security pipeline (pre-commit, PR/build, staging, and production) so each check runs where the risk first becomes visible and routes to the person who can act on it. To resolve conflicting PR gates, release bottlenecks, and post-deploy blind spots, I assigned non-overlapping scopes across scanners, moved heavy API scans off the deployment path to nightly runs, and added live Kubernetes posture and runtime alerting.
- **[Secret management console](/projects/secret-management-dashboard/).** I built a React and Go web app on top of an internal vault to add categories, tags, custom metadata, and CRUD audit trails, with project/group access control and safe concurrent updates.

### Software Engineer · LINE Next

_Jan 2022 – Nov 2024_

- **[Kaia Bridge](https://portal.kaia.io/trade/bridge).** I led Kaia Bridge development across bridge, swap, and relayer modules, securely moving over $194M in digital assets with zero security incidents during the Finschia--Klaytn merger.
- **[Finschia](/projects/finschia-blockchain-protocol/).** I designed and developed the Finschia blockchain, and proposed and implemented a VRF-based proposer election algorithm in Ostracon to limit leader predictability. I fixed Ostracon and Hermes compatibility issues, automated [two-way IBC transfer tests](/posts/how-ibc-verifies-packet-delivery-and-timeouts/) with Cosmos SDK chains and coordinated the external security audit with CertiK.
- **[Finschia Rollup](/posts/designing-a-modular-l2-rollup-on-cosmos-l1/).** I implemented batch publication and state commitments on Finschia for an application-specific rollup.
- **[DApp Portal](/projects/dapp-portal/).** I designed and built a [multi-tenant signing service](/posts/designing-a-multi-tenant-hd-kms/) that derives collection keys on demand while enforcing per-request permissions and token revocation. I also developed the launchpad smart contracts supporting four minting flows.

### Intern (Vehicle Design) · Hyundai Motor Company

_Jul 2018 – Aug 2018_

- Designed underbody structure
- Designed exterior system such as bumper

### Founder (UAV Engineer) · Stealth Startup

_2017 – 2018_

- **[Hybrid flying wing](/projects/hybrid-flying-wing/).** I founded AeroBlend to build an aircraft that could take off vertically and cruise on a fixed wing. I led the airframe design, modeled flight dynamics in MATLAB and adapted ArduPlane for four lift rotors. On the third field test, the aircraft completed an autonomous waypoint loop.

### Army Tactical Command Information System Operator · Republic of Korea Army (Signal Corps)

_Jan 2014 – Oct 2015_

- Continuously monitoring for security vulnerabilities
- Initial response to security incidents and recovery/resolution
- Security incident postmortem
- Maintenance and management of thousands of devices within the division
- In charge of deploying a military-only intranet in times of emergency

## Personal Projects

- **[Supernova](/projects/supernova/).** I designed and built a [cross-chain liquid staking protocol](/posts/designing-cross-chain-liquid-staking-for-supernova/) from the Cosmos SDK appchain through two public testnets. The system coordinated staking across more than ten blockchains concurrently. Our team won first place in the Interoperability track at HackAtom Seoul 2022.
- **[Cosmonaut](/projects/cosmonaut/).** I designed a browser-based course where developers learn CosmWasm by building a spaceship in Rust. The [distributed grader](/posts/designing-a-distributed-rust-execution-platform-for-cosmonaut/) tests each submission on a simulated chain and preserves course progress across worker failures and retries.
- **[Measuring blockchain decentralization](/projects/blockchain-decentralization/).** I developed two measures to distinguish who controls block production from where full nodes run. My coauthors and I applied them to Bitcoin and Ethereum and [published the results in *ICT Express*](https://doi.org/10.1016/j.icte.2021.08.008).
- **[UAV ejection system](/projects/uav-ejection-system/).** I built a detachable avionics module and a ground station to track it if the aircraft lost control. In a flight test, the module landed intact under its own parachute 12 seconds after release.

## Education

**M.S. in Computer Science**, Korea University, 2021

- **Master’s thesis — [DAG-Based P2P Energy Trading](/projects/dag-energy-trading/).** I designed a distributed ledger and consensus protocol for real-time electricity trading. In a simulation with 20 validators, the prototype confirmed transactions in about 157 ms on average.

**B.S. in Mechanical & Aerospace Engineering**, Konkuk University, 2019
