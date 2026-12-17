---
title: "DApp Portal — Multi-Tenant HD-KMS & NFT Launchpad"
description: "Production Web3 DApp Portal infrastructure uniting a Kotlin/Ktor multi-tenant Hierarchical Deterministic KMS (Vault Transit, BIP-32/44, ES256 JWKS) with ERC721A DropRouter smart contracts and IPFS reveal services."
type: professional
org: "LINE Next"
role: "Software Engineer"
impact: "Designed and built DApp Portal's multi-tenant HD-KMS (O(1) Vault root keys, BIP-32/44 derivation, target-scoped ES256 JWTs, zero plaintext keys at rest) and ERC721A DropRouter launchpad contracts with programmable royalty enforcement."
startDate: "2024-01"
endDate: "2024-11"
domains:
  - Security & Key Management
  - Smart Contracts
  - Distributed Backend
stack:
  - Kotlin & Ktor
  - Solidity (ERC721A / ERC-2981)
  - HashiCorp Vault Transit
  - MySQL
  - BIP-32 / BIP-44
  - ES256 JWKS
  - Web3j
  - IPFS
outcomes:
  - "O(1) Vault root-key management across thousands of DApps/collections with zero derived private keys stored"
  - "Per-address least-privilege ES256 JWTs via cached RFC 7517 JWKS and immediate jti blacklist revocation"
  - "Multi-stage ERC721A DropRouter supporting Public, Merkle Allow List, Token-Gated, and Signed Mints with up to 10% enforced royalties"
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
2. **NFT Launchpad & `DropRouter` Smart Contracts (Solidity, `ERC721A`, IPFS):** Multi-stage primary drop execution supporting Public, Merkle-proof Allow List, Token-Gated, and server-side signed mints, flexible optional/enforced creator royalties (`ERC-2981`), automated fee splits, and cached IPFS metadata reveals.

## Problem Statement & Constraints

- **Multi-tenant signing sprawl vs. KMS bottlenecks:** Persisting raw private keys per collection in a database creates unacceptable breach risk, while provisioning a dedicated external KMS key per collection hits API rate limits, key quotas, and per-signature network latency.
- **Over-privileged internal tokens:** Coarse service tokens let a compromised microservice sign for arbitrary wallets, while pure stateless JWTs cannot be revoked immediately during an incident.
- **Gas-efficient, flexible NFT drops:** Primary drops needed to support Limited and Open Editions, unlimited off-chain-configured presale stages signed by HD-KMS, atomic platform/creator fee routing, and creator-selectable optional vs. on-chain enforced secondary royalties.

## Role & Ownership

- **Designed and developed HD-KMS end-to-end:** Clean/Hexagonal Gradle monorepo (`kms-core` Data Plane + `kms-admin` Control Plane), BIP-32/44 hierarchy and MySQL constraints, Vault Transit envelope encryption and one-way CLI tooling, ES256/JWKS authentication, target-scoped `ActionPermission` DSL, coroutine concurrency pools, dual-port Netty isolation, and JUnit 5/Detekt gates.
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
| Multi-tenant key hierarchy | Vault-encrypted root mnemonics + BIP-32/44 hardened account derivation (`Root → DApp → Collection`) | Per-collection KMS keys or DB-stored private keys | Warm in-memory root seed cache (latency vs. isolation trade-off), achieving $O(1)$ Vault keys and sub-ms local signing |
| Service authorization | Cached ES256 JWKS + target-scoped `ActionPermission` (`sign_tx:r:0xAddr`) + `jti` blacklist | Shared API keys or synchronous admin-service checks | Per-request `jti` lookup (evolvable to Redis), keeping `kms-admin` off the signing hot path with instant revocation |
| Presale stage scalability | Server-side signed mints (`mintSigned` bound to `(nftContract, minter, feeRecipient, mintParams, salt)`) | Writing every dynamic presale tier on-chain | Requires authorized backend signer (backed by HD-KMS), cutting creator gas costs and supporting unlimited presale tiers |
| Creator royalty model | Creator-togglable optional (`ERC-2981`) vs. enforced (`StrictAuthorizedTransferSecurityRegistry` `_beforeTokenTransfers` hook) up to 10% | Hardcoding enforced-only or optional-only royalties | Single payout address constraint on enforced mode, giving creators explicit control over liquidity vs. royalty guarantees |

## Implementation Highlights

- **Horizontal root-key balancing & dual-layer invariants:** New DApps automatically allocate across `COLLECTION` root keys (`ORDER BY account_ptr ASC`), guarded by both `Bip32Path` domain validation and MySQL `CHECK` / composite `UNIQUE` constraints.
- **Defense-in-depth secret & observability hygiene:** Bootstrap configs store only Vault ciphertexts; `kms-admin`'s CLI omits decrypt operations by rule; HTTP clients redact `Authorization`/`X-Vault-Token` headers; Prometheus and L7 health checks run on an isolated second Netty port (`:8081`).
- **End-to-end drop economics & reveal:** Routed platform fees (`feeBps`) atomically via `PayableProxy` to `CreatorPayoutAddress`, enforced post-reveal parameter locks in Studio, and built a backend IPFS image-caching layer to absorb reveal traffic spikes.

## Results & Verification

- **Automated cryptographic & security gates:** Verified Legacy, EIP-155, and EIP-1559 signatures end-to-end via `ecrecover` (`WalletTest`), enforced JWT coverage across every `@Resource` route via `EndpointTestCase.byResource`, and maintained `Detekt (maxIssues: 0)` with coroutine-safety rules.
- **Production delivery:** Powered multi-tenant EVM transaction signing, collection key derivation, and multi-stage `ERC721A` NFT drops with zero plaintext keys stored on disk or in databases.

## Lessons Learned

- **Pair off-chain signature flexibility with on-chain parameter bounds:** Validating `MintParams` against on-chain `SignedMintValidationParams` (`minStartTime`, `maxEndTime`, supply caps) bounds blast radius even if an off-chain studio config misbehaves.
- **Make route authentication impossible to forget:** Reflection/resource-driven route tests catch missing auth interceptors before code review ever starts.

## References

- [Designing a Multi-Tenant HD-KMS with Envelope Encryption and Scoped JWTs](/posts/designing-a-multi-tenant-hd-kms/)
