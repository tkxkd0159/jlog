---
title: "DApp Portal HD-KMS"
description: "Production multi-tenant Hierarchical Deterministic Key Management System in Kotlin and Ktor with BIP-32/44 derivation, Vault Transit envelope encryption, and target-scoped ES256 JWTs."
type: professional
org: "LINE Next"
role: "Lead Engineer (End-to-End Design)"
impact: "Eliminated multi-tenant private-key sprawl with O(1) Vault-encrypted root keys, BIP-32/44 hardened derivation, target-scoped ES256 JWTs with instant revocation, and zero plaintext secrets at rest."
startDate: "2024-01"
endDate: "2024-11"
domains:
  - Security Infrastructure
  - Key Management
  - Distributed Backend
stack:
  - Kotlin
  - Ktor
  - Netty
  - HashiCorp Vault Transit
  - MySQL
  - BIP-32 / BIP-44
  - ES256 JWKS
  - Web3j
  - Prometheus
outcomes:
  - "O(1) Vault key management across thousands of DApp/NFT collections with zero derived keys persisted"
  - "Per-address least-privilege ES256 JWTs via cached RFC 7517 JWKS and immediate jti blacklist revocation"
  - "Defense-in-depth: encrypted bootstrap configs, one-way CLI encryptor, dual-port Netty isolation, Detekt 0 issues"
tags:
  - security
  - kms
  - distributed-systems
  - kotlin
  - web3
featured: false
draft: false
---

## Overview & TL;DR

A production **Hierarchical Deterministic Key Management System (HD-KMS)** built in Kotlin and Ktor for a multi-tenant Web3 DApp Portal. Instead of persisting thousands of raw private keys or provisioning one external KMS key per NFT collection, it derives child signers deterministically via **BIP-32/BIP-44** from **HashiCorp Vault Transit**-encrypted root mnemonics, paired with a separated Admin Control Plane issuing **target-scoped ES256 JWTs** with instant `jti` revocation.

## Problem Statement & Constraints

- **Key sprawl vs. KMS bottlenecks:** Storing per-collection private keys in a database creates catastrophic breach exposure, while creating one Vault/AWS KMS key per collection hits key quotas, linear cost growth, and per-signature network hops.
- **Over-privileged service tokens:** Coarse service API keys allow any compromised backend to sign transactions for unrelated wallets, and stateless JWTs cannot be revoked immediately in an emergency.
- **Secret hygiene:** Plaintext credentials in HOCON configs, logs, stack traces, or container images undermine KMS isolation.

## Role & Ownership

- **Designed and built A-to-Z:** Gradle multi-module Clean/Hexagonal monorepo (`kms-core` Data Plane and `kms-admin` Control Plane), BIP-32/44 key hierarchy and MySQL schema invariants, Vault Transit envelope encryption and one-way CLI tooling, ES256/JWKS authentication and `ActionPermission` DSL, coroutine concurrency primitives, and test/static-analysis gates.

## Architecture & Key Decisions

```mermaid
flowchart LR
    Op["Operator"] --> IAM["Enterprise IAM"] --> Admin["kms-admin (Control Plane)<br/>ES256 TokenService · JWKS"]
    Admin -->|"Scoped ES256 JWT"| Svc["Backend Service"]
    Svc -->|"Sign API (:8080)"| Core["kms-core (Data Plane)<br/>Cached JWKS · jti Blacklist · ActionPermission"]
    Core -.->|"Cached Public Key"| Admin
    Core --> Vault["HashiCorp Vault Transit"]
    Core --> DB[("MySQL<br/>rootkey · keyinfo · jwt_blacklist")]
    Core & Admin --- Obs["Isolated Netty (:8081)<br/>Prometheus & L7 Health"]
```

| Decision | Chosen | Alternative Rejected | Trade-Off Accepted |
| --- | --- | --- | --- |
| Multi-tenant key model | Vault-encrypted root mnemonics + BIP-32/44 hardened derivation | One Vault/KMS key per collection or DB-stored private keys | In-memory warm root seed caching (latency vs. isolation trade-off), achieving $O(1)$ Vault keys and sub-ms local signing |
| AuthN / AuthZ plane | Control/Data Plane split + cached RFC 7517 JWKS + target-scoped `ActionPermission` | Synchronous auth calls to admin service per signature | Extra DB lookup for `jti` revocation (evolvable to Redis), keeping `kms-admin` off the signing hot path |
| Observability isolation | Second embedded Netty server on `:8081` | Exposing `/prometheus` and health checks on `:8080` | Dual-server lifecycle wiring, eliminating accidental public exposure of internal telemetry |

## Implementation Highlights

- **Hardened tenant isolation & horizontal root balancing:** Maps `RootKey → DApp (hardened account') → Collection (address_index)`, distributing new DApps across root keys (`ORDER BY account_ptr ASC`) with matching domain (`Bip32Path`) and MySQL `CHECK`/`UNIQUE` constraints.
- **Zero plaintext at rest & header redaction:** Root mnemonics and bootstrap configs store only Vault ciphertexts; `kms-admin`'s CLI intentionally omits decryption; HTTP clients redact `Authorization`/`X-Vault-Token` headers and strip internal package names from production errors.
- **Coroutine resilience & security testing:** `Mutex`-guarded Vault token refresh prevents thundering-herd re-auth; `EndpointTestCase.byResource` verifies every `@Resource` route enforces JWT auth; `WalletTest` validates Legacy, EIP-155, and EIP-1559 signatures via `ecrecover`.

## Results & Verification

- **Cryptographic & auth verification:** Automated JUnit 5 suites verify end-to-end `ecrecover` signature validity across all EVM transaction types, per-address permission enforcement, and instant `jti` revocation, backed by Detekt (`maxIssues: 0`) with coroutine-safety rules.
- **Documented evolution roadmap:** Explicitly cataloged v2 upgrades—HikariCP + `newSuspendedTransaction`, Caffeine + zeroable `ByteArray`s / HSM/TEE for treasury keys, `SELECT ... FOR UPDATE` on concurrent index allocation, Redis/Bloom blacklist caching, constant-time HMAC verification, and ABAC/PDP-PEP authorization.

## Lessons Learned

- **Make every security invariant testable in CI:** Iterating every typed `@Resource` route automatically guarantees a new endpoint cannot accidentally ship unprotected.
- **Separate transport, credential, and memory threat boundaries:** Envelope encryption eliminates plaintext on disk and in configs; hardening JVM heap lifetime and hardware boundaries is the explicit next boundary for ultra-high-value keys.

## References

- [Designing a Multi-Tenant HD-KMS with Envelope Encryption and Scoped JWTs](/posts/designing-a-multi-tenant-hd-kms/)
