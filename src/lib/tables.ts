/** Finding the tables on a page, by rule: no model.
 *
 * Pure functions over what `read.ts` takes off a page -- its runs of text
 * and the lines drawn on it -- in the page pane's frame: points, y down.
 * Three kinds of table, looked for in turn, each in what the one before
 * left:
 *
 *  - a grid, whose cells the drawn lines bound (`grids`);
 *  - one set between horizontal rules, whose columns only the text shows
 *    (`ruled`);
 *  - one with no lines at all (`unruled`), the only kind that is a guess,
 *    and so the one held to the most before it is believed.
 *
 * A cell that spans several columns or rows is written in each of them: a
 * markdown table has no merged cells, and a heading over two columns is
 * the heading of both. */

import { union, type Align, type Box } from "./analysis";

/** A run of text, as far as a table needs to know it: `read.ts`'s `Run`. */
export interface Inked {
  text: string;
  box: Box;
  size: number;
}

/** A line drawn on the page, across it or down it: at `at`, from `from` to
 *  `to` on the other axis. */
export interface Rule {
  at: number;
  from: number;
  to: number;
  /** The edge of a filled shape, and not a line of its own: it bounds a
   *  cell as a line does, but a slide's background has edges too. */
  edge: boolean;
}

export interface Rules {
  across: Rule[];
  down: Rule[];
}

/** A table as it is found: its rows, each with as many cells as it has
 *  columns, and the runs in each, a line at a time. A cell that spans
 *  several is the same array in each. */
export interface Found<R extends Inked> {
  box: Box;
  rows: R[][][][];
  align: Align[];
}

/** How `read.ts` makes lines of runs: each baseline's runs, left to right,
 *  cut where a gap is too wide to be a space. */
export type Lay<R> = (runs: R[]) => R[][][];

// ---- thresholds -------------------------------------------------------------

/** Drawn lines within this of each other, in points, are one line. */
const SNAP = 3;
/** A piece of a line goes on where the last left off if no further. */
const BRIDGE = 3;
/** A border is there when the lines drawn cover this much of it. */
const BORDERED = 0.6;
/** Of a grid's cells, how many must hold text: a chart's few do. */
const FILLED = 0.35;
/** Of the cells of a table with no lines, how many must line up with the
 *  rest of their column. Of the ones found on olmOCR-bench's pages, those
 *  under this were a dictionary's, a diagram's or a formula's. */
const ALIGNED = 2 / 3;
/** Of the cells of a table with no lines, how many must hold text: labels
 *  scattered over a chart line up now and then, and leave the rest blank. */
const SPARSE = 0.5;
/** A cell of more words than this is as long as an article. */
const ARTICLE = 60;
/** More crossings than this to look at, and the page is a drawing. */
const DRAWING = 4_000_000;
/** The shortest rule a table is set between. */
const MIN_RULE = 60;
/** Rows between two rules further apart than this (× the type's size) are
 *  not one table's: a masthead's scattered lines. */
const FAR = 4;
/** The most a cell's shading stops short of its borders: Word's default
 *  margin is 5.4 points. */
const CELL_MARGIN = 9;
/** A box around fewer lines than this is a label's or a row's. */
const FRAMED = 4;
/** The most a box's sides are off the ends of its top: a round corner. */
const CORNER = 24;
/** Rules whose ends are this close are the rules of one table. */
const SAME_ENDS = 8;

const right = (b: Box) => b.x + b.w;
const bottom = (b: Box) => b.y + b.h;
const midX = (b: Box) => b.x + b.w / 2;
const midY = (b: Box) => b.y + b.h / 2;

function boxOf(runs: Inked[]): Box {
  return runs.slice(1).reduce((b, r) => union(b, r.box), runs[0].box);
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[sorted.length >> 1] : 0;
};

// ---- drawn lines ------------------------------------------------------------

/** `rules` with the ones that go on from one another made one. */
export function merged(rules: Rule[]): Rule[] {
  const out: Rule[] = [];
  for (const level of levels(rules)) {
    let open: Rule | null = null;
    for (const r of level.sort((a, b) => a.from - b.from)) {
      if (open && r.from <= open.to + BRIDGE) {
        open.to = Math.max(open.to, r.to);
        open.edge &&= r.edge;
      } else out.push((open = { ...r }));
    }
  }
  return out;
}

/** `rules` by where they are, those within half of `SNAP` together. */
function levels(rules: Rule[]): Rule[][] {
  const out: Rule[][] = [];
  let at = -Infinity;
  for (const r of [...rules].sort((a, b) => a.at - b.at)) {
    if (r.at - at > SNAP / 2) {
      out.push([]);
      at = r.at;
    }
    out[out.length - 1].push(r);
  }
  return out;
}

/** Distinct positions, ascending: ones within `SNAP` are the first. */
function positions(values: number[]): number[] {
  const out: number[] = [];
  for (const v of [...values].sort((a, b) => a - b))
    if (!out.length || v - out[out.length - 1] > SNAP) out.push(v);
  return out;
}

/** Sets that are joined as they are found to touch. */
class Joined {
  private parent: number[];
  constructor(n: number) {
    this.parent = Array.from({ length: n }, (_, i) => i);
  }
  of(i: number): number {
    while (this.parent[i] !== i)
      i = this.parent[i] = this.parent[this.parent[i]];
    return i;
  }
  join(a: number, b: number) {
    this.parent[this.of(a)] = this.of(b);
  }
  /** All that are joined to `key`, itself among them. */
  among(key: number): number[] {
    return this.parent.flatMap((_, i) => (this.of(i) === key ? [i] : []));
  }
  /** Part the `n` from `i` on, which are all of their set. */
  part(i: number, n: number) {
    for (let k = i; k < i + n; k++) this.parent[k] = k;
  }
}

/** The lines that cross or meet, together. */
function webs({ across, down }: Rules): Rules[] {
  if (across.length * down.length > DRAWING) return [];
  const sets = new Joined(across.length + down.length);
  across.forEach((h, i) =>
    down.forEach((v, j) => {
      if (
        v.at >= h.from - SNAP &&
        v.at <= h.to + SNAP &&
        h.at >= v.from - SNAP &&
        h.at <= v.to + SNAP
      )
        sets.join(i, across.length + j);
    }),
  );
  const out = new Map<number, Rules>();
  const web = (i: number) => {
    const key = sets.of(i);
    let found = out.get(key);
    if (!found) out.set(key, (found = { across: [], down: [] }));
    return found;
  };
  across.forEach((h, i) => web(i).across.push(h));
  down.forEach((v, j) => web(across.length + j).down.push(v));
  return [...out.values()].filter((w) => w.across.length && w.down.length);
}

/** How much of `from`..`to` the rules at `at` cover, 0 to 1. */
function covered(rules: Rule[], at: number, from: number, to: number): number {
  let sum = 0;
  for (const r of rules)
    if (Math.abs(r.at - at) <= SNAP)
      sum += Math.max(0, Math.min(r.to, to) - Math.max(r.from, from));
  return sum / Math.max(to - from, 0.1);
}

// ---- grids ------------------------------------------------------------------

/** Which of `edges`' stretches holds `v`, or -1. */
function stretch(edges: number[], v: number): number {
  for (let i = 0; i + 1 < edges.length; i++)
    if (v >= edges[i] && v < edges[i + 1]) return i;
  return -1;
}

/** `run` as the pieces of it in each column, where a line drawn at one of
 *  `edges` goes through it: pdf.js reads the words of neighboring cells as
 *  one run where they are set close. It is cut between words, each taken to
 *  be as wide as its share of the characters. */
function pieces<R extends Inked>(run: R, edges: number[], lines: Rule[]): R[] {
  const { x, y, w, h } = run.box;
  const through = edges.filter(
    (e) =>
      e > x + 2 && e < x + w - 2 && covered(lines, e, y, y + h) >= BORDERED,
  );
  const words = run.text.split(" ");
  if (!through.length || words.length < 2) return [run];
  // Dots that lead from a label to its figure are neither one's words.
  const said = (word: string) => !DOTS.test(word);
  const unit = w / Math.max(run.text.length, 1);
  const out: { words: string[]; from: number; to: number; col: number }[] = [];
  let at = x;
  for (const word of words) {
    const end = at + word.length * unit;
    if (!said(word)) {
      at = end + unit;
      continue;
    }
    const col = through.filter((e) => e < (at + end) / 2).length;
    const open = out[out.length - 1];
    if (open?.col === col) {
      open.words.push(word);
      open.to = end;
    } else out.push({ words: [word], from: at, to: end, col });
    at = end + unit;
  }
  // All in one column, it is the run itself still, and is known by that.
  if (out.length < 2) return [run];
  return out.map((piece) => ({
    ...run,
    text: piece.words.join(" "),
    box: { x: piece.from, y, w: piece.to - piece.from, h },
  }));
}

