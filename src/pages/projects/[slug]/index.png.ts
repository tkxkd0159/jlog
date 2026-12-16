import type { APIRoute } from "astro";
import type { Project } from "@/utils/projects";
import { getProjectSlug, getSortedProjects } from "@/utils/projects";
import { renderArticleOgImage } from "@/utils/renderArticleOgImage";
import config from "@/config";

export async function getStaticPaths() {
  if (!config.features.dynamicOgImage) {
    return [];
  }

  const projects = await getSortedProjects();
  return projects
    .filter(project => !project.data.ogImage)
    .map(project => ({
      params: { slug: getProjectSlug(project.id) },
      props: project,
    }));
}

export const GET: APIRoute<Project> = async ({ props, url }) => {
  return renderArticleOgImage({
    title: props.data.title,
    bylinePrefix: "Case study ·",
    byline: props.data.role,
    url,
  });
};
