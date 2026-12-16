# Personal Engineering

**Core Principle:** Demonstrate engineering expertise, judgment, and impact—not just technical knowledge.

---

## 1. Navigation & Home Layout

### Primary Navigation

`jaece.dev` (Home) · `About` · `Projects` · `Posts` · `Contributions` · `[Search]` · `[Theme Toggle]`

### Home Page Structure (Above-the-Fold & Scannable)

* **Hero Section**
* **Headline:** Hi, I'm jsl. — Senior Software Engineer
* **Focus Areas:** Distributed Systems · Search & Retrieval · AI Infrastructure · Platform Engineering
* **Primary CTAs:** `Resume (PDF)` · `Email` · `LinkedIn` · `GitHub`


* **Featured Projects** *(Capped at 2)*
* **Distributed Search Infrastructure** — *Search Engine · Distributed Systems · Storage Architecture* (1-line quantified impact)
* **Managed RAG Platform** — *AI Infrastructure · Workload Orchestration · Data Pipeline* (1-line quantified impact)


* **Selected Writing** *(Capped at 3; combines Featured and Recent)*
* `[System Design]` Designing a Distributed Workload Scheduler
* `[Deep Dive]` Inside Faiss Memory-Optimized Search
* `[Benchmark]` Evaluating Vector Quantization Trade-offs


* **Highlighted Contributions** *(Capped at 2–3)*
* Selected upstream PRs, talks, or publications linking to `/contributions/`


* **Footer**
* `Copyright © 2026 jsl` · `Tags` · `Archives` · `RSS`



---

## 2. Sitemap

```text
Home (/)
├── About (/about/)
│   ├── Professional Summary
│   ├── Areas of Expertise
│   ├── Work Experience
│   ├── Education
│   ├── Resume (PDF Download)
│   └── Contact & Social Links
│
├── Projects (/projects/)
│   └── Project Detail (/projects/[slug]/)
│
├── Posts (/posts/)
│   ├── Filter: All | System Design | Deep Dive | Benchmark | Engineering Insights
│   └── Post Detail (/posts/[slug]/)
│
└── Contributions (/contributions/)
    ├── #open-source
    ├── #talks
    └── #publications

```

---

## 3. Page Structure

### Home (`/`)

* Professional introduction with direct contact and resume links
* Featured Projects (max 2, displaying role and 1-line impact)
* Selected Writing (max 3, prioritizing highest-signal technical posts over strict chronology)
* Highlighted Contributions (max 2–3)

### About (`/about/`)

* **Professional Summary:** High-level positioning and engineering philosophy
* **Areas of Expertise:** Core technical domains and systems experience
* **Work Experience:** Career timeline focused on scope, ownership, and outcomes
* **Education:** Academic background
* **Resume:** Direct download (`/resume.pdf`)
* **Contact & Social Links:** Email, GitHub, LinkedIn

### Projects (`/projects/` & `/projects/[slug]/`)

Professional and personal systems are presented as **Engineering Case Studies**, structured so hiring managers grasp scope and outcomes within 30 seconds.

| Section | Purpose |
| --- | --- |
| **1. Overview & TL;DR** | Project summary plus a scannable metadata header: *Role, Organization, Timeline, Core Stack, and 2–3 Quantified Outcomes*. |
| **2. Problem Statement & Constraints** | The engineering problem, business context, SLA/scale targets, and operational constraints. |
| **3. Role & Ownership** | Exact scope of responsibility and leadership boundaries. |
| **4. Architecture & Key Decisions** | High-level system architecture paired with major technical decisions, alternatives evaluated, and explicit trade-offs. |
| **5. Implementation Highlights** | Non-trivial engineering details, algorithms, or operational mechanisms that made the design work. |
| **6. Results & Verification** | Detailed quantitative metrics (using relative improvements where proprietary) and qualitative operational impact. |
| **7. Lessons Learned** | Failure modes encountered, what worked, and what you would change in hindsight. |
| **8. References** | Related blog posts, GitHub repositories, RFCs, or publications. |

### Posts (`/posts/` & `/posts/[slug]/`)

Filterable index page with client-side category tabs (`All`, `System Design`, `Deep Dive`, `Benchmark`, `Engineering Insights`).