function grid<R extends Inked>(
  web: Rules,
  runs: R[],
  lay: Lay<R>,
  cutFrom: Map<R, R>,
): Found<R> | null {
  const xs = positions(web.down.map((v) => v.at));
  const ys = positions(web.across.map((h) => h.at));
  // A table open at its sides: its lines across reach past the outermost
  // ones down, and the column there is bounded by where they end.
  const left = Math.min(...web.across.map((h) => h.from));
  const far = Math.max(...web.across.map((h) => h.to));
  if (left < xs[0] - 8) xs.unshift(left);
  if (far > xs[xs.length - 1] + 8) xs.push(far);
  const top = Math.min(...web.down.map((v) => v.from));
  const low = Math.max(...web.down.map((v) => v.to));
  if (top < ys[0] - 6) ys.unshift(top);
  if (low > ys[ys.length - 1] + 6) ys.push(low);
  const cols = xs.length - 1;
  const rows = ys.length - 1;
  if (cols < 2 || rows < 1 || cols * rows > 20_000) return null;

  const at = (r: number, c: number) => r * cols + c;
  const cells = new Joined(rows * cols);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      if (
        c + 1 < cols &&
        covered(web.down, xs[c + 1], ys[r], ys[r + 1]) < BORDERED
      )
        cells.join(at(r, c), at(r, c + 1));
      if (
        r + 1 < rows &&
        covered(web.across, ys[r + 1], xs[c], xs[c + 1]) < BORDERED
      )
        cells.join(at(r, c), at(r + 1, c));
    }

  split(cells, runs, lay, xs, ys);
  const box = { x: xs[0], y: ys[0], w: xs[cols] - xs[0], h: ys[rows] - ys[0] };
  const held = new Map<number, R[]>();
  let count = 0;
  runs = runs.flatMap((run) => {
    if (bottom(run.box) < ys[0] || run.box.y > ys[rows]) return [run];
    const cut = pieces(run, xs, web.down);
    if (cut.length > 1) for (const piece of cut) cutFrom.set(piece, run);
    return cut;
  });
  for (const run of runs) {
    const c = stretch(xs, midX(run.box));
    const r = stretch(ys, midY(run.box));
    if (c < 0 || r < 0) continue;
    const key = cells.of(at(r, c));
    const list = held.get(key);
    if (list) list.push(run);
    else held.set(key, [run]);
    count += 1;
  }
  const all = new Set<number>();
  for (let i = 0; i < rows * cols; i++) all.add(cells.of(i));
  const headed =
    cols > 2 &&
    rows > 2 &&
    Array.from({ length: cols }, (_, c) => held.has(cells.of(at(0, c)))).every(
      Boolean,
    ) &&
    new Set(Array.from({ length: cols }, (_, c) => cells.of(at(0, c)))).size >
      2;
  if (
    count < 4 ||
    held.size < 3 ||
    held.size < (headed ? FILLED / 2 : FILLED) * all.size
  )
    return null;
  // A frame with most of its text in one box is a picture's or a page's.
  const spoken = [...held.values()].filter((list) =>
    list.some((run) => /[\p{L}\p{N}]/u.test(run.text)),
  );
  if (spoken.length < 3) return null;
  const most = Math.max(...[...held.values()].map((list) => list.length));
  if (most > 25 && most > 0.5 * count) return null;

  const laid = new Map<number, R[][]>();
  let said = 0;
  let long = 0;
  for (const [key, list] of held) {
    const bands = lay(list);
    // Type set in columns within a box is a page's: an article's frame.
    const set = segsOf(bands);
    if (set.filter((b) => b.filter(wordy).length > 1).length >= 3) return null;
    const words = set.flat().reduce((sum, seg) => sum + wordCount(seg), 0);
    said += words;
    if (words > ARTICLE) long += words;
    laid.set(
      key,
      bands.map((band) => band.flat()),
    );
  }
  // Boxes that mostly hold articles are a magazine's, unless there are
  // enough of them with something short to be a table's.
  if (long > 0.5 * said && held.size < 12) return null;
  // A cell is a box. Bars of different heights bound shapes that are not.
  const bounds = new Map<number, [number, number, number, number, number]>();
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const key = cells.of(at(r, c));
      const b = bounds.get(key) ?? [r, c, r, c, 0];
      bounds.set(key, [
        Math.min(b[0], r),
        Math.min(b[1], c),
        Math.max(b[2], r),
        Math.max(b[3], c),
        b[4] + 1,
      ]);
    }
  const bent = [...held.keys()].filter((key) => {
    const [r0, c0, r1, c1, n] = bounds.get(key)!;
    return n < (r1 - r0 + 1) * (c1 - c0 + 1);
  });
  if (bent.some((key) => bounds.get(key)![4] > 0.2 * rows * cols)) return null;
  // One box over most of the rest is a frame with things drawn in it.
  const size = new Map<number, number>();
  for (let i = 0; i < rows * cols; i++)
    size.set(cells.of(i), (size.get(cells.of(i)) ?? 0) + 1);
  if (rows * cols > 4 && Math.max(...size.values()) > 0.5 * rows * cols)
    return null;
  const parted = unparted(runs, [...held.values()], lay, ys, box, cols);
  if (parted) return parted;
  // A caption in the box, or the page above it where the lines down the
  // sides start higher than the table does, is not the table's first row.
  let first = 0;
  while (first + 2 < rows) {
    const key = cells.of(at(first, 0));
    const [r0, c0, r1, c1] = bounds.get(key)!;
    if (c0 !== 0 || c1 !== cols - 1 || r0 !== r1) break;
    const lines = laid.get(key) ?? [];
    const text = lines.flatMap((line) => line.map((run) => run.text)).join(" ");
    const open = covered(web.across, ys[first], xs[0], xs[cols]) < BORDERED;
    if (lines.length && !CAPTION.test(text) && !open) break;
    first += 1;
    if (lines.length) break;
  }
  if (first) box.h -= ys[first] - ys[0];
  if (first) box.y = ys[first];
  let table = Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (_, c) => laid.get(cells.of(at(r, c))) ?? []),
  );
  table = table.flatMap((row, r) =>
    r < first ? [] : broken(row, xs, ys[r + 1] - ys[r], table, r),
  );
  // A row or a column of nothing, too thin to be one, is the gap between
  // two lines drawn close: a double border.
  const wide = Array.from(
    { length: cols },
    (_, c) => xs[c + 1] - xs[c] >= 10 || table.some((row) => row[c].length),
  );
  table = table
    .map((row) => row.filter((_, c) => wide[c]))
    .filter((row) => row.some((cell) => cell.length));
  return finished(table, box, runs);
}

/** Part again the cells of a row that were joined for want of a line
 *  between them, where what is in them is set in the columns the rest of the
 *  grid shows: a stretch in each of several, and none over two. */
function split<R extends Inked>(
  cells: Joined,
  runs: R[],
  lay: Lay<R>,
  xs: number[],
  ys: number[],
) {
  const cols = xs.length - 1;
  for (let r = 0; r + 1 < ys.length; r++)
    for (let c = 0; c < cols;) {
      const key = cells.of(r * cols + c);
      let end = c;
      while (end + 1 < cols && cells.of(r * cols + end + 1) === key) end += 1;
      const alone = cells.among(key).every((i) => Math.floor(i / cols) === r);
      if (end > c && alone) {
        const inside = runs.filter(
          ({ box }) =>
            midX(box) > xs[c] &&
            midX(box) < xs[end + 1] &&
            midY(box) > ys[r] &&
            midY(box) < ys[r + 1],
        );
        const segs = inside.length ? segsOf(lay(inside)).flat() : [];
        const at = segs.map(({ box }) => stretch(xs, midX(box)));
        const whole = segs.every(
          ({ box }, i) =>
            box.x >= xs[at[i]] - SNAP && right(box) <= xs[at[i] + 1] + SNAP,
        );
        if (whole && new Set(at).size > 1)
          cells.part(r * cols + c, end - c + 1);
      }
      c = end + 1;
    }
}

/** A grid that draws a line between only some of its columns, read by its
 *  text as one between rules is; null for a grid that draws them all. */
