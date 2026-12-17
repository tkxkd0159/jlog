---
title: "Cosmonaut"
description: "An interactive CosmWasm course where developers write Rust smart contracts in the browser to build, supply and fly a spaceship."
type: personal
org: "Personal"
role: "PM & Full-Stack Engineer"
impact: "Developers build a spaceship across four Rust exercises and test their CosmWasm contracts on a simulated chain without spending tokens."
startDate: "2022-07"
endDate: "2022-11"
domains:
  - Developer Education
  - Smart Contracts
  - Distributed Systems
stack:
  - React
  - Monaco
  - TypeScript
  - Rust
  - CosmWasm
  - PostgreSQL
  - RabbitMQ
  - Kubernetes
outcomes:
  - "One project spanning 24 chapters and four graded exercises"
  - "Separate checks for contract events and stored state"
  - "One progress update per checkpoint, even after a retry"
tags:
  - cosmwasm
  - rust
  - blockchain
  - distributed-systems
  - kubernetes
featured: false
draft: false
---

## Overview & TL;DR

In the first exercise, you mint a spaceship called **ESFERA**. By the last, you’re writing the flight logic that helps it dodge asteroids. Along the way, you write the contracts for fuel and freight and connect them to the ship.

You can keep editing while Cosmonaut runs your Rust code against a simulated Cosmos chain. That raises a question when a green check appears. **Which version just passed?** I tied each grade to a snapshot of the submitted files so you can see exactly what the grader tested, even after closing the tab.

The [system design post](/posts/designing-a-distributed-rust-execution-platform-for-cosmonaut/) follows one submission through a lost HTTP response, a worker failure and a second delivery after the grade commits.

![Cosmonaut home screen with Start Lesson and cards for contracts, Rust and decentralized applications.](../../assets/projects/cosmonaut/home.jpg)

*These screenshots use a fictional account and example responses. In Cosmonaut v2, “Run checks” replaces “Deploy the code” because the runner simulates the chain.*

<details class="screenshots">
<summary>Course introduction and accounts · 7 screens</summary>

- ![Cosmonaut’s introduction above a preview of the first lesson.](../../assets/projects/cosmonaut/about.jpg) About the course
- ![Lesson text and an editor preview in the Learn and Create section.](../../assets/projects/cosmonaut/learn.jpg) Learn and Create
- ![Four cards explaining the teaching approach and game.](../../assets/projects/cosmonaut/special.jpg) Course features
- ![The D3LAB team introduction under Who made Cosmonaut?](../../assets/projects/cosmonaut/made.jpg) Meet the creators
- ![Sign-in panel offering GitHub and Google.](../../assets/projects/cosmonaut/login.jpg) Sign in
- ![Account menu with profile and sign-out options.](../../assets/projects/cosmonaut/account.jpg) Account navigation
- ![Page not found screen with a way back to the home page.](../../assets/projects/cosmonaut/missing.jpg) Unknown route

</details>

## Problem Statement & Constraints

A contract can compile and still mint the wrong token. Even a successful state change can produce the wrong event for an application listening to the chain. Learners need to see what the contract emitted and what a subsequent query returned. Requiring a testnet transaction for every edit would also make practice depend on a wallet, tokens and a working network.

Compilation takes long enough for a learner to switch tabs, edit another file or lose a connection. A worker can also disappear after running the code. I wanted the learner to recover the grade for the submitted files, keep newer edits and get credit once even if the platform had to run the exercise again.

## Role & Ownership

I designed the progression rules, browser workspace and asynchronous grader for Cosmonaut v2. I pinned each enrollment to a course release so that a change to the starter code or expected answers would leave an existing learner’s exercises consistent.

## Architecture & Key Decisions

The API can return a job ID as soon as PostgreSQL commits the files and the request to run them. A publisher reads that request from an outbox table and sends a small reference to RabbitMQ. A worker claims the job in PostgreSQL and asks a launcher to start a disposable Kubernetes Job. The learner’s code runs without access to the worker’s credentials.

```mermaid
flowchart TD
    UI["React and Monaco"] <-->|"Submit or read status"| API["Express API"]
    API --- Redis[("Redis sessions")]
    API -->|"Save revision and job"| DB[("PostgreSQL")]
    DB -->|"Outbox"| Pub["Publisher"]
    Pub -->|"Job ID and generation"| Queue["RabbitMQ"]
    Queue --> Worker["Build worker"]
    Worker -->|"Claim and commit result"| DB
    Worker <-->|"Run one attempt"| Launcher["Job launcher"]
    Launcher --> Runner["Kubernetes Job with cw-multi-test"]
    Recovery["Recovery controller"] -->|"Reschedule abandoned jobs"| DB
    Recovery -->|"Stop stale runs"| Launcher
```

