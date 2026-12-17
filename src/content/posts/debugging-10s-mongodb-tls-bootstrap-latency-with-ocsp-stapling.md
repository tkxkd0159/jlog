---
title: "Debugging 10-Second MongoDB TLS Bootstrap Latency in Private Kubernetes"
description: "How blocked outbound OCSP responder egress in private Kubernetes triggered two sequential 5-second soft-fail timeouts in the MongoDB Go driver—and how server-side OCSP stapling cut bootstrap latency from ~10 s to sub-second."
pubDatetime: 2026-12-14T00:00:00Z
updatedDatetime: 2026-12-17T00:00:00Z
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

A fresh Go client took about ten seconds to reach a staging MongoDB cluster from a private Kubernetes pod. Queries on an established connection took milliseconds. That difference pointed us toward work paid once per socket. The round number suggested a timeout, but it took a handshake trace and a change to server behavior to identify which one.

## The symptom: 700 ms locally vs. ~10 s in Kubernetes

Clients running inside private Kubernetes pods connected to a managed MongoDB staging sharded cluster fronted by **3 `mongos` routers**. Every fresh client bootstrap (connect + initial `Ping`) showed a stark split:

| Client Environment | Average Bootstrap Latency | Outbound Internet Egress |
| --- | ---: | --- |
| Developer workstation | **~700 ms** | Allowed |
| Private Kubernetes pod | **~10,000 ms** | Blocked (silent packet drop) |

Once connected, steady-state queries over pooled sockets completed in milliseconds. The stall happened strictly during **initial TLS connection establishment**.

## Tracing the 10-second stall: SDAM + OCSP soft-fail

The trace showed a wait during discovery and another when the first application connection opened. The critical path explains the duration. Counting sockets alone cannot.

### 1. Discovery precedes application checkout

The client starts background server discovery and monitoring (SDAM). In streaming monitoring mode, a server can have a heartbeat socket and a separate round-trip-time monitoring socket. Monitoring different routers can overlap.

The [Go driver’s application pools](https://www.mongodb.com/docs/drivers/go/current/connect/connection-options/connection-pools/) open connections on demand by default. A first `Ping` selects a server and needs a connection from **that server’s pool**. Three routers do not imply three application sockets. The total depends on monitoring mode, pool minimums and concurrent operations. Even with parallel monitoring, the first application handshake can sit behind discovery.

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
    SDAM->>Mongos: Monitoring TLS handshakes can overlap
    Mongos-->>SDAM: Server Certificate (AIA OCSP URL, no stapled response)
    SDAM->>FW: HTTP POST OCSP request
    Note over FW,CA: Egress packets silently dropped (no TCP RST)
    FW--xSDAM: Timeout after 5 s → Soft-Fail (connection allowed, NOT cached)

    App->>Mongos: After selection, open socket for Ping
    Mongos-->>App: Server Certificate (still no stapled response)
    App->>FW: HTTP POST OCSP request
    FW--xApp: Timeout after 5 s → Soft-Fail (Ping succeeds)
    Note over App,Mongos: Total bootstrap latency ≈ 5 s + 5 s = ~10 s
```

Three details explain why two waits were possible.

- **Deadline.** [MongoDB Go driver v2.3.0](https://raw.githubusercontent.com/mongodb/mongo-go-driver/v2.3.0/x/mongo/driver/ocsp/ocsp.go) illustrates the behavior shown above. It sends an HTTP POST and limits responder work to five seconds or the earlier parent deadline. This is a source reference for the mechanism. The staging observation does not pin a driver patch release. A prompt network rejection would typically finish much sooner than a silent drop.
- **Failure policy.** In the [OCSP driver specification](https://specifications.readthedocs.io/en/latest/ocsp-support/ocsp-support/), failure to reach a responder can leave status unknown and allow the connection to proceed. The Go implementation rejects a revoked certificate, a malformed or invalid staple, and a missing staple when the certificate requires one.
- **Cache.** A timed-out lookup provides no response to reuse. With no valid staple or cached response, discovery can spend five seconds waiting and the selected application socket can spend another five. A successful bootstrap therefore does not rule out a revocation-check delay.

## Evaluating the fixes

Once OCSP verification was confirmed, three remediation options were on the table:

| Option | How It Works | Latency Impact | Security & Operational Trade-Off |
| --- | --- | --- | --- |
| **1. Disable client OCSP endpoint checks** (`tlsDisableOCSPEndpointCheck=true`) | Clients still validate stapled responses | Removes the wait for the external responder | Each tenant must update client settings. Without a staple, the client loses this source of revocation status. |
| **2. Allow egress to CA responders** | Permit tenant pods to reach the required endpoints | Depends on CA and network latency | Adds an external dependency to cold connections |
| **3. Staple responses on the servers** | Servers fetch signed status responses and include them in TLS | Sub-second in our staging pod | No tenant configuration change. Servers need reliable refresh and expiry monitoring. |

We chose **server-side OCSP stapling** for the [managed MongoDB platform](/posts/designing-a-managed-mongodb-platform-on-kubernetes/). We could manage responder access centrally and keep tenant pods isolated.

### How server-side OCSP stapling resolves the handshake

With the client’s `status_request` extension and server-side stapling enabled, the server fetches a signed status response over a permitted network path. [TLS 1.2](https://www.rfc-editor.org/rfc/rfc6066#section-8) carries it in `CertificateStatus`. [TLS 1.3](https://www.rfc-editor.org/rfc/rfc8446.txt) carries it in an extension on the certificate entry.

The driver validates the staple locally. With a usable staple, it can skip the responder round trip. If the server stops stapling, the original delay can return after cache expiry, or a Must-Staple certificate can fail the handshake.

After we enabled stapling, the same staging pod’s average cold bootstrap dropped from **about ten seconds to under one second**. The workstation comparison was a clue. The same-environment change provided stronger evidence.

## Quick diagnostic playbook for TLS/OCSP stalls

For a slow cold start, check the certificate and compare network behavior with the driver’s timeline.

```bash
# 1. Check whether the server is actually stapling an OCSP response.
openssl s_client -connect mongos-host:27017 -status -servername mongos-host </dev/null 2>&1 \
  | grep -A 10 "OCSP response"

# 2. Extract the AIA OCSP responder URI embedded in the server certificate.
openssl s_client -connect mongos-host:27017 </dev/null 2>/dev/null \
  | openssl x509 -noout -ocsp_uri

# 3. Test whether pods can reach that responder URI (look for a hang vs. immediate RST).
kubectl exec "$POD" -- curl -v --max-time 6 "$OCSP_URI"
```

Set `POD` to the client pod name and `OCSP_URI` to the URI from step 2. The generic GET tests reachability. Even an HTTP error can show that a server replied. To confirm the cause, trace the driver's OCSP POST during discovery and the first application checkout. Separate DNS, TCP and proxy delays, then compare fresh clients and pooled requests before and after the server change.

## Takeaways

- Time discovery and the first application checkout separately. Overlapping monitors can obscure the two serial waits.
- Monitor the availability and remaining validity of server staples. A soft failure can surface first as latency.
- Scope the result to the tested environment. Parent deadlines, cached responses and driver versions can change the outcome.