function unparted<R extends Inked>(
  runs: R[],
  held: R[][],
  lay: Lay<R>,
  ys: number[],
  box: Box,
  cols: number,
): Found<R> | null {
  const several = held.flatMap((list) =>
    segsOf(lay(list)).filter((band) => band.length > 1),
  );
  if (several.length < 3 || several.flat().some((s) => wordCount(s) > 4))
    return null;
  const inside = new Set(held.flat());
  const list = runs.filter((run) => inside.has(run));
  const rows = segsOf(lay(list));
  const columns = columnsOf(rows);
  if (
    several.length < 0.5 * rows.length ||
    columns.length <= cols ||
    rows.flat().length < 0.5 * rows.length * columns.length
  )
    return null;
  return finished(cellsOf(rows, columns, ys.slice(1, -1)), box, list);
}

/** A row of the grid as the rows it is: several, where the lines drawn
 *  only bound the columns and the rows are told by the text. */
function broken<R extends Inked>(
  row: R[][][],
  xs: number[],
  height: number,
  table: R[][][][],
  r: number,
): R[][][][] {
  const own = (c: number) =>
    !table[r - 1]?.[c]?.length || table[r - 1][c] !== row[c];
  const tall = row.filter((cell, c) => cell.length >= 3 && own(c));
  if (tall.length < 2 || height < 30) return [row];
  // A line broken because the next word would not fit says the cell wraps;
  // one broken short says a new row.
  let free = 0;
  let total = 0;
  row.forEach((cell, c) => {
    const room = xs[c + 1] - xs[c] - 6;
    for (let i = 0; i + 1 < cell.length; i++) {
      const next = boxOf(cell[i + 1]);
      const words = cell[i + 1].map((run) => run.text).join(" ");
      const first = words.split(" ")[0].length / Math.max(words.length, 1);
      total += 1;
      // Nor does a figure wrap, or a label led by dots to one.
      const said = cell[i].map((run) => run.text).join(" ");
      if (
        boxOf(cell[i]).w + next.w * first + 3 < room ||
        LEADERS.test(said) ||
        (NUMBER.test(said) && NUMBER.test(words))
      )
        free += 1;
    }
  });
  if (free < 0.8 * total) return [row];
  // The rows are the lines of the column with the most of them.
  const most = row.reduce((a, b) => (b.length > a.length ? b : a));
  const mids = most.map((line) => midY(boxOf(line)));
  const pitch = median(mids.slice(1).map((m, i) => m - mids[i]));
  // And a line above them all is a row too: the units over the figures.
  const over = row.flat().map((line) => midY(boxOf(line)));
  if (Math.min(...over) < mids[0] - 0.45 * pitch)
    mids.unshift(Math.min(...over));
  const out = mids.map(() => row.map((): R[][] => []));
  let off = 0;
  for (let c = 0; c < row.length; c++)
    for (const line of row[c]) {
      const m = midY(boxOf(line));
      let best = 0;
      mids.forEach((v, i) => {
        if (Math.abs(v - m) < Math.abs(mids[best] - m)) best = i;
      });
      // One set between two of them, now and then, is merged over both.
      if (Math.abs(mids[best] - m) > 0.45 * pitch) off += 1;
      out[best][c].push(line);
    }
  return off > 0.05 * row.flat().length ? [row] : out;
}

// ---- columns told by the text ------------------------------------------------

/** A stretch of text on a baseline: the runs between two wide gaps. */
interface Seg<R> {
  runs: R[];
  box: Box;
}

const segsOf = <R extends Inked>(bands: R[][][]): Seg<R>[][] =>
  bands.map((band) => band.map((runs) => ({ runs, box: boxOf(runs) })));

const wordsOf = <R extends Inked>(seg: Seg<R>) =>
  seg.runs
    .map((r) => r.text)
    .join(" ")
    .split(/\s+/)
    .filter(Boolean);

const textOf = <R extends Inked>(seg: Seg<R>) => wordsOf(seg).join(" ");

/** The scripts set without spaces between words. */
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/gu;

/** About how many words a stretch is: in a script that sets no spaces, one
 *  for every two characters. */
function wordCount<R extends Inked>(seg: Seg<R>): number {
  const text = seg.runs.map((r) => r.text).join(" ");
  const unspaced = text.match(UNSPACED)?.length ?? 0;
  const rest = text.replace(UNSPACED, " ").match(/[\p{L}\p{N}]\S*/gu);
  return unspaced / 2 + (rest?.length ?? 0);
}

/** A stretch long enough to be a line of prose. */
const wordy = <R extends Inked>(seg: Seg<R>) => wordCount(seg) >= 3;

type Span = [number, number];

/** The columns `rows` are set in, left to right. The rows with the most
 *  stretches show them; a stretch over several is one that spans them. */
function columnsOf<R>(rows: Seg<R>[][]): Span[] {
  const spans: Span[] = [];
  const meets = (b: Box) =>
    spans.filter(([a, z]) => Math.min(z, right(b)) - Math.max(a, b.x) > 0);
  for (const row of [...rows].sort((a, b) => b.length - a.length)) {
    if (row.length < 2 && spans.length) continue;
    for (const { box } of row) {
      const met = meets(box);
      if (met.length === 0) spans.push([box.x, right(box)]);
      else if (met.length === 1) {
        const [span] = met;
        const a = Math.min(span[0], box.x);
        const z = Math.max(span[1], right(box));
        if (
          !spans.some(
            (s) => s !== span && Math.min(s[1], z) - Math.max(s[0], a) > -2,
          )
        )
          [span[0], span[1]] = [a, z];
      }
    }
  }
  return spans.sort((p, q) => p[0] - q[0]);
}

/** The columns a stretch is in: the one it is most in, or each of the
 *  several it covers. */
function within(box: Box, columns: Span[]): number[] {
  const share = columns.map(
    ([a, z]) => Math.min(z, right(box)) - Math.max(a, box.x),
  );
  const over = columns.flatMap(([a, z], c) =>
    share[c] >= 0.5 * (z - a) || (share[c] > 0 && share[c] >= 0.5 * box.w)
      ? [c]
      : [],
  );
  return over.length ? over : [nearest(box, columns)];
}

/** The column a stretch is most in, or nearest to. */
function nearest(box: Box, columns: Span[]): number {
  let best = 0;
  let most = -Infinity;
  columns.forEach(([a, z], c) => {
    const share = Math.min(z, right(box)) - Math.max(a, box.x);
    if (share > most) [best, most] = [c, share];
  });
  return best;
}

/** A column of `rows` read as prose: lines of several words that fill it. */
function prose<R extends Inked>(rows: Seg<R>[][], [a, z]: Span): boolean {
  const own = rows.flat().filter((s) => midX(s.box) >= a && midX(s.box) <= z);
  const full = own.filter(
    (s) => s.box.w >= 0.8 * (z - a) && wordCount(s) >= 4.5,
  );
  if (own.length < 3 || full.length < 0.5 * own.length) return false;
  // Labels fill a column too, but each starts as a label does. Prose breaks
  // its lines anywhere, and few words it breaks at are capitalized.
  const cased = own.filter((s) => /^\p{Lu}|^\p{Ll}/u.test(textOf(s)));
  const low = cased.filter((s) => /^\p{Ll}/u.test(textOf(s)));
  return cased.length < 0.5 * own.length || low.length >= 0.25 * cased.length;
}

/** `seg` as the stretches it is: cut at a gap wider than between words,
 *  where what is either side is in columns of its own. */
function apart<R extends Inked>(seg: Seg<R>, columns: Span[]): Seg<R>[] {
  if (seg.runs.length === 1) return [seg];
  const out: R[][] = [[seg.runs[0]]];
  for (const run of seg.runs.slice(1)) {
    const open = out[out.length - 1];
    const gap = run.box.x - right(open[open.length - 1].box);
    if (
      gap > 0.4 * run.size &&
      nearest(boxOf(open), columns) !== nearest(run.box, columns)
    )
      out.push([run]);
    else open.push(run);
  }
  return out.map((runs) => ({ runs, box: boxOf(runs) }));
}

/** `rows`, between rules at `breaks`, as a table's rows in `columns`. The
 *  `short` rules are the ones drawn under a heading, over the columns it is
 *  the heading of. */
