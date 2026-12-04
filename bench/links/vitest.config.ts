import { execSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { defineConfig, mergeConfig } from "vitest/config";
import base from "../../vitest.config.ts";

// The suite's config, pointed at where links land: run by hand, never in
// CI (`bun run bench:links`; README.md says how). The PDFs are whatever is
// under DIR, in folders or not: they are not ours to commit.
const DIR = ".vitest/bench/links";

/** Every PDF under `dir`, by its path from `DIR`, in order. */
function pdfs(dir: string): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .flatMap((e) =>
      e.isDirectory()
        ? pdfs(join(dir, e.name))
        : /\.pdf$/i.test(e.name)
          ? [relative(DIR, join(dir, e.name))]
          : [],
    )
    .sort();
}

const rev = (() => {
  try {
    const sha = execSync("git rev-parse --short HEAD").toString().trim();
    const dirty = execSync("git status --porcelain").toString().trim();
    return dirty ? `${sha}+changes` : sha;
  } catch {
    return "unknown";
  }
})();

const config = mergeConfig(
  base,
  defineConfig({
    define: { __LINKS__: JSON.stringify({ rev, dir: DIR, files: pdfs(DIR) }) },
    test: { fileParallelism: false },
  }),
);
// Replaced, not merged: merging appends to the suite's.
config.test.include = ["bench/links/**/*.test.ts"];
export default config;
