/** From an analysis to markdown, and to where in the markdown each block
 *  went.
 *
 * Pure, and shared: the worker calls it to write `markdown/<doc>.md`, and
 * the page calls it to know which source lines a block became, so the
 * numbered boxes on the page and the numbered lines beside them are one
 * list by construction. A person's edits are laid over each block first
 * (`shape`), and the result is written the same way. */

import {
  LIST_ROLES,
  type Analysis,
  type Block,
  type Page,
  type Span,
  type Table,
} from "./analysis";
import { shape, type BlockEdit, type Edits } from "./edits";
import {
  pageNumberIds,
  repeatedKeys,
  type Choice,
  type Furniture,
} from "./furniture";
import { anchors, linked, linkId, spansIn } from "./links";

/** A block as it was written: which page, its number on that page (the
 *  note on its box), and the source lines it became, 1-based: one, `from`
 *  and `to` the same, for every block but a table, which has one a row.
 *
 * A hidden block is written as a comment, so it keeps its number and its
 * line. A deleted one became no lines and has no number: its `n`, `from`
 * and `to` are 0, and the blocks after it on the page count on without
 * it. */
export interface Placed {
  id: string;
  page: number;
  n: number;
  from: number;
  to: number;
  hidden: boolean;
  deleted: boolean;
  /** Hidden or deleted by the document's furniture setting, not by hand. */
  furniture?: Furniture;
  /** A heading's id, which a link within the document goes to as
   *  `#anchor`. Given only in a document that has such links. */
  anchor?: string;
  /** A list item as written: how deep it is nested, which may be less
   *  than its block asks -- an item nests at most one level under the one
   *  before it, and the first of a list not at all -- and that item before
   *  it in its list, null for the first. What indent and outdent can do
   *  with it follows. */
  item?: { depth: number; after: string | null };
}

/** One line of the markdown source, and the block it came from -- null for
 *  the blank lines and page rules between blocks. */
export interface SourceLine {
  text: string;
  block: string | null;
  page: number;
}

export interface Markdown {
  text: string;
  lines: SourceLine[];
  blocks: Record<string, Placed>;
  /** Every block placed, in document order: the ones written, and the
   *  deleted ones where they would have been -- what a shift-click will
   *  range over. A block with no words is written nowhere and is in
   *  neither. */
  order: string[];
}

/** A roman numeral's value, or NaN for one that is not well formed. */
function romanValue(numeral: string): number {
  const digits: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 };
  const values = [...numeral.toLowerCase()].map((c) => digits[c] ?? NaN);
  return values.reduce(
    (sum, v, i) => sum + (v < (values[i + 1] ?? 0) ? -v : v),
    0,
  );
}

/** Where in its list the page printed `block`: its number, the letter's
 *  place in the alphabet, the numeral's value -- what the markdown writes
 *  it as. NaN when its marker says none for its role, as for a block a
 *  person made an item: it is counted on from the item before. */
export function printedValue(block: Block): number {
  const inside = /^\(?([^().]+)[.)]$/.exec(block.marker.trim())?.[1] ?? "";
  if (block.role === "numbered" && /^\d{1,3}$/.test(inside))
    return Number(inside);
  if (block.role === "alpha" && /^[a-z]$/i.test(inside))
    return inside.toLowerCase().charCodeAt(0) - 96;
  if (block.role === "roman" && /^[ivxlc]+$/i.test(inside))
    return romanValue(inside);
  return NaN;
}

/** The number a hidden item's comment writes it with: the one it
 *  printed, or 1. */
function firstNumber(block: Block): number {
  const printed = printedValue(block);
  return Number.isNaN(printed) ? 1 : printed;
}

/** The list markers, counted, and the column each item starts in: a
 *  paragraph resets the numbering, and coming back up a level resets the
 *  deeper ones.
 *
 * Every ordered marker is decimal, whatever style the page printed --
 * CommonMark reads only digits as ordered lists, so `a.` or `iii.` would
 * be a paragraph -- and the pane's nested-list styles letter and numeral
 * the levels back. Each is the number the page printed (`printedValue`):
 * CommonMark starts a list at its first item's number, so a reference
 * list printed from 113 is written and shown from 113, and a list that
 * goes on over a page goes on counting there. An item printed out of
 * turn -- 10 after 2 -- would be shown as 3 in the list it is in, so it
 * starts one of its own, by the other delimiter, `)` for `.`: the one
 * thing that ends an ordered list in CommonMark without a blank line,
 * which would make the list loose.
 *
 * A nested item starts in the column its parent's text did, which is what
 * makes it nested at all: a fixed two spaces is not enough under `1. `. */
