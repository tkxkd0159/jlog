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

- **[Shared database infrastructure](/projects/cloud-infrastructure-control-plane/).** I built shared Kubernetes controllers in Go for compute, storage and networking. I automated all five manual host setup steps and kept database-specific logic, such as [online Redis resharding](/projects/managed-redis-platform/), in the individual operators.
- **[Fleet reliability](/posts/mitigating-a-150k-agent-kubernetes-control-plane-outage/).** I found that broad watches and retries amplified API server overload. We narrowed each agent’s subscriptions, paused nonessential polling and staggered reconnects. I also [isolated disk probes](/posts/detecting-hung-disks-without-hanging-the-monitoring-agent/) to keep monitoring responsive during storage stalls.
- **[Managed MongoDB](/projects/managed-mongodb-platform/).** I led development of [quorum-aware upgrades](/posts/designing-a-managed-mongodb-platform-on-kubernetes/) and [point-in-time recovery across shards](/posts/designing-sharded-cluster-pitr-for-managed-mongodb/). In staging, [switching to OCSP stapling](/posts/debugging-10s-mongodb-tls-bootstrap-latency-with-ocsp-stapling/) cut the average time for a new Go client to connect and complete its first ping from **about 10 seconds to under one**.
- **[Managed RAG](/projects/managed-rag-engine/).** To keep search results consistent during reindexing, I designed [atomic publication per source](/posts/atomic-publication-and-revision-pinned-retrieval-in-managed-rag/). One PostgreSQL transaction publishes each revision. Queries validate OpenSearch hits against the revision pinned for each source at query start.
- **[Managed OpenSearch](/projects/managed-opensearch-platform/).** I [evaluated searchable snapshots](/posts/migrating-cold-nodes-to-opensearch-searchable-snapshots/) on roughly 10 TB of restored data. At a 1:10 cache-to-data ratio, mean dashboard latency was **26–45% lower** than on the HDD cold tier across three time windows. My fleet model projected **54.4% lower monthly infrastructure costs** for that tier.
- **[Incident response](/projects/stateful-alert-event-orchestration/).** I led development of alert routing and [resumable dashboard updates](/posts/gap-free-change-feeds-and-transactional-incident-state-on-postgresql/). The feed assigns sequence numbers after transactions commit so it can replay changes even when writers finish out of order. For [AI-assisted OpenSearch diagnostics](/projects/aiops-opensearch-fleet/), I kept paging independent of model availability and [bound approvals to specific remediation plans](/posts/designing-safe-aiops-for-distributed-opensearch-fleets/).
- **AI infrastructure.** I led the design of a serverless Milvus service with separate pools for intermittent and latency-sensitive workloads. On the [GPU platform](/projects/managed-ai-cloud-platform/), I automated node replacement and training recovery from checkpoints.
- **Developer tooling.** I replaced a browser extension with an [access-controlled console for managing secrets](/projects/secret-management-dashboard/) and designed a [delivery pipeline](/posts/designing-a-credit-optimized-devsecops-pipeline/) that reserved paid scanning credits for code and dependency checks.

### Software Engineer · LINE Next

_Jan 2022 – Nov 2024_

- **Kaia Bridge and Finschia.** I led development of the bridge, token swap and relayer modules. My [48 merged Finschia SDK pull requests](/contributions/#open-source) include the [bridge transfer implementation](https://github.com/Finschia/finschia-sdk/pull/1347). I also coordinated Finschia’s external security audit with CertiK.
- **[Cross-chain interoperability](/projects/finschia-blockchain-protocol/).** I fixed compatibility issues in [Ostracon and the Hermes relayer](/contributions/#open-source) and automated tests for two-way token transfers between Finschia and standard Cosmos SDK chains, including acknowledgements and timeouts.
- **[Consensus and scaling](/projects/finschia-blockchain-protocol/).** I developed an internal block proposer election algorithm using a verifiable random function (VRF) to limit how far ahead validators can predict the leader. For a [Rollkit proof of concept](/posts/designing-a-modular-l2-rollup-on-cosmos-l1/), I implemented batch publication and state commitments on Finschia.
- **[DApp Portal](/projects/dapp-portal/).** I designed and built a [multi-tenant signing service](/posts/designing-a-multi-tenant-hd-kms/) that derives keys on demand, avoiding a separate Vault key for every collection. It checks address permissions and token revocation on each signing request. I also built the launchpad contracts for four minting flows.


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
