// @ts-check
import { defineEcConfig } from "astro-expressive-code";
import { pluginLineNumbers } from "@expressive-code/plugin-line-numbers";
import { pluginCollapsibleSections } from "@expressive-code/plugin-collapsible-sections";

/**
 * Expressive Code config. Lives in its own file (instead of astro.config.ts)
 * so the `<Code />` component in MDX picks up the same settings.
 *
 * Authoring cheatsheet (fence meta):
 *   ```ts title="scheduler.ts" {3-5} ins={8} del={7} "word"
 *   ```ts showLineNumbers startLineNumber=40 collapse={1-12}
 *   ```diff lang="go"
 *   ```bash frame="terminal"   (shell langs get a terminal frame automatically)
 */
export default defineEcConfig({
  plugins: [pluginLineNumbers(), pluginCollapsibleSections()],
  // First theme = dark, second = light; both are switched by AstroPaper's
  // `data-theme` attribute on <html> instead of `prefers-color-scheme`, so the
  // header toggle and code blocks always agree.
  themes: ["github-dark", "github-light"],
  themeCssSelector: theme => `[data-theme="${theme.type}"]`,
  useDarkModeMediaQuery: false,
  defaultProps: {
    showLineNumbers: false,
    wrap: false,
    overridesByLang: {
      "bash,sh,shell,zsh,console,powershell": { frame: "terminal" },
    },
  },
  styleOverrides: {
    borderRadius: "0.375rem",
    codeFontFamily: "var(--font-google-sans-code), ui-monospace, monospace",
    uiFontFamily: "var(--font-google-sans-code), ui-sans-serif, system-ui, sans-serif",
    codeFontSize: "0.875rem",
    frames: {
      shadowColor: "transparent",
    },
  },
});
