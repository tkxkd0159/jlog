# AGENTS.md — Content & Authoring Guide for `jlog` (`jaece.dev`)

This guide defines how agents should classify, structure, sanitize, and verify content in this repository. Follow it whenever adding or updating **Projects**, **Posts**, **Contributions**, **About**, or **Profile** content.

---

## 1. Content Map & Staged Rollout

| Section | Location | URL | Home Cap | Staged Rollout Rule |
| --- | --- | --- | --- | --- |
| **Projects** | `src/content/projects/*.md` | `/projects/[slug]/` | All `featured: true` (A-to-Z led systems) | `/projects/` and nav item render only when ≥ 1 non-draft project exists |
| **Posts** | `src/content/posts/*.md` | `/posts/[slug]/` | Max 3 (`featured: true` first, then newest) | Filter tabs on `/posts/` render only for `type` values with ≥ 1 published post |
| **Contributions** | `src/content/contributions.yaml` | `/contributions/#<anchor>` | Max 3 (`featured: true`) | Empty category sections stay hidden; split into subpages only if a category exceeds 5 substantive entries |
| **About** | `src/content/pages/about.md` | `/about/` | — | Career timeline, summary, expertise; link impactful bullets directly to `/posts/<slug>/` and `/contributions/#open-source` |
| **Profile** | `src/profile.ts` | Home hero + About subtitle | — | Keep `focusAreas` aligned with actual published projects, posts, and `about.md` |

Schemas are enforced by Zod in `src/content.config.ts`.

---

## 2. Routing Matrix: Which Section & Subsection to Use

Before creating or editing content, classify the record using the decision rules below.

### A. Projects (`src/content/projects/*.md`)

Use **Projects** for **end-to-end systems or major platforms you owned/architected** where a reader (hiring manager or peer engineer) should grasp scope, role, architecture, and outcomes within 30 seconds as an **Engineering Case Study**.

| Subsection (`type`) | When to Use | Examples |
| --- | --- | --- |
| `professional` | Production platforms or A-to-Z systems designed and operated at a company. | Managed RAG Engine, Managed MongoDB Platform, Stateful Alert Event Orchestration, AIOps for OpenSearch Fleets, DApp Portal HD-KMS |
| `personal` | Substantial standalone personal systems, OSS products, or hardware/software platforms built outside work. Do **not** add small scripts, tutorials, or unfinished prototypes. | Full custom distributed system, production OSS tool, or end-to-end research prototype |

**Do NOT use Projects for:** a single bug fix, an isolated troubleshooting story, a standalone benchmark, or a single PR. Put those in **Posts** or **Contributions**.

---

### B. Posts (`src/content/posts/*.md`)

Use **Posts** for deep technical writing focused on a specific architecture, mechanism, experiment, or production lesson. Always pick the single `type` that matches the **primary question** the article answers:

| Subsection (`type`) | Primary Question Answered | When to Use | Examples |
| --- | --- | --- | --- |
| `system-design` | *"How is this system architected, and what trade-offs shaped each design decision?"* | End-to-end or major subsystem architectures, distributed protocols, control/data plane boundaries, consistency/failure-mode models, and rejected alternatives. | Managed MongoDB platform on K8s/VMs; Atomic publication in Managed RAG; Agent-based AIOps; Sharded-cluster PITR; Multi-tenant HD-KMS; Modular L2 Rollup |
| `deep-dive` | *"How does this mechanism, algorithm, or low-level component actually work under the hood?"* | Source-level or protocol internals, database/storage/kernel mechanics, cryptographic schemes, and concrete implementation details explaining *why* a system behaves a certain way. | PostgreSQL MVCC gaps & advisory-lock SSE; Linux `D`-state sleep & `flock` pipe sentinels; VRF proposer election & `PoLC`; Cold nodes vs. Searchable Snapshots internals |
| `benchmark` | *"How do options compare quantitatively under controlled, reproducible workloads?"* | Controlled performance/memory/cost experiments with explicit hardware/dataset setup, methodology, reproducible harnesses, and measured tables/charts. | Vector quantization memory/recall/QPS sweeps; reproducible storage or engine throughput comparisons |
| `engineering-insights` | *"What broke in production, how was it diagnosed, what anti-pattern caused it, or what judgment call mattered most?"* | Incident postmortems, production debugging stories, operational/architectural anti-patterns, build-vs-buy or cost-optimization judgment calls, and hard-won lessons. | Mitigating a 150K-agent K8s control-plane outage; Debugging 10 s MongoDB TLS bootstrap latency (OCSP stapling); Credit-optimized DevSecOps pipeline; K8s operator anti-patterns (SSA, goroutines, Conditions vs. Events) |

