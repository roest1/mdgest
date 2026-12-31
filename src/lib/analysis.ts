/** What the engine reads off a document: every line and picture on every
 *  page, and the blocks they make. `.mdgest/<doc>.pdf/analysis.json` holds
 *  one of these. It is regenerable from the PDF, and nothing in it is a
 *  decision -- the decisions go in `edits.json`, keyed to the block ids here.
 *
 * Coordinates are PDF points in each page's own frame at scale 1, origin
 * top-left, y down: what `getViewport({ scale: 1 })` lays out, and what the
 * page pane draws in. The frame is the page's *displayed* one, rotation
 * applied, so a box here is where a person sees the thing.
 *
 * No pdf.js in here: the worker imports this file to write markdown from
 * an analysis, and pdf.js has no business in the engine's worker. */

/** The shape of `analysis.json`: what the types in this file say a stored
 *  analysis looks like, not how well it was read. Bumped when a field is
 *  renamed, dropped, or made required, or when a value changes meaning --
 *  a box turning into `[x, y, w, h]`, a coordinate frame flipping -- so
 *  that `parseAnalysis` refuses a file it would otherwise half-read.
 *
 * The one of this file's three versions with no way back. `READER` resets a
 * document's edits and reads it again; `EDITS_VERSION` migrates forward
 * (`checkEdits`). A file in an older format cannot be asked anything,
 * including which reader made it -- so a bump here throws, and the page
 * reads the document from its PDF again (`convert.ts`). Edits survive that,
 * which is right for a shape change and wrong if the same change also
 * moved blocks: bump `READER` alongside when it did, since the stale file
 * can no longer be asked.
 *
 * Nothing stored is a decision, so this costs reading time and nothing
 * else -- which is why it may be bumped freely, and why it never has
 * been. */
export const ANALYSIS_FORMAT = 1;

/** The `name` on every error `parseAnalysis` throws: the stored analysis
 *  cannot be used by this build -- wrong format, not JSON, a page that is
 *  not one. It crosses the worker boundary as data (`protocol.ts`), so the
 *  page can tell this from a failure of the engine itself and read the
 *  document again instead of showing a person a file they can neither see
 *  nor fix. */
export const UNUSABLE_ANALYSIS = "UnusableAnalysis";

/** Which reader made an analysis. Edits are keyed to block positions, and a
 *  cut to a count of a block's words, so edits made on one reader's blocks
 *  mean nothing on another's. An export carries each document's, and an
 *  import from another reader starts that document over.
 *
 *  It is 1 until mdgest launches, whatever changes: nobody holds edits to
 *  protect. A workspace kept through a reader change in development has to
 *  be cleared by hand, since nothing says its reads are old.
 *
 *  From launch on, a release bumps it when a change to `read.ts` or
 *  `structure.ts` could move, merge or split a block, or change how many
 *  words one has, or when pdf.js changes version (`READ_WITH`). */
export const READER = 1;

/** The pdf.js `READER` was made with. pdf.js is part of the reader: an
 *  upgrade can change the text runs `read.ts` is given. A test fails when
 *  the installed pdf.js is not this one. Until launch the fix is to move
 *  this up. From launch on it is to bump `READER` too, never this alone:
 *  nothing here can say whether blocks moved for embedded fonts or odd
 *  encodings, which the drawn test cases do not use. A needless bump costs
 *  only an older export's edits on import; once exports circulate, pin
 *  pdf.js and upgrade it on purpose rather than take every release as a
 *  bump. */
export const READ_WITH = "6.5.438";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The smallest box holding both. */
export function union(a: Box, b: Box): Box {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    w: Math.max(a.x + a.w, b.x + b.w) - x,
    h: Math.max(a.y + a.h, b.y + b.h) - y,
  };
}

/** How much of a horizontal extent two boxes share, in points; at or below
 *  zero when they do not. */
export function overlapX(a: Box, b: Box): number {
  return Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
}

export function overlapY(a: Box, b: Box): number {
  return Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
}

/** One line of text as printed: the runs pdf.js reads on one baseline,
 *  joined. The style is the line's majority, by character. */
export interface Line {
  text: string;
  box: Box;
  /** Font size in points, 0 when it could not be told. */
  size: number;
  bold: boolean;
  italic: boolean;
  /** The PDF's own name for the font, subset prefix removed: `Helvetica-Bold`. */
  font: string;
  /** Where a link annotation covering this line points, when it points
   *  out of the document. */
  href?: string;
  /** Where it goes, when it goes somewhere in the document. */
  to?: Destination;
}

/** A place in the document a link goes to: its page, and where on it, in
 *  that page's frame like every box here. Either coordinate is null where
 *  the link does not say -- one that shows a whole page says neither. */
export interface Destination {
  page: number;
  x: number | null;
  y: number | null;
}

/** Whether two destinations are the same place. */
export function samePlace(a: Destination, b: Destination): boolean {
  return a.page === b.page && a.x === b.x && a.y === b.y;
}

/** A piece of a table's cell, set in one style. */
export interface Span {
  text: string;
  bold: boolean;
  italic: boolean;
  /** Where the piece links, as a `Line`'s does. */
  href?: string;
  to?: Destination;
}

