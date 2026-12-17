/**
 * Client-side Mermaid rendering for `<pre class="mermaid">` blocks emitted by
 * `remarkMermaid`.
 *
 * - Mermaid (large, code-split) is imported lazily, only on pages that
 *   bring a diagram near the viewport.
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
let initializedTheme: string | undefined;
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

function initialize(mermaid: Mermaid, theme: string) {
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

  initializedTheme = theme;
}

async function render(node: HTMLElement, source: string) {
  if (!node.isConnected) return;
  const mermaid = await loadMermaid();
  // A late font swap can push labels outside the measured SVG bounds.
  await document.fonts.ready;
  if (!node.isConnected) return;

  const theme = currentTheme();
  if (node.dataset.renderedTheme === theme) return;
  if (initializedTheme !== theme) initialize(mermaid, theme);

  const { svg, bindFunctions } = await mermaid.render(
    `mermaid-svg-${nextId++}`,
    source
  );
  if (!node.isConnected) return;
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
  node.dataset.renderedTheme = theme;
  node.setAttribute("data-processed", "true");
}

// Mermaid shares state across renders. Serialize work even on a theme change.
function scheduleRender(node: HTMLElement) {
  const source = (node.dataset.source ??= node.textContent ?? "");
  queue = queue
    .then(() => render(node, source))
    .catch(error => {
      // Keep the source readable if the module or diagram fails to load.
      node.textContent = source;
      node.dataset.error = error instanceof Error ? error.message : "error";
      node.removeAttribute("data-rendered-theme");
      node.setAttribute("data-processed", "true");
    });
}

const nearby = new IntersectionObserver(
  entries => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting || !(target instanceof HTMLElement)) continue;
      nearby.unobserve(target);
      scheduleRender(target);
    }
  },
  { rootMargin: "600px 0px" }
);

document.addEventListener("astro:before-swap", () => {
  nearby.disconnect();
  diagramSizes.disconnect();
});

document.addEventListener("astro:page-load", () => {
  document.querySelectorAll(SELECTOR).forEach(node => nearby.observe(node));
});

// Only refresh diagrams already requested, including any still rendering.
new MutationObserver(records => {
  if (records[0].oldValue === currentTheme()) return;
  document
    .querySelectorAll<HTMLElement>(`${SELECTOR}[data-source]`)
    .forEach(scheduleRender);
}).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ["data-theme"],
  attributeOldValue: true,
});
