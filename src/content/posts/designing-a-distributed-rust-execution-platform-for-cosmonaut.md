---
title: "Designing a Distributed Rust Execution Platform for Cosmonaut"
description: "How Cosmonaut grades Rust submissions on Kubernetes, recovers work after RabbitMQ redelivery and commits each passing checkpoint once in PostgreSQL."
pubDatetime: 2026-12-17T00:00:00Z
type: system-design
tags:
  - distributed-systems
  - rust
  - cosmwasm
  - postgresql
  - rabbitmq
  - kubernetes
featured: false
draft: false
---

Suppose RabbitMQ reports zero ready messages and zero unacknowledged deliveries. A learner still sees **Testing revision 8**. The worker responsible for that submission has lost its node. Who will pick up the job?

This is the failure case I used to reason about the grader for [Cosmonaut](/projects/cosmonaut/), my interactive course on writing CosmWasm smart contracts in Rust. A worker loses its broker connection. Another consumer acknowledges the redelivery because the original worker still holds a valid database lease. Then the original worker dies.

In my v2 design, **the unfinished job is still in PostgreSQL**. A recovery controller can find it even when the broker has nothing left to deliver.

I'll follow one submission through that failure, including the point at which it's safe to unlock the next lesson. The timings below are worked examples and proposed staging settings. The SQL illustrates the protocol for the private project.

## What a passing build promises

