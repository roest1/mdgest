/** From lines on a page to blocks in reading order, each with a role.
 *
 * Pure functions over what `read.ts` produces. No model: the structure is
 * read off the page the way a person reads it in a second -- what is larger
 * or bolder is a heading, what sits behind a bullet is an item, what sits
 * further right is nested deeper, what shares a column is read down before
 * across.
 *
 * Everything here is a *default*. Edits override any of it per block, and
 * the override is what is precious; this is regenerable. Everything is in
 * the page pane's frame: y down, boxes as origin and size. */

import {
  ANALYSIS_FORMAT,
  READER,
  LIST_ROLES,
  overlapX,
  overlapY,
  samePlace,
  union,
  type Analysis,
  type Block,
  type Box,
  type Line,
  type Page,
  type Role,
  type Table,
} from "./analysis";
import { unspaced } from "./spacing";

/** A table as `read.ts` finds it: where it is, and which of the page's
 *  lines are its. */
export interface ReadTable extends Table {
  box: Box;
  lines: number[];
}

/** What `read.ts` hands over: a page before its blocks are made. A page
 *  with no tables may leave them out. */
export type ReadPage = Omit<Page, "blocks"> & { tables?: ReadTable[] };

// ---- thresholds -------------------------------------------------------------

/** Larger than the body by this much reads as a heading. */
const SIZE_RATIO = 1.1;
const MAX_HEADING_CHARS = 90;
/** When more text than this is bold, bold means nothing. */
const BOLD_SATURATION = 0.35;
/** Lines closer than this (× line height) are one paragraph. */
const LINE_GAP_RATIO = 1.1;
/** An x-gap wider than this (× median line height) is a gutter... */
const COLUMN_GAP_RATIO = 0.6;
/** ...and at least this many points. */
const MIN_COLUMN_GAP = 3;
/** A y-gap wider than this (× median line height) splits bands. */
const BAND_GAP_RATIO = 0.6;
/** Indents within this many points are one indent. */
const INDENT_TOLERANCE = 3;
/** Heading sizes within this ratio of each other are one level. */
const LEVEL_RATIO = 0.92;
const MAX_LEVEL = 4;

// ---- markers ----------------------------------------------------------------

/** Glyphs a bullet is set in. The dash-like and star ones need a space after
 *  them: `-5 °C` and `*emphasis*` start lines too. */
const BULLET_GLYPHS = "■□▪▫●○◦•‣⁃◆◇❏❑❒❘❙❚❖➥";
const DASH_BULLETS = "\\-–—·*";
const BULLET_RE = new RegExp(
  `^(?:[${BULLET_GLYPHS}]\\s*|[${DASH_BULLETS}]\\s+)`,
);
const NUMBER_RE = /^\(?(\d{1,3})[.)]\s+/;
const ALPHA_RE = /^\(?([a-zA-Z])[.)]\s+/;
const ROMAN_RE = /^\(?((?:x{0,3})(?:ix|iv|v?i{0,3}))[.)]\s+/i;

/** The number a section's title opens with, `1.` -- not `1)` or `(1)`,
 *  which items and equations are numbered with. */
const SECTION_NUMBER = /^\d{1,3}\.$/;
/** How a sentence, or a part of one, ends, and a title does not. */
const SENTENCE_END = /[.,;]$/;
/** A subsection's number, `1.1`: its title is its own, however close under
 *  the section's it is set. */
const SUBSECTION_RE = /^\d{1,3}(?:\.\d{1,3})+\.?\s/;

/** A run of text that is a bullet and nothing else, and one that is a
 *  marker and nothing else: what `read.ts` widens the join gap behind.
 *  Looser than the role grammar above on purpose -- misjudging a gap costs
 *  little -- and kept beside it so a glyph or shape added to one is seen
 *  by whoever must add it to the other. */