class Counters {
  /** `open[d]`: the ordered list open at depth `d` -- its last item's
   *  number and its delimiter -- or null for none. */
  private open: ({ last: number; delimiter: "." | ")" } | null)[] = [];
  /** `cols[d]`: the column depth `d`'s markers go in. Grown one level at
   *  a time, so an item deeper than any list yet open joins the deepest
   *  one there is. */
  private cols: number[] = [0];

  /** How `block` is written -- its marker and the indent before it -- or
   *  null for a block that is not a list item, which also ends the list. */
  itemFor(
    block: Block,
  ): { marker: string; indent: string; depth: number } | null {
    if (!LIST_ROLES.includes(block.role)) {
      this.open = [];
      this.cols = [0];
      return null;
    }
    const depth = Math.min(Math.max(0, block.depth), this.cols.length - 1);
    this.open.length = Math.min(this.open.length, depth + 1);
    let marker = "-";
    if (block.role === "bullet") this.open[depth] = null;
    else {
      const list = this.open[depth] ?? null;
      const printed = printedValue(block);
      const value = Number.isNaN(printed) ? (list?.last ?? 0) + 1 : printed;
      const delimiter =
        list === null || value === list.last + 1
          ? (list?.delimiter ?? ".")
          : list.delimiter === "."
            ? ")"
            : ".";
      this.open[depth] = { last: value, delimiter };
      marker = `${value}${delimiter}`;
    }
    const col = this.cols[depth];
    this.cols = [...this.cols.slice(0, depth + 1), col + marker.length + 1];
    return { marker, indent: " ".repeat(col), depth };
  }
}

/** A web address as the page prints it, which GFM links by itself: from its
 *  `http://`, `https://` or `www.` to a space, a `<` or the `]` of a `](` or
 *  `][`, where GFM ends one, and starting only where GFM starts one. */