function cellsOf<R extends Inked>(
  rows: Seg<R>[][],
  columns: Span[],
  breaks: number[],
  short: Rule[] = [],
): R[][][][] {
  rows = rows.map((row) => row.flatMap((seg) => apart(seg, columns)));
  const top = (row: Seg<R>[]) => Math.min(...row.map((s) => s.box.y));
  const low = (row: Seg<R>[]) => Math.max(...row.map((s) => bottom(s.box)));
  const part = (row: Seg<R>[]) =>
    breaks.filter((y) => y < midY(row[0].box)).length;
  const gaps = rows
    .slice(1)
    .flatMap((row, i) =>
      part(row) === part(rows[i]) ? [top(row) - low(rows[i])] : [],
    );
  const tight = Math.min(...gaps, Infinity);
  const loose = median(gaps);
  const first = rows.length ? part(rows[0]) : 0;
  const ruledHead =
    rows.filter((row) => part(row) === first).length <= 4 &&
    rows.some((row) => part(row) !== first);

  /** How many levels of short rules a row of the heading is under. */
  const under = (row: Seg<R>[]) =>
    levels(short.filter((r) => r.at < midY(row[0].box))).length;
  /** The columns a heading's stretch is over: the ones its rule is. */
  const headed = (seg: Seg<R>): number[] => {
    const rule = short
      .filter(
        (r) =>
          r.at > midY(seg.box) &&
          r.at - bottom(seg.box) < 3.5 * seg.box.h &&
          midX(seg.box) > r.from &&
          midX(seg.box) < r.to,
      )
      .sort((p, q) => p.at - q.at)[0];
    const over = rule
      ? columns.flatMap(([a, z], c) =>
          (a + z) / 2 > rule.from && (a + z) / 2 < rule.to ? [c] : [],
        )
      : [];
    return over.length ? over : within(seg.box, columns);
  };
  const heads = ruledHead ? 0 : headLines(rows, columns);
  const goesOn = wrapped(
    rows,
    columns,
    part,
    (row, next) => top(next) - low(row),
  );
  const out: R[][][][] = [];
  let last: Seg<R>[] | null = null;
  for (const [r, row] of rows.entries()) {
    const head = (part(row) === first && ruledHead) || r < heads;
    const placed = row.map((seg) =>
      head ? headed(seg) : within(seg.box, columns),
    );
    const cells = columns.map((): R[][] => []);
    row.forEach((seg, i) => {
      // Only a heading is written over every column it covers. A label in
      // the body that runs on over the next column is its own column's.
      const over = head ? placed[i] : [nearest(seg.box, columns)];
      for (const c of over) {
        if (cells[c].length) cells[c][0] = [...cells[c][0], ...seg.runs];
        else cells[c].push(seg.runs);
      }
    });
    const spans = head && placed.some((p) => p.length > 1);
    const above = out[out.length - 1];
    const filled = cells.filter((cell) => cell.length).length;
    const joined =
      last !== null &&
      part(row) === part(last) &&
      (head
        ? under(row) === under(last) &&
          (under(rows[0]) !== under(last) ||
            short.some((r) => r.at > midY(row[0].box)) ||
            (!spans && !spanning(above)))
        : goesOn.has(row) ||
          labelGoesOn(above, cells, top(row) - low(last), loose) ||
          (cells[0].length === 0 &&
            filled <= columns.length / 2 &&
            filled < above.filter((cell) => cell.length).length &&
            top(row) - low(last) <= Math.max(1.25 * tight, 0.8 * loose)));
    if (joined) cells.forEach((cell, c) => (above[c] = [...above[c], ...cell]));
    else out.push(cells);
    last = row;
  }
  return out;
}

/** Whether `cells`, `gap` under the row `above`, are the rest of its label:
 *  nothing but a first cell that starts as no label does, in lower case,
 *  under one broken off at a hyphen or a comma. */
function labelGoesOn<R extends Inked>(
  above: R[][][],
  cells: R[][][],
  gap: number,
  loose: number,
): boolean {
  const said = (line: R[] | undefined) =>
    (line ?? []).map((run) => run.text).join(" ");
  return (
    cells[0].length > 0 &&
    cells.slice(1).every((cell) => !cell.length) &&
    gap <= Math.max(loose, 0) + 1 &&
    /^\p{Ll}/u.test(said(cells[0][0])) &&
    /[\p{L}\p{N}][-\u2010,]$/u.test(
      said(above[0]?.[above[0].length - 1]).trim(),
    )
  );
}

/** How many lines a heading with no rule under it is, where it is more than
 *  one: the lines before the first with figures in most of the columns that
 *  hold them. */
function headLines<R extends Inked>(rows: Seg<R>[][], columns: Span[]): number {
  const figure = (seg: Seg<R>) => NUMBER.test(textOf(seg));
  const at = (c: number) =>
    rows.flat().filter((seg) => nearest(seg.box, columns) === c);
  const numeric = columns.flatMap((_, c) => {
    const own = at(c);
    return own.length > 2 && own.filter(figure).length >= 0.6 * own.length
      ? [c]
      : [];
  });
  if (!numeric.length) return 0;
  const first = rows.findIndex(
    (row) =>
      row.filter(
        (seg) => figure(seg) && numeric.includes(nearest(seg.box, columns)),
      ).length >=
      0.5 * numeric.length,
  );
  return first >= 1 && first <= 4 && first < 0.5 * rows.length ? first : 0;
}

/** The heading of `table`, where it is set above the lines drawn around the
 *  rest, or found apart from them: the lines just above, with something over
 *  each of several columns. Null where there is none, or the table starts
 *  with one. */
function headingOf<R extends Inked>(
  table: Found<R>,
  rest: R[],
  lay: Lay<R>,
): R[][][] | null {
  const n = table.rows[0].length;
  const texts = (row: R[][][]) =>
    row.map((cell) =>
      cell
        .flat()
        .map((run) => run.text)
        .join(" "),
    );
  if (
    !texts(table.rows[0])
      .slice(1)
      .some((t) => NUMBER.test(t))
  )
    return null;
  const columns = table.rows[0].map((_, c): Span | null => {
    const boxes = table.rows
      .filter(
        (row) =>
          row[c].length &&
          row[c][0] !== row[c - 1]?.[0] &&
          row[c][0] !== row[c + 1]?.[0],
      )
      .flatMap((row) => row[c].map(boxOf));
    return boxes.length
      ? [Math.min(...boxes.map((b) => b.x)), Math.max(...boxes.map(right))]
      : null;
  });
  if (columns.some((c) => !c)) return null;
  const spans = columns as Span[];
  const unit = median(table.rows.flat(3).map((run) => run.box.h));
  const near = rest.filter(
    ({ box }) =>
      midX(box) > table.box.x - unit &&
      midX(box) < right(table.box) + unit &&
      midY(box) < table.box.y + unit / 2 &&
      table.box.y - bottom(box) < 6 * unit,
  );
  const bands = near.length
    ? segsOf(lay(near)).sort((p, q) => q[0].box.y - p[0].box.y)
    : [];
  const heading = spans.map((): R[][] => []);
  let top = table.box.y;
  let lines = 0;
  for (const band of bands) {
    if (lines === 3) break;
    const low = Math.max(...band.map((seg) => bottom(seg.box)));
    const at = band.map((seg) => nearest(seg.box, spans));
    const own =
      top - low < 1.5 * unit &&
      new Set(at).size === band.length &&
      band.length >= (lines ? 1 : Math.max(2, 0.5 * n)) &&
      !CAPTION.test(textOf(band[0])) &&
      band.every(
        (seg, i) =>
          wordCount(seg) <= 5 &&
          right(seg.box) > spans[at[i]][0] - unit &&
          seg.box.x < spans[at[i]][1] + unit &&
          (!spans[at[i] + 1] || right(seg.box) < spans[at[i] + 1][0] + unit),
      ) &&
      band.filter((seg) => NUMBER.test(textOf(seg))).length <=
        0.3 * band.length;
    if (!own) break;
    band.forEach((seg, i) => heading[at[i]].unshift(seg.runs));
    top = Math.min(...band.map((seg) => seg.box.y));
    lines += 1;
  }
  return lines ? heading : null;
}

/** The lines of `rows` that go on from the one above, its cells wrapped: the
 *  space between rows is wider than between a row's own lines, and some
 *  column -- a date, an amount -- has something on every row's first line
 *  and on no other. Without that column, the wider space parts groups. */
