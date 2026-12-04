/** Links within the document (`links.ts`, and `emit.ts` writing them): the
 *  heading ids are GitHub's, a place lands on the block it should, and a
 *  link follows its heading through a person's edits.
 *
 * That a drawn PDF's links are read and written is the reader cases'
 * (`cases/links.ts`); where links land in real documents is
 * `bench/links`'s. */

import GithubSlugger from "github-slugger";
import { expect, test } from "vitest";
import {
  ANALYSIS_FORMAT,
  READER,
  type Analysis,
  type Block,
  type Box,
  type Destination,
  type Page,
  type Role,
} from "src/lib/analysis";
import { blankEdits, type BlockEdit, type Edits } from "src/lib/edits";
import { emit } from "src/lib/emit";
import { landingOn, Slugger, slugOf } from "src/lib/links";

test("a heading's id is the one GitHub's own slugger gives it, repeats numbered on", () => {
  const titles = [
    "2.1 Agents",
    "1 Introduction 1",
    "Summary",
    "Summary",
    "summary-1",
    "Summary",
    "Hello, World!",
    "C++ & Rust: a comparison",
    "Über Straße",
    "snake_case and kebab-case",
    "  leading and trailing  ",
    "Ελληνικά και 日本語",
    "Émoji 🎉 heading",
    "What Is AI? (1.1)",
    "Tabs\tand  double  spaces",
    "",
    "Summary",
  ];
  const github = new GithubSlugger();
  const ours = new Slugger();
  expect(titles.map((t) => ours.slug(t))).toEqual(
    titles.map((t) => github.slug(t)),
  );
  expect(slugOf("2.1 Agents")).toBe("21-agents");
});

const box = (x: number, y: number, w: number, h: number): Box => ({
  x,
  y,
  w,
  h,
});

function block(
  id: string,
  text: string,
  at: Box,
  role: Role = "para",
  to?: Destination,
): Block {
  return {
    id,
    kind: "text",
    page: Number(id.slice(1, id.indexOf("b"))),
    box: at,
    lines: [],
    text,
    role,
    level: role === "heading" ? 1 : 0,
    depth: 0,
    bold: false,
    italic: false,
    marker: "",
    size: 10,
    font: "Body",
    picture: -1,
    ...(to ? { to } : {}),
  };
}

function page(n: number, blocks: Block[]): Page {
  return { n, width: 612, height: 792, lines: [], pictures: [], blocks };
}

test("a place lands on the block nearest below it, in its own column", () => {
  const p = page(2, [
    block("p2b0", "Left heading", box(72, 80, 200, 18), "heading"),
    block("p2b1", "Left text", box(72, 110, 230, 400)),
    block("p2b2", "Right text", box(330, 110, 230, 100)),
    block("p2b3", "Right heading", box(330, 230, 120, 18), "heading"),
    block("p2b4", "Centered", box(250, 560, 112, 18), "heading"),
  ]);
  const on = (x: number | null, y: number | null) =>
    landingOn(p, { page: 2, x, y })?.id ?? null;
  // A heading's place is at its top or a little above it.
  expect(on(72, 78)).toBe("p2b0");
  expect(on(72, 82)).toBe("p2b0");
  // In the right column: not the left column's text, which reaches down
  // past the place but is wholly left of it.
  expect(on(330, 226)).toBe("p2b3");
  // In the left column: the right column's heading is nearer below, but as
  // far right of the place as it is below.
  expect(on(72, 226)).toBe("p2b1");
  // A centered heading is right of the margin its place names.
  expect(on(72, 556)).toBe("p2b4");
  // A heading set centered, as amsart sets them, and the paragraph under
  // it in line with the margin the place names: the heading's row is
  // nearer.
  const centered = page(3, [
    block("p3b0", "1. Introduction", box(266, 327, 80, 10), "heading"),
    block("p3b1", "Definition 1.1. Given a cardinal", box(127, 345, 360, 40)),
  ]);
  expect(landingOn(centered, { page: 3, x: 127, y: 313 })?.id).toBe("p3b0");
  // A place raised to just under the line before, whose descenders reach
  // past it: that line is above it.
  const raised = page(4, [
    block("p4b0", "4", box(300, 40, 6, 9)),
    block("p4b1", "and section V concludes.", box(313, 600, 240, 54.2)),
    block("p4b2", "II. Encoder", box(327, 665, 200, 10), "heading"),
  ]);
  expect(landingOn(raised, { page: 4, x: 314, y: 654 })?.id).toBe("p4b2");
  // The page's number beside a place at its top is passed over.
  expect(landingOn(raised, { page: 4, x: 72, y: 38 })?.id).toBe("p4b1");
  expect(landingOn(raised, { page: 4, x: null, y: null })?.id).toBe("p4b1");
  // Nothing said of how far down: the page's first block.
  expect(on(null, null)).toBe("p2b0");
  expect(on(330, null)).toBe("p2b0");
  // Below everything on the page: nothing here.
  expect(on(72, 700)).toBeNull();
});

