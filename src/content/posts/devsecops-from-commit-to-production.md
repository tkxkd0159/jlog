---
title: "Designing a DevSecOps Pipeline from Commit to Production"
description: "How I separated pull request feedback, staging checks and Kubernetes alerts so each finding reached the people who could act on it."
pubDatetime: 2026-12-05T00:00:00Z
updatedDatetime: 2026-12-17T00:00:00Z
type: engineering-insights
tags:
  - devsecops
  - security
  - kubernetes
  - ci-cd
  - platform-engineering
featured: false
draft: false
---

A developer sees two reports about the same line of code. The tools disagree on severity and recommend different fixes. Which one decides whether the change can ship?

That question shaped the four-stage DevSecOps pipeline I designed. I wanted developers to know what to fix while they still had the change in front of them. I also wanted operators to hear about changes in a running Kubernetes cluster, even when nobody had opened a pull request.

## What each stage can tell us

A commit, a built image and a running workload tell you different things about the same release. I used that distinction to decide when a check should run and who should see its result.

```mermaid
flowchart TD
    Local["Before commit"] --> PR["Pull request and build"]
    PR --> Stage["Staging deployment"]
    Stage --> Prod["Production cluster"]
    Local -.-> Author["Feedback to the author"]
    PR -.-> Review["Checks for the reviewer"]
    Stage -.-> Release["Deployment feedback"]
    Stage -.-> Night["Nightly API checks"]
    Prod -.-> Ops["Alerts for operators"]
```

| Stage | What we checked | Where the result went |
| --- | --- | --- |
| Before commit | Gitleaks checked staged changes for credentials | The developer saw the result locally |
| Pull request and build | Snyk covered application code and dependencies, Trivy covered images and infrastructure definitions, and SonarQube covered code quality | Reviewers could identify which check required a change |
| Staging | We checked the deployed service on each release and ran the longer API checks nightly | The release team got deployment feedback without waiting for the nightly suite |
| Production | Kubescape evaluated the live cluster configuration and Falco reported runtime events | Operators received runtime alerts through Falcosidekick in Slack |

## Give each pull request finding one owner

SonarQube and Snyk could both report the same source-level issue. That left reviewers reconciling two severity scales to decide whether to request a single change.

I disabled overlapping security rules in SonarQube and kept its quality gate for coverage, duplication, complexity and reliability bugs. Snyk owned findings in application code and dependencies. Trivy covered the built image and the infrastructure definitions that shipped with it.

Consider a pull request that changes only the base image. The application’s dependency manifest can stay identical while the operating system packages change. A separate check on the built image gives reviewers information they can’t get from the manifest.

The local [Git pre-commit hook](https://git-scm.com/docs/githooks#_pre_commit) had a narrower job. It gave the author a chance to correct a mistake before recording it in history. A local hook can be absent or skipped, so a successful build alone tells a reviewer nothing about whether that hook ran.

## Keep long checks off the deployment path

The service running behind a staging proxy can behave differently from the same application running in CI. We ran short checks against the deployed service on every release and scheduled the broader API suite overnight.

That choice gave us faster deployment feedback at the cost of a delay for some findings. If several releases shipped between nightly runs, the team could also have several changes to investigate when a test failed.

## Keep watching after the release

A manifest in Git describes the intended deployment. An operator can change a live workload hours later, with no new build to trigger CI. We evaluated the cluster’s current configuration separately and routed runtime alerts to the operations channel.

The distinction also changed how I evaluated the pipeline. For a pull request, I would measure how often the author had to triage the same issue twice. For staging, I would measure added deployment time and the delay until someone reviewed a nightly finding. For production, I would measure time to acknowledgment by the responsible operator. A count of completed checks can't answer any of those questions.
