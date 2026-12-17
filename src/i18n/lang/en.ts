import type { UIStrings } from "../types";

export default {
  nav: {
    home: "Home",
    posts: "Posts",
    projects: "Projects",
    contributions: "Contributions",
    tags: "Tags",
    about: "About",
    archives: "Archives",
    search: "Search",
  },
  post: {
    publishedAt: "Published at",
    updatedAt: "Updated",
    sharePostIntro: "Share this post:",
    sharePostOn: "Share this post on {{platform}}",
    sharePostViaEmail: "Share this post via email",
    tagLabel: "Tags",
    backToTop: "Back to top",
    tableOfContents: "Table of contents",
    goBack: "Go back",
    editPage: "Edit page",
    previousPost: "Previous Post",
    nextPost: "Next Post",
  },
  pagination: {
    prev: "Previous",
    next: "Next",
    page: "Page",
  },
  home: {
    socialLinks: "Social Links",
    featured: "Featured",
    recentPosts: "Recent Posts",
    allPosts: "All posts",
    featuredProjects: "Featured Projects",
    allProjects: "All projects",
    selectedWriting: "Selected Writing",
    highlightedContributions: "Highlighted Contributions",
    allContributions: "All contributions",
  },
  footer: {
    copyright: "Copyright",
    allRightsReserved: "All rights reserved.",
    rss: "RSS",
  },
  pages: {
    tagTitle: "Tag",
    tagDesc: "Projects and posts tagged",

    tagsTitle: "Tags",
    tagsDesc: "Technical domains and technologies across posts and projects.",

    postsTitle: "Posts",
    postsDesc:
      "First-hand design, implementation, experimentation, and production engineering analysis.",
    postsFilterLabel: "Filter posts by type",
    postsFilterAll: "All",

    projectsTitle: "Projects",
    projectsDesc:
      "Engineering case studies: scope, decisions, trade-offs, and measured outcomes.",
    projectsBack: "All projects",

    contributionsTitle: "Contributions",
    contributionsDesc: "Open source work, talks, and publications.",

    tagProjects: "Projects",
    tagPosts: "Posts",

    archivesTitle: "Archives",
    archivesDesc: "Every post, grouped by publication date.",

    searchTitle: "Search",
    searchDesc: "Search posts and project case studies.",
  },
  a11y: {
    skipToContent: "Skip to content",
    skipTableOfContents: "Skip table of contents",
    openMenu: "Open menu",
    closeMenu: "Close menu",
    toggleTheme: "Dark mode",
    searchPlaceholder: "Search posts and projects...",
    noResults: "No results found",
    goToPreviousPage: "Go to previous page",
    goToNextPage: "Go to next page",
  },
  notFound: {
    title: "404 Not Found",
    message: "Page Not Found",
    goHome: "Go back home",
  },
} satisfies UIStrings;
