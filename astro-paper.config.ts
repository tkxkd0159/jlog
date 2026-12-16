import { defineAstroPaperConfig } from "./src/types/config";

export default defineAstroPaperConfig({
  site: {
    url: "https://jaece.dev/",
    title: "jaece.dev",
    description:
      "Engineering notes and case studies on distributed systems, search & retrieval, AI infrastructure, and platform engineering.",
    author: "jsl",
    profile: "https://jaece.dev/about/",
    ogImage: "default-og.jpg",
    lang: "en",
    timezone: "Asia/Seoul",
    dir: "ltr",
  },
  posts: {
    perPage: 10,
    perIndex: 3,
  },
  features: {
    lightAndDarkMode: true,
    dynamicOgImage: true,
    showArchives: true,
    showBackButton: true,
    editPost: { enabled: false },
    search: "pagefind",
    toc: true,
  },
  // Rendered as the contact CTAs on Home and About (see src/profile.ts).
  // TODO: replace the LinkedIn handle and email address with your own.
  socials: [
    { name: "github", url: "https://github.com/tkxkd0159" },
    { name: "linkedin", url: "https://www.linkedin.com/in/jace-jaeseung-lee-5a2a32139/" },
    { name: "mail", url: "mailto:tkxkd0159@gmail.com" },
  ],
  shareLinks: [
    {
      name: "linkedin",
      url: "https://www.linkedin.com/sharing/share-offsite/?url=",
    },
    { name: "x", url: "https://x.com/intent/post?url=" },
    { name: "mail", url: "mailto:?subject=See%20this%20post&body=" },
  ],
});