const PRINTED_URL =
  /(?:(?<![a-z])https?:\/\/|(?<![^\s(*_~[\]])www\.)[\p{L}\p{N}](?:(?!\][[(])[^\s<])*\]?/giu;

/** An address up to the end of its host, and the host: letters, digits,
 *  `.`, `_` and `-`. */
const HOST = /^(?:https?:\/\/)?((?:[^\s\p{P}\p{S}]|[._-])+)/iu;

/** How much of `url` to leave as printed: all of it, unless GFM leaves it as
 *  words, as it does one with a `_` in either of the last two parts of its
 *  host. Markup after such a host is markup, so only the host is left, where
 *  a `_` inside a word is no markup and an escaped one would end the host
 *  and make a link of what is before it. One at the edge of a word could be
 *  markup, and then nothing is left. */
function asPrinted(url: string): string {
  const [start, host] = HOST.exec(url) ?? [url, ""];
  const last = host.split(".").slice(-2);
  if (!last.some((part) => part.includes("_"))) return url;
  return /(?:^|[.-])_|_(?:[.-]|$)/.test(host) ? "" : start;
}

/** `escapeText` for text no link is around, where a printed address links
 *  itself. GFM reads one as it stands, backslashes and all, so an escape
 *  inside it goes into the address: `a\_b` is a page that is not there.
 *  `words` escapes what is around the addresses, and `address` writes one. */
function escapeAround(
  text: string,
  words: (text: string, opens: boolean) => string = escapeText,
  address: (url: string) => string = (url) => url,
): string {
  let out = "";
  let at = 0;
  for (const { 0: found, index } of text.matchAll(PRINTED_URL)) {
    const url = asPrinted(found);
    if (!url) continue;
    out += words(text.slice(at, index), at === 0) + address(url);
    at = index + url.length;
  }
  return out + words(text.slice(at), at === 0);
}

/** The text with the characters that would read as markup escaped: what
 *  the page printed is what the pane should show, so a paragraph of `---`
 *  or `2024.` stays those characters rather than becoming a rule or a
 *  list. Inline punctuation is escaped everywhere; `#`, `>`, `-`, `+` and
 *  a number's dot only where they open the line and would open a block.
 *
 *  A number opens a list only with a space after its `.` or `)`, or
 *  nothing: `2024.` and `1. Pumps` do, `1.1 What` and `3.14` do not, and
 *  a section number is left as printed.
 *
 *  `opens` is whether `text` opens its line. */
function escapeText(text: string, opens = true): string {
  const escaped = text.replace(/[\\`*_[\]<&~]/g, "\\$&");
  if (!opens) return escaped;
  return escaped
    .replace(/^([#>+-])/, "\\$1")
    .replace(/^(\d{1,9})([.)])(?=[ \t]|$)/, "$1\\$2");
}

/** A URL as a markdown destination: the characters that would end or
 *  confuse the `(...)` -- spaces, parens, angle brackets, a backslash --
 *  percent-encoded, which every browser reads back. By code, because
 *  `encodeURIComponent` leaves parentheses as they are. */
function linkTarget(url: string): string {
  return url.replace(
    /[\s<>()\\]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`,
  );
}

/** A text block's words as markdown: escaped, linked, and emphasized where
 *  the whole block is -- except a heading, whose level is its emphasis.
 *  `goes` is the heading id a link within the document goes to. */
function inline(block: Block, goes?: string | null): string {
  let text = block.text.trim();
  if (!text) return text;
  text = block.href || goes ? escapeText(text) : escapeAround(text);
  // A heading's own words ending in ` #` would read as the `#`s that may
  // close one, and be dropped.
  if (block.role === "heading") text = text.replace(/(\s)(#+)$/, "$1\\$2");
  // After a heading's `#`s a number opens no list, so its dot needs no
  // escape: `## 1. Pumps`.
  if (block.role === "heading") text = text.replace(/^(\d+)\\(?=[.)])/, "$1");
  if (block.href) text = `[${text}](${linkTarget(block.href)})`;
  else if (goes) text = `[${text}](#${linkTarget(goes)})`;
  if (block.role === "heading") return text;
  if (block.bold) text = `**${text}**`;
  if (block.italic) text = `*${text}*`;
  return text;
}

/** A heading's line: its level in `#`s, two where the reader gave none. */
function heading(block: Block, text: string): string {
  return `${"#".repeat(Math.max(1, Math.min(6, block.level || 2)))} ${text}`;
}

/** A cell's words with what would read as markup escaped, a `|` among it,
 *  which would end the cell. Only where it would: a cell is short and is
 *  often a number with a mark on it -- `0.31*`, `<.001`, `[25]`, `A & B` --
 *  that is no markup with nothing to pair with. `whole` is all the cell
 *  says, which is what a mark has to pair with; `plain`, that no marks are
 *  written in it. */
function escapeCell(text: string, whole: string, plain: boolean): string {
  // To pair, one has to come before a word and another after one.
  const once = (mark: string) =>
    plain &&
    !new RegExp(`\\${mark}[^\\s${mark}](?:.*[^\\s${mark}])?\\${mark}`).test(
      whole,
    );
  const bracket = !plain || /\][([:]|\[\^/.test(whole);
  return text
    .replace(/[\\`|]/g, "\\$&")
    .replace(/<(?=[a-z/!?])/gi, "\\<")
    .replace(/&(?=#|[a-z][a-z0-9]*;)/gi, "\\&")
    .replace(/[*_~]/g, (c) => (once(c) ? c : `\\${c}`))
    .replace(/[[\]]/g, (c) => (bracket ? `\\${c}` : c));
}

/** A piece of a cell, and where it links as the markdown writes it. */
type Cell = Span & { target?: string };

/** A cell as markdown: each piece styled and linked as it is printed. The
 *  space around a piece goes outside its marks, which would not read as
 *  marks with it inside. A heading's cells are drawn bold, so being bold
 *  says nothing there. */
function cellText(cell: Cell[], heading: boolean): string {
  const marked = cell.map((span) => ({
    ...span,
    bold: span.bold && !heading,
  }));
  const plain = !marked.some((s) => s.bold || s.italic || s.target);
  const whole = cell.map((s) => s.text).join("");
  return marked
    .map(({ text, bold, italic, target }) => {
      const [, before, words, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;
      if (!words) return before;
      const escape = (t: string) => escapeCell(t, whole, plain);
      // A `|` ends a cell even inside an address, and `\|` there is a `|` on
      // GitHub but a backslash in the pane. `%7C` is the same page in both.
      let said = target
        ? escape(words)
        : escapeAround(words, escape, (url) => url.replaceAll("|", "%7C"));
      if (target)
        said = `[${said}](${linkTarget(target).replaceAll("|", "%7C")})`;
      if (bold) said = `**${said}**`;
      if (italic) said = `*${said}*`;
      return before + said + after;
    })
    .join("")
    .trim();
}

/** A table's lines: its first row, the line that says it is a heading and
 *  how each column is set, and the rest. `goes` is the heading id each piece
 *  that links within the document goes to, by its place among them all. */
function tableLines(
  { rows, align }: Table,
  goes?: (string | null | undefined)[],
): string[] {
  let i = 0;
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const written = rows.map((row, r) =>
    line(
      row.map((cell) =>
        cellText(
          cell.map((span) => {
            const to = goes?.[i++];
            return {
              ...span,
              target: span.href ?? (to ? `#${to}` : undefined),
            };
          }),
          r === 0,
        ),
      ),
    ),
  );
  const under = align.map((a) =>
    a === "right" ? "--:" : a === "center" ? ":-:" : "---",
  );
  return [written[0], line(under), ...written.slice(1)];
}