/** How a column of a table is set; null for the usual, to the left. */
export type Align = "center" | "right" | null;

/** A table as the page prints it: every row as long as the first, which is
 *  the heading's, a cell that spans several written in each. A cell with
 *  nothing in it has no spans. */
export interface Table {
  rows: Span[][][];
  align: Align[];
}

/** One image drawn on a page, with the bounds it was drawn to. Only images
 *  large enough to be figures are pictures at all: a hairline rule or a
 *  bullet glyph drawn as a bitmap is left out at reading time, so every
 *  picture here was written and has a line in the markdown. */
export interface Picture {
  box: Box;
  /** The file under `markdown/<doc>.assets/`: `p3-i0.png`. */
  path: string;
  /** The written image's size in pixels. */
  px: [number, number];
}

/** Every role a block can have: what `structure.ts` assigns, and what an
 *  edit may override a block to (`edits.ts` checks against this list). */
export const ROLES = [
  "heading",
  "para",
  "bullet",
  "numbered",
  "alpha",
  "roman",
  "image",
  "table",
] as const;
export type Role = (typeof ROLES)[number];

export const LIST_ROLES: readonly Role[] = [
  "bullet",
  "numbered",
  "alpha",
  "roman",
];

/** A unit of the markdown: a paragraph, a heading, one list item, a picture,
 *  a table. Its id is its position -- `p{page}b{index}` for text,
 *  `p{page}i{index}` for a picture, `p{page}t{index}` for a table -- which is what `edits.json` keys to. See `Status` in
 *  `protocol.ts` for what that means for a revised source. */
export interface Block {
  id: string;
  kind: "text" | "image" | "table";
  page: number;
  box: Box;
  /** Indexes into the page's `lines`, in reading order. Empty for a picture. */
  lines: number[];
  /** The block's words, the list marker taken off the front. */
  text: string;
  role: Role;
  /** Heading level 1..6; 0 otherwise. */
  level: number;
  /** List nesting depth, 0 for a top-level item. */
  depth: number;
  bold: boolean;
  italic: boolean;
  /** The printed marker (`1.`, `a)`, `•`) when there is one. */
  marker: string;
  size: number;
  font: string;
  /** Index into the page's `pictures` for an image block; -1 otherwise. */
  picture: number;
  /** What a table block holds; its `text` is the same words in a row. */
  table?: Table;
  /** Where the block links, when every line of it carries one link. The
   *  markdown writes the block as `[text](href)`. */
  href?: string;
  /** Where in the document the block links, when every line of it goes to
   *  one place. The markdown links it to the heading that place is under
   *  (`links.ts`). */
  to?: Destination;
  /** A piece of a block a person divided (`divide.ts`): the block it was
   *  cut from, and which of that block's words it holds, `from` up to but
   *  not including `to`. Never in an analysis.json -- pieces are made from
   *  the edits each time the blocks are laid out. */
  piece?: { of: string; from: number; to: number };
}

export interface Page {
  /** 1-based. */
  n: number;
  width: number;
  height: number;
  lines: Line[];
  pictures: Picture[];
  /** In default reading order. */
  blocks: Block[];
}

export interface Analysis {
  format: typeof ANALYSIS_FORMAT;
  /** The `READER` that made it; 0 where the file does not say, which is no
   *  reader's, so the document is read again. */
  reader: number;
  pages: Page[];
  /** The document's body font size: the size most characters are set in. */
  bodySize: number;
}

/** Every block of an analysis by its id, across its pages. */
export function blocksById(analysis: Analysis): Map<string, Block> {
  const out = new Map<string, Block>();
  for (const page of analysis.pages)
    for (const block of page.blocks) out.set(block.id, block);
  return out;
}

/** An analysis from its JSON, or an error saying what is wrong with it. The
 *  checks are the ones the panes and the emitter build on: the format, and
 *  that every page has the arrays they index into. */
export function parseAnalysis(text: string): Analysis {
  const problem = (what: string) => {
    const error = new Error(`its analysis.json ${what}.`);
    error.name = UNUSABLE_ANALYSIS;
    return error;
  };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw problem("is not valid JSON");
  }
  if (typeof value !== "object" || value === null)
    throw problem("is not a JSON object");
  const { format, reader, pages, bodySize } = value as Record<string, unknown>;
  if (format !== ANALYSIS_FORMAT)
    throw problem("is not in a format this version reads");
  if (!Array.isArray(pages)) throw problem("has no pages");
  for (const page of pages as unknown[]) {
    const p = page as Record<string, unknown> | null;
    if (
      !p ||
      typeof p.n !== "number" ||
      !Array.isArray(p.lines) ||
      !Array.isArray(p.pictures) ||
      !Array.isArray(p.blocks)
    ) {
      throw problem("has a page that is not one");
    }
  }
  return {
    format: ANALYSIS_FORMAT,
    reader: typeof reader === "number" ? reader : 0,
    pages: pages as Page[],
    bodySize: typeof bodySize === "number" ? bodySize : 0,
  };
}
