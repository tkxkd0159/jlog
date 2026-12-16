import type { Code, Root } from "mdast";
import { visit } from "unist-util-visit";

/**
 * Turns ```mermaid fences into `<pre class="mermaid not-prose">…</pre>` before
 * Expressive Code sees them, so diagrams are not syntax-highlighted as code.
 * The diagram source stays as escaped text; `src/scripts/mermaid.ts` renders it
 * in the browser and re-renders when the theme changes.
 *
 * Uses `data.hName`/`hChildren` rather than a raw `html` node so the same
 * plugin works for `.md` and `.mdx` (MDX drops raw HTML nodes).
 */
export function remarkMermaid() {
  return (tree: Root) => {
    visit(tree, "code", (node: Code, index, parent) => {
      if (
        node.lang !== "mermaid" ||
        parent === undefined ||
        index === undefined
      )
        return;

      parent.children[index] = {
        // Unknown node type → mdast-util-to-hast falls back to `data.h*`.
        type: "mermaidDiagram",
        data: {
          hName: "pre",
          hProperties: { className: ["mermaid", "not-prose"] },
          hChildren: [{ type: "text", value: node.value }],
        },
      } as unknown as Code;
    });
  };
}
