---
title: "Debugging 10-Second MongoDB TLS Bootstrap Latency in Private Kubernetes"
description: "A network ACL silently dropped OCSP requests from private Kubernetes pods, causing two five-second timeouts before the first MongoDB ping."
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

A fresh Go client took about ten seconds to connect to a staging MongoDB cluster and complete its first ping from a private Kubernetes pod. Queries on an established connection took milliseconds. We traced the delay to a network access control list (ACL) that silently dropped requests to the certificate authority’s OCSP responder. The client waited twice during TLS setup.

## Why only fresh connections stalled

We compared fresh Go clients against the same staging cluster with three `mongos` routers. We measured the time from `Connect` through the first `Ping`.

| Client environment | Average time to first ping | Access to the OCSP responder |
| --- | ---: | --- |
| Developer workstation | **~700 ms** | Allowed |
| Private Kubernetes pod | **~10,000 ms** | Network ACL silently dropped requests |

## Tracing the two network timeouts

The trace showed a wait during discovery and another when the first application connection opened. The critical path explains the duration. Counting sockets alone cannot.

### 1. Discovery precedes application checkout

The client starts background server discovery and monitoring (SDAM). In streaming monitoring mode, a server can have a heartbeat socket and a separate round-trip-time monitoring socket. Monitoring different routers can overlap.

The [Go driver’s application pools](https://www.mongodb.com/docs/drivers/go/current/connect/connection-options/connection-pools/) open connections on demand by default. A first `Ping` selects a server and needs a connection from **that server’s pool**. Three routers do not imply three application sockets. The total depends on monitoring mode, pool minimums and concurrent operations. Even with parallel monitoring, the first application handshake can sit behind discovery.

### 2. How the ACL caused two five-second waits

The server certificate’s Authority Information Access (AIA) extension listed the certificate authority’s HTTP endpoint for the Online Certificate Status Protocol (OCSP). Our routers did not include a signed response in the handshake, so the Go driver tried to contact that endpoint directly. The ACL dropped the packets without returning an error. Each request waited for its own deadline.

```mermaid
sequenceDiagram
    autonumber
    participant App as Go client
    participant M as Monitor
    participant Router as mongos
    participant ACL as Egress ACL
    App->>M: Start discovery
    M->>Router: Open TLS connection
    Router-->>M: No OCSP staple
    M-xACL: OCSP request dropped
    Note over M,Router: After 5 s, discovery continues
    App->>Router: Open connection for first ping
    Router-->>App: No OCSP staple
    App-xACL: OCSP request dropped
    Note over App,Router: After another 5 s, ping succeeds
```

Three details explain why two waits were possible.

- **Deadline.** [MongoDB Go driver v2.3.0](https://raw.githubusercontent.com/mongodb/mongo-go-driver/v2.3.0/x/mongo/driver/ocsp/ocsp.go) illustrates the behavior shown above. It sends an HTTP POST and limits responder work to five seconds or the earlier parent deadline. This is a source reference for the mechanism. The staging observation does not pin a driver patch release. A prompt network rejection would typically finish much sooner than a silent drop.
- **Failure policy.** In the [OCSP driver specification](https://specifications.readthedocs.io/en/latest/ocsp-support/ocsp-support/), failure to reach a responder can leave status unknown and allow the connection to proceed. The Go implementation rejects a revoked certificate, a malformed or invalid staple, and a missing staple when the certificate requires one.
- **Cache.** A timed-out lookup provides no response to reuse. With no valid staple or cached response, discovery can spend five seconds waiting and the selected application socket can spend another five. A successful bootstrap therefore does not rule out a revocation-check delay.

## Evaluating the fixes

We considered three ways to handle certificate checks for private pods.

| Option | Who contacts the responder? | Trade-off |
| --- | --- | --- |
| Disable client endpoint checks | The client only checks stapled responses. | Each tenant must change client settings. Without a staple, the client loses this source of revocation status. |
| Allow egress to CA responders | Each tenant pod can query the responder. | Requires ACL exceptions and adds an external dependency to new connections. |
| Staple responses on the servers | The routers fetch signed status responses and include them in TLS. | Tenant configuration stays unchanged. Servers need reliable refresh and expiry monitoring. |

We chose **server-side OCSP stapling** for the [managed MongoDB platform](/posts/designing-a-managed-mongodb-platform-on-kubernetes/). We could manage responder access centrally and keep tenant pods isolated.

### How server-side OCSP stapling resolves the handshake

With the client’s `status_request` extension and server-side stapling enabled, the server fetches a signed status response over a permitted network path. [TLS 1.2](https://www.rfc-editor.org/rfc/rfc6066#section-8) carries it in `CertificateStatus`. [TLS 1.3](https://www.rfc-editor.org/rfc/rfc8446.txt) carries it in an extension on the certificate entry.

The driver validates the staple locally. With a usable staple, it can skip the responder round trip. If the server stops stapling, the original delay can return after cache expiry, or a Must-Staple certificate can fail the handshake.

We repeated the fresh-client test from the same staging pod with the ACL unchanged. The two timeout delays disappeared with a valid staple. This isolated the cause of the connection stall. Queries on established connections already ran in milliseconds.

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
