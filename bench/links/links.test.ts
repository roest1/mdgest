/** Where a link within a document lands, checked against what the document
 *  says of itself. A PDF's outline names each entry and gives its place:
 *  followed to a block and back to its heading the way `links.ts` follows a
 *  link, that place should be under a heading of the entry's words. And a
 *  LaTeX document names its sections' places `section.3.2`: a link to one
 *  should be under the heading numbered 3.2.
 *
 * The PDFs are whatever is under `.vitest/bench/links/`; README.md says how
 * to run it and read it. */

import { afterAll, test } from "vitest";
import { commands } from "vitest/browser";
import {
  overlapY,
  type Analysis,
  type Block,
  type Destination,
} from "src/lib/analysis";
import { landing } from "src/lib/links";
import { openPdf, type PDFDocumentProxy } from "src/lib/pdf";
import { destinationOf, readPage } from "src/lib/read";
import { structure, type ReadPage } from "src/lib/structure";

declare const __LINKS__: { rev: string; dir: string; files: string[] };
const { rev, dir, files } = __LINKS__;
const RESULTS = `${dir}/results.txt`;
const MISSES = `${dir}/misses.json`;
/** At most this many documents, when set: a slice while working on one thing. */
const limit = Number(import.meta.env.VITE_LINKS_LIMIT ?? "") || Infinity;
/** Only the documents whose paths match, when set. */
const only = import.meta.env.VITE_LINKS
  ? new RegExp(import.meta.env.VITE_LINKS as string)
  : null;

/** What a check came to:
 *  - `heading`: the place is under the heading it should be -- the link the
 *    markdown writes is right;
 *  - `unheaded`: the place lands on the block it should, but the reader did
 *    not make that block a heading, so the link goes to the one before;
 *  - `page`: it names only a page -- no place on it, or one above all it
 *    holds -- and the page's first block is not under the heading named:
 *    a book's bookmarks often do, and the PDF says no more than that;
 *  - `early`: the place is above the heading named, which is further down
 *    the same page: the PDF's own place is wrong, and a viewer stops short
 *    of the heading the same way;
 *  - `wrong`: it lands elsewhere;
 *  - `nowhere`: on no block, or under no heading. */
type Verdict = "heading" | "unheaded" | "page" | "early" | "wrong" | "nowhere";
const VERDICTS: Verdict[] = [
  "heading",
  "unheaded",
  "page",
  "early",
  "wrong",
  "nowhere",
];

interface Check {
  /** Where the expectation comes from: an outline entry, or a section's
   *  name. */
  by: "outline" | "named";
  expect: string;
  to: Destination;
  landed: string | null;
  heading: string | null;
  verdict: Verdict;
}

/** Letters and digits only, lower case: what two titles are compared by. */
const norm = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

/** How many characters `a` and `b` differ by: insertions, deletions and
 *  substitutions. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(
        row[j] + 1,
        next[j - 1] + 1,
        row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    row = next;
  }
  return row[b.length];
}

/** Whether `text` reads as the outline entry `title`, once both are
 *  letters and digits only: the same, near enough -- a bookmark's title
 *  drops what its font cannot say, "Poincar" for "Poincaré", "t(x)" for
 *  "πt(x)" -- or with the number a bookmark leaves out before it, "1
 *  Introduction" for "Introduction". */
function titled(title: string): (text: string) => boolean {
  const bare = (x: string) => norm(x.replace(NUMBER, ""));
  const t = norm(title);
  const tb = bare(title);
  return (text) => {
    const whole = norm(text);
    if (!t || !whole) return false;
    const near = (a: string, b: string) =>
      !!b && distance(a, b) <= Math.max(1, Math.floor(0.15 * b.length));
    return (
      near(whole, t) ||
      near(bare(text), tb) ||
      near(whole.slice(-t.length), t) ||
      (tb.length >= 12 && whole.includes(tb.slice(0, 12))) ||
      // A heading run into its paragraph: "5.1. Cliques. We first…".
      (tb.length >= 5 && bare(text).startsWith(tb))
    );
  };
}

/** A section's number before its title: "3.", "2.1", "IV.", "Chapter 2",
 *  and IEEE's "II-A2" in a bookmark where the page prints "2)". */
const NUMBER =
  /^\s*(?:(?:chapter|section|appendix|part)\s+)?(?:\d+(?:\.\d+)*|[IVXL]+(?:-[A-Z]\d*(?:\.\d+)?)?|[A-Z]|\d+\))[.)]?\s+/i;