In the first graded exercise, a learner mints a spaceship called ESFERA. The runner instantiates the contract in [CosmWasm MultiTest](https://docs.rs/cw-multi-test/latest/cw_multi_test/), sends NFT operations and queries ownership and metadata. The remaining exercises add fungible supplies, coordinate the contracts and run a flight scenario. All four share one submission protocol.

![An example mint event reports token ID 2 instead of 1, while the state query passes.](../../assets/projects/cosmonaut/incorrect.jpg)

*Example feedback from the course interface, using fixture data. The execution check catches a wrong event attribute even though the query returns the expected value.*

A grade answers a question about one set of files against one version of the exercise. The editor may already contain a different answer. The learner may even be reviewing a chapter they passed last week.

I separated three guarantees.

- **Acceptance.** After the API returns `202 Accepted`, the same account can recover the job from another device. A lost response can be resolved by repeating the same request.
- **Execution.** Infrastructure failures can cause another attempt. Every attempt uses the same source bytes, runner image and expected answers. A job can reach at most one terminal outcome.
- **Course credit.** A passing job for the next required checkpoint records the grade and advances the learner in one transaction. Another pass on a completed checkpoint earns a fresh grade and leaves progress alone.

A ten-minute deadline bounds the work the system will authorize. If recovery takes too long, the learner gets an explicit failure once the database is available again. A deadline can't promise that a disconnected browser will see a result within ten minutes.

## Where the work lives

A synchronous endpoint could run Cargo and return the grade directly. That would tie up a request through scheduling and compilation. If the connection drops after the grade commits, the client still needs a durable way to find the result. I gave that result a job ID at submission time.

```mermaid
flowchart TD
    Editor["React and Monaco"] <-->|"Submit, poll, cancel"| API["Express API"]
    API --> Redis[("Redis sessions and rate limits")]
    API --> DB[("PostgreSQL<br/>Jobs, snapshots and progress")]
    DB -->|"Due outbox rows"| Pub["Publisher"]
    Pub --> Q["RabbitMQ quorum queue"]
    Q -->|"Job reference"| Worker["Worker"]
    Worker -->|"Claim, renew, finish"| DB
    Worker --> Launch["Restricted launcher"]
    Launch --> Run["One Kubernetes Job per attempt"]
    Recovery["Recovery controller"] -->|"Expire or reschedule"| DB
    Recovery -->|"Inspect or stop"| Launch
```

The browser reads job state through any API replica. Redis holds expiring web sessions. Signing out stops polling while accepted work continues. The API reserves capacity for course reads and sign-in, and runs formatting in a separate pool. A slow compile shouldn't make the next page of lesson text wait for a worker.

### Would a PostgreSQL queue be enough?

Yes. The strongest alternative keeps the same snapshots, leases and finalization transaction. A free worker can select one eligible row inside a short transaction, mark it running, record the attempt and commit before launching anything.

```sql
SELECT id, generation
FROM build_jobs
WHERE (state = 'queued'
       OR (state = 'retry_wait' AND next_run_at <= statement_timestamp()))
  AND deadline_at > statement_timestamp()
  AND attempt < 3
ORDER BY created_at, id
LIMIT 1
FOR UPDATE SKIP LOCKED;
```

[PostgreSQL explicitly describes this use of `SKIP LOCKED`](https://www.postgresql.org/docs/current/sql-select.html#SQL-FOR-UPDATE-SHARE). A second worker skips a row another worker is claiming. That also means a busy row can be overtaken. The claim still needs a fresh deadline check after acquiring the lock. Holding the transaction open for the duration of a build would waste a connection and delay cancellation.

| Design | What wakes a free worker | Operational cost |
| --- | --- | --- |
| PostgreSQL queue | Poll the eligible rows, optionally using [`NOTIFY`](https://www.postgresql.org/docs/current/sql-notify.html) to wake listeners sooner | Tune the polling interval, index and connection budget alongside course queries |
| PostgreSQL plus RabbitMQ | The broker pushes a reference to a consumer with available credit | Operate the publisher, replicated queue, delivery acknowledgments and repair path |

I chose RabbitMQ for v2 because a shared consumer pool suits independent Rust builds. A worker can ask for one delivery at a time and KEDA can scale the pool from broker metrics. Idle workers spend their time waiting on a channel. Active workers still need PostgreSQL to claim, renew and finish jobs.

At the proposed ceiling of 24 workers, scale alone is a weak argument for adding a broker. To justify it, the value of push delivery and the scaling signal has to exceed the operational cost of the extra handoff.

## Accepting a revision when the reply might get lost

A learner opens lesson 1, chapter 6 at workspace revision 7. They edit `state.rs` and click **Run checks**. The browser sends `POST /v2/builds` with all four editable files, the base revision, the template version and a new `Idempotency-Key`. It keeps that exact request until it knows whether the API accepted it.

```mermaid
sequenceDiagram
    participant B as Browser
    participant A as API
    participant D as PostgreSQL
    B->>A: Submit base 7 with key K
    A->>D: Lock account and check K
    A->>D: Save revision 8, job J and outbox event
    D-->>A: Commit
    A--xB: Response lost
    Note over B: Learner keeps editing
    B->>A: Replay original bytes with K
    A->>D: Look up K and compare request hash
    D-->>A: Existing job J for revision 8
    A-->>B: Return J and its current state
```

**The order of the checks matters.** After the first commit, base revision 7 is stale, the account already has an active job and the last admission slot might be gone. Testing any of those conditions first could make a successful submission look like a rejection.

The API authenticates the learner, validates the input and checks the key before applying mutable admission rules. It hashes the exact decoded file bytes, including whitespace, using sorted filenames and length-prefixed fields. The request hash also covers the exercise, template and base revision. Reusing K for newer edits returns `409 KEY_REUSED`.

On a miss, the API locks the account row and **rechecks K**. That covers two API replicas racing on the first submission. For a fresh request, it locks the workspace, verifies the pinned exercise and prerequisites, and reserves capacity with a conditional counter update. It commits revision 8, an immutable snapshot, queued job J, the initial transition event and a due outbox row together.

Two database constraints cover different races.

```sql
CREATE UNIQUE INDEX build_request_once
  ON build_jobs (owner_id, idempotency_key);

CREATE UNIQUE INDEX build_one_active_per_owner
  ON build_jobs (owner_id)
  WHERE state IN ('queued', 'running', 'retry_wait', 'cancel_requested');
```

The first index resolves a duplicate click. The [partial unique index](https://www.postgresql.org/docs/current/indexes-partial.html) covers two independent tabs using different keys, even across exercises. A cancelling run still consumes capacity. If an insert hits a uniqueness conflict, the API rolls back and looks up the learner's key again to distinguish a replay from an unrelated active job.

The browser polls `GET /v2/builds/:id` after two seconds, backing off to five seconds with jitter. It pauses when hidden, resumes on focus and ignores responses for a superseded job. On a different device, the same learner can find J in their recent builds. The API derives ownership from the signed-in account and returns `404` for another learner's job.

If a newer draft exists, the result still says **Revision 8**. A pass triggers a fresh progress read because an old job records where the learner was when that job committed.

The proposed retention windows are seven days for completed snapshots and diagnostics and 30 days for job summaries and idempotency keys. The replay guarantee has that finite scope. The enrollment keeps the earned checkpoint after the detailed history expires.

## Getting from a committed job to a running attempt

There are three counters worth keeping separate. **Generation** identifies the current dispatch. **Attempt** counts successful worker claims. **Delivery count** belongs to RabbitMQ. A publisher can send the same event twice and a broker can redeliver it several times while J is still on its first attempt. A lost dispatch can also be replaced before any worker claims it.

### A confirmed message can still be unrouted

Publishing before committing J could wake a worker for a job that rolls back. Publishing after committing J leaves a crash window before the send. The outbox closes that window by storing the intent to publish alongside J.

A publisher selects due rows with `FOR UPDATE SKIP LOCKED`, assigns a short lease and commits before contacting RabbitMQ. The event carries a schema version, event ID, job ID, generation and timestamp. Source files and learner identity stay in PostgreSQL. The publisher routes a persistent message through a direct exchange to a three-member [quorum queue](https://www.rabbitmq.com/docs/quorum-queues).

```mermaid
sequenceDiagram
    participant D as PostgreSQL
    participant P as Publisher
    participant Q as RabbitMQ
    D-->>P: Lease event E for J, generation 1
    P->>Q: Mandatory publish E
    alt No queue bound
        Q-->>P: Return E as unroutable
        Q-->>P: Positive publisher confirm
        P->>D: Leave E pending and back off
    else Message routed
        Q-->>P: Positive publisher confirm
        Note over P: A crash here can duplicate E
        P->>D: Mark E sent if lease still held
    end
```

RabbitMQ [sends the return before the confirm](https://www.rabbitmq.com/docs/confirms#publisher-confirms) for an unroutable mandatory publication. The publisher correlates both callbacks to the event. It marks a row sent only on a positive confirm with no return. An uncertain send reuses the same event ID.

A worker may receive E **before** the publisher records that confirmation. The acceptance commit already made J eligible. Updating `sent_at` changes only the outbox row. A late publisher must never move a running job back to `queued`.

### What a worker is allowed to claim

Each worker has one manual-ack consumer with prefetch 1. After validating the envelope, it locks J and checks the generation, state, retry time, attempt budget and overall deadline. An eligible claim increments the attempt, records a unique run ID and sets a 45-second lease with a fresh token. The worker commits before asking for a runner.

```mermaid
flowchart TD
    Q["queued"] -->|"Claim"| R["running"]
    R -->|"Retry"| W["retry_wait"]
    W -->|"Claim when due"| R
    R -->|"Finish"| G["passed, failed<br/>or timed_out"]
    R -->|"Cancel"| C["cancel_requested"]
    C -->|"Run stopped"| X["cancelled"]
```

*A queued or waiting job can go directly to `cancelled`. Jobs in `queued`, `running` or `retry_wait` can also end as `expired` at the overall deadline or `system_error` on an unrecoverable service failure.*

The worker renews every ten seconds while the lease is live, independently of broker heartbeats. A generation rejects obsolete dispatches. The lease token identifies the worker entitled to finish the current attempt. Both checks matter when an old process resumes after a long pause.

| What the consumer finds | Action |
| --- | --- |
| Terminal job, obsolete generation or another live lease | Acknowledge the delivery without launching a runner |
| Current retry delivered early | Persist the future publication time before acknowledging |
| Unavailable database | Stop claiming and reconnect with backoff. The status of J is unknown |
| Invalid message schema | Reject without requeue and send to quarantine for investigation |

For a claimed job, the worker [acknowledges on the receiving channel](https://www.rabbitmq.com/docs/confirms#basics) only after committing a result or a retry. A broken channel can cause redelivery at either point.

## Recovering work after the queue empties

Return to revision 8. Suppose worker A claims J at 12:00:04 and renews its lease at 12:00:14. It loses its RabbitMQ connection a moment later. The database lease still has most of its 45 seconds left.

```mermaid
sequenceDiagram
    participant Q as RabbitMQ
    participant A as Worker A
    participant B as Worker B
    participant D as PostgreSQL
    Q->>A: Deliver J, generation 1
    A->>D: Claim attempt 1
    A->>D: Renew through 12:00:59
    Note over Q,A: A loses its broker connection
    Q->>B: Redeliver J
    B->>D: Check current ownership
    D-->>B: A still holds a live lease
    B->>Q: Acknowledge redelivery
    Note over A: A loses its node
    Note over Q,D: Queue empty, J still running
```

At 12:00:59 the lease expires. There's no message left to wake B. Requeueing on every duplicate while A is healthy would turn a slow build into a stream of useless deliveries.

Instead, a controller scans for expired leases every ten seconds. It identifies the abandoned attempt, invalidates A's right to write and checks the recorded run with the launcher. After confirming termination, it rechecks the job under lock. If retry is still appropriate, it records the lost attempt, moves J to `retry_wait` and inserts the generation 2 outbox row in one transaction. The controller releases database locks during launcher calls.

```mermaid
sequenceDiagram
    participant C as Controller
    participant D as PostgreSQL
    participant B as Worker B
    participant Q as RabbitMQ
    C->>D: Fence expired attempt 1
    Note over C: Verify old run stopped
    C->>D: Schedule retry and outbox event 2
    Note over D,Q: Publisher sends event 2 when due
    Q->>B: Deliver generation 2
    B->>D: Claim attempt 2 with fresh token
    B->>D: Commit pass and lesson progress
    Note over B,Q: Connection lost before acknowledgment
    Q->>B: Redeliver on a new channel
    B->>D: Read terminal job
    B->>Q: Acknowledge without rerunning
```

The two disconnects look identical to the broker. PostgreSQL distinguishes them. After the first, an expired lease eventually authorizes recovery. After the second, a committed grade makes another execution unnecessary.

A separate repair handles a confirmed publication that never led to a claim. After 120 seconds the controller checks broker health and backlog. It replaces a dispatch under lock only if the queue has drained and the job remains unclaimed across two scans. A real backlog needs capacity. Republishing every old job into that backlog would make the wait worse.

## Running submitted Rust in a disposable environment

Each worker supervises one attempt. Only the launcher can create resources in the execution namespace. This keeps the worker's database and broker access out of the process that compiles and runs learner code.

**Resolve uncertain launches by name.** The claim stores a run ID derived from J and the attempt number. The launcher accepts a short-lived authorization for that run, release and snapshot digest. If `PUT /runs/:runId` times out, a lookup or an identical retry finds the same run. A conflicting digest returns `409`. An attempt can have more than one Pod UID. [Kubernetes documents that even a single-completion Job can start the program twice](https://kubernetes.io/docs/concepts/workloads/controllers/job/). I track Pod identity separately from the logical run.

**Control the inputs.** The release pins the toolchain, Cargo lockfile, vendored dependencies, starter files, scenario, expected answers and image digest. The API accepts only the editable filenames for that exercise, up to 128 KiB per file and 256 KiB total. The launcher stages an immutable, read-only input bundle. A fixed entry point copies the course skeleton into a fresh workspace, overlays the verified files and invokes [`cargo run --frozen`](https://doc.rust-lang.org/cargo/commands/cargo-run.html). Cargo uses the lockfile and offline dependencies.

**Bound the run.** The design calls for a [sandboxed runtime](https://kubernetes.io/docs/concepts/security/pod-security-standards/#what-about-sandboxed-pods), a non-root process, a read-only image, isolated scratch space, no service account token and default-deny networking. The proposed runner budget is 2 vCPUs, 2 GiB of memory and 4 GiB of temporary storage. A supervisor limits command time to 120 seconds. A 180-second Job deadline also bounds startup and execution, subject to the remaining overall budget. The launcher collects bounded output and removes the run and its inputs after durable settlement.

**Validate the answer.** A pass requires a successful exit and exactly one `execute` and one `query` report for the pinned exercise. The runner compares ordered event attributes and typed query responses, including missing or extra elements. The worker rejects duplicate, truncated or malformed reports. It can preserve a compiler diagnostic even when neither check ran.

The distinction between infrastructure isolation and grading integrity matters here. The learner's contract and the MultiTest harness share a program. A well-formed report is useful educational feedback. For a high-stakes credential I would evaluate the result independently of that program.

## Committing a grade and course credit together

Imagine returning `passed` as soon as the runner exits successfully and updating the enrollment in a second transaction. If that second write fails, the page offers **Continue** and the API refuses to open lesson 2. Reversing the writes risks unlocking a lesson without a recorded grade.

I use a single [PostgreSQL transaction](https://www.postgresql.org/docs/current/tutorial-transactions.html) on one connection. Paths that touch multiple records acquire them in a consistent order, skipping resources they don't need.

```text
account → workspace → job → enrollment → completion → badge → capacity → outbox
```

Claiming an attempt only needs the job lock. A recovery operation that later needs the account starts a fresh transaction in the full order and rechecks ownership. No transaction waits for RabbitMQ or the launcher.

For a pass, the worker verifies the learner, release and activity, then locks the enrollment. Three cases matter.

1. **Next required practice.** Insert the completion keyed by learner and activity, referencing J. Award the badge once per learner, release and lesson. Advance to the successor in the pinned catalog. The fourth practice clears the cursor and opens the epilogue.
2. **Already completed.** Record the new grade with `advanced: false`. Preserve the existing cursor and badge, even if the learner has since finished the course.
3. **Inconsistent prerequisites.** Roll back and reconcile the enrollment. Publishing a pass would conceal the inconsistency.

The following guarded write comes after acquiring the relevant row locks. The worker has prepared the grade and the corresponding progress result inside the transaction.

```sql
UPDATE build_jobs
SET state = 'passed',
    result = $4,
    progress = $5,
    finished_at = clock_timestamp(),
    lease_token = NULL,
    lease_until = NULL
WHERE id = $1
  AND generation = $2
  AND lease_token = $3
  AND state = 'running'
  AND lease_until > clock_timestamp()
  AND deadline_at > clock_timestamp()
RETURNING id;
```

**Zero rows means roll back everything**, including any provisional completion or badge. I use [`clock_timestamp()`](https://www.postgresql.org/docs/current/functions-datetime.html#FUNCTIONS-DATETIME-CURRENT) because PostgreSQL's `now()` stays fixed at transaction start. A transaction can begin with a valid lease and spend the rest of it waiting for a lock. The eligibility check belongs at the guarded write.

A winning transaction also records the attempt outcome, appends a transition event and releases one admission slot. Only after commit does the worker acknowledge the delivery. If the commit reply is lost, the worker locks J again and reads its state. A terminal row settles the question. If J is still running under the same live token, the worker can retry finalization with the output it already has.

### Cancellation and timeout races

Cancellation and finalization serialize on the job row. If a pass commits first, cancellation returns that outcome. If cancellation wins against a running job, `cancel_requested` immediately disqualifies the guarded write. The worker or controller must confirm the exact run has stopped before marking it `cancelled` and releasing capacity. A cancellation that races launcher creation also requires checking for a late Pod. A queued job can cancel immediately.

| Outcome | Decision |
| --- | --- |
| Bad Rust, incorrect contract behavior or a confirmed submission memory limit | Record `failed` with the relevant feedback. Retrying the same code won't help |
| Command exceeds its execution allowance | Record `timed_out` |
| Node eviction or temporary launcher failure | Stop the old run, then schedule a new generation with backoff |
| Broken exercise or exhausted retry budget | Record `system_error` and investigate the release or infrastructure |
| Overall deadline passes before a result can win | Mark eligible unfinished jobs `expired` and clean up any remaining run |

I budget at most three claimed attempts, with nominal waits of five and twenty seconds plus jitter. A retry that would start beyond the deadline exhausts the budget early. An attempt lost to an eviction and one that exceeds its own memory limit can both leave a dead Pod. The termination reason determines whether the learner should edit anything.

## Sizing the pool for a classroom

The most dangerous load assumption is that students submit independently. A class can spend twenty minutes reading and then click **Run checks** together.

For steady load, let $\lambda$ be submissions per second, $a$ the mean attempts per submission, $S$ the mean seconds a worker spends on an attempt and $U$ the target utilization. Count scheduling, startup and finalization in $S$. A first estimate of required workers is

$$
N = \left\lceil \frac{\lambda a S}{U} \right\rceil .
$$

At 24 submissions per minute, one attempt each and 70% target utilization, 30 seconds per attempt calls for 18 workers. At 60 seconds it calls for 35. With 24 workers at 60 seconds, the mean arrival rate already equals the theoretical service rate. Any retry or lost capacity puts the pool behind.

### A burst the average conceals

Suppose 100 learners submit simultaneously to 24 idle, warm workers. Every attempt occupies a worker for exactly 30 seconds. Assume immediate dispatch and no retries. For position $i$ in the burst, the earliest start is $30 \lfloor (i-1)/24 \rfloor$ seconds after acceptance.

| Submissions | Start | Finish |
| --- | ---: | ---: |
| 1–24 | 0 s | 30 s |
| 25–48 | 30 s | 60 s |
| 49–72 | 60 s | 90 s |
| 73–96 | 90 s | 120 s |
| 97–100 | 120 s | 150 s |

```bar-chart 150 s
Modeled elapsed time after a simultaneous burst with 24 warm workers
```

The 95th build finishes at **120 seconds**. The browser still has to observe that result. Even this idealized burst misses a strict p95 feedback target below 120 seconds. To apply that target to this burst, each worker could finish only three builds before the cutoff. That implies at least $\lceil 95/3 \rceil = 32$ warm workers under these assumptions.

The proposed target applies to the agreed workload mix. I'd test the synchronized burst separately and decide whether to prewarm more capacity for classes or set a different expectation for burst traffic. A larger queue alone buys no time for the 95th learner.

### Scaling workers and limiting admissions

The proposed staging pool scales from 2 to 24 workers. At the ceiling the runner Pods alone request 48 vCPUs, 48 GiB of memory and 96 GiB of temporary storage. A replica count helps only if the node pool can schedule those Pods.

I use [KEDA's RabbitMQ scaler](https://keda.sh/docs/2.18/scalers/rabbitmq-queue/) over the management HTTP API with `QueueLength`, a target of one and `excludeUnacknowledged: "false"`. With prefetch 1, a queue showing zero ready and 24 unacknowledged messages can mean all 24 workers are busy. Conversely, an outage between the outbox and RabbitMQ can leave both counters at zero. I monitor the oldest due outbox row separately.

The API allows one active job per learner and reserves at most 100 across the pool, including unpublished, retrying and cancelling jobs. A [RabbitMQ queue length limit](https://www.rabbitmq.com/docs/maxlength) excludes deliveries held by consumers and cannot account for unpublished work. PostgreSQL enforces the admission cap. Once all 100 slots are taken, the API returns `503` with `Retry-After` and leaves the draft intact. Replaying an already accepted request consumes no extra slot.

Backlog age can close admission sooner. In the staging policy, the API pauses new builds when a due publication is more than 30 seconds late, the fleet has no healthy consumers for 30 seconds or the oldest waiting job exceeds 180 seconds. Existing work can drain while status reads and cancellations continue. I reopen gradually after consumers recover and the waiting and publication delays fall below their recovery thresholds.

For scale-down, I budget a five-minute [stabilization window](https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale/#stabilization-window) and remove at most two workers a minute. On termination the worker cancels its broker subscription, keeps the channel and lease alive for the current attempt and either finishes or persists a retry before leaving. Removing a Pod from HTTP service endpoints alone would leave the [RabbitMQ consumer](https://www.rabbitmq.com/docs/consumers#unsubscribing) subscribed.

## What I would verify before launch

I would run a known pass, a wrong answer, a compiler error and a contract error for each of the four exercises. Then I'd interrupt the system at the handoffs. For each test I'd inspect the database rows, the learner's page and the remaining runner resources.

| Test | Evidence required |
| --- | --- |
| Send two identical requests and drop the first reply | One job, one snapshot, one reserved slot. A newer draft survives the replay |
| Stop the publisher after confirmation but before `sent_at` | Duplicate delivery is safe. A routing return leaves the event pending |
| Lose a worker after another consumer acknowledges its redelivery | The controller finds the expired lease, a replacement finishes and the stale token cannot commit |
| Abort after each write in the progress transaction | Grade, badge, cursor and admission count roll back together |
| Race cancellation against the final write | Exactly one transition wins. A cancelled build grants no credit and its resources disappear |
| Restore PostgreSQL from backup | Pause dispatch, fence old attempts, reconcile live runs and capacity, then republish only eligible jobs with fresh generations |

For load testing I'd hold 24 arrivals per minute for 30 minutes, then test the 100-learner burst on warm and cold nodes. I'd measure acceptance, time to first claim, Pod startup, command time, finalization and time until the browser actually renders the result.

My proposed steady-load targets are p95 acceptance below 500 ms, p95 wait for the first claim below 30 seconds and p95 visible feedback below 120 seconds. Course reads should stay below 300 ms at p95 and within 20% of an unloaded baseline. I would report rejected requests and expired jobs alongside latency. A service can improve its apparent latency by admitting less work.

There are two clocks for feedback. I can measure acceptance to terminal commit for every completed job. For visible feedback I'd also time the browser render in an active tab, reporting reconnects separately. Otherwise a learner who closes the laptop for lunch looks like a slow compiler.

For operations, I start with **the oldest unfinished job**. If its outbox event is overdue, check the publisher, routing and quorum. If ready messages accumulate, check consumers and scheduling capacity. If a running job has an expired lease and the queue is empty, check the recovery controller. PostgreSQL failure affects progress reads too, so the API must surface unavailability and workers must stop attempts they can no longer renew.
