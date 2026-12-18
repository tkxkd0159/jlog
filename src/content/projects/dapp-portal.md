---
title: "DApp Portal — Multi-Tenant HD-KMS & NFT Launchpad"
description: "Production Web3 DApp Portal infrastructure uniting a Kotlin/Ktor multi-tenant Hierarchical Deterministic KMS (Vault Transit, BIP-32/44, ES256 JWKS) with ERC721A DropRouter smart contracts and IPFS reveal services."
type: professional
org: "LINE Next"
role: "Software Engineer"
impact: "Built a signing service that derives collection keys on demand and a launchpad supporting four mint flows with configurable creator royalties."
startDate: "2024-01"
endDate: "2024-11"
domains:
  - Security & Key Management
  - Smart Contracts
  - Distributed Backend
stack:
  - Kotlin (Ktor)
  - Solidity (ERC721A / ERC-2981)
  - HashiCorp Vault Transit
  - MySQL
  - BIP-32 / BIP-44
  - IPFS
  - Prometheus, Loki, Grafana, Tempo
  - Argo CD
outcomes:
  - "Added collection signers without provisioning a separate Vault key per collection"
  - "Checked address permissions and token revocation on each authenticated signing request"
  - "Supported public, allow-list, token-gated and signed mints, with a configurable 10% royalty ceiling in restricted mode"
tags:
  - security
  - kms
  - distributed-systems
  - kotlin
  - web3
  - blockchain
featured: false
draft: false
---

## Overview & TL;DR

Engineered two foundational production subsystems of LINE Next's **Web3 DApp Portal**:

1. **Multi-Tenant HD-KMS (Kotlin, Ktor, HashiCorp Vault Transit, MySQL):** A separated Control/Data Plane signing platform that derives EVM transaction and NFT collection signers on demand via **BIP-32/BIP-44** with zero plaintext keys at rest and per-address JWT authorization.
2. **NFT launchpad.** The router handles primary minting, fee splits and metadata reveals. ERC-2981 advertises resale royalty information. A separate registry restricts eligible transfers in the optional restricted mode.

## Problem Statement & Constraints

- **Multi-tenant signing sprawl vs. KMS bottlenecks:** Persisting raw private keys per collection in a database creates unacceptable breach risk, while provisioning a dedicated external KMS key per collection hits API rate limits, key quotas, and per-signature network latency.
- **Over-privileged internal tokens:** Coarse service tokens let a compromised microservice sign for arbitrary wallets, while pure stateless JWTs cannot be revoked immediately during an incident.
- **Flexible NFT drops.** Creators needed limited and open editions, off-chain presale configuration, primary-sale fee routing and a choice of resale transfer policies.

## Role & Ownership

- **HD-KMS.** Designed and built the control and signing services, wallet derivation and database constraints, Vault Transit encryption, scoped authorization and verification suites.
- **Architected and implemented NFT Launchpad (`DropRouter`):** On-chain `DropRouter` minting flows (`mintPublic`, `mintAllowList`, `mintSigned`, token-gated), `ERC-2981` + `StrictAuthorizedTransferSecurityRegistry` royalty enforcement hooks, `PayableProxy` fee routing, and off-chain pre-reveal / `setBaseURI` IPFS reveal caching.

## Architecture & Key Decisions

```mermaid
flowchart TB
    subgraph KMS["1. Multi-Tenant HD-KMS (Kotlin / Ktor)"]
        IAM["Enterprise IAM"] --> Admin["kms-admin (Control Plane)<br/>ES256 TokenService · RFC 7517 JWKS"]
        Admin -->|"Target-Scoped ES256 JWT"| Backend["DApp Portal Backend & Studio"]
        Backend -->|"Sign Tx / Mint Digest (:8080)"| Core["kms-core (Data Plane)<br/>Cached JWKS · jti Blacklist · ActionPermission"]
        Core --> Vault["Vault Transit Engine"]
        Core --> DB[("MySQL<br/>rootkey · keyinfo · jwt_blacklist")]
    end

    subgraph Drop["2. NFT Launchpad (DropRouter & IPFS)"]
        Backend -->|"Signed Mint Digest / setBaseURI"| Router["DropRouter Smart Contract<br/>Public · Merkle AllowList · Token-Gated · Signed"]
        Router -->|"Mint & Fee Split (feeBps)"| NFT["ERC721A Collection<br/>ERC-2981 + Transfer Security Registry"]
        Backend --> IPFS["IPFS Assets & Backend Reveal Cache"]
    end
```

