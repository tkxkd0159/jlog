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
- **AI and retrieval infrastructure.** Vector search, multi-tenant retrieval pipelines and GPU orchestration.
- **Platform engineering and reliability.** Kubernetes control planes, observability and incident response.

## Work Experience

### Senior Software Engineer · LINE Plus

_Dec 2024 – Present_

- **[Managed RAG](/projects/managed-rag-engine/).** I led development of ingestion and retrieval for a multi-tenant platform. I designed [atomic publication per source](/posts/atomic-publication-and-revision-pinned-retrieval-in-managed-rag/) so a query can use a consistent revision of each source during reindexing.
- **[AIOps for DBaaS](/projects/aiops-opensearch-fleet/).** I built a system for investigating incidents across managed clusters. I kept paging independent of model availability and [bound each approval to a specific remediation plan](/posts/designing-safe-aiops-for-distributed-opensearch-fleets/).
- **[Managed MongoDB](/projects/managed-mongodb-platform/).** I led development of the platform, including [quorum-aware upgrades](/posts/designing-a-managed-mongodb-platform-on-kubernetes/) and [point-in-time recovery across shards](/posts/designing-sharded-cluster-pitr-for-managed-mongodb/). I traced a [ten-second connection stall in staging](/posts/debugging-10s-mongodb-tls-bootstrap-latency-with-ocsp-stapling/) to a network ACL that silently dropped OCSP requests. We enabled server-side stapling so clients could verify certificate status without contacting the responder.
- **[Managed OpenSearch](/projects/managed-opensearch-platform/).** I built operator workflows for upgrades and snapshot recovery. In my [searchable snapshots evaluation](/posts/migrating-cold-nodes-to-opensearch-searchable-snapshots/), a 1:10 cache-to-data ratio yielded **26–45% lower mean dashboard latency** than the HDD cold tier across three time windows. My fleet model projected **54.4% lower monthly infrastructure costs** for that tier.
- **[Managed Redis](/projects/managed-redis-platform/).** I built operators and host agents for Redis Cluster and Sentinel. I automated online resharding, OS upgrades and memory resizing, with replicas updated before primaries.
- **[Database infrastructure control plane](/projects/cloud-infrastructure-control-plane/).** I built shared Kubernetes controllers for MongoDB, Redis and OpenSearch, automated all five manual host setup steps and [isolated disk probes](/posts/detecting-hung-disks-without-hanging-the-monitoring-agent/). During an [outage on a control plane serving roughly 150,000 agents](/posts/mitigating-a-150k-agent-kubernetes-control-plane-outage/), I found that broad watches and retries amplified the load. We narrowed subscriptions and staggered reconnects.
- **[Alert orchestration](/projects/stateful-alert-event-orchestration/).** I led development of alert routing and a [resumable incident feed](/posts/gap-free-change-feeds-and-transactional-incident-state-on-postgresql/) that lets dashboards replay changes after a disconnect.
- **[Managed GPU platform](/projects/managed-ai-cloud-platform/).** I integrated topology-aware workload admission with Kubernetes and automated node replacement and training recovery from checkpoints.
- **[DevSecOps pipeline](/posts/devsecops-from-commit-to-production/).** I designed a four-stage pipeline that gives developers security feedback on pull requests and alerts operators to unexpected behavior in Kubernetes. I removed duplicate checks from CI and moved longer API tests to a nightly run so deployments didn’t have to wait for them.
- **[Secret management console](/projects/secret-management-dashboard/).** I built a React console and Go backend so teams could rotate shared secrets without overwriting each other’s changes. The backend checks permissions by project and group, serializes writes with PostgreSQL advisory locks and rejects stale edits.

### Software Engineer · LINE Next

_Jan 2022 – Nov 2024_

- **[Kaia Bridge](https://github.com/Finschia/finschia-sdk/pull/1347).** I led development of the bridge, token swap and relayer modules for the Finschia–Klaytn merger.
- **[Finschia](/projects/finschia-blockchain-protocol/).** I authored [48 merged SDK pull requests](/contributions/#open-source) and developed an internal proposer election algorithm using a verifiable random function to limit how far ahead validators could predict the leader. I fixed [Ostracon and Hermes compatibility issues](/contributions/#open-source), automated [two-way IBC transfer tests](/posts/how-ibc-verifies-packet-delivery-and-timeouts/) with Cosmos SDK chains and coordinated the external security audit with CertiK.
- **[Rollkit proof of concept](/posts/designing-a-modular-l2-rollup-on-cosmos-l1/).** I implemented batch publication and state commitments on Finschia for an application-specific rollup.
- **[DApp Portal](/projects/dapp-portal/).** I designed and built a [multi-tenant signing service](/posts/designing-a-multi-tenant-hd-kms/) that derives collection keys on demand and checks permissions and token revocation on each request. I also built the launchpad contracts for four minting flows.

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
