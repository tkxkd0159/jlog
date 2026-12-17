# Writing for jaece.dev

Keep `README.md` focused on the site and its readers. Maintain authoring conventions, development commands, and verification steps here.

## Work from the supplied material

1. Read the author's notes, records, or links. Identify the problem, the author's role, the decisions they made, and the evidence for each outcome. Check existing entries for overlap before creating a new one.
2. Choose the section and central question below. Write the full piece in the author's voice. Open with a concrete engineering problem and show how evidence shaped the decision. Skip generic tutorials and introductory filler.
3. Distinguish first-hand observations from platform behavior. Verify external claims against official documentation, specifications, or upstream source and cite them near the claim. A specification alone cannot establish what happened in production.
4. Never invent ownership, dates, measurements, or causal links. When measurements are missing, describe supported guarantees and trade-offs. Omit unsupported details and flag essential gaps to the author. Keep private source material and unresolved placeholders out of published files.
5. Sanitize prose, code, diagrams, tables, and links. Generalize internal codenames, cloud names, hostnames, package prefixes, and IAM or vault tools. Use terms such as “object storage” or “enterprise IAM proxy.” Report verified relative changes instead of raw billing amounts. Retain public names such as LINE Plus, LINE Next, OpenSearch, and MongoDB.

## Choose where the work belongs

### Projects

Use `src/content/projects/<slug>.md` for an end-to-end system or major platform the author owned or architected. Make scope, role, architecture, and results clear within 30 seconds. Reserve `featured: true` for systems the author led end to end.

- `professional` covers production platforms designed and operated at a company.
- `personal` covers substantial independent systems, open-source products, and complete research prototypes. Exclude small scripts, tutorials, and unfinished prototypes.

Use a post for a standalone incident or benchmark and a contribution for an individual upstream change. When a system warrants a separate technical post, link it from the project's References and the relevant About entry.

### Posts

Write each article in `src/content/posts/<slug>.md`. Pick one `type` by the primary question. For example, a production diagnosis remains `engineering-insights` even when it requires a source-level investigation.

| Type                   | Primary question                                         | Suggested progression                                                                                                       |
| ---------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `system-design`        | Why did the system take this shape?                      | Constraints, rejected approaches, architecture diagram, decision table, protocol walkthrough, failure modes, future changes |
| `deep-dive`            | How does a specific mechanism work?                      | Observed behavior, internals, code or math, verification, trade-offs                                                        |
| `benchmark`            | How do alternatives compare under a controlled workload? | Hypothesis, hardware, versions, dataset, reproducible method, model, measurements, caveats                                  |
| `engineering-insights` | What failed or which judgment call mattered?             | Symptoms, misleading clues, decisive evidence, alternatives, fix, prevention                                                |

Link incident write-ups from the relevant About bullet and project. When a diagnosis led to an upstream fix, link the post to `/contributions/#open-source`.

### Contributions

Add an entry to the flat list in `src/content/contributions.yaml` only when a public URL verifies the work. Use a unique kebab-case ID.

| Category      | Section                        | Examples                                                                    |
| ------------- | ------------------------------ | --------------------------------------------------------------------------- |
| `open-source` | `/contributions/#open-source`  | Maintained repositories, upstream PRs, major issues, public RFCs            |
| `talk`        | `/contributions/#talks`        | Conferences, meetups, workshops, public talks                               |
| `publication` | `/contributions/#publications` | Papers, published or granted patents, theses, external engineering articles |

Use `links` for slides, recordings, or related issues. Consider a separate category page only when the category exceeds five substantive entries.

### About and profile

Update `src/content/pages/about.md` for career changes, expertise, and engineering philosophy. Keep the headline and `focusAreas` in `src/profile.ts` consistent with About and published work. Site metadata and social links live in `astro-paper.config.ts`. The résumé link appears when `public/resume.pdf` exists.

## Publishing and visibility

