import { POST_TYPES } from "@/content.config";

export type PostType = (typeof POST_TYPES)[number];

export const POST_TYPE_LABELS: Record<PostType, string> = {
  "system-design": "System Design",
  "deep-dive": "Deep Dive",
  benchmark: "Benchmark",
  "engineering-insights": "Engineering Insights",
};

export const POST_TYPE_DESCRIPTIONS: Record<PostType, string> = {
  "system-design":
    "Architecture, distributed protocols, technical decision-making, and explicit trade-offs.",
  "deep-dive":
    "Source-code analysis, algorithmic internals, and low-level system behavior.",
  benchmark:
    "Reproducible experiments, profiling, and quantitative performance comparisons.",
  "engineering-insights":
    "Production lessons, incident postmortems, anti-patterns, and engineering judgment.",
};

/** Tab order on /posts/. */
export const POST_TYPE_ORDER: readonly PostType[] = POST_TYPES;