**Tie-breaking rules between Post types:**
- If the core value is **what failed in production, how you diagnosed it, or an anti-pattern/cost decision** → `engineering-insights` (even if it touches internals).
- If the core value is **how a low-level mechanism works internally** (kernel, DB engine, crypto, storage layout) → `deep-dive`.
- If the core value is **designing components, boundaries, and trade-offs across a system** → `system-design`.
- If the core value is **a reproducible experiment comparing configurations quantitatively** → `benchmark`.

---

### C. Contributions (`src/content/contributions.yaml`)

Use **Contributions** for externally verifiable artifacts with a public URL. Every entry lives in the single flat YAML file `src/content/contributions.yaml`.

| Subsection (`category`) | Anchor on `/contributions/` | When to Use | Examples |
| --- | --- | --- | --- |
| `open-source` | `#open-source` | Upstream PRs, maintained repositories, major bug reports/issues, or public RFCs. | OpenSearch PR `#23240`, `mongodb-js/resolve-mongodb-srv` PR `#6`, `finschia-sdk` PRs, `ostracon` PRs, `hermes` PRs, `cosmos-sdk` PR `#15123` |
| `talk` | `#talks` | Conference talks, meetups, workshops, or public tech talks (attach slides/video in `links`). | KubeCon / meetup talks, recorded architecture sessions |
| `publication` | `#publications` | Peer-reviewed papers, granted/published patents, theses, or external engineering blog posts. | Elsevier papers, US/KR patents, Master's thesis, conference proceedings |

---

### D. Multi-Section Combinations (How Sections Work Together)

A single major experience often belongs in **more than one section**, each serving a distinct reader need:

1. **A-to-Z flagship system** →
   - Add a **Project** (`projects/*.md`, `type: professional`) summarizing scope, ownership, architecture, and outcomes in 8 scannable sections.
   - Add one or more **Posts** (`system-design` and/or `deep-dive`) for the full architecture or hardest subsystems, and link them in the Project's `## References` and in `about.md`.
2. **Production incident / debugging breakthrough** →
   - Add an **`engineering-insights` Post** detailing symptoms, root-cause investigation, fix, and operational guardrails.
   - Link it from the relevant bullet in `about.md` (and from the related Project if applicable).
3. **Notable upstream OSS PR triggered by production work** →
   - Add an **`open-source` entry** in `contributions.yaml`.
   - If the underlying bug or incident has substantial diagnostic depth, optionally pair it with a `deep-dive` or `engineering-insights` post linking back to `/contributions/#open-source`.
4. **Career / positioning change** →
   - Update `src/content/pages/about.md` (Professional Summary, Areas of Expertise, Work Experience) and keep `src/profile.ts` (`focusAreas`) synchronized.

---

## 3. Schemas & Required Templates

### Project Frontmatter & Structure (`src/content/projects/*.md`)

```yaml
---
title: "System Name"
description: "One-line summary."
type: professional # professional | personal
org: "Company Name" # or "Personal"
role: "Lead Software Engineer"
impact: "One scannable, quantified/concrete outcome line shown on Home and /projects/."
startDate: "2026-01" # YYYY-MM
endDate: null # YYYY-MM or null ("Present")
domains:
  - Domain One
  - Domain Two
stack:
  - Go
  - Kubernetes
outcomes: # max 3 concise bullets
  - "Outcome 1"
  - "Outcome 2"
tags:
  - distributed-systems
featured: false # true for A-to-Z led projects shown on Home
draft: false
---
```

Use the 8-section Case Study layout:
1. `## Overview & TL;DR`
2. `## Problem Statement & Constraints`
3. `## Role & Ownership`
4. `## Architecture & Key Decisions` (include a Mermaid diagram + decision/trade-off table)
5. `## Implementation Highlights`
6. `## Results & Verification`
7. `## Lessons Learned`
8. `## References` (link related `/posts/<slug>/` entries)

### Post Frontmatter (`src/content/posts/*.md`)

```yaml
---
title: "Specific, Technical Title"
description: "One-sentence summary of the architecture, internals, experiment, or lesson."
pubDatetime: 2026-12-17T00:00:00Z
# updatedDatetime: 2026-12-20T00:00:00Z # optional freshness signal
type: engineering-insights # system-design | deep-dive | benchmark | engineering-insights
tags:
  - kubernetes
  - distributed-systems
featured: false # Home shows featured first, then newest, capped at 3
draft: false
---
```

