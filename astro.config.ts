import {
  defineConfig,
  envField,
  fontProviders,
  svgoOptimizer,
} from "astro/config";
import tailwindcss from "@tailwindcss/vite";
import expressiveCode from "astro-expressive-code";
import mdx from "@astrojs/mdx";
import sitemap from "@astrojs/sitemap";
import { rehypeHeadingIds, unified } from "@astrojs/markdown-remark";
import rehypeCallouts from "rehype-callouts";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { remarkBarChart } from "./src/utils/remarkBarChart";
import { remarkMermaid } from "./src/utils/remarkMermaid";
import { rehypeArticle } from "./src/utils/rehypeArticle";
import { rehypeTableWrapper } from "./src/utils/rehypeTableWrapper";
import {
  inlineTocDeprecation,
  rehypeInlineToc,
} from "./src/utils/rehypeInlineToc";
import config from "./astro-paper.config";

export default defineConfig({
  site: config.site.url,
  // Matches the spec URLs (/about/, /posts/[slug]/) and keeps canonical URLs consistent.
  trailingSlash: "always",
  redirects: {
    "/posts/designing-a-credit-optimized-devsecops-pipeline/":
      "/posts/devsecops-from-commit-to-production/",
    "/projects/managed-ai-cloud-platform/":
      "/projects/managed-ai-infrastructure-platform/",
  },
  integrations: [
    // Must come before mdx(). Appends its rehype plugin to the end of the
    // unified() processor below, i.e. after rehype-katex has already consumed
    // ```math fences. Config lives in ec.config.mjs.
    expressiveCode(),
    mdx(),
    sitemap({
      filter: page =>
        config.features?.showArchives !== false || !/\/archives\/?$/.test(page),
    }),
    inlineTocDeprecation(),
  ],
  i18n: {
    locales: ["en"],
    defaultLocale: "en",
    routing: {
      prefixDefaultLocale: false,
    },
  },
  markdown: {
    // Shared by .md and .mdx (MDX inherits markdown.processor).
    processor: unified({
      remarkPlugins: [remarkMath, remarkBarChart, remarkMermaid],
      rehypePlugins: [
        rehypeHeadingIds,
        rehypeInlineToc,
        rehypeArticle,
        rehypeCallouts,
        rehypeTableWrapper,
        [rehypeKatex, { strict: "ignore" }],
      ],
    }),
  },
  vite: {
    plugins: [tailwindcss()],
    build: {
      // Inline small page styles (notably the TOC) without embedding fonts.
      assetsInlineLimit: (path, content) =>
        path.endsWith(".css") ? content.length < 8 * 1024 : undefined,
    },
  },
  image: {
    layout: "constrained",
    // The article column is at most 46rem wide, with smaller gallery tiles.
    breakpoints: [384, 736, 1080, 1472],
  },
  fonts: [
    {
      name: "Google Sans Code",
      cssVariable: "--font-google-sans-code",
      provider: fontProviders.google(),
      fallbacks: ["monospace"],
      weights: ["300 700"],
      styles: ["normal", "italic"],
      formats: ["woff2"],
    },
    {
      // Satori needs static font files. Keep them out of the browser CSS.
      name: "Google Sans Code",
      cssVariable: "--font-og",
      provider: fontProviders.google(),
      weights: [400, 700],
      styles: ["normal"],
      formats: ["ttf"],
    },
  ],
  env: {
    schema: {
      PUBLIC_GOOGLE_SITE_VERIFICATION: envField.string({
        access: "public",
        context: "client",
        optional: true,
      }),
    },
  },
  experimental: {
    svgOptimizer: svgoOptimizer(),
  },
});
