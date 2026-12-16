import { defineCollection } from "astro:content";
import { z } from "astro/zod";
import { file, glob } from "astro/loaders";
import config from "@/config";

export const BLOG_PATH = "src/content/posts";
export const PROJECTS_PATH = "src/content/projects";

export const POST_TYPES = [
  "system-design",
  "deep-dive",
  "benchmark",
  "engineering-insights",
] as const;

export const PROJECT_TYPES = ["professional", "personal"] as const;

export const CONTRIBUTION_CATEGORIES = [
  "open-source",
  "talk",
  "publication",
] as const;

/** "YYYY-MM" */
const yearMonth = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Expected a "YYYY-MM" string');

const posts = defineCollection({
  loader: glob({ pattern: "**/[^_]*.{md,mdx}", base: `./${BLOG_PATH}` }),
  schema: ({ image }) =>
    z.object({
      title: z.string(),
      description: z.string(),
      pubDatetime: z.date(),
      // Signals freshness for deep dives & benchmarks.
      updatedDatetime: z.date().optional().nullable(),
      type: z.enum(POST_TYPES),
      tags: z.array(z.string()).default(["others"]),
      featured: z.boolean().default(false),
      draft: z.boolean().default(false),
      // Optional AstroPaper extras.
      author: z.string().default(config.site.author),
      ogImage: image().or(z.string()).optional(),
      canonicalURL: z.string().optional(),
      hideEditPost: z.boolean().optional(),
      hideToc: z.boolean().optional(),
      // An empty value means "not set", so the site timezone applies.
      timezone: z
        .string()
        .optional()
        .transform(tz => tz || undefined),
    }),
});

const projects = defineCollection({
  loader: glob({ pattern: "**/[^_]*.{md,mdx}", base: `./${PROJECTS_PATH}` }),
  schema: ({ image }) =>
    z
      .object({
        title: z.string(),
        description: z.string(),
        type: z.enum(PROJECT_TYPES),
        org: z.string(),
        role: z.string(),
        // One line, quantified. Shown on Home and the Projects index.
        impact: z.string(),
        startDate: yearMonth,
        // null renders as "Present".
        endDate: yearMonth.nullable().default(null),
        tags: z.array(z.string()).default([]),
        featured: z.boolean().default(false),
        draft: z.boolean().default(false),
        // Optional case-study header fields (Overview & TL;DR).
        domains: z.array(z.string()).default([]),
        stack: z.array(z.string()).default([]),
        outcomes: z.array(z.string()).max(3).default([]),
        ogImage: image().or(z.string()).optional(),
        canonicalURL: z.string().optional(),
        hideToc: z.boolean().optional(),
      })
      .refine(p => p.endDate === null || p.endDate >= p.startDate, {
        message: "endDate must not be earlier than startDate",
        path: ["endDate"],
      }),
});

const contributionLink = z.object({
  label: z.string(),
  url: z.url(),
});

const contributions = defineCollection({
  loader: file("src/content/contributions.yaml"),
  schema: z.object({
    category: z.enum(CONTRIBUTION_CATEGORIES),
    title: z.string(),
    url: z.url(),
    date: z.coerce.date(),
    // Repository, conference, journal, or publisher.
    venue: z.string().optional(),
    description: z.string().optional(),
    // Extra links, e.g. slides / video / RFC.
    links: z.array(contributionLink).default([]),
    tags: z.array(z.string()).default([]),
    featured: z.boolean().default(false),
    draft: z.boolean().default(false),
  }),
});

const pages = defineCollection({
  loader: glob({ pattern: "**/[^_]*.{md,mdx}", base: "./src/content/pages" }),
  schema: z.object({
    title: z.string(),
    description: z.string().optional(),
    ogImage: z.string().optional(),
    canonicalURL: z.string().optional(),
  }),
});

export const collections = { posts, projects, contributions, pages };
