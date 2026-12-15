/** Links within the document, as markdown: a link goes to the heading the
 *  place it points at is under, `[2.1 Agents](#21-agents)`.
 *
 * A PDF's link goes to a page and a point on it; markdown has nowhere to go
 * but a heading, by the id a renderer gives it -- GitHub's, which most of
 * them copy. So a link is followed to the block its place lands on, and
 * back from there to the nearest heading the markdown shows: the heading
 * itself for a contents line, the section it is in for a figure or a
 * paragraph. What lands before every heading has nowhere to go, and its
 * block is written as plain text.
 *
 * Pure: the emitter calls it, and so does the benchmark that checks where
 * links land (`bench/links`). */

import type { Analysis, Block, Destination, Page, Span } from "./analysis";

/** How far a block may reach below the place and still be above it, as a
 *  share of its type size: a descender's worth. A writer's place for a
 *  heading is often raised a line above it, to just under the line before,
 *  whose descenders reach past it. Where the place is the heading's own
 *  baseline, that heading is passed over the same way -- and the paragraph
 *  under it is landed on, which is under the same heading. */
const DESCENDER = 0.3;

/** A page number, set at the top or foot of the page, which a place at the
 *  page's top can be beside: never what a link goes to. */
const PAGE_NUMBER = /^\d{1,4}$/;

/** How much further down than the nearest a block may start and still be
 *  of the same row, in points: a line's worth, about. */
const ROW = 8;

/** The block in `page` that `to` lands on. Of the blocks not wholly above
 *  the place, and not wholly left of it -- that is another column -- the
 *  row nearest below it, a block that holds it nearest of all; and of that
 *  row, the block nearest across. Across counts only within the row: a
 *  heading set centered is far right of the margin its place names, and
 *  still the one it lands on, where the paragraph under it is in line with
 *  the margin. Null when nothing on the page is at or below the place. A
 *  place that says nothing of how far down is the page's top. */
export function landingOn(page: Page, to: Destination): Block | null {
  const { x, y } = to;
  if (y === null) return first(page);
  const down = (b: Block) => Math.max(0, b.box.y - y);
  const across = (b: Block) => (x === null ? 0 : Math.max(0, b.box.x - x));
  const candidates = page.blocks.filter(
    ({ box, size, text }) =>
      box.y + box.h > y + DESCENDER * Math.max(size, 10) &&
      (x === null || x <= box.x + box.w) &&
      !PAGE_NUMBER.test(text.trim()),
  );
  if (!candidates.length) return null;
  const nearest = Math.min(...candidates.map(down));
  let best: Block | null = null;
  for (const block of candidates) {
    if (down(block) > nearest + ROW) continue;
    if (
      !best ||
      across(block) < across(best) ||
      (across(block) === across(best) && down(block) < down(best))
    )
      best = block;
  }
  return best;
}

/** The block `to` lands on in the document: on its page, or the first of
 *  the pages after where it is below everything on its own. */
export function landing(analysis: Analysis, to: Destination): Block | null {
  const at = analysis.pages.findIndex((p) => p.n === to.page);
  if (at < 0) return null;
  const on = landingOn(analysis.pages[at], to);
  if (on) return on;
  for (const page of analysis.pages.slice(at + 1)) {
    const top = first(page);
    if (top) return top;
  }
  return null;
}

/** A page's first block in reading order that is not its number. */
function first(page: Page): Block | null {
  return page.blocks.find((b) => !PAGE_NUMBER.test(b.text.trim())) ?? null;
}

/** A heading's id as GitHub gives it, and the renderers that copy it:
 *  lower case, every character but letters, marks, digits, `_`, `-` and
 *  the space taken out, and each space a `-`. `2.1 Agents` is
 *  `21-agents`. */
export function slugOf(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replace(/ /g, "-");
}

/** Headings' ids in the order they are written, a repeated one numbered
 *  on, as GitHub numbers it: the second `Summary` is `summary-1`. */
export class Slugger {
  private seen = new Map<string, number>();

  slug(text: string): string {
    const base = slugOf(text);
    let slug = base;
    while (this.seen.has(slug)) {
      const n = (this.seen.get(base) ?? 0) + 1;
      this.seen.set(base, n);
      slug = `${base}-${n}`;
    }
    this.seen.set(slug, 0);
    return slug;
  }
}

/** The pieces of a table's cells that can link, in the order written. */
export function spansIn(block: Block): Span[] {
  return block.table?.rows.flat(2) ?? [];
}

/** What a link is known by: its block's id, or for one in a table's cell,
 *  which of the table's pieces it is besides. */
export function linkId(block: Block, span: number): string {
  return `${block.id}/${span}`;
}

/** A document's links within itself: every block, in the order written,
 *  and for each block or piece of a cell that links, the block it lands
 *  on. */
export interface Linked {
  order: Block[];
  /** Each block's place in `order`, by id. */
  at: Map<string, number>;
  /** The links within the document, by id -- their block's, or `linkId`'s
   *  -- and the place in `order` of the block each lands on; -1 where it
   *  lands on nothing. */
  lands: Map<string, number>;
}

const linkedOf = new WeakMap<Analysis, Linked | null>();

/** `analysis`'s links within itself, or null when it has none: worked out
 *  once an analysis, which is not changed once made. */
export function linked(analysis: Analysis): Linked | null {
  if (linkedOf.has(analysis)) return linkedOf.get(analysis)!;
  const order = analysis.pages.flatMap((p) => p.blocks);
  const sources = order.flatMap((b): [string, Destination][] => [
    ...(b.to ? [[b.id, b.to] as [string, Destination]] : []),
    ...spansIn(b).flatMap((span, i): [string, Destination][] =>
      span.to ? [[linkId(b, i), span.to]] : [],
    ),
  ]);
  let out: Linked | null = null;
  if (sources.length) {
    const at = new Map(order.map((b, i) => [b.id, i]));
    const lands = new Map(
      sources.map(([id, to]) => {
        const on = landing(analysis, to);
        return [id, on ? at.get(on.id)! : -1] as const;
      }),
    );
    out = { order, at, lands };
  }
  linkedOf.set(analysis, out);
  return out;
}

/** Where each link goes in the markdown, and each heading's id, given what
 *  each block is written as: `heading(block)` is the text of the heading
 *  the markdown shows it as, or null where it shows none -- not a heading,
 *  hidden, deleted, or headed by nothing an id can be made of. */
export function anchors(
  links: Linked,
  heading: (block: Block) => string | null,
): { ids: Map<string, string>; goes: Map<string, string | null> } {
  const ids = new Map<string, string>();
  const slugger = new Slugger();
  /** `under[i]`: the id of the heading `order[i]` is under, itself
   *  included. */
  const under: (string | null)[] = [];
  let last: string | null = null;
  for (const block of links.order) {
    const text = heading(block);
    if (text !== null && slugOf(text) !== "") {
      last = slugger.slug(text);
      ids.set(block.id, last);
    }
    under.push(last);
  }
  const goes = new Map<string, string | null>();
  for (const [id, i] of links.lands) goes.set(id, i < 0 ? null : under[i]);
  return { ids, goes };
}
