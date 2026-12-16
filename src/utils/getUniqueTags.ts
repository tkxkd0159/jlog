import type { CollectionEntry } from "astro:content";
import { postFilter } from "./postFilter";
import { projectFilter } from "./projects";
import { slugifyStr } from "./slugify";

type Tag = {
  tag: string;
  tagName: string;
};

/**
 * Builds a de-duplicated, sorted tag list from posts and (optionally) projects.
 *
 * - Drafts and scheduled posts are excluded via `postFilter()`
 * - Draft projects are excluded via `projectFilter()`
 * - `tag` is the slug used in URLs; `tagName` is the original label for display
 * - Uniqueness is based on the slug (so differently-cased labels collapse)
 */
export function getUniqueTags(
  posts: CollectionEntry<"posts">[],
  projects: CollectionEntry<"projects">[] = []
) {
  const tags: Tag[] = [
    ...posts.filter(postFilter).flatMap(post => post.data.tags),
    ...projects.filter(projectFilter).flatMap(project => project.data.tags),
  ]
    .map(tag => ({ tag: slugifyStr(tag), tagName: tag }))
    .filter(
      (value, index, self) =>
        self.findIndex(tag => tag.tag === value.tag) === index
    )
    .sort((tagA, tagB) => tagA.tag.localeCompare(tagB.tag));
  return tags;
}
