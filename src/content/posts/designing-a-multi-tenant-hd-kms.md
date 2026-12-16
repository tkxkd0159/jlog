---
title: "Designing a Multi-Tenant HD-KMS with Envelope Encryption and Scoped JWTs"
description: "Solving multi-tenant Web3 signing key sprawl with BIP-32/BIP-44 hardened derivation, HashiCorp Vault Transit envelope encryption, Control/Data Plane separation, ES256 JWKS auth, and per-address permissions."
pubDatetime: 2024-11-10T00:00:00Z
type: system-design
tags:
  - security
  - kms
  - distributed-systems
  - kotlin
  - web3
featured: false
draft: false
---

In a multi-tenant Web3 DApp Portal, internal backend services must sign two very different classes of operations: high-value **EVM transactions** (Legacy, EIP-155, EIP-1559) and **DApp/NFT collection signatures** that scale to thousands of collections across onboarded partners.

Two naive approaches fail quickly:

- **Storing individual private keys in a relational database** turns any backup leak or SQL injection into catastrophic key compromise.
- **Creating one cloud KMS / Vault key per collection** hits per-key quotas, billing scales linearly with tenant collections, and every signature incurs a remote network hop to the KMS.

This post walks through the architecture of a production **Hierarchical Deterministic Key Management System (HD-KMS)** built in **Kotlin and Ktor**. It pairs **BIP-32/BIP-44 deterministic derivation** with **HashiCorp Vault Transit** envelope encryption and a separated **Admin Control Plane** issuing **ES256 JWTs with per-address least-privilege permissions and instant revocation**.

## Design goals and threat model

| Challenge | Why Naive Approaches Fail | HD-KMS Architectural Solution |
| --- | --- | --- |
| **Multi-tenant key sprawl** | Storing a separate private key per DApp or collection in DB or Vault | **BIP-32/BIP-44 HD derivation** (`RootKey → DApp (account') → Collection (addressIndex)`); only encrypted root mnemonics are stored |
| **Plaintext secret exposure** | Plaintext DB passwords, JWT private keys, or mnemonics in configs or columns | **Vault Transit envelope encryption** for both root mnemonics and bootstrap configs; one-way CLI encryption tooling |
| **Over-privileged service tokens** | Shared API keys or coarse `admin`/`service` roles that can sign for any wallet | **Asymmetric ES256 JWTs + target-scoped `ActionPermission`** (`sign_tx:r:0xAddr1,0xAddr2`) enforcing per-address least privilege |
| **Stateless JWT revocation** | Waiting for compromised tokens to expire naturally | **Mandatory `jti` claim + `jwt_blacklist` check** on every authenticated call with batch-revocation APIs |
| **Operational coupling** | Mixing admin token UI, signing traffic, and metrics/health on one service/port | **Control Plane / Data Plane split** (`kms-admin` vs. `kms-core`) and **dual Netty servers** (`:8080` API, `:8081` Prometheus/L7) |

## System architecture

The codebase is organized as a Gradle multi-module monorepo with strict Clean/Hexagonal layering inside `kms-core` (`domain/` → `infrastructure/` → `app/`) and a completely separate identity/token control plane (`kms-admin`).

```mermaid
flowchart LR
    subgraph Identity["Enterprise Identity & Secrets"]
        IAM["Enterprise IAM Proxy<br/>(PingAccess)"]
        VAULT["HashiCorp Vault<br/>(Transit Encryption Engine)"]
    end

    subgraph CP["Control Plane: kms-admin"]
        IAM_INT["IAM Interceptor<br/>(HMAC-SHA256 + Nonce)"]
        TOK["TokenService<br/>(ES256 / RS256)"]
        JWKS["/.well-known/jwks.json<br/>(RFC 7517)"]
    end

    subgraph DP["Data Plane: kms-core"]
        JWT_V["JWT Verifier<br/>(Cached JWKS + jti Blacklist)"]
        PERM["ActionPermission DSL"]
        VSVC["VaultService + LRU Mnemonic Cache"]
        SIGN["BIP-32/44 Wallet Signer (Web3j)"]
        DBP["Coroutine Channel DbPool"]
    end

    subgraph Store["Persistence & Observability"]
        MYSQL[("MySQL<br/>rootkey, keyinfo, jwt_blacklist")]
        PROM["Prometheus / L7 Health (:8081)"]
    end

    Op["Operator"] -->|"1. Enterprise SSO"| IAM
    IAM -->|"Signed Identity Header"| IAM_INT --> TOK
    TOK -->|"2. Target-Scoped ES256 JWT"| Svc["Backend Service"]

    Svc -->|"3. Sign / Key API (:8080)"| JWT_V
    JWT_V -.->|"Cached Public Key (Cluster DNS)"| JWKS
    JWT_V --> PERM --> VSVC --> SIGN
    VSVC -->|"Encrypt / Decrypt Root Mnemonic"| VAULT
    VSVC --> DBP --> MYSQL
    JWT_V -->|"Check jti Blacklist"| DBP

    DP --- PROM
    CP --- PROM
```

