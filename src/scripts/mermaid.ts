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

// Keep the overview in the article, with a scrollable 1:1 view for wide diagrams.
const diagramSizes = new ResizeObserver(entries => {
  for (const { target, contentRect } of entries) {
    const svg = target.querySelector("svg");
    const button = target.querySelector("button");
    if (!svg || !button) continue;
    button.hidden = svg.viewBox.baseVal.width <= contentRect.width;
    if (button.hidden) target.removeAttribute("data-full-size");
    button.textContent = target.hasAttribute("data-full-size")
      ? "Fit to width"
      : "View full size";
  }
});

function enableFullSize(node: HTMLElement) {
  const svg = node.querySelector("svg");
  if (!svg) return;
  svg.style.setProperty("--diagram-width", `${svg.viewBox.baseVal.width}px`);
  const button = document.createElement("button");
  button.type = "button";
  button.hidden = true;
  button.setAttribute("aria-controls", svg.id);
  button.addEventListener("click", () => {
    const full = node.toggleAttribute("data-full-size");
    button.textContent = full ? "Fit to width" : "View full size";
    node.scrollTo(0, 0);
  });
  node.prepend(button);
  diagramSizes.observe(node);
}

async function render(): Promise<void> {
  diagramSizes.disconnect();
  const nodes = Array.from(document.querySelectorAll<HTMLElement>(SELECTOR));
  if (nodes.length === 0) return;

  const theme = currentTheme();
  const mermaid = await loadMermaid();
  const fontFamily =
    getComputedStyle(document.documentElement)
      .getPropertyValue("--font-google-sans-code")
      .trim() || "monospace";

  // Mermaid measures text once. A late font swap can push labels outside
  // their SVG bounds, especially on a first visit.
  await document.fonts.ready;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: theme === "dark" ? "dark" : "neutral",
    darkMode: theme === "dark",
    fontFamily,
    sequence: {
      wrap: true,
      actorFontFamily: fontFamily,
      noteFontFamily: fontFamily,
      messageFontFamily: fontFamily,
    },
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
      // Static node diagrams need no tooltip handlers. Mermaid 12 calls a
      // missing D3 transition on mouseout even on nodes without titles.
      if (
        !node.querySelector("g.node") ||
        node.querySelector("g.node[title], .clickable")
      ) {
        bindFunctions?.(node);
      }
      enableFullSize(node);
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
