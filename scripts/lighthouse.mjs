import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { parseArgs, promisify } from "node:util";
import { preview } from "astro";

const run = promisify(execFile);
const lighthouseCli = createRequire(import.meta.url).resolve(
  "lighthouse/cli/index.js"
);
const defaultRoutes = [
  "/",
  "/posts/",
  "/posts/designing-a-distributed-rust-execution-platform-for-cosmonaut/",
  "/projects/managed-mongodb-platform/",
  "/posts/atomic-publication-and-revision-pinned-retrieval-in-managed-rag/",
];

const { values, positionals } = parseArgs({
  options: { runs: { type: "string", default: "3" } },
  allowPositionals: true,
});
const runs = Number(values.runs);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new Error("--runs must be a positive integer.");
}

const routes = positionals.length ? positionals : defaultRoutes;
const outputRoot = ".astro/lighthouse";
await mkdir(outputRoot, { recursive: true });
const outputDir = await mkdtemp(join(outputRoot, "run-"));
const server = await preview({ server: { host: "127.0.0.1", port: 0 } });

try {
  const base = new URL(server.urls.local[0]);
  const urls = routes.map(route => {
    const url = new URL(route, base);
    if (!route.startsWith("/") || url.origin !== base.origin) {
      throw new Error(`Expected a local site path, received ${route}`);
    }
    return url;
  });

  process.stdout.write(`Lighthouse reports in ${outputDir}\n`);
  for (let attempt = 1; attempt <= runs; attempt++) {
    for (const device of ["mobile", "desktop"]) {
      const preset = device === "desktop" ? ["--preset=desktop"] : [];
      for (const [index, url] of urls.entries()) {
        const slug = url.pathname
          .replace(/[^a-z0-9]+/gi, "-")
          .replace(/^-|-$/g, "");
        const output = join(
          outputDir,
          `${index + 1}-${slug || "home"}-${device}-${attempt}`
        );
        await run(process.execPath, [
          lighthouseCli,
          url.href,
          ...preset,
          "--chrome-flags=--headless=new --disable-extensions",
          "--quiet",
          "--output=json",
          "--output=html",
          `--output-path=${output}`,
        ]);
        const { categories, audits } = JSON.parse(
          await readFile(`${output}.report.json`, "utf8")
        );
        if (audits["http-status-code"].score !== 1) {
          throw new Error(
            `Lighthouse reported an unsuccessful HTTP status for ${url.pathname}`
          );
        }
        const scores = Object.values(categories).map(({ title, score }) =>
          score === null
            ? `${title} N/A`
            : `${title} ${Math.round(score * 100)}`
        );
        process.stdout.write(
          `${device} ${attempt}/${runs} ${routes[index]} ${scores.join(", ")}\n`
        );
      }
    }
  }
} finally {
  await server.stop();
}
