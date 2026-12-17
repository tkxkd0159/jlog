import { visit } from "unist-util-visit";

const hasLink = node => node.tagName === "a" || node.children?.some(hasLink);

export const rehypeArticle = () => (tree, file) => {
  visit(tree, "element", node => {
    if (node.tagName === "img") {
      // Lazy images can use their actual layout width, including gallery tiles.
      // Fall back to the padded article column in older browsers.
      if (file.data.astro?.localImagePaths?.includes(node.properties.src)) {
        node.properties.sizes ??=
          "auto, (min-width: 48rem) 46rem, calc(100vw - 2rem)";
      }
      return;
    }

    // The heading text names the permalink without a second announcement.
    const id = node.properties?.id;
    if (!id || !/^h[2-6]$/.test(node.tagName) || hasLink(node)) return;

    node.children = [
      {
        type: "element",
        tagName: "a",
        properties: {
          className: ["heading-link"],
          href: `#${id}`,
        },
        children: node.children,
      },
    ];
  });
};