/** `text` as an HTML comment: there in the markdown's source, gone from
 *  any rendered view. `-->` inside it would end the comment early and let
 *  the rest render, so it is broken up. */
function comment(text: string): string {
  return `<!-- ${text.replaceAll("-->", "-- >")} -->`;
}

/** What a page's blocks are written by, besides the page: each block's
 *  edit, and what the furniture settings do to it -- the number it prints,
 *  under a page-number setting that acts on them, and its repeated line's
 *  choice. A page given what it was given the last time it was written
 *  writes what it wrote then. Whatever else a page comes to be written by
 *  -- the joins and cuts `Edits` can hold, once they are written -- goes in
 *  here too, or the page is not written again when it changes.
 *
 *  Links within the document are what makes a page's writing depend on
 *  other pages: the heading a link goes to is anywhere, and its id counts
 *  the headings of the same words before it. */
interface Writing {
  assets: string;
  pageNumbers: Choice;
  edits: (BlockEdit | undefined)[];
  /** Null under settings that act on none of them. */
  numbers: (string | undefined)[] | null;
  lines: (Choice | null)[] | null;
  /** Each block's heading id, and the heading id each block that links
   *  within the document goes to -- null for one that goes nowhere. Null
   *  in a document with no such links. */
  ids: (string | undefined)[] | null;
  goes: (string | null | undefined)[] | null;
  /** The same of each piece of the page's tables' cells, table after
   *  table. */
  cells: (string | null | undefined)[] | null;
}

/** One page as written: its lines, and its blocks placed where it was put
 *  in the document the last time it was -- after `at` lines -- the same
 *  objects for as long as it starts there. */
interface Written {
  writing: Writing;
  lines: SourceLine[];
  /** Its lines' text, joined: a book's two hundred thousand lines joined
   *  anew for every edit were 30ms of it. */
  text: string;
  at: number;
  placed: Placed[];
}

/** Each page as last written, by the page: an analysis is not changed once
 *  made, and its pages go with it. */
const written = new WeakMap<Page, Written>();

function sameWriting(a: Writing, b: Writing): boolean {
  if (a.assets !== b.assets || a.pageNumbers !== b.pageNumbers) return false;
  if (!sameList(a.numbers, b.numbers) || !sameList(a.lines, b.lines))
    return false;
  if (!sameList(a.ids, b.ids) || !sameList(a.goes, b.goes)) return false;
  if (!sameList(a.cells, b.cells)) return false;
  for (let i = 0; i < a.edits.length; i++)
    if (!sameEdit(a.edits[i], b.edits[i])) return false;
  return true;
}