**An empty queue can hide unfinished work.** If a worker loses its broker connection, a second worker may receive the message while the first still holds a valid lease. It acknowledges the duplicate. If the first worker then dies, the recovery controller finds the expired lease in PostgreSQL, checks that the old run has stopped and schedules a fresh attempt. Only the new lease holder can commit the grade and advance the lesson.

| Decision | Benefit | Cost |
| --- | --- | --- |
| Run practice in `cw-multi-test` | Every learner starts with the same local chain state and spends no tokens | The prologue still needs a testnet walkthrough for real deployment |
| Save the files and a pending message in one PostgreSQL transaction | An accepted build survives a broker outage | A publisher must retry unsent messages and tolerate duplicate deliveries |
| Give each attempt a disposable Kubernetes Job | Each build has its own filesystem, resource limits and lifetime | Pod startup counts toward the wait for feedback |
| Poll for results by job ID | A learner can sign in elsewhere and reopen a build | Polling adds read traffic and a delay before results appear |

## Implementation Highlights

### One ship across four exercises

The prologue covers setup and testnet interaction. The next four lessons each end with a graded program. Across all 24 chapters, the course records a reading checkpoint, a solution review or a passing build. The learner can reopen earlier work without losing their place.

| Exercise | What the learner builds | What the runner checks |
| --- | --- | --- |
| Build a Ship | A CW721 non-fungible token for ESFERA | Ownership and custom metadata after NFT operations |
| Get Fuel and Freight | A CW20 token for interchangeable supplies | Transfers, spending allowances and balances |
| Load into the Ship | A main contract that coordinates the ship and supplies | The state of the contracts after loading cargo |
| Evade Asteroids | Flight logic | The ship’s state after a deterministic flight scenario |

<details class="screenshots">
<summary>Curriculum and lesson maps · 6 screens</summary>

- ![Curriculum selector before the learner chooses a lesson.](../../assets/projects/cosmonaut/index.jpg) Curriculum
- ![Prologue overview listing setup and deployment goals.](../../assets/projects/cosmonaut/lesson0.jpg) Prologue · Become a Pioneer
- ![Spaceship illustration, goals and six chapters in lesson one.](../../assets/projects/cosmonaut/lesson1.jpg) Lesson 1 · Build a Ship
- ![Fuel and freight lesson with eight chapter markers.](../../assets/projects/cosmonaut/lesson2.jpg) Lesson 2 · Get Fuel and Freight
- ![Lesson three goals for connecting contracts and loading supplies.](../../assets/projects/cosmonaut/lesson3.jpg) Lesson 3 · Load into the Ship
- ![Lesson four overview introducing the asteroid game.](../../assets/projects/cosmonaut/lesson4.jpg) Lesson 4 · Evade Asteroids

</details>

<details class="screenshots">
<summary>Chapters, quizzes and solutions · 6 screens</summary>

- ![Chapter picker with the practice chapter selected and earlier chapters complete.](../../assets/projects/cosmonaut/chooser.jpg) Chapter selection
- ![Go and Rust installation steps with the prologue navigator.](../../assets/projects/cosmonaut/prologue.jpg) Environment setup
- ![CW721 introduction alongside a guide to the example code.](../../assets/projects/cosmonaut/intro.jpg) Chapter introduction
- ![TransferNft message signature and its arguments.](../../assets/projects/cosmonaut/unit.jpg) Reading a contract message
- ![Numbered quiz questions, a hint and an editable Rust snippet.](../../assets/projects/cosmonaut/quiz.jpg) Quiz
- ![Reference solution displayed in the editor alongside the question.](../../assets/projects/cosmonaut/solution.jpg) Solution review

</details>

### What happens when you run checks

In a quiz, revealing the solution lets you compare a snippet with a reference answer. In practice, the editor submits the complete set of editable files. For the ship, that means `state.rs`, `msg.rs`, `contract.rs` and `execute.rs`.

![Lesson one practice with metadata tasks beside the Rust source tabs in Monaco.](../../assets/projects/cosmonaut/practice1.jpg)

<details class="screenshots">
<summary>Practice editors and submission controls · 4 screens</summary>

- ![Token contract tasks and Rust files for the fuel and freight exercise.](../../assets/projects/cosmonaut/practice2.jpg) CW20 supplies
- ![Main contract editor with tasks for connecting the ship and token contracts.](../../assets/projects/cosmonaut/practice3.jpg) Loading the ship
- ![Flight game tasks beside the implementation in execute.rs.](../../assets/projects/cosmonaut/practice4.jpg) Flight logic
- ![Formatting and submission controls at the bottom of the practice editor.](../../assets/projects/cosmonaut/submit.jpg) Format and submit

</details>

Suppose the workspace is at revision 7. A learner submits their changes and immediately starts a new edit.