## Deep dive 1: BIP-32/BIP-44 key hierarchy and tenant isolation

The data plane models two distinct root key classes (`RootKeyType.TX` and `RootKeyType.COLLECTION`) backed by the same encrypted `rootkey` table, deriving keys along standard BIP-44 paths:

```text
m / 44' / coinType' / account' / change / address_index
```

- **Transaction signers (`TX`):** 1-to-1 binding (`tx_keyinfo.rootkey_id` unique FK to `rootkey.id`, keyed by `address`). Supports `LEGACY`, `EIP155` (with `chainId` replay protection), and `EIP1559` transaction digests via `Wallet.signDigest`.
- **DApp & NFT collection signers (`COLLECTION`):** 1-to-Many-to-Many hierarchy (`rootkey → dapp_keyinfo → collection_keyinfo`). Each onboarded DApp receives a unique **hardened `account'` branch**, and each collection under that DApp receives an incremental `address_index`.
- **Horizontal root-key balancing:** When registering a new DApp, the repository selects the `COLLECTION` root key with the lowest `account_ptr` (`ORDER BY account_ptr ASC`), distributing tenants evenly across root keys while guarding against `Int.MAX_VALUE` overflow.
- **Defense at both domain and schema layers:** The `Bip32Path` value object rejects negative indices and enforces `change ∈ {0, 1}` at construction; MySQL mirrors those invariants with `CHECK (BETWEEN 0 AND 2147483647)` and composite `UNIQUE` constraints on `(rootkey_id, account)` and `(dapp_id, address_index)`.

**Key outcome:** Zero derived child private keys are ever persisted. Vault key management stays $O(1)$ regardless of collection count, tenant compromise is isolated by hardened BIP-32 derivation (`HARDENED_BIT` on `purpose`, `coinType`, and `account`), and local signing executes in sub-millisecond time once a root seed is warm.

## Deep dive 2: Defense-in-depth and zero plaintext at rest

A signing service must assume that configuration repos, container images, log pipelines, or database snapshots could eventually be exposed:

- **Envelope encryption everywhere:** Root mnemonics generated via `SecureRandom` are encrypted immediately through Vault Transit before writing to MySQL. Bootstrap secrets—MySQL credentials in `kms-core`, JWT signing private keys and IAM HMAC secrets in `kms-admin`—are stored as Vault ciphertexts in HOCON config files and decrypted only in memory during `AppContext.evaluate()` at startup.
- **One-way operational CLI:** `kms-admin` ships an encryption CLI subcommand so operators can seal config secrets safely, governed by an explicit codebase rule: *never expose a CLI decrypt subcommand* to prevent accidental secret dumping.
- **Log and error hygiene:** `HttpClientFactory` automatically redacts `Authorization` and `X-Vault-Token` headers from HTTP logs; `ExceptionHandler` strips internal stack traces and scrubs internal package prefixes in production mode.
- **Container hardening:** Multi-stage Docker builds strip Gradle caches and execute under a dedicated non-root user (`appuser:appgroup`).

## Deep dive 3: Asymmetric auth, target-scoped permissions, and instant revocation

Keeping `kms-admin` off the signing hot path while retaining strict per-address authorization and emergency kill-switches required three coordinated pieces:

1. **Decoupled asymmetric verification (ES256 + RFC 7517 JWKS).** `kms-admin` signs service tokens using **ECDSA P-256 (ES256)** (with RS256 support) and exposes public keys at `/.well-known/jwks.json`. `kms-core` fetches keys over internal Kubernetes DNS with local caching (10 keys / 24 h) and rate limiting (10 req / 1 min), so `kms-admin` downtime does not block signing.
2. **Zero-downtime enterprise IAM secret rotation.** `kms-admin` validates incoming enterprise IAM proxy headers via HMAC-SHA256 salted with a per-token `nonce` against a comma-separated list of active secrets, allowing seamless secret rotation. Netty's `maxHeaderSize` was raised to `16 KB` to accommodate large enterprise IAM headers.
3. **Target-scoped `ActionPermission` DSL + mandatory `jti` revocation.** Rather than granting a service blanket signing authority, JWT claims encode `<action>:<right>:<target1,target2>`. On `POST /vault/keys/sign`, polymorphic `SignRequest` (`TxSignRequest` vs. `CollectionSignRequest`) enforces `ActionPermission(KmsAction.SIGN_TX, Right.READ, listOf(req.signer))`—so a token authorized for `0xAAA` is rejected if it attempts to sign for `0xBBB`. Every JWT requires a UUID `jti` claim checked against `jwt_blacklist` on every call for instant revocation.

## Deep dive 4: Coroutine concurrency, isolation, and testability

- **Mutex-guarded Vault re-authentication:** AppRole token refresh is serialized behind a Kotlin coroutine `Mutex`, preventing thundering-herd logins on expiry and dynamically honoring Vault's `lease_duration`.
- **Coroutine-native backpressure (`DbPool`):** A bounded `Channel<Database>` suspends coroutines cleanly under DB saturation, paired with a `Mutex`-tracked lease table and background reaper for overdue leases.
- **Isolated observability plane:** Both services boot a **second embedded Netty server on port `8081`** dedicated exclusively to `/monitor/l7check` and `/monitor/prometheus`, keeping operational endpoints completely isolated from the signing port (`8080`). `CallId` (`X-Request-Id`) propagates into Logback MDC for request correlation.
- **Automated security & crypto verification:** Explicit dependency injection (`AppContext` into `Application.module(ctx)`) enables Ktor `testApplication` suites, including a type-safe `EndpointTestCase.byResource` check iterating every `@Resource` route to guarantee no endpoint can accidentally ship without JWT enforcement. `WalletTest` validates generated Legacy, EIP-155, and EIP-1559 signatures end-to-end via `ecrecover` (`Sign.signedMessageHashToKey`), and Detekt runs with `maxIssues: 0` including coroutine-safety rules (`InjectDispatcher`, `SleepInsteadOfDelay`).

## Candid trade-offs and production evolution path

Caching decrypted root mnemonics in JVM memory is an explicit **latency vs. isolation** trade-off—eliminating Vault as a synchronous per-signature latency and availability dependency while keeping zero plaintext on disk. Every shortcut in v1 carries a concrete evolution path:

| Area | Current Implementation | Known Trade-Off / Limitation | Next Evolution Step |
| --- | --- | --- | --- |
| **Mnemonic Cache & Heap Hygiene** | `LRUCache` (`LinkedHashMap`) storing decrypted mnemonic `String`s in JVM heap | Not thread-safe under concurrent coroutines; immutable `String`s linger in heap until GC | Switch to **Caffeine** with short TTL + zeroable `ByteArray`s; isolate high-value treasury keys inside **HSM / TEE (Nitro Enclave)** |
| **DB Connection Pooling** | Custom `Channel<Database>` pool with lease reaper | Good coroutine backpressure, but lacks JDBC liveness validation, prepared-statement caching, and idle eviction | Replace behind `RepositoryBase` with **HikariCP** + `newSuspendedTransaction(Dispatchers.IO)` |
| **Concurrent Index Allocation** | `MAX(address_index)` + `account_ptr` update guarded by `UNIQUE` constraint | Concurrent bursts for the same DApp can read the same `MAX` and collide | Add pessimistic row locking (`SELECT ... FOR UPDATE`) or bounded optimistic retry |
| **JWT Blacklist Hot Path** | Queries MySQL `jwt_blacklist` on every authenticated call | Strong revocation consistency, but adds a DB round-trip to every signature | Pair short-lived JWT `exp` claims with a **Redis-backed blacklist** or short-TTL negative cache |
| **Authorization Model** | Identity-scoped `Allow`-only JWT claims | Cannot express `Explicit Deny` overrides or dynamic attribute conditions until token revocation | Evolve toward a centralized **PDP/PEP IAM** supporting `Default Deny → Allow → Explicit Deny` and ABAC |
| **HMAC Comparison** | Standard string equality (`==`) | Short-circuits on first mismatched byte (theoretical timing side-channel) | Switch to constant-time `MessageDigest.isEqual(...)` |