function sameList<T>(a: T[] | null, b: T[] | null): boolean {
  if (a === null || b === null) return a === b;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Whether two block edits say the same: an edit is not changed once made,
 *  so the same object does, and one read again from `edits.json` does if
 *  its fields do. */
function sameEdit(a: BlockEdit | undefined, b: BlockEdit | undefined) {
  if (a === b) return true;
  if (!a || !b) return false;
  const [x, y] = [a, b] as Record<string, unknown>[];
  const keys = Object.keys(x);
  return (
    keys.length === Object.keys(y).length && keys.every((k) => x[k] === y[k])
  );
}

/** `page`'s markdown, as if it were the whole document, placed after `base`
 *  lines. What it writes does not depend on the pages around it -- each
 *  counts its own blocks and lists, and the next opens on a rule -- so a
 *  document is its pages written alone and put together (`emit`). */
function writePage(page: Page, w: Writing, base: number): Written {
  const lines: SourceLine[] = [];
  const placed: Placed[] = [];
  /** The lines a quoted block wrote, 1-based: where `> ` opens them, and
   *  what decides which blank lines between them carry a `>` too. */
  const quoted = new Set<number>();
  const last = () => lines[lines.length - 1];
  /** Returns the 1-based line the text landed on in the document, which
   *  has `base` lines before the page. */
  const put = (text: string, block: string | null, page: number): number => {
    lines.push({ text, block, page });
    return base + lines.length;
  };
  const blank = (page: number) => {
    if (lines.length && last().text !== "") put("", null, page);
  };

  let counters = new Counters();
  let n = 0;
  let inList = false;
  /** Whether the last block written was quoted. */
  let inQuote = false;
  /** The last item written of the list now open, if one is. */
  let lastItem: string | null = null;
  /** How far the last list item's text is indented: where a comment
   *  inside the list starts. */
  let listIndent = "";
  /** An image block as a markdown image, or null when its picture was
   *  not kept. */
  const figure = (block: Block): string | null => {
    const pic = page.pictures[block.picture];
    return pic
      ? `![page ${page.n} figure ${block.picture + 1}](${linkTarget(w.assets + pic.path)})`
      : null;
  };
  /** How many pieces of cells the tables so far had. */
  let cells = 0;
  page.blocks.forEach((raw, i) => {
    const block = shape(raw, w.edits[i]);
    // A block with no words -- blank text, or a picture that was not
    // kept -- is written nowhere, shown, hidden or deleted alike, and is
    // in neither map.
    const spans = block.table ? spansIn(raw).length : 0;
    const table = block.table
      ? tableLines(block.table, w.cells?.slice(cells, cells + spans))
      : null;
    cells += spans;
    const words = table
      ? table[0]
      : block.kind === "image"
        ? figure(block)
        : inline(block, w.goes?.[i]);
    if (!words) return;
    // Page furniture takes the document's setting, unless the block was
    // hidden or deleted by hand -- that decision stands. Looked for only
    // under a setting that is not `keep`, so a block the setting names
    // is one the setting hides or deletes.
    const byHand = block.hidden || block.deleted;
    const printed = byHand ? null : (w.numbers?.[i] ?? null);
    const line = byHand ? null : (w.lines?.[i] ?? null);
    const setting: Furniture | undefined =
      printed !== null
        ? "page_numbers"
        : line !== null && line !== "keep"
          ? "headers_footers"
          : undefined;
    if (setting !== undefined) {
      const choice = setting === "page_numbers" ? w.pageNumbers : line;
      if (choice === "delete") block.deleted = true;
      else block.hidden = true;
    }
    const by = setting === undefined ? {} : { furniture: setting };
    if (block.deleted) {
      placed.push({
        id: block.id,
        page: page.n,
        n: 0,
        from: 0,
        to: 0,
        hidden: false,
        deleted: true,
        ...by,
      });
      return;
    }
    if (block.hidden) {
      // The line it would be, commented out: markup and all, so reading
      // it back is reading any line. A list item takes the number it
      // printed, or 1, since a comment is not counted in the list. A
      // page number hidden by the setting is the number it prints.
      const said =
        printed !== null
          ? `page ${printed}`
          : block.kind === "image"
            ? words
            : block.role === "heading"
              ? heading(block, words)
              : block.role === "bullet"
                ? `- ${words}`
                : LIST_ROLES.includes(block.role)
                  ? `${firstNumber(block)}. ${words}`
                  : words;
      const q = block.quote ? "> " : "";
      // Inside a list the comment is indented into the item before it,
      // so the list goes on past it rather than ending there.
      let at: number;
      let to: number;
      if (table) {
        // A comment a row, so each line is whole on its own.
        blank(page.n);
        const rows = table.map((row) =>
          put(`${q}${comment(row)}`, block.id, page.n),
        );
        [at, to] = [rows[0], rows[rows.length - 1]];
        put("", null, page.n);
        inList = false;
      } else if (inList) {
        at = to = put(`${q}${listIndent}${comment(said)}`, block.id, page.n);
      } else {
        blank(page.n);
        at = to = put(`${q}${comment(said)}`, block.id, page.n);
        put("", null, page.n);
      }
      if (block.quote)
        for (let line = at; line <= to; line++) quoted.add(line - base);
      inQuote = block.quote;
      n += 1;
      placed.push({
        id: block.id,
        page: page.n,
        n,
        from: at,
        to,
        hidden: true,
        deleted: false,
        ...by,
      });
      return;
    }
    // A list that goes into a quote or comes out of one is two lists:
    // the `>` cannot open or close partway through one.
    if (inList && LIST_ROLES.includes(block.role) && block.quote !== inQuote) {
      counters = new Counters();
      inList = false;
      lastItem = null;
    }
    const item = counters.itemFor(block);
    const after = lastItem;
    lastItem = item ? block.id : null;
    const q = block.quote ? "> " : "";
    // Each block is one line of the source, `at`, but a table, which goes
    // on to the line `to`.
    let at: number;
    let to: number | null = null;
    if (table) {
      blank(page.n);
      const rows = table.map((row) => put(`${q}${row}`, block.id, page.n));
      [at, to] = [rows[0], rows[rows.length - 1]];
      put("", null, page.n);
      inList = false;
    } else if (block.kind === "image") {
      blank(page.n);
      at = put(`${q}${words}`, block.id, page.n);
      put("", null, page.n);
      inList = false;
    } else if (block.role === "heading") {
      blank(page.n);
      at = put(`${q}${heading(block, words)}`, block.id, page.n);
      put("", null, page.n);
      inList = false;
    } else if (item) {
      if (!inList) blank(page.n);
      at = put(`${q}${item.indent}${item.marker} ${words}`, block.id, page.n);
      listIndent = " ".repeat(item.indent.length + item.marker.length + 1);
      inList = true;
    } else {
      blank(page.n);
      at = put(`${q}${words}`, block.id, page.n);
      put("", null, page.n);
      inList = false;
    }
    if (block.quote)
      for (let line = at; line <= (to ?? at); line++) quoted.add(line - base);
    inQuote = block.quote;
    n += 1;
    const anchor = w.ids?.[i];
    placed.push({
      id: block.id,
      page: page.n,
      n,
      from: at,
      to: to ?? at,
      hidden: false,
      deleted: false,
      ...(item ? { item: { depth: item.depth, after } } : {}),
      ...(anchor !== undefined ? { anchor } : {}),
    });
  });

  // Quoted blocks next to each other are one quote: the blank lines
  // between them are written `>`, since a blank line would end it. An
  // unquoted block between them ends it all the same, and so does the rule
  // the next page opens on. `quoted` holds 1-based lines, so
  // `quoted.has(i)` asks of the line before `lines[i]`.
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].text !== "" || !quoted.has(i)) continue;
    let j = i;
    while (j < lines.length && lines[j].text === "") j++;
    if (quoted.has(j + 1)) for (let k = i; k < j; k++) lines[k].text = ">";
    i = j - 1;
  }
  return {
    writing: w,
    lines,
    text: lines.map((l) => l.text).join("\n"),
    at: base,
    placed,
  };
}