function wrapped<R extends Inked>(
  rows: Seg<R>[][],
  columns: Span[],
  part: (row: Seg<R>[]) => number,
  gap: (row: Seg<R>[], next: Seg<R>[]) => number,
): Set<Seg<R>[]> {
  const none = new Set<Seg<R>[]>();
  const body = rows.filter((row) => part(row) === part(rows[rows.length - 1]));
  const unit = median(body.flat().map((s) => s.box.h));
  const gaps = body.slice(1).map((row, i) => gap(body[i], row));
  const sorted = [...gaps].sort((a, b) => a - b);
  let cut = 0;
  let jump = 0.3 * unit;
  sorted.slice(1).forEach((g, i) => {
    if (g - sorted[i] > jump)
      [cut, jump] = [(g + sorted[i]) / 2, g - sorted[i]];
  });
  if (!cut) return none;
  const on = body.slice(1).filter((_, i) => gaps[i] < cut);
  const firsts = body.filter((row) => !on.includes(row));
  if (firsts.length < 3 || on.length < 2) return none;
  const has = (row: Seg<R>[], c: number) =>
    row.some((seg) => nearest(seg.box, columns) === c);
  const keyed = columns.some(
    (_, c) =>
      firsts.every((row) => has(row, c)) && !on.some((row) => has(row, c)),
  );
  if (!keyed) return none;
  // A line with figures of its own is a row, whatever label it is under.
  const figures = on.filter((row) => row.some((s) => NUMBER.test(textOf(s))));
  return figures.length > 0.2 * on.length ? none : new Set(on);
}

/** Whether one cell of a row is written in several. */
function spanning<R>(row: R[][][]): boolean {
  return row.some(
    (cell, c) => cell.length > 0 && cell[0] === (row[c + 1] ?? [])[0],
  );
}

/** A table's last touches: columns no row tells apart made one, and each
 *  one's alignment. Null for what has come to fewer than two of either. */
function finished<R extends Inked>(
  rows: R[][][][],
  box: Box,
  runs: R[],
): Found<R> | null {
  for (let c = 0; rows.length && c + 1 < rows[0].length;) {
    const apart = rows.some(
      (row) =>
        row[c].length && row[c + 1].length && row[c][0] !== row[c + 1][0],
    );
    if (apart) c += 1;
    else
      rows = rows.map((row) => [
        ...row.slice(0, c),
        row[c].length ? row[c] : row[c + 1],
        ...row.slice(c + 2),
      ]);
  }
  if (rows.length < 2 || rows[0].length < 2) return null;
  const inside = new Set(rows.flat(3));
  const around = runs.filter((r) => inside.has(r));
  if (around.length < 4) return null;
  return {
    box: union(box, boxOf(around)),
    rows,
    align: rows[0].map((_, c) => aligned(rows, c)),
  };
}

/** How column `c` is set: by which side of its cells lines up. */
function aligned<R extends Inked>(rows: R[][][][], c: number): Align {
  const boxes = rows
    .slice(1)
    .filter((row) => row[c].length && row[c][0] !== row[c + 1]?.[0])
    .flatMap((row) => row[c].map(boxOf));
  if (boxes.length < 2) return null;
  const spread = (side: (b: Box) => number) => {
    const at = boxes.map(side);
    const mid = median(at);
    return median(at.map((v) => Math.abs(v - mid)));
  };
  const [l, m, r] = [spread((b) => b.x), spread(midX), spread(right)];
  // Cells all one width line up every way, which says nothing.
  if (l <= Math.min(m, r) + 0.75) return null;
  return r <= m + 0.5 ? "right" : "center";
}

// ---- between rules ----------------------------------------------------------

/** The caption of the next table, which ends the one above it. */
const CAPTION = /^(table|tab\.|tableau|tabelle|tabla)\s*[\dIVXA-Z]/i;

/** Whether lines down the page join the ends of two rules that are `box`'s
 *  top and bottom: the sides of a box, whose corners may be round. */
function sided(box: Box, down: Rule[]): boolean {
  const joins = (x: number) => {
    const near = down.filter((v) => Math.abs(v.at - x) <= CORNER);
    return near.some(
      (v) =>
        Math.min(v.to, bottom(box)) - Math.max(v.from, box.y) >=
        BORDERED * box.h,
    );
  };
  return joins(box.x) && joins(right(box));
}

function ruled<R extends Inked>(
  { across, down }: Rules,
  runs: R[],
  lay: Lay<R>,
): Found<R>[] {
  // Each level's pieces as one rule: a header's is often a piece a column.
  const rules: Rule[] = [];
  for (const level of levels(across)) {
    let open: Rule | null = null;
    for (const r of level.sort((a, b) => a.from - b.from)) {
      if (open && r.from <= open.to + 20) open.to = Math.max(open.to, r.to);
      else rules.push((open = { ...r }));
    }
  }
  const sets: Rule[][] = [];
  for (const r of rules) {
    if (r.to - r.from < MIN_RULE) continue;
    const set = sets.find(
      ([s]) =>
        Math.abs(s.from - r.from) <= SAME_ENDS &&
        Math.abs(s.to - r.to) <= SAME_ENDS,
    );
    if (set) set.push(r);
    else sets.push([r]);
  }
  const found: Found<R>[] = [];
  for (const set of sets) {
    if (set.length < 2) continue;
    set.sort((a, b) => a.at - b.at);
    const [a, z] = [set[0].from - SNAP, set[0].to + SNAP];
    const parts = set.slice(1).map((rule, i) => {
      const inside = runs.filter(
        ({ box }) =>
          midX(box) > a &&
          midX(box) < z &&
          midY(box) > set[i].at &&
          midY(box) < rule.at,
      );
      // Type far over the rest's size is a watermark, if there is little.
      const unit = median(inside.map((r) => r.size));
      const sized = inside.filter((r) => r.size <= 2 * unit);
      const own =
        inside.length >= 20 && inside.length - sized.length <= 5
          ? sized
          : inside;
      return own.length ? segsOf(lay(own)) : [];
    });
    found.push(...entries(parts, set, across));
    centered(parts);
    const tabular = parts.map((rows) => {
      const several = rows.filter((row) => row.length > 1);
      if (several.length === 0 || several.length < 0.5 * rows.length)
        return false;
      if (rows.length === 1 && CAPTION.test(textOf(rows[0][0]))) return false;
      const columns = columnsOf(rows);
      const segs = rows.flat();
      const sizes = segs.map((s) => median(s.runs.map((r) => r.size)));
      const unit = median(sizes);
      const apart = rows.some(
        (row, k) =>
          k > 0 &&
          row[0].box.y - Math.max(...rows[k - 1].map((s) => bottom(s.box))) >
            FAR * unit,
      );
      return (
        columns.length > 1 &&
        !apart &&
        Math.max(...sizes) <= 2 * unit &&
        segs.length >=
          (rows.length > 8 && columns.length > 3 ? 0.25 : 0.4) *
            rows.length *
            columns.length &&
        segs.reduce((sum, s) => sum + wordCount(s), 0) <=
          (columns.length === 2 ? 5 : 7) * segs.length &&
        columns.filter((c) => rows.length >= 8 && prose(rows, c)).length < 2 &&
        columns.filter((c) => prose(rows, c)).length * 2 < columns.length
      );
    });
    // A part that is not tabular may still be a table's: nothing between
    // two rules drawn close, or a label set between two of them.
    const label = (i: number) =>
      parts[i].length === 0
        ? set[i + 1].at - set[i].at < 12
        : parts[i].length === 1 &&
          !CAPTION.test(wordsOf(parts[i][0][0]).join(" ")) &&
          !!tabular[i - 1] &&
          !!tabular[i + 1];
    for (let i = 0; i < parts.length;) {
      if (!tabular[i]) {
        i += 1;
        continue;
      }
      let end = i;
      while (end + 1 < parts.length && (tabular[end + 1] || label(end + 1)))
        end += 1;
      const rows = parts.slice(i, end + 1).flat();
      // A caption set under the first rule is above the table all the same.
      const captioned =
        rows[0].length === 1 && CAPTION.test(textOf(rows[0][0]))
          ? rows.findIndex((row) => row.length > 1)
          : 0;
      rows.splice(0, captioned);
      const columns = columnsOf(rows);
      const breaks = set.slice(i + 1, end + 1).map((r) => r.at);
      const top = captioned
        ? Math.min(...rows[0].map((seg) => seg.box.y))
        : set[i].at;
      const box = {
        x: set[0].from,
        y: top,
        w: set[0].to - set[0].from,
        h: set[end + 1].at - top,
      };
      // Between two rules and no more, a line or two set at each side is a
      // page's head or its foot.
      const slight = end === i && columns.length === 2 && rows.length < 4;
      // Nor do the top and bottom of a box say that what is in it is a table:
      // it may be a diagram, a list set in two columns or a formula.
      const texts = rows.flat().map(textOf);
      const figures = columns.some((_, c) => {
        const own = rows.flat().filter((s) => nearest(s.box, columns) === c);
        const numbers = own.filter((s) => NUMBER.test(textOf(s)));
        return numbers.length >= 0.5 * own.length;
      });
      const boxed =
        parts.slice(i, end + 1).filter((part) => part.length).length === 1 &&
        ((columns.length === 2 && !figures) ||
          texts.some((t) => TERM.test(t))) &&
        sided(box, down);
      const short = across.filter(
        (r) =>
          r.at > box.y + SNAP &&
          r.at < box.y + box.h - SNAP &&
          r.from > a &&
          r.to < z &&
          r.to - r.from < 0.8 * box.w &&
          !set.some((full) => Math.abs(full.at - r.at) <= SNAP),
      );
      const table =
        columns.length > 1 && rows.length > 1 && !slight && !boxed
          ? finished(
              cellsOf(rows, columns, breaks, short),
              box,
              rows.flat().flatMap((s) => s.runs),
            )
          : null;
      if (table) found.push(table);
      i = end + 1;
    }
  }
  return found;
}

