import { existsSync } from "node:fs";
import { join } from "node:path";
import { getCollection, getEntry } from "astro:content";
import { postFilter } from "./postFilter";
import { projectFilter } from "./projects";

/**
 * Staged rollout: a navigation item (and its index page) is published only
 * when backed by finished content. Everything here is evaluated at build time.
 */
export async function getPublishedSections() {
  const [posts, projects, contributions, about] = await Promise.all([
    getCollection("posts", postFilter),
    getCollection("projects", projectFilter),
    getCollection("contributions", ({ data }) => !data.draft),
    getEntry("pages", "about"),
  ]);

  return {
    about: about !== undefined,
    projects: projects.length > 0,
    posts: posts.length > 0,
    contributions: contributions.length > 0,
  };
}

export const RESUME_FILE = "resume.pdf";

/**
 * The Resume CTA is rendered only when `public/resume.pdf` exists, so the site
 * never links to a 404. Builds run from the project root.
 */
export function hasResume() {
  return existsSync(join(process.cwd(), "public", RESUME_FILE));
}