| Decision | Chosen | Alternative Rejected | Trade-Off Accepted |
| --- | --- | --- | --- |
| Collection keys | Derive from encrypted wallet roots | Separate KMS key per collection | A warm root cache reduces calls to Transit, while multiple DApps share a root and signing process |
| Service authorization | Cached public keys and per-request revocation checks | Synchronous calls to the admin service | New keys can require a refresh and each request still needs database access |
| Presale stages | Signed mint parameters bounded by on-chain rules | Store each stage on-chain | Less configuration state, with reliance on an authorized signer |
| Creator royalties | ERC-2981 information plus optional registry restrictions | One policy for every collection | Restricting eligible operators narrows marketplace compatibility |

## Implementation Highlights

- **Horizontal root-key balancing & dual-layer invariants:** New DApps automatically allocate across `COLLECTION` root keys (`ORDER BY account_ptr ASC`), guarded by both `Bip32Path` domain validation and MySQL `CHECK` / composite `UNIQUE` constraints.
- **Defense-in-depth secret & observability hygiene:** Bootstrap configs store only Vault ciphertexts; `kms-admin`'s CLI omits decrypt operations by rule; HTTP clients redact `Authorization`/`X-Vault-Token` headers; Prometheus and L7 health checks run on an isolated second Netty port (`:8081`).
- **End-to-end drop economics & reveal:** Routed platform fees (`feeBps`) atomically via `PayableProxy` to `CreatorPayoutAddress`, enforced post-reveal parameter locks in Studio, and built a backend IPFS image-caching layer to absorb reveal traffic spikes.

### Primary fees and resale royalties

The mint router splits primary-sale proceeds. For a resale, [ERC-2981](https://eips.ethereum.org/EIPS/eip-2981) tells a marketplace the receiver and amount. The marketplace must actually pay the creator. In restricted mode a separate transfer hook checks the registry for covered transfers. A transfer restriction alone cannot prove a payment took place.

For example, a 10% setting on a resale of 100 units quotes 10 units to the creator. That is the configurable ceiling in this mode. It is separate from the original mint fee and says nothing about observed payouts. A settlement test must inspect balance changes as well as the quoted amount.

## Results & Verification

- **Automated cryptographic & security gates:** Verified Legacy, EIP-155, and EIP-1559 signatures end-to-end via `ecrecover` (`WalletTest`), enforced JWT coverage across every `@Resource` route via `EndpointTestCase.byResource`, and maintained `Detekt (maxIssues: 0)` with coroutine-safety rules.
- **Production delivery:** Powered multi-tenant EVM transaction signing, collection key derivation, and multi-stage `ERC721A` NFT drops with zero plaintext keys stored on disk or in databases.

## Lessons Learned

- **Pair off-chain signature flexibility with on-chain parameter bounds:** Validating `MintParams` against on-chain `SignedMintValidationParams` (`minStartTime`, `maxEndTime`, supply caps) bounds blast radius even if an off-chain studio config misbehaves.
- **Make route authentication impossible to forget:** Reflection/resource-driven route tests catch missing auth interceptors before code review ever starts.

## References
- [LINE MiniDapps](https://www.kaia.io/mini-dapps)
- [Designing a Multi-Tenant HD-KMS with Vault Transit and Scoped JWTs](/posts/designing-a-multi-tenant-hd-kms/)