/** A document of a contents page and two pages of sections, the contents
 *  linked to the headings' tops; `more` adds pages. */
function doc(more: Page[] = []): Analysis {
  const to = (pageN: number, y: number): Destination => ({
    page: pageN,
    x: 72,
    y,
  });
  return {
    format: ANALYSIS_FORMAT,
    reader: READER,
    bodySize: 10,
    pages: [
      page(1, [
        block("p1b0", "Pumps", box(72, 100, 200, 12), "para", to(2, 78)),
        block("p1b1", "Gaskets", box(72, 124, 200, 12), "para", to(2, 300)),
        block("p1b2", "Valves", box(72, 148, 200, 12), "para", to(3, 78)),
      ]),
      page(2, [
        block("p2b0", "Pumps", box(72, 80, 200, 18), "heading"),
        block("p2b1", "Grease them.", box(72, 110, 400, 100)),
        block("p2b2", "Gaskets are kept dry.", box(72, 302, 400, 40)),
      ]),
      page(3, [
        block("p3b0", "Valves", box(72, 80, 200, 18), "heading"),
        block("p3b1", "Tag them.", box(72, 110, 400, 40)),
      ]),
      ...more,
    ],
  };
}

const withEdits = (blocks: Record<string, BlockEdit>): Edits => ({
  ...blankEdits(),
  blocks,
});

/** The markdown's first page: its contents lines. */
const contents = (md: { text: string }) =>
  md.text.split("\n---\n")[0].split("\n").filter(Boolean);

test("each contents line links to the heading its place is under", () => {
  const md = emit(doc(), "doc.assets/");
  expect(contents(md)).toEqual([
    "[Pumps](#pumps)",
    "[Gaskets](#pumps)",
    "[Valves](#valves)",
  ]);
  expect(md.blocks.p2b0.anchor).toBe("pumps");
  expect(md.blocks.p3b0.anchor).toBe("valves");
  expect(md.blocks.p2b1.anchor).toBeUndefined();
});

test("a document with no links within it gives its headings no ids", () => {
  const plain = doc();
  for (const b of plain.pages[0].blocks) delete b.to;
  const md = emit(plain, "doc.assets/");
  expect(md.blocks.p2b0.anchor).toBeUndefined();
  expect(contents(md)).toEqual(["Pumps", "Gaskets", "Valves"]);
});

test("a link follows its heading through edits: made one, corrected, hidden, deleted", () => {
  const d = doc();
  // The paragraph a link lands on made a heading: the link goes to it.
  const made = emit(
    d,
    "doc.assets/",
    withEdits({ p2b2: { role: "heading", level: 2 } }),
  );
  expect(contents(made)[1]).toBe("[Gaskets](#gaskets-are-kept-dry)");
  // A heading's words corrected: its id is the new words'.
  const corrected = emit(
    d,
    "doc.assets/",
    withEdits({ p3b0: { text: "Valves and taps" } }),
  );
  expect(contents(corrected)[2]).toBe("[Valves](#valves-and-taps)");
  expect(corrected.blocks.p3b0.anchor).toBe("valves-and-taps");
  // Hidden or deleted, it is no heading the markdown shows: the link goes
  // to the one before it.
  for (const gone of [{ hidden: true }, { deleted: true }]) {
    const md = emit(d, "doc.assets/", withEdits({ p3b0: gone }));
    expect(contents(md)[2]).toBe("[Valves](#pumps)");
    expect(md.blocks.p3b0.anchor).toBeUndefined();
  }
  // With nothing before it, the link goes nowhere and is plain words.
  const none = emit(d, "doc.assets/", withEdits({ p2b0: { role: "para" } }));
  expect(contents(none).slice(0, 2)).toEqual(["Pumps", "Gaskets"]);
});

test("a heading's id counts the same words before it anywhere, so an edit on one page moves a link on another", () => {
  const d = doc();
  // Written once as read, so each page is kept as written.
  expect(contents(emit(d, "doc.assets/"))[2]).toBe("[Valves](#valves)");
  // A paragraph on page 2 made a heading of the same words: page 3's is
  // now the second, and the contents page and page 3, neither edited, are
  // written again for it.
  const edits = withEdits({ p2b1: { role: "heading", text: "Valves" } });
  const md = emit(d, "doc.assets/", edits);
  expect(contents(md)[2]).toBe("[Valves](#valves-1)");
  expect(md.blocks.p2b1.anchor).toBe("valves");
  expect(md.blocks.p3b0.anchor).toBe("valves-1");
  // The same as a write from nothing: a copy of the analysis, so none of
  // its pages is kept from before.
  expect(md.text).toBe(emit(structuredClone(d), "doc.assets/", edits).text);
  // And back.
  expect(contents(emit(d, "doc.assets/"))[2]).toBe("[Valves](#valves)");
});