- Use trailing slashes on internal page links, including before fragments. Project and post pages live at `/projects/<slug>/` and `/posts/<slug>/`.
- Drafts stay hidden. Projects and Contributions appear in navigation only when they have published entries. Empty contribution sections and post filters stay hidden.
- Home shows all featured projects, up to three posts (featured first, then newest), and up to three of the most recent featured contributions.
- Set `pubDatetime` to midnight UTC on the intended publication date. Production uses the build calendar day in the post’s timezone (default `Asia/Seoul`) to exclude future posts. Development previews them. Use `updatedDatetime` for revisions without changing publication order.

## Entry templates

Check `src/content.config.ts` for schema constraints. Replace example values with verified facts. Project dates use `YYYY-MM`. A null end date means Present. The optional `domains`, `stack`, and `outcomes` fields populate the project header.

### Project frontmatter and structure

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
featured: false
draft: false
---
```

Use these eight headings in order.

1. `## Overview & TL;DR`
2. `## Problem Statement & Constraints`
3. `## Role & Ownership`
4. `## Architecture & Key Decisions` (include a Mermaid diagram + decision/trade-off table)
5. `## Implementation Highlights`
6. `## Results & Verification`
7. `## Lessons Learned`
8. `## References` (link related `/posts/<slug>/` entries)

### Post frontmatter

```yaml
---
title: "Specific, Technical Title"
description: "One-sentence summary of the architecture, internals, experiment, or lesson."
pubDatetime: 2026-12-17T00:00:00Z
# updatedDatetime: 2026-12-17T00:00:00Z # optional freshness signal
type: engineering-insights # system-design | deep-dive | benchmark | engineering-insights
tags:
  - kubernetes
  - distributed-systems
featured: false
draft: false
---
```

### Contribution entry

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
  featured: false
  draft: false
```

## Markdown and rendering

Prefer `.md` for technical writing. MDX interprets braces and angle brackets as JSX. Markdown processing lives in `astro.config.ts`.

- **Code** — Use a language on fenced blocks. Expressive Code supports titles, line highlights, diffs, and folding. For example, use `ts title="scheduler.ts" {3-5}` or `go showLineNumbers startLineNumber=40 collapse={1-12}` after the opening backticks. Settings live in `ec.config.mjs`.
- **Math** — Use inline KaTeX such as `$L = \lambda W$`. For display math, put each `$$` delimiter on its own line or use a `math` fence. Keep `src/content/` excluded from Prettier because it can corrupt inline math.
- **Diagrams** — Use `mermaid` fences. Let `src/scripts/mermaid.ts` handle light and dark themes. Avoid hardcoded fills and HTML entities. Quote flowchart labels containing parentheses, colons, brackets, or `<br/>`. Omit semicolons in sequence messages. Keep the default Dagre layout unless a dense diagram needs ELK, which can be enabled with `config.layout` in the diagram's YAML frontmatter.

## Local development and verification

Use the Node.js and pnpm versions specified in `package.json`. Run `pnpm install` to set up dependencies, `pnpm dev` for local development, and `pnpm preview` to serve the build. Search uses the Pagefind index copied to `public/pagefind/` by `pnpm build`. Rebuild to refresh it. Use `pnpm format` for repository-wide formatting.

With Chrome installed, run `pnpm lighthouse` to audit Home, the Posts index, the Cosmonaut and RAG posts, and the Managed MongoDB project. It runs three audits per page and device using Lighthouse's default mobile profile and desktop preset. The command builds the site, starts a local preview, and saves HTML and JSON reports under `.astro/lighthouse/`. To check a single route once per device, run `pnpm lighthouse --runs=1 /posts/`. Pass multiple site paths to check them in the same build.

Before finishing a site content change, complete these checks.

1. Run `pnpm build` for Astro type checking, static generation, and Pagefind indexing. Run `pnpm lint` and `pnpm format:check`.
2. Confirm each newly published project and post has an HTML page and OG PNG in `dist/`. Check the intended home, index, and navigation visibility.
3. Scan all generated HTML for `katex-error` and broken internal links, including fragments.
4. Parse every diagram with Mermaid 12 and check for hardcoded light fills and HTML entities.
5. Review the content for private identifiers, raw pricing, and leftover `SAMPLE CONTENT` or `TODO` markers.