Recommended structures by `type`:
- **`system-design`**: Problem & why naive approaches fail → Architecture diagram → Key decisions & trade-off table → Core protocol/state walkthrough → Failure modes & guardrails → Evolution / what I would change.
- **`deep-dive`**: Sharp technical question → Root cause / internals analysis → Implementation mechanics (code, SQL, math, diagrams) → Verification & measurements → Trade-offs & takeaways.
- **`benchmark`**: Question & hypotheses → Experimental setup (hardware, versions, dataset, methodology) → Analytical model → Measured results (tables/charts) → Interpretation & caveats.
- **`engineering-insights`**: Incident/symptom or anti-pattern context → Diagnosis / investigation path (what misled vs. what proved root cause) → Fix & trade-offs evaluated → Guardrails & prevention → Transferable lessons.

### Contribution Entry (`src/content/contributions.yaml`)

```yaml
- id: unique-kebab-id
  category: open-source # open-source | talk | publication
  title: "Clear description of the PR, talk, or paper"
  url: https://example.com/...
  venue: org/repo-or-conference
  date: 2026-12-15
  description: "1–2 sentences covering technical scope and concrete impact."
  links: # optional extra links (slides, video, related issues/patents)
    - label: "Related Issue"
      url: https://example.com/...
  tags: [distributed-systems, go]
  featured: false # max 3 shown on Home
  draft: false
```

---

## 4. Editorial, Sanitization & Formatting Rules

### Editorial Policy
- **First-hand engineering only:** Publish real design, implementation, debugging, experimentation, and operational analysis. Avoid generic tutorials, introductory documentation summaries, or filler openings.
- **No fabricated metrics:** Never invent numbers or replace placeholder brackets (`[N services]`, `[p95 ms]`) with guessed figures. Use only verified measurements, or describe invariants and architectural trade-offs honestly without fake stats.
- **External references:** When supplementing personal records with upstream/specification mechanics (e.g., Kubernetes API conventions, driver timeouts, CNCF tool internals), verify against official documentation and clearly distinguish general platform/spec behavior from first-hand production observations.

### Confidentiality & Sanitization
- Keep all published content **public-safe**:
  - Replace proprietary internal codenames, private cloud names, internal hostnames, private package prefixes, and internal IAM/vault tool names with generic public-safe terms (e.g., *"multi-cloud environments"*, *"object storage"*, *"HDD-backed block storage"*, *"HashiCorp Vault Transit"*, *"enterprise IAM proxy"*).
  - Use **relative metrics** (e.g., `−54.4% monthly cost`, `1.00× → 0.456×`, `25–45% faster`) instead of internal billing currency figures.
  - Keep public company names (`LINE Plus`, `LINE Next`) and public open-source/product names (`OpenSearch`, `MongoDB`, `PostgreSQL`, `Kubernetes`, `Finschia`, `Ostracon`, `Rollkit`, `Hermes`, `Falco`, `Trivy`, etc.).

### Astro, Markdown & Diagram Gotchas
- **Prefer `.md` over `.mdx`** for technical posts so `{...}` and `<...>` in prose are not parsed as JSX.
- **Trailing slashes:** `astro.config.ts` sets `trailingSlash: "always"`. Every internal link must end with `/` (e.g., `/posts/<slug>/`, `/projects/<slug>/`, `/contributions/#open-source`).
- **Publishing date & timezone:** `src/utils/postFilter.ts` hides posts whose `pubDatetime` is after the build calendar day in `Asia/Seoul` (`UTC+9`). Always set `pubDatetime` at `T00:00:00Z` on or before the target publication date in KST so production builds never drop the post.
- **Mermaid (v12, light & dark mode):**
  - Never hardcode light-only `style ... fill:#...` colors—let `src/scripts/mermaid.ts` theme nodes automatically for light and dark mode.
  - Do not put HTML entities (`&lt;`, `&gt;`, `&amp;`) inside Mermaid blocks.
  - Never use semicolons (`;`) inside `sequenceDiagram` message text (Mermaid parses `;` as a statement separator).
  - Quote flowchart labels containing parentheses, colons, `<br/>`, or brackets (e.g., `A["Node (Detail)"]`).
- **KaTeX math:** Place `$$` display blocks on their own lines. `src/content/` is excluded from Prettier (`.prettierignore`) so inline math is never corrupted.

---

## 5. Verification Checklist

Before finishing any content change in `jlog/`, run:

1. **Type-check & build:** `pnpm build` (runs `astro check && astro build && pagefind --site dist && node copy-pagefind.mjs`).
2. **Lint & formatting:** `pnpm lint` and `pnpm format:check`.
3. **Content audits:**
   - Every new post/project generated an HTML page and OG PNG under `dist/` (confirms `postFilter` and schema validation passed).
   - Zero `katex-error` occurrences in `dist/**/*.html`.
   - Zero broken internal `href="/..."` links across `dist/**/*.html`.
   - All Mermaid blocks parse cleanly with Mermaid 12 and contain no hardcoded light fills or HTML entities.
   - Zero leaked internal codenames, raw internal pricing, or `SAMPLE CONTENT` / `TODO` placeholders.