export const BULLET_ONLY = new RegExp(`^[${BULLET_GLYPHS}${DASH_BULLETS}]+$`);
export const MARKER_ONLY = /^\(?(?:\d{1,3}|[ivxlcdm]{1,5}|[a-z])[.)]$/i;

interface Marker {
  role: Role | "";
  marker: string;
  rest: string;
}

/** The list marker a line starts with, and the words after it, or no role
 *  and the text as it was. Roman before alpha, so `i.` and `v.` are numerals
 *  and `c.` is a letter. */
export function markerOf(text: string): Marker {
  let m = BULLET_RE.exec(text);
  if (m && m[0].length < text.length) {
    return {
      role: "bullet",
      marker: m[0].trim(),
      rest: text.slice(m[0].length).trim(),
    };
  }
  m = NUMBER_RE.exec(text);
  if (m)
    return {
      role: "numbered",
      marker: m[0].trim(),
      rest: text.slice(m[0].length).trim(),
    };
  m = ROMAN_RE.exec(text);
  if (m && m[1])
    return {
      role: "roman",
      marker: m[0].trim(),
      rest: text.slice(m[0].length).trim(),
    };
  m = ALPHA_RE.exec(text);
  if (m)
    return {
      role: "alpha",
      marker: m[0].trim(),
      rest: text.slice(m[0].length).trim(),
    };
  return { role: "", marker: "", rest: text };
}

// ---- words broken across lines ----------------------------------------------

/** A line that ends in a hyphen set against a word: the word, with any
 *  hyphens inside it. U+2010 is the hyphen some fonts name; a soft hyphen
 *  (U+00AD) pdf.js has already made a plain one. */
const BROKEN = /([\p{L}\p{N}]+(?:[-\u2010][\p{L}\p{N}]+)*)[-\u2010]$/u;
/** The letters or digits a line starts with: the rest of that word. */
const REST = /^[\p{L}\p{N}]+/u;
/** A hyphenated word within a line, which no line break made. */
const COMPOUND = /\p{L}+(?:[-\u2010]\p{L}+)+/gu;
/** Words a hyphen can be left hanging before: "pre- and post-war", "Vor-
 *  und Nachteile", "avant- et après-guerre". */
const HANGING = new Set(["and", "or", "und", "oder", "et", "ou"]);
/** "to" with a second hyphenated word after it: "mid- to late-1990s". On
 *  its own "to" is as often the end of a word, "toma-" and "to". */
const HANGING_TO = /^to\s+[\p{L}\p{N}]+[-\u2010][\p{L}\p{N}]/iu;
/** Words French sets a hyphen before whatever the line: the subject after
 *  its verb ("dit-il", "avez-vous"), and "celui-ci", "lui-même",
 *  "peut-être". Left out are the ones that are as often the end of a
 *  divided word: "nous" ("androgy-" and "nous"), "tu" ("ver-" and "tu"),
 *  "ce", "le", "les", "leur", "lui". */
const ENCLITIC = new Set(
  "je il ils elle elles on vous ci là même mêmes être".split(" "),
);
/** A hyphen straight after the letters `REST` found, and the words that
 *  are then the middle of a compound: "to" in "signal-to-noise", "à" in
 *  "c'est-à-dire", "t" in "reste-t-il". A list and not a length: "ty" in
 *  "twen-" and "ty-two" is as short and is a syllable. */
const MIDDLE = /^[-\u2010]/u;
const LINK = new Set(
  (
    "a to of in on by the and or for und oder " +
    "de du des à au aux en et ou le la les sur t y"
  ).split(" "),
);
/** A word on from the letters `REST` found: "n't" after "did", "d'hui"
 *  after "aujour". */
