---
title: "About"
description: "Senior Software Engineer building managed databases, retrieval infrastructure and distributed control planes."
---

## Professional Summary

I build control planes for managed databases and retrieval systems. My work focuses on what clients can safely read, retry or recover during a partial failure.

At LINE Plus I’ve led projects spanning ingestion, database operations and incident response. At LINE Next I worked on consensus, cross-chain interoperability and signing infrastructure.

## Areas of Expertise

- **Distributed systems and consensus.** Byzantine and crash fault tolerance, verifiable randomness, cross-chain verification with light clients, MVCC, lease fencing and distributed transaction recovery.
- **Stateful infrastructure and storage.** Managed document databases, search and in-memory stores, quorum-aware topology changes, point-in-time recovery and tiered storage with local caching.
- **AI and retrieval infrastructure.** Event-driven ingestion, vector indexing, per-source publication, hybrid retrieval, weighted admission control and model-assisted investigation.
- **Platform reliability and security.** Fleet control planes, resumable state feeds, SLO burn-rate alerting, hierarchical key derivation and service authorization.

## Work Experience

### Senior Software Engineer · LINE Plus

_Dec 2024 – Present_

- **[Managed RAG](/projects/managed-rag-engine/).** I led ingestion and retrieval design, publishing each source in one PostgreSQL transaction and [checking hits against the revision pinned at query start](/posts/atomic-publication-and-revision-pinned-retrieval-in-managed-rag/).
- **[Managed MongoDB](/projects/managed-mongodb-platform/).** I led the operator and host-agent work for quorum-aware upgrades and [sharded recovery](/posts/designing-sharded-cluster-pitr-for-managed-mongodb/). [OCSP stapling](/posts/debugging-10s-mongodb-tls-bootstrap-latency-with-ocsp-stapling/) cut staging pod bootstrap from about ten seconds to under one.
- **[Fleet diagnostics](/projects/aiops-opensearch-fleet/).** I kept SLO paging independent of model calls and separated [read-only diagnosis from approval and execution](/posts/designing-safe-aiops-for-distributed-opensearch-fleets/).
- **[Incident orchestration](/projects/stateful-alert-event-orchestration/).** I led alert routing and [resumable dashboard updates](/posts/gap-free-change-feeds-and-transactional-incident-state-on-postgresql/). An eight-writer test missed 0 of 1,600 changes. The default analytics query took 185 ms for a 30-day slice of 44,753 synthetic episodes.
- **[Managed OpenSearch](/projects/managed-opensearch-platform/).** I [modeled a 54.4% reduction in monthly cold-tier cost](/posts/migrating-cold-nodes-to-opensearch-searchable-snapshots/). Mean dashboard latency was 26–45% lower across three measured time windows at 1:10 cache sizing.
- **[Redis](/projects/managed-redis-platform/), [cloud provisioning](/projects/cloud-infrastructure-control-plane/) and [GPU orchestration](/projects/managed-ai-cloud-platform/).** I worked on replica-first resizing, [reconnect storms across a fleet of roughly 150,000 host agents](/posts/mitigating-a-150k-agent-kubernetes-control-plane-outage/), [isolated disk probes](/posts/detecting-hung-disks-without-hanging-the-monitoring-agent/) and checkpoint-based training recovery.
- **Platform tooling.** I built a [secret-management console](/projects/secret-management-dashboard/), designed a [multi-stage delivery pipeline](/posts/designing-a-credit-optimized-devsecops-pipeline/) and [contributed fixes to OpenSearch and the MongoDB SRV resolver](/contributions/#open-source).

### Software Engineer · LINE Next

_Jan 2022 – Nov 2024_

- **[Finschia and interoperability](/projects/finschia-blockchain-protocol/).** I developed VRF-based proposer election to limit advance knowledge of leaders and authored [48 merged Finschia SDK pull requests](/contributions/#open-source), including bridge transfers and batch commitments for a [Rollkit proof of concept](/posts/designing-a-modular-l2-rollup-on-cosmos-l1/).
- **[DApp Portal](/projects/dapp-portal/).** I built a [multi-tenant signing service](/posts/designing-a-multi-tenant-hd-kms/) with address-level permissions and per-request revocation checks. The launchpad supported four mint flows, royalty information and optional transfer restrictions.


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
