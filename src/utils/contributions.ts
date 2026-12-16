import { getCollection, type CollectionEntry } from "astro:content";
import { CONTRIBUTION_CATEGORIES } from "@/content.config";

export type Contribution = CollectionEntry<"contributions">;
export type ContributionCategory = (typeof CONTRIBUTION_CATEGORIES)[number];

/** Section metadata for /contributions/ — `anchor` is the spec'd fragment. */
export const CONTRIBUTION_SECTIONS: Record<
  ContributionCategory,
  { anchor: string; title: string; description: string }
> = {
  "open-source": {
    anchor: "open-source",
    title: "Open Source",
    description:
      "Maintained repositories, upstream contributions, notable PRs, and RFCs.",
  },
  talk: {
    anchor: "talks",
    title: "Talks",
    description: "Conferences, meetups, internal tech talks, and workshops.",
  },
  publication: {
    anchor: "publications",
    title: "Publications",
    description:
      "Research papers, external engineering blog posts, and patents.",
  },
};

export async function getSortedContributions() {
  const entries = await getCollection(
    "contributions",
    ({ data }) => !data.draft
  );
  return entries.sort((a, b) => b.data.date.getTime() - a.data.date.getTime());
}

/** Non-empty sections only, in spec order. */
export async function getContributionSections() {
  const entries = await getSortedContributions();
  return CONTRIBUTION_CATEGORIES.map(category => ({
    category,
    ...CONTRIBUTION_SECTIONS[category],
    entries: entries.filter(({ data }) => data.category === category),
  })).filter(section => section.entries.length > 0);
}

export async function getHighlightedContributions(limit = 3) {
  const entries = await getSortedContributions();
  return entries.filter(({ data }) => data.featured).slice(0, limit);
}

const monthFormatter = new Intl.DateTimeFormat("en", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

export function formatContributionDate(date: Date) {
  return monthFormatter.format(date);
}
