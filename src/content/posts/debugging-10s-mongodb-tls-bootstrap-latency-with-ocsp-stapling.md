---
title: "Debugging 10-Second MongoDB TLS Bootstrap Latency in Private Kubernetes"
description: "How blocked outbound OCSP responder egress in private Kubernetes triggered two sequential 5-second soft-fail timeouts in the MongoDB Go driver—and how server-side OCSP stapling cut bootstrap latency from ~10 s to sub-second."
pubDatetime: 2026-12-14T00:00:00Z
type: engineering-insights
tags:
  - mongodb
  - tls
  - kubernetes
  - go
  - networking
featured: false
draft: false
---

When an application takes **~700 ms** to connect to a staging MongoDB cluster from a developer laptop, yet averages **~10 seconds** to connect from a Kubernetes pod in the exact same region, the usual suspects—DNS resolution, slow `mongos` routers, or CPU throttling—are almost never the answer. Ten seconds is too round a number. Round-number latencies in distributed systems almost always mean **hard-coded network timeouts firing sequentially**.

This post walks through how we isolated a ~10-second MongoDB Go driver bootstrap stall in private Kubernetes clusters down to **blocked outbound OCSP verification**, why it surfaced specifically as `5 s + 5 s` across 9 initial TLS connections, and why **server-side OCSP stapling** was the right fix over client-side bypasses.

## The symptom: 700 ms locally vs. ~10 s in Kubernetes

Clients running inside private Kubernetes pods connected to a managed MongoDB staging sharded cluster fronted by **3 `mongos` routers**. Every fresh client bootstrap (connect + initial `Ping`) showed a stark split:

| Client Environment | Average Bootstrap Latency | Outbound Internet Egress |
| --- | ---: | --- |
| Developer workstation | **~700 ms** | Allowed |
| Private Kubernetes pod | **~10,000 ms** | Blocked (silent packet drop) |

Once connected, steady-state queries over pooled sockets completed in milliseconds. The stall happened strictly during **initial TLS connection establishment**.

## Tracing the 10-second stall: SDAM + OCSP soft-fail

Inspecting the server TLS certificate and tracing the MongoDB Go Driver (`mongo-go-driver`) handshake revealed three mechanics interacting in an unexpected way:

### 1. Why 3 `mongos` nodes open 9 initial TLS connections

Under MongoDB's **Server Discovery and Monitoring (SDAM)** specification, connecting to a 3-`mongos` sharded seed list does not open just 3 sockets. For each discovered `mongos` node, the Go driver establishes:

1. A **topology monitoring (heartbeat) connection** running streaming `hello` commands.
2. A dedicated **RTT (Round-Trip Time) monitoring connection** measuring server latency.
3. An **application connection-pool socket** when the client executes its initial `Ping` / command.

Across 3 `mongos` nodes, bootstrapping spins up **9 initial TLS connections** concurrently across SDAM goroutines and the application pool.

### 2. Why blocked OCSP causes two sequential 5-second timeouts

The server certificates carried an **Authority Information Access (AIA)** extension pointing to the CA's HTTP **OCSP (Online Certificate Status Protocol)** responder URL. Because our `mongos` servers were not yet stapling OCSP responses, the MongoDB Go driver fell back to **active client-side OCSP checking**:

```mermaid
sequenceDiagram
    autonumber
    participant App as Go Client (K8s Pod)
    participant SDAM as SDAM Monitor Goroutines
    participant Mongos as 3x mongos (No Stapling)
    participant FW as Private Egress Firewall
    participant CA as External CA OCSP Responder

    App->>SDAM: mongo.Connect() (3 mongos seed list)
    SDAM->>Mongos: TLS Handshake (heartbeat + RTT conns)
    Mongos-->>SDAM: Server Certificate (AIA OCSP URL, no stapled response)
    SDAM->>FW: HTTP GET OCSP status (5 s OCSP timeout)
    Note over FW,CA: Egress packets silently dropped (no TCP RST)
    FW--xSDAM: Timeout after 5 s → Soft-Fail (connection allowed, NOT cached)

    App->>Mongos: Initial Ping() → open application pool TLS conn
    Mongos-->>App: Server Certificate (still no stapled response)
    App->>FW: HTTP GET OCSP status (second 5 s OCSP timeout)
    FW--xApp: Timeout after 5 s → Soft-Fail (Ping succeeds)
    Note over App,Mongos: Total bootstrap latency ≈ 5 s + 5 s = ~10 s
```

Three details explain the exact **~10-second** signature:

- **Silent drops instead of `TCP RST`:** If the firewall had rejected outbound port 80/443 with a TCP `RST`, the HTTP OCSP check would have failed in milliseconds. Because private Kubernetes egress policies silently **dropped** packets, every OCSP request waited out the full **5-second HTTP timeout** defined in MongoDB's OCSP driver specification.
- **Soft-fail keeps the connection alive (hiding the root cause):** Per the MongoDB OCSP specification, drivers default to a **soft-fail** policy—if an OCSP responder is unreachable or times out, the driver allows the TLS handshake to proceed (hard-failing only on an explicit `Revoked` status or an unsatisfied `Must-Staple` extension). Because `Connect()` and `Ping()` eventually *succeeded*, there was no hard error pointing to OCSP.
- **Unverified timeouts are not cached:** A valid OCSP response is cached by the driver's in-memory `ocspCache` until its `nextUpdate` timestamp, so subsequent TLS handshakes (like the remaining sockets in the 9-connection bootstrap) reuse it immediately. A **timed-out** check produces no verifiable response to cache—so the SDAM discovery handshake blocked for **5 s**, and once server selection completed, the initial application-pool `Ping` handshake ran a **second 5 s** OCSP check before soft-failing (`5 s + 5 s ≈ 10 s`).

## Evaluating the fixes

Once OCSP verification was confirmed, three remediation options were on the table:

| Option | How It Works | Latency Impact | Security & Operational Trade-Off |
| --- | --- | --- | --- |
| **1. Disable client OCSP endpoint checks** (`tlsDisableOCSPEndpointCheck=true`) | Clients stop querying external OCSP URLs (still validate stapled responses if present) | Sub-second | Requires updating every tenant's connection string/driver options; silently drops revocation checking if stapling is absent |
| **2. Open Kubernetes egress to CA OCSP responders** | Allow outbound HTTP/HTTPS from every tenant pod subnet to external CA endpoints | Sub-second (when CA is fast) | Expands private-network egress surface; couples database connection availability to external CA uptime and latency |
| **3. Server-side OCSP stapling on `mongod` / `mongos` ★** | Database servers periodically fetch & cache CA-signed OCSP responses and staple them into the TLS handshake (`CertificateStatus`, RFC 6066) | **Sub-second (~10 s → <1 s)** | **Zero client changes**, zero tenant egress exceptions, and strict cryptographic revocation checks preserved locally |

We chose **Option 3: server-side OCSP stapling** across the managed MongoDB platform (which we designed and built end-to-end—see [Designing a Managed MongoDB Platform on Kubernetes and Cloud VMs](/posts/designing-a-managed-mongodb-platform-on-kubernetes/)).

### How server-side OCSP stapling resolves the handshake

Under RFC 6066 (`status_request` TLS extension), the Go driver advertises OCSP stapling support in its `ClientHello`. With OCSP stapling active on `mongos` / `mongod` (`ocspEnabled: true`, with the server refreshing its stapled response from the CA via controlled infrastructure egress or internal proxy):

1. `mongos` attaches the freshly signed, time-bounded CA OCSP response directly inside the TLS `CertificateStatus` message.
2. The MongoDB Go driver verifies the CA signature on the stapled response **locally in CPU**—never opening an outbound HTTP connection.
3. All 9 initial TLS handshakes complete immediately, dropping average Kubernetes bootstrap latency from **~10 s to sub-second**.

## Quick diagnostic playbook for TLS/OCSP stalls

If you ever see mysterious 5-second or 10-second connection latencies in private clouds or air-gapped Kubernetes clusters, run these three checks before touching database tuning:

```bash
# 1. Check whether the server is actually stapling an OCSP response.
openssl s_client -connect mongos-host:27017 -status -servername mongos-host </dev/null 2>&1 \
  | grep -A 10 "OCSP response"

# 2. Extract the AIA OCSP responder URI embedded in the server certificate.
openssl s_client -connect mongos-host:27017 </dev/null 2>/dev/null \
  | openssl x509 -noout -ocsp_uri

# 3. Test whether pods can reach that responder URI (look for a hang vs. immediate RST).
kubectl exec -it <pod> -- curl -v --max-time 6 <ocsp-uri>
```

If step 1 prints `OCSP response: no response sent` and step 3 hangs until `--max-time`, you have found a silent-drop OCSP stall.

## Takeaways

- **Round-number latencies (5 s, 10 s, 30 s) are almost always sequential timeouts.** When local runs are fast and private-cluster runs stall by exact multiples of 5 seconds, check outbound certificate revocation (OCSP/CRL) and DNS egress immediately.
- **Soft-fail hides performance bugs.** OCSP soft-fail kept staging "working" while silently adding 10 seconds to every cold start and risking SDAM server-selection timeouts under tighter client contexts.
- **Solve TLS revocation at the server boundary.** Server-side OCSP stapling eliminates per-client egress dependencies, keeps every tenant driver configuration untouched, and preserves cryptographic revocation guarantees.
