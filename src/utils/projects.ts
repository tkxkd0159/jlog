import { getCollection, type CollectionEntry } from "astro:content";
import { getRelativeLocaleUrl } from "astro:i18n";
import config from "@/config";

export type Project = CollectionEntry<"projects">;

/** Drafts never ship, not even in dev, mirroring `postFilter()`. */
export function projectFilter({ data }: Project) {
  return !data.draft;
}

/**
 * Featured projects first, then ongoing projects, then most recent end date,
 * then start date. "YYYY-MM" strings sort lexicographically in date order.
 */
export function sortProjects(projects: Project[]) {
  return [...projects].sort((a, b) => {
    if (a.data.featured !== b.data.featured) {
      return a.data.featured ? -1 : 1;
    }
    const endA = a.data.endDate ?? "9999-12";
    const endB = b.data.endDate ?? "9999-12";
    if (endA !== endB) return endB.localeCompare(endA);
    return b.data.startDate.localeCompare(a.data.startDate);
  });
}

export async function getSortedProjects() {
  const projects = await getCollection("projects", projectFilter);
  return sortProjects(projects);
}

export async function getFeaturedProjects(limit?: number) {
  const projects = await getSortedProjects();
  const featured = projects.filter(({ data }) => data.featured);
  return limit === undefined ? featured : featured.slice(0, limit);
}

/** Project ids are file names; slugs are flat (`/projects/[slug]/`). */
export function getProjectSlug(id: string) {
  return id.split("/").at(-1) ?? id;
}

export function getProjectUrl(
  id: string,
  locale: string | undefined = config.site.lang
) {
  return getRelativeLocaleUrl(locale, `projects/${getProjectSlug(id)}`);
}

const monthFormatter = new Intl.DateTimeFormat("en", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

function formatYearMonth(value: string) {
  const [year, month] = value.split("-").map(Number);
  return monthFormatter.format(new Date(Date.UTC(year, month - 1, 1)));
}

/** "Jan 2026 – Present" */
export function formatTimeline(startDate: string, endDate: string | null) {
  const end = endDate === null ? "Present" : formatYearMonth(endDate);
  return `${formatYearMonth(startDate)} – ${end}`;
}

export const PROJECT_TYPE_LABELS: Record<Project["data"]["type"], string> = {
  professional: "Professional",
  personal: "Personal",
};