/** Write the label set beside the middle of each group of rows in each of
 *  them, in each of `parts` where that is how they are set: the space
 *  between groups is wider than in one, each has one label, and some label is
 *  not on its group's first line. */
function centered<R extends Inked>(parts: Seg<R>[][][]) {
  parts.forEach((rows, i) => {
    const [first, second] = columnsOf(rows);
    if (!second || rows.length < 5) return;
    if (mathematical(rows.flat().map(textOf))) return;
    // The widest label may be on a line of its own, which shows no column.
    const own = ({ box }: Seg<R>) => box.x < first[1] && right(box) < second[0];
    const labels = rows.flat().filter(own);
    const body = rows
      .map((row) => row.filter((seg) => !own(seg)))
      .filter((row) => row.length);
    if (labels.length < 2 || body.length < 2 * labels.length) return;
    const top = (row: Seg<R>[]) => Math.min(...row.map((s) => s.box.y));
    const low = (row: Seg<R>[]) => Math.max(...row.map((s) => bottom(s.box)));
    const steps = body.slice(1).map((row, k) => top(row) - top(body[k]));
    const pitch = median(steps);
    // The widest spaces are the ones between groups, one less than there are.
    const wide = [...steps].sort((a, b) => b - a)[labels.length - 2];
    if (wide < 1.15 * pitch) return;
    const groups: Seg<R>[][][] = [[body[0]]];
    body.slice(1).forEach((row, k) => {
      if (steps[k] >= wide) groups.push([row]);
      else groups[groups.length - 1].push(row);
    });
    if (groups.length !== labels.length) return;
    const middle = groups.every((group, k) => {
      const mid = (top(group[0]) + low(group[group.length - 1])) / 2;
      return Math.abs(midY(labels[k].box) - mid) <= 0.35 * pitch;
    });
    if (!middle || groups.every((group) => group.length < 2)) return;
    parts[i] = groups.flatMap((group, k) =>
      group.map((row) => {
        const { x, w } = labels[k].box;
        const box = { x, y: row[0].box.y, w, h: row[0].box.h };
        return [{ runs: labels[k].runs, box }, ...row];
      }),
    );
  });
}

/** The tables of entries among `parts`, what is between each two of `rules`:
 *  three or more in a row that start the same columns, with their heading,
 *  the lines just above them. `across` is every line across the page. What
 *  they take is taken from `parts`. */
function entries<R extends Inked>(
  parts: Seg<R>[][][],
  rules: Rule[],
  across: Rule[],
): Found<R>[] {
  const found: Found<R>[] = [];
  for (let i = 0; i < parts.length; i++) {
    const starts = parts[i][0]?.map((seg) => seg.box.x) ?? [];
    if (starts.length < 2) continue;
    const begins = (line: Seg<R>[] | undefined) =>
      line?.length === starts.length &&
      line.every((seg, c) => Math.abs(seg.box.x - starts[c]) <= 4);
    let end = i;
    while (begins(parts[end + 1]?.[0])) end += 1;
    if (end - i < 2) continue;
    const above = parts[i - 1] ?? [];
    const at = above.findIndex(begins);
    // Each line there that starts every column starts an entry.
    const heads: Seg<R>[][][] = [];
    for (const line of at < 0 ? [] : above.slice(at))
      if (begins(line)) heads.push([line]);
      else heads[heads.length - 1].push(line);
    const own = parts.slice(i, end + 1);
    const span = rules.slice(i, end + 2);
    const table =
      (heads.length && listed([...heads, ...own], span)) || listed(own, span);
    if (!table) continue;
    found.push(table);
    if (heads.length && table.rows.length > own.length)
      parts[i - 1] = above.slice(0, at);
    else if (above.some((line) => line.length > 1) && above.length <= 4) {
      // A heading of its own, whose cells may be over several columns.
      const columns = columnsOf(own.flat());
      const short = across.filter(
        (r) => r.at > rules[i - 1].at + SNAP && r.at < rules[i].at - SNAP,
      );
      const rows = [...above, own[0][0]];
      const heading = cellsOf(rows, columns, [rules[i].at], short).slice(0, -1);
      if (columns.length === table.rows[0].length) {
        table.rows.unshift(...heading);
        table.box = union(table.box, boxOf(heading.flat(3)));
        parts[i - 1] = [];
      }
    }
    for (let k = i; k <= end; k++) parts[k] = [];
    i = end;
  }
  return found;
}

/** `parts`, what is between each two of `rules`, as a table with a row in
 *  each: terms and what they mean, a rule under every one. The first line
 *  of each starts every column, and what is under it wraps. */
function listed<R extends Inked>(
  parts: Seg<R>[][][],
  rules: Rule[],
): Found<R> | null {
  const rows = parts.filter((lines) => lines.length);
  if (rows.length < 3 || rows.some((lines) => lines[0].length < 2)) return null;
  const starts = rows[0][0].map((seg) => seg.box.x);
  const n = starts.length;
  if (
    rows.some(
      ([first]) =>
        first.length !== n ||
        first.some((seg, c) => Math.abs(seg.box.x - starts[c]) > 4),
    )
  )
    return null;
  const under = rows.flatMap((lines) => lines.slice(1));
  if (
    !under.length ||
    under.filter((l) => l.length > 1).length > 0.3 * under.length
  )
    return null;
  const at = (seg: Seg<R>) =>
    starts.filter((x) => seg.box.x >= x - 4).length - 1;
  const strays = rows
    .flat(2)
    .some(
      (seg) =>
        at(seg) < 0 || right(seg.box) > (starts[at(seg) + 1] ?? Infinity),
    );
  if (strays) return null;
  const cells = rows.map((lines) =>
    starts.map((_, c) =>
      lines.flatMap((line) => {
        const own = line
          .filter((seg) => at(seg) === c)
          .flatMap((seg) => seg.runs);
        return own.length ? [own] : [];
      }),
    ),
  );
  // The terms are short: the columns of a page between its rules are not.
  if (median(rows.map(([first]) => wordCount(first[0]))) > 5) return null;
  if (median(cells.map((row) => row[0].length)) > 2) return null;
  const last = rules[rules.length - 1];
  return finished(
    cells,
    {
      x: rules[0].from,
      y: rules[0].at,
      w: rules[0].to - rules[0].from,
      h: last.at - rules[0].at,
    },
    cells.flat(3),
  );
}

// ---- with no lines -----------------------------------------------------------

const NUMBER = /^[^\p{L}]{0,3}\d[\d.,:/%\s–-]*\S{0,3}$/u;
/** A formula's next term, which starts at its sign. */
const TERM = /^[=+×÷]\s*\p{L}/u;
/** A word that is only the dots leading from a label to its figure. */
const DOTS = /^\.{4,}$/;
const LEADERS = /\.{4,}|(?:\. ){3,}/;
const OUTLINE = /^\d+(?:\.\d+)*\.?$/;
const MARKER = /^(?:[(]?(?:\d{1,3}|[a-z]|[ivx]{1,4})[.)]|[•▪■●○◦\-–*])$/i;

/** The boxes drawn on the page that stand alone: two lines down it, as long
 *  as each other, one across between them at both ends, and no line that goes
 *  on from a corner, as a table's do from cell to cell. */