const APOSTROPHE = /^['\u2019][\p{L}\p{N}]/u;

const lower = (word: string) => word.toLowerCase().replaceAll("\u2010", "-");

/** Every hyphenated word the document sets within a line, in lower case:
 *  the words whose hyphen is spelling, not typesetting. */
function compounds(pages: ReadPage[]): Set<string> {
  const found = new Set<string>();
  for (const page of pages)
    for (const line of page.lines)
      for (const [word] of line.text.matchAll(COMPOUND)) found.add(lower(word));
  return found;
}

/** One letter that is no syllable of a longer word: a consonant, "p" in
 *  "p-value". A vowel alone is one, and older typesetting divides after
 *  it: "é-" and "lèves". */
const lone = (word: string) =>
  [...word].length === 1 && !/[aeiouy]/i.test(word.normalize("NFD"));

/** Whether the hyphen between `word`, at a line's end, and `rest`, the
 *  letters the next line starts with, is the writer's own for a reason the
 *  two lines show: `after` is what follows `rest` on its line.
 *
 *  - A word with a hyphen after it that compounds are made around is the
 *    middle of one divided at its first hyphen (`LINK`): "signal-" and
 *    "to-noise", "reste-" and "t-il", "three-" and "and-a-half".
 *  - One consonant before the hyphen, or one letter that is the whole of
 *    the next word, is a word of its own, since a typesetter leaves a
 *    syllable either side of a division: "p-" and "value", "x-" and
 *    "ray", "vitamin-" and "c".
 *  - French sets its own (`ENCLITIC`): "avez-" and "vous". */
function spelled(word: string, rest: string, after: string): boolean {
  const low = rest.toLowerCase();
  if (MIDDLE.test(after) && LINK.has(low)) return true;
  const whole = !APOSTROPHE.test(after) && !MIDDLE.test(after);
  if (lone(word) || ([...rest].length < 2 && whole)) return true;
  return whole && ENCLITIC.has(low);
}

/** A block's lines as one text. Lines are joined by a space, but a word
 *  the line break divided is put back together: a hyphen set against a
 *  word at a line's end has no space after it in what the writer wrote.
 *
 *  Whether the hyphen itself was the writer's cannot be read off the
 *  line, so it is guessed. It goes when both sides of it are lower case
 *  -- "nega-" and "tive" -- which is how a typesetter divides a word. It
 *  stays when the word had a hyphen already ("state-of-the-" and "art"),
 *  when either side is a capital or a digit ("TGF-" and "beta", "1990-"
 *  and "1995"), when the two lines show it to be spelling (`spelled`),
 *  and when the document sets the same word with its hyphen within a line
 *  somewhere (`compound`). A compound seen nowhere else and divided at
 *  its hyphen loses it; that is the price of the guess.
 *
 *  What the guess cannot tell, and gets wrong: a hyphen typed for a dash
 *  with no space before it ("Contact-" and "see the desk" reads as one
 *  word), and a minus sign or a grade at a line's end ("CD8-" and
 *  "cells", "A-" and "by"), which lose the space after them.
 *
 *  Between two characters of a script that sets no spaces, a line's end is
 *  none either. */
function joinLines(lines: string[], compound: Set<string>): string {
  let text = "";
  // The end of `text` back to its last space: all a divided word can be
  // in, so a line is looked at once however long the block grows.
  let tail = "";
  const add = (line: string, glue: string) => {
    text += glue + line;
    tail = (glue ? "" : tail) + line;
    tail = tail.slice(tail.lastIndexOf(" ") + 1);
  };
  for (const line of lines) {
    if (!line) continue;
    if (!text) {
      add(line, "");
      continue;
    }
    const hyphen = tail.endsWith("-") || tail.endsWith("\u2010");
    const broken = hyphen ? BROKEN.exec(tail) : null;
    const rest = REST.exec(line)?.[0];
    if (!broken || !rest) {
      add(line, unspaced(text, line) ? "" : " ");
      continue;
    }
    const after = line.slice(rest.length);
    const hanging = MIDDLE.test(after)
      ? false
      : HANGING.has(rest.toLowerCase()) || HANGING_TO.test(line);
    if (hanging) {
      add(line, " ");
      continue;
    }
    const word = broken[1];
    const typeset =
      /^\p{L}*\p{Ll}$/u.test(word) &&
      /^\p{Ll}/u.test(rest) &&
      !spelled(word, rest, after) &&
      !compound.has(lower(`${word}-${rest}`));
    if (typeset) {
      text = text.slice(0, -1);
      tail = tail.slice(0, -1);
    }
    add(line, "");
  }
  return text.trim();
}

// ---- typography -------------------------------------------------------------

/** The size most characters are set in, to a tenth of a point. */
function bodySize(pages: ReadPage[]): number {
  const weights = new Map<number, number>();
  for (const page of pages) {
    for (const line of page.lines) {
      if (line.size <= 0) continue;
      const key = Math.round(line.size * 10) / 10;
      weights.set(key, (weights.get(key) ?? 0) + line.text.length);
    }
  }
  let best = 0;
  let most = -1;
  for (const [size, count] of weights) {
    if (count > most) {
      most = count;
      best = size;
    }
  }
  return best;
}

function boldFraction(pages: ReadPage[]): number {
  let total = 0;
  let bold = 0;
  for (const page of pages) {
    for (const line of page.lines) {
      total += line.text.length;
      if (line.bold) bold += line.text.length;
    }
  }
  return total ? bold / total : 0;
}

/** Whether a line is set as a heading. A numbered one may be a section's
 *  title or an item of a list set large: `structure` tells the two apart by
 *  what is beside it. One that ends as a sentence does is an item. */
function isHeading(line: Line, body: number, boldMatters: boolean): boolean {
  const text = line.text.trim();
  if (!text || text.length > MAX_HEADING_CHARS || line.size <= 0 || body <= 0)
    return false;
  const { role, marker } = markerOf(text);
  if (role && (!SECTION_NUMBER.test(marker) || SENTENCE_END.test(text)))
    return false;
  const larger = line.size >= body * SIZE_RATIO;
  const emphasized =
    boldMatters && line.bold && line.size >= body && !SENTENCE_END.test(text);
  return larger || emphasized;
}

function sameStyle(a: Line, b: Line): boolean {
  return Math.abs(a.size - b.size) <= 0.6 && a.bold === b.bold;
}

// ---- reading order (XY-cut) ---------------------------------------------------

/** The unit every gap threshold here is a multiple of. */
function medianHeight(boxes: Box[]): number {
  const hs = boxes
    .map((b) => b.h)
    .filter((h) => h > 0)
    .sort((a, b) => a - b);
  return hs.length ? hs[hs.length >> 1] : 10;
}

type Item = [number, Box];

const xSide = (b: Box): [number, number] => [b.x, b.x + b.w];
const ySide = (b: Box): [number, number] => [b.y, b.y + b.h];

/** Where to cut a set of 1-D extents: the midpoint of every empty stretch
 *  at least `min` wide. The extents must come in ascending by their start,
 *  which makes the sweep enough to find the stretches and leaves the cuts
 *  ascending for `bisect` below. */
function cutsOn(
  items: Item[],
  side: (b: Box) => [number, number],
  min: number,
): number[] {
  const out: number[] = [];
  let edge = -Infinity;
  for (const [, box] of items) {
    const [lo, hi] = side(box);
    if (edge > -Infinity && lo - edge >= min) out.push((edge + lo) / 2);
    if (hi > edge) edge = hi;
  }
  return out;
}

/** The first index in ascending `cuts` at or above `v`: which side of the
 *  cuts a box falls. A bisect rather than a scan of every cut per box,
 *  because that scan made a page of n bands cost O(n^2) -- 800 lines took
 *  8.55 ms where this takes 0.46 ms. */
function bisect(cuts: number[], v: number): number {
  let lo = 0;
  let hi = cuts.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cuts[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** `items` split by `cuts`, each group keeping the order it came in. */
function split(
  items: Item[],
  cuts: number[],
  mid: (b: Box) => number,
): Item[][] {
  const groups: Item[][] = Array.from({ length: cuts.length + 1 }, () => []);
  for (const item of items) groups[bisect(cuts, mid(item[1]))].push(item);
  return groups;
}

/** Reading order of boxes as leaf groups: bands top to bottom, columns left
 *  to right, recursively. Each leaf is one column-band of the page; flatten
 *  for the order, keep the leaves to reason about indentation within a
 *  column.
 *
 * Columns win over bands when a gutter exists, because a paragraph break
 * that happens to line up across two columns is not a reason to read
 * across. */
function readingOrder(
  items: Item[],
  unit: number,
  tables: Set<number> = new Set(),
): number[][] {
  // Sorted by left edge once, for the whole page: a cut hands each group the
  // items in the order it was given them, so every group below this is left
  // to right already and no level has to sort for x again.
  return xyCut(
    [...items].sort(([, a], [, b]) => a.x - b.x),
    unit,
    tables,
  );
}

/** The recursion under `readingOrder`, which `items` reaches sorted by left
 *  edge -- the order `cutsOn` needs for the gutters, and the order the cuts
 *  preserve. */
function xyCut(items: Item[], unit: number, tables: Set<number>): number[][] {
  if (items.length <= 1) return items.length ? [items.map(([i]) => i)] : [];
  const xcuts = cutsOn(
    items,
    xSide,
    Math.max(COLUMN_GAP_RATIO * unit, MIN_COLUMN_GAP),
  );
  if (xcuts.length) {
    return split(items, xcuts, (b) => b.x + b.w / 2).flatMap((g) =>
      xyCut(g, unit, tables),
    );
  }
  // The bands want the same sweep down the page, which is the one order a
  // cut above cannot have left behind.
  const byY = [...items].sort(([, a], [, b]) => a.y - b.y);
  const ycuts = cutsOn(byY, ySide, BAND_GAP_RATIO * unit);
  if (ycuts.length) {
    return split(items, ycuts, (b) => b.y + b.h / 2).flatMap((g) =>
      xyCut(g, unit, tables),
    );
  }
  // A table set close over the columns of a page hides their gutter, and
  // its own box has no gap under it to cut at. It is a band all the same:
  // what is above it, what is beside it, what is below.
  for (const [i, box] of byY) {
    if (!tables.has(i)) continue;
    const mid = (b: Box) => b.y + b.h / 2;
    const parts = [
      items.filter(([, b]) => mid(b) < box.y),
      items.filter(([, b]) => mid(b) >= box.y && mid(b) <= box.y + box.h),
      items.filter(([, b]) => mid(b) > box.y + box.h),
    ].filter((g) => g.length);
    if (parts.length > 1) return parts.flatMap((g) => xyCut(g, unit, tables));
  }
  // `byY` is this leaf's own copy, so it sorts in place.
  return [byY.sort(([, a], [, b]) => a.y - b.y || a.x - b.x).map(([i]) => i)];
}

// ---- blocks -----------------------------------------------------------------

/** Distinct indents, with anything within INDENT_TOLERANCE of a smaller one
 *  folded in. */
function cluster(values: number[]): number[] {
  const out: number[] = [];
  for (const v of [...new Set(values)].sort((a, b) => a - b)) {
    if (!out.length || v - out[out.length - 1] > INDENT_TOLERANCE) out.push(v);
  }
  return out;
}

/** Consecutive lines, in reading order, that make one block. */
function groupLines(
  lines: Line[],
  order: number[],
  body: number,
  boldMatters: boolean,
): number[][] {
  const groups: number[][] = [];
  let prev: Line | null = null;
  let prevHeading = false;
  let prevMarker: Role | "" = "";
  for (const idx of order) {
    // A table, which is numbered past the lines, is a block to itself.
    if (idx >= lines.length) {
      groups.push([idx]);
      prev = null;
      prevHeading = false;
      prevMarker = "";
      continue;
    }
    const line = lines[idx];
    const heading = isHeading(line, body, boldMatters);
    const { role } = markerOf(line.text);
    let startNew = true;
    if (prev !== null && groups.length) {
      const unit = Math.max(prev.box.h, line.box.h, 1);
      const gap = line.box.y - (prev.box.y + prev.box.h);
      const close = -0.5 * unit <= gap && gap <= LINE_GAP_RATIO * unit;
      if (
        close &&
        overlapX(prev.box, line.box) > 0 &&
        sameStyle(prev, line) &&
        !role
      ) {
        if (heading && prevHeading) {
          // A heading wrapped onto two lines -- or `1. Pumps` and, right
          // under it, `1.1 Seals`.
          startNew =
            SUBSECTION_RE.test(line.text) &&
            /^\d/.test(lines[groups[groups.length - 1][0]].text);
        } else if (!heading && (!prevHeading || prevMarker)) {
          // A wrapped paragraph or list item: a continuation starts at or
          // right of the previous text's left edge (a hanging indent). A
          // numbered line set as a heading is an item after all when the
          // line it goes on to ends as a sentence does.
          const group = groups[groups.length - 1];
          const first = lines[group[0]];
          if (prevMarker) {
            // Inside a list item, whose first line is the marker's. Its
            // wrapped lines line up with one another, past the marker; a
            // line that steps back left of them stands where the marker
            // did and is not more of the item but what follows the list,
            // which would otherwise be read as part of the last item.
            // Until a second line sets that edge there is nothing to tell
            // one from the other, and the line is the item's.
            const wrapped = group.length > 1 ? lines[group[1]] : null;
            startNew =
              wrapped !== null && line.box.x < wrapped.box.x - 0.9 * unit;
          } else {
            startNew =
              Math.abs(line.box.x - first.box.x) > 0.9 * unit &&
              line.box.x < first.box.x;
          }
        }
      }
    }
    if (startNew) {
      groups.push([idx]);
      prevMarker = role;
    } else {
      groups[groups.length - 1].push(idx);
    }
    prev = line;
    prevHeading = heading;
  }
  return groups;
}

/** Table `i` of `page` as a block. */
function tableBlock(page: ReadPage, table: ReadTable, i: number): Block {
  const { box, lines, rows, align } = table;
  const words = rows.flat().flatMap((cell) => {
    const text = cell.map((span) => span.text).join("");
    return text ? [text] : [];
  });
  return {
    id: `p${page.n}t${i}`,
    kind: "table",
    page: page.n,
    box,
    lines,
    text: words.join(" "),
    role: "table",
    level: 0,
    depth: 0,
    bold: false,
    italic: false,
    marker: "",
    size: page.lines[lines[0]]?.size ?? 0,
    font: page.lines[lines[0]]?.font ?? "",
    picture: -1,
    table: { rows, align },
  };
}

/** Where a picture goes among the text: before the text nearest to it --
 *  its label to the right on the same row, or its caption below it -- else
 *  at the end of the page. */
function placePicture(ordered: Block[], img: Block): number {
  let bestPos = ordered.length;
  let bestDist = Infinity;
  ordered.forEach((tb, i) => {
    if (tb.kind === "image") return;
    let dist: number | null = null;
    if (
      overlapY(tb.box, img.box) > 0 &&
      tb.box.x >= img.box.x + img.box.w - 2
    ) {
      dist = tb.box.x - (img.box.x + img.box.w); // beside it, to the right
    } else if (
      overlapX(tb.box, img.box) > 0 &&
      tb.box.y >= img.box.y + img.box.h - 2
    ) {
      dist = tb.box.y - (img.box.y + img.box.h); // under it
    }
    if (dist === null) return;
    // A few points either way is a tie; the earlier block wins.
    dist = Math.round(dist / 6);
    if (dist < bestDist) {
      bestPos = i;
      bestDist = dist;
    }
  });
  return bestPos;
}

/** The whole document as blocks with roles, per page, in a default order. */
export function structure(pages: ReadPage[]): Analysis {
  const body = bodySize(pages);
  const boldMatters = boldFraction(pages) < BOLD_SATURATION;
  const compound = compounds(pages);
  const headingSizes = new Map<number, number>();
  const perPage: Block[][] = [];

  for (const page of pages) {
    const unit = page.lines.length
      ? medianHeight(page.lines.map((l) => l.box))
      : 10;
    // A table takes its place in the order whole, as one box: its number
    // there is past the lines'.
    const tables = page.tables ?? [];
    const tabled = new Set(tables.flatMap((t) => t.lines));
    const items = page.lines.flatMap((l, i): Item[] =>
      tabled.has(i) ? [] : [[i, l.box]],
    );
    tables.forEach((t, i) => items.push([page.lines.length + i, t.box]));
    const order = readingOrder(
      items,
      unit,
      new Set(tables.map((_, i) => page.lines.length + i)),
    ).flat();
    const groups = groupLines(page.lines, order, body, boldMatters);
    /** Whether group `gi` opens with a number and is set as `line` is. Two
     *  such with nothing between are items of a list, whatever either ends
     *  in: a section has something in it. */
    const numberedLike = (gi: number, line: Line) => {
      const first = page.lines[groups[gi]?.[0]];
      return (
        first !== undefined &&
        markerOf(first.text).role === "numbered" &&
        sameStyle(first, line)
      );
    };
    const blocks: Block[] = [];
    // Counts the text blocks, for their ids. `at`, below, counts tables too.
    let gi = -1;
    groups.forEach((group, at) => {
      const ti = group[0] - page.lines.length;
      if (ti >= 0) {
        blocks.push(tableBlock(page, tables[ti], ti));
        return;
      }
      gi += 1;
      const lines = group.map((i) => page.lines[i]);
      const first = lines[0];
      const box = lines.slice(1).reduce((b, l) => union(b, l.box), first.box);
      const { role, marker, rest } = markerOf(first.text);
      const text = joinLines(
        [rest, ...lines.slice(1).map((l) => l.text)],
        compound,
      );
      const block: Block = {
        id: `p${page.n}b${gi}`,
        kind: "text",
        page: page.n,
        box,
        lines: group,
        text,
        role: "para",
        level: 0,
        depth: 0,
        bold: lines.every((l) => l.bold),
        italic: lines.every((l) => l.italic),
        marker,
        size: first.size,
        font: first.font,
        picture: -1,
      };
      // The block links where its lines do, when they all point one way. A
      // paragraph with a link on part of it keeps only the words: a line is
      // the finest grain this reader ties a link to.
      if (lines[0].href && lines.every((l) => l.href === lines[0].href)) {
        block.href = lines[0].href;
      }
      const to = lines[0].to;
      if (to && lines.every((l) => l.to && samePlace(l.to, to))) block.to = to;
      const item =
        role &&
        (SENTENCE_END.test(text) ||
          numberedLike(at - 1, first) ||
          numberedLike(at + 1, first));
      if (!item && lines.every((l) => isHeading(l, body, boldMatters))) {
        block.role = "heading";
        // A heading has no marker: its number is the first of its words.
        if (role) {
          block.text = `${marker} ${text}`;
          block.marker = "";
        }
        const key = Math.round(first.size * 10) / 10;
        headingSizes.set(key, (headingSizes.get(key) ?? 0) + 1);
      } else if (role) {
        block.role = role;
      }
      blocks.push(block);
    });

    page.pictures.forEach((pic, pi) => {
      blocks.push({
        id: `p${page.n}i${pi}`,
        kind: "image",
        page: page.n,
        box: pic.box,
        lines: [],
        text: "",
        role: "image",
        level: 0,
        depth: 0,
        bold: false,
        italic: false,
        marker: "",
        size: 0,
        font: "",
        picture: pi,
      });
    });
    perPage.push(blocks);
  }

  // Heading levels: larger type is a higher level, document-wide. Sizes
  // within 8% of each other are one level (a 24pt and a 25pt title are the
  // same thing), and nothing goes deeper than h4 by default.
  const sizes = [...headingSizes.keys()].sort((a, b) => b - a);
  const levelOf = new Map<number, number>();
  let level = 0;
  let anchor: number | null = null;
  for (const sz of sizes) {
    if (anchor === null || sz < anchor * LEVEL_RATIO) {
      level += 1;
      anchor = sz;
    }
    levelOf.set(sz, Math.min(level, MAX_LEVEL));
  }

  const out: Page[] = pages.map((page, pi) => {
    const blocks = perPage[pi];
    const textBlocks = blocks.filter((b) => b.kind !== "image");

    // List nesting by marker indent, judged within one column of the page:
    // a column is a run of non-heading blocks whose horizontal extents chain.
    const colOf = new Map<string, number>();
    let col = -1;
    let extent: [number, number] | null = null;
    for (const b of textBlocks) {
      if (b.role === "heading" || b.role === "table") continue;
      const right = b.box.x + b.box.w;
      if (
        extent === null ||
        Math.min(extent[1], right) - Math.max(extent[0], b.box.x) <= 0
      ) {
        col += 1;
        extent = [b.box.x, right];
      } else {
        extent = [Math.min(extent[0], b.box.x), Math.max(extent[1], right)];
      }
      colOf.set(b.id, col);
    }
    const indentsByCol = new Map<number, number[]>();
    for (const b of textBlocks) {
      if (!LIST_ROLES.includes(b.role)) continue;
      const c = colOf.get(b.id) ?? -1;
      // Pushed, not rebuilt: a page of 800 list items rebuilding this array
      // per item costs more than reading the page did.
      const indents = indentsByCol.get(c);
      if (indents) indents.push(Math.round(b.box.x));
      else indentsByCol.set(c, [Math.round(b.box.x)]);
    }
    for (const [c, v] of indentsByCol) indentsByCol.set(c, cluster(v));

    let item: Block | null = null;
    for (const b of textBlocks) {
      const indents = indentsByCol.get(colOf.get(b.id) ?? -1) ?? [];
      if (b.role === "table") item = null;
      else if (b.role === "heading") {
        b.level =
          levelOf.get(Math.round(b.size * 10) / 10) ?? (sizes.length || 1);
        item = null;
      } else if (LIST_ROLES.includes(b.role)) {
        // How many of the column's indents this one sits right of. They
        // come out of `cluster` ascending, so that count is where the item's
        // own indent falls among them.
        b.depth = bisect(indents, Math.round(b.box.x) - INDENT_TOLERANCE);
        item = b;
      } else if (
        item !== null &&
        !b.bold &&
        colOf.get(b.id) === colOf.get(item.id) &&
        b.box.x >= item.box.x + 2 &&
        b.size <= item.size + 0.6 &&
        b.box.y - (item.box.y + item.box.h) <
          2.5 * Math.max(page.lines[b.lines[0]].box.h, 1)
      ) {
        // A regular line under an item, indented: its detail. How far below
        // is in lines, the block's first: its own height would let a long
        // paragraph reach further than a short one.
        b.role = "bullet";
        b.depth = item.depth + 1;
      } else {
        item = null;
      }
    }

    // Default order: text blocks already in reading order; each picture
    // goes before the text nearest to it.
    const ordered: Block[] = [...textBlocks];
    for (const img of blocks) {
      if (img.kind === "image")
        ordered.splice(placePicture(ordered, img), 0, img);
    }
    const { tables: _, ...rest } = page;
    return { ...rest, blocks: ordered };
  });

  return {
    format: ANALYSIS_FORMAT,
    reader: READER,
    pages: out,
    bodySize: body,
  };
}
