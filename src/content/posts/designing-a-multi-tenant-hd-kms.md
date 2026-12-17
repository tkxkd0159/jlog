---
title: "Designing a Multi-Tenant HD-KMS with Vault Transit and Scoped JWTs"
description: "How a Kotlin signing service derives collection keys, stores Vault ciphertexts and checks address-scoped permissions on each request."
pubDatetime: 2024-11-10T00:00:00Z
updatedDatetime: 2026-12-17T00:00:00Z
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

I built a hierarchical deterministic key management system in Kotlin and Ktor for a multi-tenant DApp portal. We use **BIP-32/BIP-44 derivation** for collection keys, **Vault Transit** for encryption and a separate control plane for issuing ES256 tokens with per-address permissions.

## Design goals and threat model

| Challenge | Why Naive Approaches Fail | HD-KMS Architectural Solution |
| --- | --- | --- |
| **Multi-tenant key sprawl** | Storing a separate private key per DApp or collection in DB or Vault | **BIP-32/BIP-44 HD derivation** (`RootKey → DApp (account') → Collection (addressIndex)`); only encrypted root mnemonics are stored |
| **Stored credentials** | Plaintext configuration or database columns | Vault Transit encryption of root mnemonics and bootstrap configuration |
| **Over-privileged service tokens** | Shared API keys or coarse `admin`/`service` roles that can sign for any wallet | **Asymmetric ES256 JWTs + target-scoped `ActionPermission`** (`sign_tx:r:0xAddr1,0xAddr2`) enforcing per-address least privilege |
| **Stateless JWT revocation** | Waiting for compromised tokens to expire naturally | **Mandatory `jti` claim + `jwt_blacklist` check** on every authenticated call with batch-revocation APIs |
| **Operational coupling** | Mixing admin token UI, signing traffic, and metrics/health on one service/port | **Control Plane / Data Plane split** (`kms-admin` vs. `kms-core`) and **dual Netty servers** (`:8080` API, `:8081` Prometheus/L7) |

## System architecture

The codebase is organized as a Gradle multi-module monorepo with strict Clean/Hexagonal layering inside `kms-core` (`domain/` → `infrastructure/` → `app/`) and a completely separate identity/token control plane (`kms-admin`).