function framesOf({ across, down }: Rules): Box[] {
  if (down.length * down.length > DRAWING) return [];
  const near = (a: number, b: number) => Math.abs(a - b) <= SNAP;
  const goesOn = (l: Rule, r: Rule) =>
    across.some(
      (h) =>
        (near(h.at, l.from) || near(h.at, l.to)) &&
        ((h.to > l.at - SNAP && h.from < l.at - SNAP) ||
          (h.from < r.at + SNAP && h.to > r.at + SNAP)),
    ) ||
    down.some(
      (v) =>
        (near(v.at, l.at) || near(v.at, r.at)) &&
        (near(v.to, l.from) || near(v.from, l.to)),
    );
  return down.flatMap((l) =>
    down
      .filter(
        (r) =>
          r.at - l.at > MIN_RULE &&
          near(l.from, r.from) &&
          near(l.to, r.to) &&
          covered(across, l.from, l.at, r.at) > 0.9 &&
          covered(across, l.to, l.at, r.at) > 0.9 &&
          !goesOn(l, r),
      )
      .map((r) => ({ x: l.at, y: l.from, w: r.at - l.at, h: l.to - l.from })),
  );
}

const holds = (frame: Box, { box }: { box: Box }) =>
  midX(box) > frame.x &&
  midX(box) < right(frame) &&
  midY(box) > frame.y &&
  midY(box) < bottom(frame);

/** `runs` parted by each of the `frames` that has some of a line of the page
 *  in it and not the rest: a diagram's labels are in its frame, and what is
 *  level with them beside it is not in their rows. A frame around less than
 *  two columns is the shading behind one, which its table runs on past. */
function framed<R extends Inked>(runs: R[], lay: Lay<R>, frames: Box[]): R[][] {
  if (!frames.length) return [runs];
  const bands = segsOf(lay(runs));
  const parting = frames.filter((frame) => {
    const inside = bands.map((b) => b.filter((seg) => holds(frame, seg)));
    return (
      inside.filter((own) => own.length).length >= FRAMED &&
      inside.some((own) => own.length > 1) &&
      inside.some((own, i) => own.length && own.length < bands[i].length)
    );
  });
  const sets = new Map<string, R[]>();
  for (const run of runs) {
    const key = parting.map((frame) => +holds(frame, run)).join("");
    const set = sets.get(key);
    if (set) set.push(run);
    else sets.set(key, [run]);
  }
  return [...sets.values()];
}

function unruled<R extends Inked>(runs: R[], lay: Lay<R>): Found<R>[] {
  const bands = segsOf(lay(runs));
  const read = paragraphs(bands);
  return among(
    bands.map((band) => band.filter((seg) => !read.has(seg))),
    0,
    [...read].map((seg) => seg.box),
  );
}

/** The stretches of `bands` that are lines of a paragraph. A page set in
 *  columns has lines of one beside a table in another, on the same
 *  baselines: taken together, the table's rows would take them in. */
function paragraphs<R extends Inked>(bands: Seg<R>[][]): Set<Seg<R>> {
  const sizeOf = (seg: Seg<R>) => median(seg.runs.map((run) => run.size));
  // Each line goes on from the one just above it that starts or ends where
  // it does, in type of the same size.
  const stacks: Seg<R>[][] = [];
  let open: Seg<R>[][] = [];
  for (const band of [...bands]
    .filter((b) => b.length)
    .sort((p, q) => p[0].box.y - q[0].box.y))
    for (const seg of band) {
      const size = sizeOf(seg);
      open = open.filter(
        (stack) =>
          seg.box.y - bottom(stack[stack.length - 1].box) < 2 * size ||
          sizeOf(stack[stack.length - 1]) > size,
      );
      const above = open.find((stack) => {
        const last = stack[stack.length - 1];
        const gap = seg.box.y - bottom(last.box);
        const shared =
          Math.min(right(last.box), right(seg.box)) -
          Math.max(last.box.x, seg.box.x);
        return (
          gap > -0.5 * size &&
          gap < size &&
          Math.abs(sizeOf(last) - size) <= 0.1 * size &&
          shared >= 0.8 * Math.min(last.box.w, seg.box.w) &&
          (Math.abs(last.box.x - seg.box.x) <= 2 * size ||
            Math.abs(right(last.box) - right(seg.box)) <= size)
        );
      });
      if (above) above.push(seg);
      else {
        const stack = [seg];
        stacks.push(stack);
        open.push(stack);
      }
    }
  return new Set(
    stacks
      .filter((stack) => {
        const box = stack.map((s) => s.box).reduce(union);
        return (
          stack.length >= 4 &&
          prose(
            stack.map((seg) => [seg]),
            [box.x, right(box)],
          )
        );
      })
      .flat(),
  );
}

/** The tables among `lines`. Where they turn out to be a page's prose set in
 *  columns, with perhaps a table in one of them or over them all, the lines
 *  are looked at again without the prose: `depth` is how many times. `read`
 *  is where the lines of the page's paragraphs are, which no row crosses. */
function among<R extends Inked>(
  lines: Seg<R>[][],
  depth: number,
  read: Box[],
): Found<R>[] {
  const bands = lines
    .filter((band) => band.length)
    .sort((p, q) => p[0].box.y - q[0].box.y);
  const found: Found<R>[] = [];
  let open: Seg<R>[][] = [];
  const close = () => {
    const sides = depth < 2 ? parted(open, read) : [open];
    if (sides.length > 1) {
      open = [];
      for (const side of sides) found.push(...among(side, depth + 1, read));
      return;
    }
    while (open.length && open[open.length - 1].length < 2) open.pop();
    while (open.length && open[0].length < 2) open.shift();
    const table = open.length >= 3 ? believed(open) : null;
    if (table) found.push(table);
    else if (open.length >= 3 && depth < 2) {
      const columns = columnsOf(open);
      const past = columns.filter((c) => prose(open, c));
      const rest = open.map((band) =>
        band.filter(
          ({ box }) => !past.some(([a, z]) => midX(box) >= a && midX(box) <= z),
        ),
      );
      if (past.length) found.push(...among(rest, depth + 1, read));
    }
    open = [];
  };
  for (const band of bands) {
    const prev = open[open.length - 1];
    // Lines of prose side by side, or a caption: what is above has ended.
    if (
      CAPTION.test(textOf(band[0])) ||
      (band.length > 1 && band.every((seg) => wordCount(seg) >= 5))
    ) {
      close();
      continue;
    }
    if (prev) {
      const size = median(band.flatMap((s) => s.runs.map((r) => r.size)));
      const gap = band[0].box.y - Math.max(...prev.map((s) => bottom(s.box)));
      const x0 = Math.min(...open.flat().map((s) => s.box.x));
      const x1 = Math.max(...open.flat().map((s) => right(s.box)));
      const lone = band.length < 2 && prev.length < 2;
      const inside = band[0].box.x >= x0 - 12 && right(band[0].box) <= x1 + 12;
      if (gap > 2.5 * size || lone || (band.length < 2 && !inside)) close();
    }
    if (open.length || band.length > 1) open.push(band);
  }
  close();
  return found;
}

/** `rows` as the sets of them that no line of a paragraph parts: what is
 *  either side of an article is not one table. */
function parted<R extends Inked>(rows: Seg<R>[][], read: Box[]): Seg<R>[][][] {
  const segs = rows.flat();
  const sets = new Joined(segs.length);
  const number = new Map(segs.map((seg, i) => [seg, i]));
  const join = (p: Seg<R>, q: Seg<R>) =>
    sets.join(number.get(p)!, number.get(q)!);
  let apart = false;
  rows.forEach((row, r) => {
    row.slice(1).forEach((seg, i) => {
      const between = read.some(
        (box) =>
          box.x >= right(row[i].box) - SNAP &&
          right(box) <= seg.box.x + SNAP &&
          box.y < bottom(seg.box) &&
          bottom(box) > seg.box.y,
      );
      if (between) apart = true;
      else join(row[i], seg);
    });
    for (const seg of row)
      for (const over of rows[r - 1] ?? [])
        if (over.box.x < right(seg.box) && right(over.box) > seg.box.x)
          join(over, seg);
  });
  if (!apart) return [rows];
  const keys = [...new Set(segs.map((_, i) => sets.of(i)))];
  return keys.length < 2
    ? [rows]
    : keys.map((key) =>
        rows.map((row) =>
          row.filter((seg) => sets.of(number.get(seg)!) === key),
        ),
      );
}

/** Whether two columns of words are a table's and not a page's: short
 *  entries, nearly all of them in twos, each column starting on one edge and
 *  each entry as an entry does. */