/** Whether `text` opens with section number `n`, `3.2` -- and not 3.21 or
 *  3.2.1 -- maybe after "Chapter" or "Section". */
function numbered(n: string): (text: string) => boolean {
  const [top, ...rest] = n.split(".");
  // The top level in either figures: IEEE's styles number sections II, III.
  const first = `(?:${top}|${roman(Number(top))})`;
  const re = new RegExp(
    `^(?:chapter|section|appendix)?\\s*${[first, ...rest].join("\\.")}(?![.]?\\d)`,
    "i",
  );
  return (text) => re.test(text.trim());
}

/** `n` in Roman numerals, up to 39. */
function roman(n: number): string {
  const tens = "X".repeat(Math.floor(n / 10));
  const ones = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX"];
  return tens + ones[n % 10];
}

/** The heading `block` is under, itself included: the nearest before it
 *  in reading order, as the analysis has them. */
function headingUnder(order: Block[], at: Map<string, number>, block: Block) {
  for (let i = at.get(block.id)!; i >= 0; i--)
    if (order[i].role === "heading") return order[i];
  return null;
}

/** The text of the row `block` is on: the blocks of its page beside it,
 *  left to right -- a heading's number and its words can be read as two. */
function rowOf(analysis: Analysis, block: Block): string {
  const page = analysis.pages.find((p) => p.n === block.page)!;
  // Not what runs down the margin past many rows -- arXiv's stamp.
  return page.blocks
    .filter(
      (b) =>
        b.box.h < 3 * block.box.h + 12 &&
        overlapY(b.box, block.box) > 0.5 * Math.min(b.box.h, block.box.h),
    )
    .sort((a, b) => a.box.x - b.box.x)
    .map((b) => `${b.marker} ${b.text}`.trim())
    .join(" ");
}

function check(
  analysis: Analysis,
  order: Block[],
  at: Map<string, number>,
  by: Check["by"],
  expect: string,
  matches: (text: string) => boolean,
  to: Destination,
): Check {
  const landed = landing(analysis, to);
  const heading = landed ? headingUnder(order, at, landed) : null;
  const row = landed ? rowOf(analysis, landed) : "";
  // The heading of the place's own page, or the next where it lands past
  // everything on its own: one of the same words pages back is another.
  const near =
    heading !== null && heading.page >= to.page && heading.page <= to.page + 1;
  const sameRow =
    heading !== null &&
    landed !== null &&
    heading.page === landed.page &&
    overlapY(heading.box, landed.box) > 0;
  // A place above everything its page holds names only the page.
  const page = analysis.pages.find((p) => p.n === to.page);
  const below =
    to.y !== null &&
    !!page?.blocks.some(
      (b) =>
        b.box.y > to.y! &&
        (b.role === "heading" ? matches(`${b.marker} ${b.text}`) : false),
    );
  const onlyPage =
    to.y === null || !page?.blocks.some((b) => b.box.y < to.y! - 1);
  const verdict: Verdict = !landed
    ? "nowhere"
    : near &&
        (matches(`${heading.marker} ${heading.text}`) ||
          (sameRow && matches(row)))
      ? "heading"
      : matches(`${landed.marker} ${landed.text}`) || matches(row)
        ? "unheaded"
        : onlyPage
          ? "page"
          : below
            ? "early"
            : heading
              ? "wrong"
              : "nowhere";
  return {
    by,
    expect,
    to,
    landed: row.slice(0, 80) || null,
    heading: heading?.text.slice(0, 80) ?? null,
    verdict,
  };
}

interface OutlineEntry {
  title: string;
  dest: string | unknown[] | null;
  items: OutlineEntry[];
}

/** A section's place as LaTeX's hyperref names it, and its number. */
const SECTION = /^(?:sub)*section\.(\d+(?:\.\d+)*)$|^chapter\.(\d+)$/;

