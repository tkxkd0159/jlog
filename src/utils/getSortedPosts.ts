import type { CollectionEntry } from "astro:content";
import { postFilter } from "./postFilter";

/**
 * Returns posts that are eligible to be shown to users, newest publication
 * first. `updatedDatetime` is displayed as a freshness signal but does not
 * reorder the list, so a typo fix never bumps an old post to the top.
 *
 * Note: filtering respects drafts and scheduled posts via `postFilter()`.
 */
export function getSortedPosts(posts: CollectionEntry<"posts">[]) {
  return posts
    .filter(postFilter)
    .sort(
      (a, b) => b.data.pubDatetime.getTime() - a.data.pubDatetime.getTime()
    );
}

/**
 * Home "Selected Writing": featured posts first (highest signal), then the
 * most recent non-featured posts, capped at `limit`.
 */
export function getSelectedPosts(posts: CollectionEntry<"posts">[], limit = 3) {
  const sorted = getSortedPosts(posts);
  const featured = sorted.filter(({ data }) => data.featured);
  const recent = sorted.filter(({ data }) => !data.featured);
  return [...featured, ...recent].slice(0, limit);
}