function paired<R extends Inked>(rows: Seg<R>[][], columns: Span[]): boolean {
  const twos = rows.filter((row) => row.length === 2);
  if (twos.length < 6 || twos.length < 0.85 * rows.length) return false;
  return columns.every(([a], c) => {
    const own = twos.map((row) => row[c]);
    const low = own.filter((s) => /^\p{Ll}/u.test(textOf(s)));
    const words = own.reduce((sum, s) => sum + wordCount(s), 0);
    return (
      own.filter((s) => Math.abs(s.box.x - a) <= 2).length >=
        0.9 * own.length &&
      low.length <= 0.1 * own.length &&
      words <= 4 * own.length
    );
  });
}

/** The share of the stretches in `own`, each column's, that line up with
 *  the most of their column: at the left, in the middle or at the right. */
function edged<R extends Inked>(own: Seg<R>[][]): number {
  let on = 0;
  let all = 0;
  for (const list of own) {
    if (list.length < 3) continue;
    all += list.length;
    const near = 0.25 * median(list.flatMap((s) => s.runs.map((r) => r.size)));
    on += Math.max(
      ...[(b: Box) => b.x, midX, right].map((side) => {
        const at = list.map((s) => side(s.box));
        return Math.max(
          ...at.map((v) => at.filter((w) => Math.abs(w - v) <= near).length),
        );
      }),
    );
  }
  return all ? on / all : 1;
}

/** Whether `list` counts up by one, line after line. */
function counting<R extends Inked>(list: Seg<R>[]): boolean {
  const said = list.flatMap((s) => wordsOf(s));
  const numbers = said.map(Number);
  const steps = numbers.slice(1).filter((n, i) => n === numbers[i] + 1);
  return said.length >= 5 && steps.length >= 0.8 * (said.length - 1);
}

/** Whether `texts` are mathematics, which lines up too, a sign or a letter
 *  at a time. A dash is a table's, for a cell with nothing to say. */
function mathematical(texts: string[]): boolean {
  const bare = texts.filter(
    (t) => !/[\p{L}\p{N}]{2}|^[\p{N}\p{Pd}−…]$|^\d+\s*:\s*[\d.]+$/u.test(t),
  );
  return bare.length > 0.3 * texts.length;
}

/** `rows` as a table, if they are one: set in columns that hold down the
 *  page, and neither prose set in columns, nor a list, nor a contents. */
function believed<R extends Inked>(rows: Seg<R>[][]): Found<R> | null {
  const columns = columnsOf(rows);
  const n = columns.length;
  const several = rows.filter((row) => row.length > 1);
  if (n < 2 || several.length < 3) return null;
  if (columns.some((c) => prose(rows, c))) return null;
  const segs = rows.flat();
  const texts = segs.map((s) => wordsOf(s).join(" "));
  if (texts.filter((t) => LEADERS.test(t)).length > 0.2 * rows.length)
    return null;
  if (mathematical(texts)) return null;
  const own = columns.map((_, c) =>
    segs.filter((s) => {
      const at = within(s.box, columns);
      return at.length === 1 && at[0] === c;
    }),
  );
  if (own.reduce((sum, list) => sum + list.length, 0) < 0.8 * segs.length)
    return null;
  // Columns that hold: most rows have a stretch in each.
  const held = own.filter((list) => list.length >= 0.5 * several.length);
  if (held.length < 2) return null;
  // Numbers and what they number: a list, or several side by side, as the
  // answers at the back of a textbook are, or a contents.
  const marked = (list: Seg<R>[], mark: RegExp) =>
    list.length > 2 && list.every((s) => mark.test(textOf(s)));
  const marks = own.filter((list) => marked(list, MARKER));
  if (marks.length > 1 || (marks.length === 1 && n < 3)) return null;
  // The numbers of a page's lines, down its margins.
  if (own.every(counting)) return null;
  // A column of numbers may be years, beside figures.
  if (
    own.slice(0, -1).every((list) => marked(list, OUTLINE)) &&
    !own[n - 1].some((s) => NUMBER.test(textOf(s)))
  )
    return null;
  // Some column past the first holds short entries: an index set in
  // columns lines up as well as a table, but every column of it is words.
  const short = own.slice(1).some((list) => {
    const all = list.reduce((sum, s) => sum + wordCount(s), 0);
    // A figure and its unit is short too: "50 hours", "1 minute".
    const measured =
      median(list.map(wordCount)) <= 2 &&
      list.filter((s) => /\d/.test(textOf(s))).length >= 0.5 * list.length;
    return list.length >= 3 && (all <= 1.7 * list.length || measured);
  });
  if (!short && !(n === 2 && paired(rows, columns))) return null;
  if (n === 2) {
    const numbers = own[1].filter((s) => NUMBER.test(textOf(s)));
    const figures = rows.length >= 4 && numbers.length >= 0.6 * own[1].length;
    if (!figures && !paired(rows, columns)) return null;
  }
  const words = segs.reduce((sum, s) => sum + wordCount(s), 0);
  if (words > 3.5 * segs.length) return null;
  if (edged(own) < ALIGNED) return null;
  // A few rows could line up by chance, unless they leave little blank.
  const full = (rows.length < 5 ? 0.8 : SPARSE) * rows.length * n;
  if (n > 3 * rows.length || segs.length < full) return null;
  return finished(
    cellsOf(rows, columns, []),
    boxOf(segs.flatMap((s) => s.runs)),
    segs.flatMap((s) => s.runs),
  );
}

/** Whether `r` is the edge of the shading behind a line of text, and not a
 *  cell's border: Word shades each line of a cell, and stops short of the
 *  lines drawn at both its sides by the cell's margin. */
function shading(r: Rule, down: Rule[]): boolean {
  const beside = (gap: (v: Rule) => number) =>
    down.some(
      (v) =>
        !v.edge &&
        v.from <= r.at &&
        v.to >= r.at &&
        gap(v) > SNAP &&
        gap(v) < CELL_MARGIN,
    );
  return r.edge && beside((v) => r.from - v.at) && beside((v) => v.at - r.to);
}

// ---- a page -----------------------------------------------------------------

/** Every table on a page, and the runs that are in none. */
export function findTables<R extends Inked>(
  runs: R[],
  drawn: Rules,
  lay: Lay<R>,
): { tables: Found<R>[]; rest: R[] } {
  const tables: Found<R>[] = [];
  // Type turned up the margin is no table's.
  const turned = runs.filter(
    ({ text, box }) => text.length > 3 && box.h > 2 * box.w,
  );
  let rest = turned.length ? runs.filter((r) => !turned.includes(r)) : runs;
  /** A piece of a run cut between two cells, and the run. */
  const cutFrom = new Map<R, R>();
  const take = (found: Found<R>[]) => {
    for (const table of found) {
      const held = new Set(table.rows.flat(3));
      const inside = new Set([...held].map((run) => cutFrom.get(run) ?? run));
      const left = new Set(rest);
      // Not one that shares its text with one already found.
      if ([...inside].some((run) => !left.has(run))) continue;
      // A run cut at the table's edge leaves what is past it.
      const past = [...cutFrom].flatMap(([piece, run]) =>
        inside.has(run) && !inside.has(piece) && !held.has(piece)
          ? [piece]
          : [],
      );
      rest = [...rest.filter((run) => !inside.has(run)), ...past];
      tables.push(table);
    }
    cutFrom.clear();
  };
  const down = merged(drawn.down);
  const rules = {
    across: merged(drawn.across).filter((r) => !shading(r, down)),
    down,
  };
  for (const web of webs(rules)) {
    const table = grid(web, rest, lay, cutFrom);
    take(table ? [table] : []);
  }
  // As they are drawn: made one with a longer line, a frame's side is lost.
  const frames = framesOf(drawn);
  const own = (r: Rule) => !r.edge;
  const lines = {
    across: merged(drawn.across.filter(own)),
    down: merged(drawn.down.filter(own)),
  };
  for (const set of framed(rest, lay, frames)) take(ruled(lines, set, lay));
  for (const set of framed(rest, lay, frames)) take(unruled(set, lay));
  for (const table of tables) {
    const heading = headingOf(table, rest, lay);
    if (!heading) continue;
    const held = new Set(heading.flat(2));
    rest = rest.filter((run) => !held.has(run));
    table.rows.unshift(heading);
    table.box = union(table.box, boxOf([...held]));
  }
  return { tables, rest: [...rest, ...turned] };
}