async function measure(pdf: PDFDocumentProxy) {
  const pages: ReadPage[] = [];
  const named = new Set<string>();
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    for (const a of (await page.getAnnotations()) as {
      subtype?: string;
      dest?: unknown;
    }[])
      if (a.subtype === "Link" && typeof a.dest === "string") named.add(a.dest);
    pages.push((await readPage(page, pdf)).page);
  }
  const analysis = structure(pages);
  const order = analysis.pages.flatMap((p) => p.blocks);
  const at = new Map(order.map((b, i) => [b.id, i]));
  const checks: Check[] = [];

  const outline = ((await pdf.getOutline()) ?? []) as OutlineEntry[];
  const walk = async (entries: OutlineEntry[]) => {
    for (const e of entries) {
      const to = e.dest ? await destinationOf(pdf, e.dest) : null;
      if (to && e.title.trim())
        checks.push(
          check(analysis, order, at, "outline", e.title, titled(e.title), to),
        );
      await walk(e.items ?? []);
    }
  };
  await walk(outline);

  for (const name of [...named].sort()) {
    const m = SECTION.exec(name);
    const n = m?.[1] ?? m?.[2];
    if (!n) continue;
    const to = await destinationOf(pdf, name);
    if (to)
      checks.push(check(analysis, order, at, "named", name, numbered(n), to));
  }

  // What the markdown writes: blocks that link within the document, and how
  // many of those go to a heading.
  const sources = order.filter((b) => b.to);
  const headed = sources.filter((b) => {
    const on = landing(analysis, b.to!);
    return on && headingUnder(order, at, on);
  }).length;
  return { pages: pdf.numPages, checks, links: sources.length, headed };
}

/** Each kind of check's verdicts counted: how many go to the right
 *  heading, of all; then how many land on the right block, of those that
 *  name more than a page and name it right -- what this measures, where the first also counts
 *  the reader's headings -- then the rest. */
function tally(checks: Check[]): string {
  if (!checks.length) return "none";
  const count = (v: Verdict) => checks.filter((c) => c.verdict === v).length;
  const pct = (n: number, of: number) =>
    of ? `${((100 * n) / of).toFixed(1)}%` : "-";
  const right = count("heading");
  const placed = right + count("unheaded");
  const placeable = checks.length - count("page") - count("early");
  const rest = VERDICTS.slice(1)
    .map((v) => [v, count(v)] as const)
    .filter(([, n]) => n)
    .map(([v, n]) => `${n} ${v}`);
  return (
    `heading ${right}/${checks.length} (${pct(right, checks.length)}), ` +
    `placed ${placed}/${placeable} (${pct(placed, placeable)})` +
    (rest.length ? ` [${rest.join(", ")}]` : "")
  );
}

let log: string | null = null;
async function say(line: string) {
  console.log(line);
  log ??= await commands.readFile(RESULTS).catch(() => "");
  log += `${line}\n`;
  await commands.writeFile(RESULTS, log);
}

const all: (Check & { group: string })[] = [];
const misses: Record<string, Check[]> = {};
let links = 0;
let headed = 0;

const picked = files.filter((f) => !only || only.test(f)).slice(0, limit);

test.skipIf(picked.length === 0)("the run's header", async () => {
  await say(
    `\n${new Date().toISOString()} ${rev}: ${picked.length} documents under ${dir}`,
  );
});

for (const file of picked) {
  test(
    file,
    async () => {
      const bytes = await (
        await fetch(
          `/${dir}/${file.split("/").map(encodeURIComponent).join("/")}`,
        )
      ).arrayBuffer();
      const task = openPdf(new Uint8Array(bytes));
      try {
        const pdf = await task.promise;
        const got = await measure(pdf);
        const group = file.includes("/")
          ? file.slice(0, file.lastIndexOf("/"))
          : ".";
        all.push(...got.checks.map((c) => ({ ...c, group })));
        links += got.links;
        headed += got.headed;
        const missed = got.checks.filter((c) => c.verdict !== "heading");
        if (missed.length) misses[file] = missed.slice(0, 40);
        const by = (k: Check["by"]) => got.checks.filter((c) => c.by === k);
        await say(
          `  ${file} (${got.pages} pages): outline ${tally(by("outline"))}; named ${tally(by("named"))}; links in the markdown ${got.headed}/${got.links} go to a heading`,
        );
      } catch (cause) {
        await say(`  ${file}: not read: ${String(cause)}`);
      } finally {
        await task.destroy();
      }
    },
    900_000,
  );
}

afterAll(async () => {
  if (!picked.length) return;
  const line = (name: string, checks: Check[]) => {
    const by = (k: Check["by"]) => checks.filter((c) => c.by === k);
    return `  ${name}: outline ${tally(by("outline"))}; named ${tally(by("named"))}`;
  };
  for (const group of [...new Set(all.map((c) => c.group))].sort())
    await say(
      line(
        group,
        all.filter((c) => c.group === group),
      ),
    );
  await say(
    `${line("all", all)}; links in the markdown ${headed}/${links} go to a heading`,
  );
  await commands.writeFile(MISSES, `${JSON.stringify(misses, null, 1)}\n`);
});