```mermaid
flowchart LR
    subgraph Identity["Enterprise Identity & Secrets"]
        IAM["Enterprise IAM proxy"]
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
- **Domain and schema checks.** The path type rejects negative indices and restricts `change` to 0 or 1. A representative MySQL constraint is `CHECK (address_index BETWEEN 0 AND 2147483647)`. Composite unique constraints cover `(rootkey_id, account)` and `(dapp_id, address_index)`.

We persist encrypted wallet roots and derivation metadata, then derive child private keys on demand. For a fixed pool of roots, adding a collection needs a new index and metadata row without a new Transit key. The number of encrypted roots can still grow with the DApp population.

[BIP-32](https://raw.githubusercontent.com/bitcoin/bips/master/bip-0032.mediawiki) separates DApps into hardened account branches. Collections use ordinary child indices under those branches. DApps sharing a root also share the process that decrypts and caches it. The branch boundary cannot isolate tenants from a failure of that shared process.

## Deep dive 2. What stays encrypted

A signing service must assume that configuration repos, container images, log pipelines, or database snapshots could eventually be exposed:

- **Vault Transit encryption.** The service sends the mnemonic to [Transit](https://developer.hashicorp.com/vault/docs/secrets/transit) and stores the returned ciphertext in MySQL. Bootstrap credentials in configuration also use Transit ciphertexts. The application decrypts them in memory at startup. This differs from [client-side envelope encryption](https://developer.hashicorp.com/vault/docs/secrets/transit/envelope-encryption), where the client encrypts the payload locally using a data key and stores the protected data key with it.
- **One-way operational CLI:** `kms-admin` ships an encryption CLI subcommand so operators can seal config secrets safely, governed by an explicit codebase rule: *never expose a CLI decrypt subcommand* to prevent accidental secret dumping.
- **Log and error hygiene:** `HttpClientFactory` automatically redacts `Authorization` and `X-Vault-Token` headers from HTTP logs; `ExceptionHandler` strips internal stack traces and scrubs internal package prefixes in production mode.
- **Container hardening:** Multi-stage Docker builds strip Gradle caches and execute under a dedicated non-root user (`appuser:appgroup`).

## Deep dive 3. Scoped permissions and revocation timing

Keeping `kms-admin` off the signing hot path while retaining strict per-address authorization and emergency kill-switches required three coordinated pieces:

1. **Asymmetric verification.** The admin service publishes its public keys as a JWKS. The signing service can continue verifying known keys during an admin outage while cached entries remain valid. A cold cache or a newly rotated key still requires the issuer to be reachable.
2. **Zero-downtime enterprise IAM secret rotation.** `kms-admin` validates incoming enterprise IAM proxy headers via HMAC-SHA256 salted with a per-token `nonce` against a comma-separated list of active secrets, allowing seamless secret rotation. Netty's `maxHeaderSize` was raised to `16 KB` to accommodate large enterprise IAM headers.
3. **Scoped authorization.** Service permissions bind the requested action to permitted signer addresses. The signing service also checks the token identifier against MySQL on every authenticated call. A revocation takes effect when the check can observe the committed change. It cannot cancel work that passed authorization earlier.

## Deep dive 4: Coroutine concurrency, isolation, and testability

- **Mutex-guarded Vault re-authentication:** AppRole token refresh is serialized behind a Kotlin coroutine `Mutex`, preventing thundering-herd logins on expiry and dynamically honoring Vault's `lease_duration`.
- **Coroutine-native backpressure (`DbPool`):** A bounded `Channel<Database>` suspends coroutines cleanly under DB saturation, paired with a `Mutex`-tracked lease table and background reaper for overdue leases.
- **Isolated observability plane:** Both services boot a **second embedded Netty server on port `8081`** dedicated exclusively to `/monitor/l7check` and `/monitor/prometheus`, keeping operational endpoints completely isolated from the signing port (`8080`). `CallId` (`X-Request-Id`) propagates into Logback MDC for request correlation.
- **Automated security & crypto verification:** Explicit dependency injection (`AppContext` into `Application.module(ctx)`) enables Ktor `testApplication` suites, including a type-safe `EndpointTestCase.byResource` check iterating every `@Resource` route to guarantee no endpoint can accidentally ship without JWT enforcement. `WalletTest` validates generated Legacy, EIP-155, and EIP-1559 signatures end-to-end via `ecrecover` (`Sign.signedMessageHashToKey`), and Detekt runs with `maxIssues: 0` including coroutine-safety rules (`InjectDispatcher`, `SleepInsteadOfDelay`).

## Candid trade-offs and production evolution path

Caching decrypted root mnemonics in memory removes repeated Transit calls on a warm signing path. It also increases exposure within the shared JVM. Measuring a local signing primitive alone would omit authentication, database access and cache misses. The final column below describes possible changes.

| Area | Current Implementation | Known Trade-Off / Limitation | Next Evolution Step |
| --- | --- | --- | --- |
| **Mnemonic Cache & Heap Hygiene** | `LRUCache` (`LinkedHashMap`) storing decrypted mnemonic `String`s in JVM heap | Not thread-safe under concurrent coroutines; immutable `String`s linger in heap until GC | Switch to **Caffeine** with short TTL + zeroable `ByteArray`s; isolate high-value treasury keys inside **HSM / TEE (Nitro Enclave)** |
| **DB Connection Pooling** | Custom `Channel<Database>` pool with lease reaper | Good coroutine backpressure, but lacks JDBC liveness validation, prepared-statement caching, and idle eviction | Replace behind `RepositoryBase` with **HikariCP** + `newSuspendedTransaction(Dispatchers.IO)` |
| **Concurrent Index Allocation** | `MAX(address_index)` + `account_ptr` update guarded by `UNIQUE` constraint | Concurrent bursts for the same DApp can read the same `MAX` and collide | Add pessimistic row locking (`SELECT ... FOR UPDATE`) or bounded optimistic retry |
| **Revocation checks** | Query MySQL per authenticated request | A database round trip on every signature | Evaluate a bounded cache only if the resulting delay in observing revocations is acceptable |
| **Authorization Model** | Identity-scoped `Allow`-only JWT claims | Cannot express `Explicit Deny` overrides or dynamic attribute conditions until token revocation | Evolve toward a centralized **PDP/PEP IAM** supporting `Default Deny → Allow → Explicit Deny` and ABAC |
| **HMAC Comparison** | Standard string equality (`==`) | Short-circuits on first mismatched byte (theoretical timing side-channel) | Switch to constant-time `MessageDigest.isEqual(...)` |