/** The markdown for a whole document, with `edits` made to it. `assets` is
 *  the path the figures are written under, relative to the markdown file:
 *  `<doc>.assets/`. Of the edits, what each block is overridden to, and
 *  the furniture settings, are written; the joins, cuts and inserted text
 *  an `Edits` can hold are not yet.
 *
 * Written a page at a time, and a page again only when what it is written
 * by has changed since it last was (`Writing`): an edit to one block writes
 * its page, and the rest are put together as they were. Written whole on
 * every edit, a 1,404-page book took 190ms an edit. */
export function emit(
  analysis: Analysis,
  assets: string,
  edits?: Edits,
): Markdown {
  const pageNumbers = edits?.page_numbers ?? "keep";
  const headers = edits?.headers_footers ?? "keep";
  const perLine = edits?.repeated_lines ?? {};
  // Found once per document, and only under a setting that acts on them:
  // a page number is known by the pages around it.
  const numbered: ReadonlyMap<string, string> =
    pageNumbers === "keep" ? new Map() : pageNumberIds(analysis);
  // Found once per document, and only when it is asked for: it looks at
  // every page to know what repeats.
  const repeated: ReadonlyMap<string, string> =
    headers === "keep" && Object.keys(perLine).length === 0
      ? new Map()
      : repeatedKeys(analysis);
  /** What is done with repeated header or footer block `id`: its line's
   *  own choice, else the setting for them all. Null for any other. */
  const lineChoice = (id: string): Choice | null => {
    const key = repeated.get(id);
    return key === undefined ? null : (perLine[key] ?? headers);
  };
  // Where each link within the document goes, and each heading's id: only
  // in a document with such links, and worked out over all of it, since a
  // heading's id counts the ones before it. A heading has one where it is
  // written as a heading -- not hidden, by hand or by a furniture setting
  // that acts on it, and not deleted.
  const links = linked(analysis);
  const found = links
    ? anchors(links, (raw) => {
        const edit = edits?.blocks[raw.id];
        if (!edit && raw.role !== "heading") return null;
        const block = shape(raw, edit);
        if (block.role !== "heading" || block.hidden || block.deleted)
          return null;
        if (numbered.has(raw.id)) return null;
        const line = lineChoice(raw.id);
        if (line !== null && line !== "keep") return null;
        const text = block.text.trim();
        return text || null;
      })
    : null;

  const lines: SourceLine[] = [];
  const blocks: Record<string, Placed> = {};
  const order: string[] = [];
  /** The text, in runs: each page's joined, and the lines between them. */
  const runs: string[] = [];
  const last = () => lines[lines.length - 1];
  const put = (text: string, page: number) => {
    lines.push({ text, block: null, page });
    runs.push(text);
  };
  /** The `---` between two pages, set off by blank lines so it reads as a
   *  rule and not as the underline of the line above. The blank before it
   *  closes the page before and is that page's; the rule and the blank
   *  after it are the page's the rule opens. */
  const rule = (page: number) => {
    if (lines.length && last().text !== "") put("", last().page);
    if (lines.length === 0) return;
    put("---", page);
    put("", page);
  };

  analysis.pages.forEach((page, i) => {
    if (i > 0) rule(page.n);
    const w: Writing = {
      assets,
      pageNumbers,
      edits: page.blocks.map((b) => edits?.blocks[b.id]),
      numbers: numbered.size
        ? page.blocks.map((b) => numbered.get(b.id))
        : null,
      lines: repeated.size ? page.blocks.map((b) => lineChoice(b.id)) : null,
      ids: found ? page.blocks.map((b) => found.ids.get(b.id)) : null,
      goes: found ? page.blocks.map((b) => found.goes.get(b.id)) : null,
      cells: found
        ? page.blocks.flatMap((b) =>
            spansIn(b).map((_, j) => found.goes.get(linkId(b, j))),
          )
        : null,
    };
    const at = lines.length;
    let was = written.get(page);
    if (!was || !sameWriting(was.writing, w)) {
      was = writePage(page, w, at);
      written.set(page, was);
    } else if (was.at !== at) {
      // Moved, by lines added or taken out before it: placed anew.
      const by = at - was.at;
      was.at = at;
      was.placed = was.placed.map((p) =>
        p.deleted ? p : { ...p, from: p.from + by, to: p.to + by },
      );
    }
    for (const line of was.lines) lines.push(line);
    if (was.lines.length) runs.push(was.text);
    for (const p of was.placed) {
      blocks[p.id] = p;
      order.push(p.id);
    }
  });

  // The blank lines it ends on go, and with them as many line breaks from
  // the end of its text: each blank line is one there.
  let blanks = 0;
  while (lines.length && last().text === "") {
    lines.pop();
    blanks++;
  }
  const joined = runs.join("\n");
  return {
    text: lines.length ? `${joined.slice(0, joined.length - blanks)}\n` : "\n",
    lines,
    blocks,
    order,
  };
}
