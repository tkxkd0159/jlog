# jlog — jaece.dev

Personal engineering site built on [AstroPaper](https://github.com/satnaing/astro-paper) v7 (Astro 7, Tailwind CSS 4). See [`SPEC.md`](./SPEC.md) for the information architecture.

- **Code:** [Expressive Code](https://expressive-code.com/) (frames, line markers, diffs, line numbers, collapsible sections, copy button)
- **Math:** [KaTeX](https://katex.org/) via `remark-math` + `rehype-katex` (rendered at build time, CSS and fonts bundled)
- **Diagrams:** [Mermaid](https://mermaid.js.org/) (rendered client-side, lazy-loaded only on pages with diagrams, follows the light/dark toggle)

## Commands

| Command        | Action                                                 |
| -------------- | ------------------------------------------------------ |
| `pnpm install` | Install dependencies (Node ≥ 22.23; pnpm via corepack) |
| `pnpm dev`     | Dev server at `localhost:4321`                         |
| `pnpm build`   | Type-check, build to `dist/`, build the Pagefind index |
| `pnpm preview` | Serve `dist/`                                          |
| `pnpm lint`    | ESLint                                                 |
| `pnpm format`  | Prettier (`src/content/` is excluded, see below)       |

Search only works after one `pnpm build`, which copies the Pagefind index into `public/pagefind/`.

## Where things live

| What                             | Where                                                |
| -------------------------------- | ---------------------------------------------------- |
| Site metadata, socials, features | `astro-paper.config.ts`                              |
| Hero headline and focus areas    | `src/profile.ts`                                     |
| Code block settings and themes   | `ec.config.mjs`                                      |
| Markdown pipeline                | `astro.config.ts` (`markdown.processor`)             |
| Content schemas                  | `src/content.config.ts`                              |
| Posts                            | `src/content/posts/*.md(x)` → `/posts/[slug]/`       |
| Project case studies             | `src/content/projects/*.md(x)` → `/projects/[slug]/` |
| Contributions                    | `src/content/contributions.yaml` → `/contributions/` |
| About                            | `src/content/pages/about.md` → `/about/`             |
| Resume                           | `public/resume.pdf` → `/resume.pdf`                  |

## Content model

**Post** (`type` drives the `/posts/` filter tabs and the badge):

```yaml
title: "Inside Faiss Memory-Optimized Search"
description: "Source-level analysis of memory mapping and HNSW traversal in Faiss."
pubDatetime: 2026-12-16T00:00:00Z
updatedDatetime: 2026-12-20T00:00:00Z # optional; shown as "Updated", does not reorder lists
type: deep-dive # system-design | deep-dive | benchmark | engineering-insights
tags: [opensearch, faiss, vector-search]
featured: true # Home "Selected Writing": featured first, then most recent, max 3
draft: false
```

**Project:** the spec fields, plus optional case-study header fields:

```yaml
title: "Distributed Search Infrastructure"
description: "Design and operation of a multi-tenant distributed search platform."
type: professional # professional | personal
org: "Company Name"
role: "Tech Lead"
impact: "Reduced P99 query latency by 42% and cut cluster memory footprint by 3x."
startDate: "2026-01"
endDate: null # null → "Present"
tags: [opensearch, distributed-systems]
featured: true # Home "Featured Projects", max 2
draft: false
# optional
domains: [Search Engine, Distributed Systems] # italic line under the title
stack: [OpenSearch, Lucene, Kubernetes] # "Core Stack" in the header
outcomes: ["42% lower P99", "3× less memory"] # max 3; falls back to `impact`
```

**Contribution:** one YAML list item each. `category` is `open-source | talk | publication`, `featured: true` makes it eligible for Home (max 3), and `links` holds slides, video, or RFC links.

## Staged rollout

Navigation items, Home sections, and index pages are only built when published content backs them:

- `/projects/` and `/contributions/` (and their nav items) don't exist until at least one non-draft entry does. They use rest-param routes, so there is no placeholder page and no sitemap entry.
- `/posts/` filter tabs appear only for types that have posts.
- The **Resume (PDF)** button appears only when `public/resume.pdf` exists.
- `/contributions/` only renders non-empty sections. Split a category into its own page once it exceeds 5 entries (spec scaling rule).

## Authoring cheatsheet

### Code (Expressive Code)

````md
```ts title="scheduler.ts" {3-5} ins={8} del={7} "fencingToken"

```

```go showLineNumbers startLineNumber=40 collapse={1-12}

```

```diff lang="go"
-old line
+new line
```

```bash
# shell languages get a terminal frame automatically
```
````

### Math (KaTeX)

```md
Inline $L = \lambda W$, or display:

$$
s_i = \frac{1}{w_i} \max_{r \in R} \frac{u_{i,r}}{C_r}
$$
```

A ` ```math ` fence also works. `$$...$$` must sit on its own lines to render as a display block.

### Diagrams (Mermaid)

````md
```mermaid
sequenceDiagram
  Scheduler->>Worker: start(job, token=42)
```
````

Invalid diagrams render their source with an error hint instead of disappearing.

The site defaults to the `dagre` layout. Mermaid 12's own default, ELK, adds a ~450 KiB (gzip) chunk to every page with a flowchart. Opt into ELK per diagram when a dense graph needs it:

````md
```mermaid
---
config:
  layout: elk
---
flowchart LR
  A --> B
```
````

### Gotchas

- **Prettier and math:** Prettier treats `*`/`_` inside inline math (`$S^*$`) as emphasis and corrupts it, so `src/content/` is in `.prettierignore`.
- **MDX:** `{` and `<` in prose are JSX. Escape them, or keep math in `$...$` and code in backticks.
- **Publishing is day-granular:** a post with a future `pubDatetime` is hidden in production builds until that day (site timezone `Asia/Seoul`), but visible in `pnpm dev`.

## Before publishing

The posts, projects, About page, and contributions are **sample scaffolding** (look for `SAMPLE CONTENT` / `TODO`):

1. Replace the LinkedIn URL and email in `astro-paper.config.ts` → `socials`.
2. Add `public/resume.pdf`.
3. Rewrite `src/content/pages/about.md` (experience, education).
4. Replace project facts and metrics with real, public-safe figures (relative metrics, generic component names).
5. Fill in the benchmark results table, verify the Faiss source references, and add your OpenSearch context.
6. Replace the template entries in `contributions.yaml` and set `draft: false`.

## License

- **AstroPaper Base Code:** Licensed under the **MIT License** (see [LICENSE](./LICENSE)).
- **Original Content & Custom Additions:** Blog posts, media, and custom modifications by Jace (Jaeseung) Lee are © 2026 Jace (Jaeseung) Lee unless explicitly released under another license.