| Post Type | Scope |
| --- | --- |
| **System Design** | Architecture, distributed protocols, technical decision-making, and explicit trade-offs. |
| **Deep Dive** | Source-code analysis, algorithmic internals, and low-level system behavior. |
| **Benchmark** | Reproducible experiments, profiling, and quantitative performance comparisons. |
| **Engineering Insights** | Production lessons, incident postmortems, anti-patterns, and engineering judgment. |

**Editorial Policy:** Avoid introductory tutorials, documentation summaries, generic how-tos, and unsubstantiated tool comparisons. Publish only first-hand design, implementation, experimentation, and production engineering analysis.

### Contributions (`/contributions/`)

A single, flat page divided into three anchor-linked sections to avoid sparse subpages and dropdown navigation friction:

* **Open Source (`#open-source`):** Maintained repositories, upstream contributions, notable PRs, and RFCs.
* **Talks (`#talks`):** Conferences, meetups, internal tech talks, and workshops (with slides/video links).
* **Publications (`#publications`):** Research papers, external engineering blog posts, and patents.

*Scaling Rule:* Split into separate subpages (`/contributions/open-source/`, etc.) only after any individual category exceeds 5 substantive entries.

---

## 4. URL Structure

| Page | URL |
| --- | --- |
| Home | `/` |
| About | `/about/` |
| Projects Index | `/projects/` |
| Project Detail | `/projects/[slug]/` |
| Posts Index | `/posts/` |
| Post Detail | `/posts/[slug]/` |
| Contributions | `/contributions/` |
| Tags Index | `/tags/` |
| Tag Detail | `/tags/[tag]/` |
| Archives | `/archives/` |
| Search | `/search/` |
| Resume | `/resume.pdf` |
| RSS Feed | `/rss.xml` |

---

## 5. Content Model

### Astro Content Collections

| Collection | Purpose |
| --- | --- |
| `projects` | Engineering Case Studies |
| `posts` | Technical Articles |
| `contributions` | Structured entries tagged by `category: "open-source" | "talk" | "publication"` |

### Post Types

```ts
type PostType =
  | "system-design"
  | "deep-dive"
  | "benchmark"
  | "engineering-insights";

```

### Post Frontmatter

```yaml
title: "Inside Faiss Memory-Optimized Search"
description: "Source-level analysis of memory mapping and HNSW traversal in Faiss."
pubDatetime: 2026-12-16T00:00:00Z
updatedDatetime: 2026-12-20T00:00:00Z # Optional; signals freshness for deep dives & benchmarks
type: deep-dive
tags:
  - opensearch
  - faiss
  - vector-search
featured: true
draft: false

```

### Project Frontmatter

```yaml
title: "Distributed Search Infrastructure"
description: "Design and operation of a multi-tenant distributed search platform."
type: professional # "professional" | "personal"
org: "Company Name" # Or "Personal"
role: "Tech Lead"
impact: "Reduced P99 query latency by 42% and cut cluster memory footprint by 3x."
startDate: "2026-01"
endDate: null # null renders as "Present"
tags:
  - opensearch
  - distributed-systems
  - search-infrastructure
featured: true
draft: false

```

### Classification Rules

| Field | Responsibility | Cardinality |
| --- | --- | --- |
| `type` | Content purpose and format | Single |
| `tags` | Technical domains and technologies | Multiple |
| `featured` | Controls visibility on the Home page | Boolean |
| `draft` | Controls build/publication visibility | Boolean |

---

## 6. Design & Operational Principles

| Area | Decision |
| --- | --- |
| **Framework & Theme** | Astro + AstroPaper |
| **Language** | English |
| **Content Format** | Markdown / MDX |
| **Primary Navigation** | Flat top-level bar: About, Projects, Posts, Contributions |
| **Secondary Navigation** | Footer links: Tags, Archives, RSS |
| **Utility Navigation** | Search, Light/Dark mode toggle |
| **Resume & Contact** | Direct PDF download and contact links on both Home and About |
| **Post Filtering** | In-page category filter tabs on `/posts/` |
| **Responsive & SEO** | Desktop & mobile responsive; Open Graph cards, Sitemap, Canonical URLs |
| **Staged Rollout** | Publish navigation items only when backed by finished content—no placeholder pages |
| **Confidentiality & Sanitization** | Share only public-safe details; use relative metrics (e.g., "3x throughput", "42% lower P99") and generic component names while preserving real architectural constraints and failure modes |