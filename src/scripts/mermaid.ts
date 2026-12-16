/**
 * Client-side Mermaid rendering for `<pre class="mermaid">` blocks emitted by
 * `remarkMermaid`.
 *
 * - Mermaid (large, code-split) is imported lazily, only on pages that
 *   contain a diagram.
 * - Re-renders when AstroPaper's `data-theme` value changes, so diagrams
 *   follow the light/dark toggle.
 * - Works with Astro's ClientRouter (`astro:page-load` fires on every visit).
 *
 * Uses `mermaid.render()` with our own monotonic ids instead of
 * `mermaid.run()`: run() derives SVG ids from `Date.now()`, so two diagrams
 * rendered within the same millisecond share an id and draw into one SVG.
 */
import type { Mermaid } from "mermaid";

const SELECTOR = "pre.mermaid";

let mermaidModule: Promise<Mermaid> | undefined;
let queue: Promise<void> = Promise.resolve();
let renderedTheme: string | undefined;
let nextId = 0;

function loadMermaid(): Promise<Mermaid> {
  mermaidModule ??= import("mermaid").then(m => m.default);
  return mermaidModule;
}

function currentTheme(): string {
  return document.documentElement.getAttribute("data-theme") ?? "light";
}

async function render(): Promise<void> {
  const nodes = Array.from(document.querySelectorAll<HTMLElement>(SELECTOR));
  if (nodes.length === 0) return;

  const theme = currentTheme();
  const mermaid = await loadMermaid();
  const fontFamily =
    getComputedStyle(document.documentElement)
      .getPropertyValue("--font-google-sans-code")
      .trim() || "monospace";

  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: theme === "dark" ? "dark" : "neutral",
    darkMode: theme === "dark",
    fontFamily,
    // Mermaid 12 defaults to ELK, a ~1.5 MB chunk (~450 KiB gzip) fetched for
    // every flowchart. dagre is far lighter; opt into ELK per diagram with
    // `---\nconfig:\n  layout: elk\n---` when a graph needs it.
    layout: "dagre",
  });

  for (const node of nodes) {
    // Keep the original source: rendering replaces the text with an <svg>.
    const source = (node.dataset.source ??= node.textContent ?? "");
    try {
      const { svg, bindFunctions } = await mermaid.render(
        `mermaid-svg-${nextId++}`,
        source
      );
      node.innerHTML = svg;
      bindFunctions?.(node);
      node.removeAttribute("data-error");
    } catch (error) {
      // Show the source so a broken diagram is visible, not silently blank.
      node.textContent = source;
      node.dataset.error = error instanceof Error ? error.message : "error";
    }
    node.setAttribute("data-processed", "true");
  }

  renderedTheme = theme;
  // The theme flipped while we were rendering: catch up.
  if (currentTheme() !== theme) scheduleRender();
}

/** Serialise renders so a theme toggle mid-render can't interleave. */
function scheduleRender(): void {
  queue = queue.then(render).catch(error => {
    // eslint-disable-next-line no-console -- surface render failures to authors
    console.error("[mermaid] render failed", error);
  });
}

document.addEventListener("astro:page-load", () => {
  renderedTheme = undefined;
  scheduleRender();
});

// theme.ts re-applies the same `data-theme` on every load; only a real change
// should trigger a re-render.
new MutationObserver(() => {
  if (renderedTheme === undefined || renderedTheme === currentTheme()) return;
  if (document.querySelector(SELECTOR)) scheduleRender();
}).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ["data-theme"],
});