1. **Accept revision 8.** The browser sends the files, base revision and an idempotency key. The API checks the exercise and revision, then commits the snapshot, job and outbox entry together. It returns `202 Accepted` with a job ID. If the reply gets lost, the same request and key recover the same job.
2. **Run the snapshot.** A worker claims the job with an expiring lease. A launcher starts a sandboxed Kubernetes Job with the pinned Rust toolchain, exercise and dependencies. The runner compiles revision 8 and compares the contract’s ordered event attributes and query responses with the expected values.
3. **Commit the grade.** The worker checks for a successful exit and exactly one execution report and one query report. If both pass for the next required exercise, a single transaction records the grade, marks the checkpoint complete, awards the badge and unlocks the next lesson or the epilogue.
4. **Show the right revision.** The browser labels the result as revision 8 and preserves the newer draft. A learner who closed the tab can retrieve the same result from their account.

## Results & Verification

In this example, the mint event reports token ID `2` when the exercise expects `1`. The query passes. If the editor showed only “incorrect,” the learner would have little reason to inspect the event attributes first.

![The Execute panel compares token ID 2 with expected ID 1 while Query is marked correct.](../../assets/projects/cosmonaut/incorrect.jpg)

<details class="screenshots">
<summary>Feedback, badges and saved progress · 5 screens</summary>

- ![Expanded execution error in the result panel.](../../assets/projects/cosmonaut/error.jpg) Contract error
- ![Both Execute and Query marked correct.](../../assets/projects/cosmonaut/success.jpg) Passing checks
- ![Spaceship badge and next lesson action after completing lesson one.](../../assets/projects/cosmonaut/finish.jpg) Lesson completion
- ![My Journey showing illustrated badges for completed lessons.](../../assets/projects/cosmonaut/profile.jpg) Completed lessons
- ![A partially completed third lesson and a fourth lesson yet to start.](../../assets/projects/cosmonaut/progress.jpg) Work in progress

</details>

For the grading system, I defined acceptance tests around the point where a result becomes visible to the learner.

| Scenario | Expected outcome |
| --- | --- |
| Worker A loses its lease and worker B takes over | A late result from A cannot overwrite B’s grade. Only the current attempt can commit. |
| B commits a pass and disconnects before acknowledging the message | A new consumer sees the completed job and acknowledges it. The learner keeps one badge and advances once. |
| A learner passes lesson one again while working on lesson two | The review gets a new grade. The resume link still points into lesson two. |

**Capacity estimate.** Suppose 24 submissions arrive per minute and each occupies a worker for 30 seconds on average, including pod startup. That keeps 12 workers busy on average, so a 70% utilization target calls for 18 workers. At 60 seconds per submission, the same calculation calls for 35 workers, beyond the proposed staging limit of 24. Under sustained overload, the API pauses new submissions while learners can still read lessons and retrieve earlier results.

## Lessons Learned

**A retry and a review have different meanings.** A lost HTTP reply calls for the same submission key. A replacement worker needs a new lease on the same job. A learner deliberately reviewing an exercise needs a new job and grade while keeping the credit they already earned.

**A passing grade has limits.** The learner’s contract and the course harness run in the same program. That makes the simulation useful for feedback. I would require independent evaluation before using a passing result as a credential.

## References

<details class="screenshots">
<summary>Advanced topics, epilogue and client integration · 10 screens</summary>

- ![Advanced chapter introduction outlining CW2981 royalties.](../../assets/projects/cosmonaut/advancedIntro.jpg) Advanced lesson overview
- ![Royalty metadata and query notes for CW2981.](../../assets/projects/cosmonaut/advanced1.jpg) CW2981 royalties
- ![CW1155 base messages and optional extensions.](../../assets/projects/cosmonaut/advanced2.jpg) CW1155 tokens
- ![Randomness lesson introducing confio rand and other sources.](../../assets/projects/cosmonaut/advanced3.jpg) Random numbers
- ![Epilogue summarizing the contracts and skills covered in the course.](../../assets/projects/cosmonaut/epilogue.jpg) Epilogue
- ![Appendix overview for connecting a client and wallet.](../../assets/projects/cosmonaut/appendix0.jpg) Client and wallet guide
- ![Reasons for using a JavaScript client with Cosmos chains.](../../assets/projects/cosmonaut/appendix1.jpg) Why CosmJS
- ![List of CosmJS packages and their roles.](../../assets/projects/cosmonaut/appendix2.jpg) CosmJS packages
- ![Introduction to the Keplr browser wallet.](../../assets/projects/cosmonaut/appendix3.jpg) Keplr
- ![Code examples for connecting Keplr to CosmJS.](../../assets/projects/cosmonaut/appendix4.jpg) Connecting the wallet

</details>

- [Designing a Distributed Rust Execution Platform for Cosmonaut](/posts/designing-a-distributed-rust-execution-platform-for-cosmonaut/)
- [How I use PostgreSQL transactions to keep incident state and its event feed consistent](/posts/gap-free-change-feeds-and-transactional-incident-state-on-postgresql/)
