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
  bold?: boolean;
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

/** Type this small beside the page's own is a picture's. Over olmOCR-bench,
 *  fr-bench and OmniDocBench (2026-12-29) no table's is under 0.37 of it, and
 *  the axes and screenshots taken for tables are at 0.33 and less. */
const PICTURED = 0.35;
/** The characters beside a table that say what the page's own type is: with
 *  fewer, they are its title. */
const PAGEFUL = 150;

const right = (b: Box) => b.x + b.w;
const bottom = (b: Box) => b.y + b.h;
const midX = (b: Box) => b.x + b.w / 2;
const midY = (b: Box) => b.y + b.h / 2;

function boxOf(runs: Inked[]): Box {
  return runs.slice(1).reduce((b, r) => union(b, r.box), runs[0].box);
}

/** The size of type most of what `runs` say is set in. */
function typeOf(runs: Inked[]): number {
  const sizes = new Map<number, number>();
  for (const { size, text } of runs)
    sizes.set(size, (sizes.get(size) ?? 0) + text.length);
  const half = runs.reduce((sum, { text }) => sum + text.length, 0) / 2;
  let sum = 0;
  for (const [size, count] of [...sizes].sort(([p], [q]) => p - q)) {
    sum += count;
    if (sum >= half) return size;
  }
  return 0;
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
  const placed = runs.filter(
    ({ box }) => stretch(xs, midX(box)) >= 0 && stretch(ys, midY(box)) >= 0,
  );
  for (const run of unmarked(placed)) {
    const c = stretch(xs, midX(run.box));
    const r = stretch(ys, midY(run.box));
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
  // A form's boxes are blank but for what is asked for: lines are drawn
  // around every one, and the first column, or the first row, says it.
  const asks = (keys: number[]) =>
    keys.length > 1 &&
    keys.every((key) => held.get(key)?.some((run) => LETTERS.test(run.text)));
  const form =
    [...web.down, ...web.across].every((line) => !line.edge) &&
    all.size === rows * cols &&
    (asks(Array.from({ length: rows }, (_, r) => cells.of(at(r, 0)))) ||
      asks(Array.from({ length: cols }, (_, c) => cells.of(at(0, c)))));
  // One row is a table's only under a heading, which `findTables` looks for.
  if (
    !(form && rows > 1) &&
    (count < (rows === 1 ? 3 : 4) ||
      held.size < 3 ||
      held.size < (headed ? FILLED / 2 : FILLED) * all.size)
  )
    return null;
  // Panels of color side by side, one of them the height of all the others
  // and full of lines, are a page's.
  const colored = [...web.down, ...web.across].every((line) => line.edge);
  const panel = [...held].some(
    ([key, list]) =>
      new Set(cells.among(key).map((i) => Math.floor(i / cols))).size ===
        rows && lay(list).length > 2 * rows + 2,
  );
  if (colored && rows > 1 && panel) return null;
  // Color behind each line of a text, no two of them as wide, makes a column
  // of every end. Even a table of merged cells has a row that fills a sixth.
  const fullest = Math.max(
    ...Array.from({ length: rows }, (_, r) => {
      const keys = Array.from({ length: cols }, (_, c) => cells.of(at(r, c)));
      return new Set(keys.filter((key) => held.has(key))).size;
    }),
  );
  if (!form && rows > 4 && fullest < cols / 6) return null;
  // A frame with most of its text in one box is a picture's or a page's.
  const spoken = [...held.values()].filter((list) =>
    list.some((run) => /[\p{L}\p{N}]/u.test(run.text)),
  );
  if (spoken.length < 3 && !(form && rows > 1)) return null;
  const laid = new Map(
    [...held].map(([key, list]) => [key, lay(list).map((band) => band.flat())]),
  );
  const inRow = (r: number) =>
    Array.from({ length: cols }, (_, c) => laid.get(cells.of(at(r, c))) ?? []);
  // What is written in entries is a table's, however much there is of it.
  const entered = Array.from({ length: rows }, (_, r) => {
    const row = inRow(r);
    const lines = row[0].length;
    // So is what has a line in every column for each line in the first.
    const even =
      lines >= 5 &&
      new Set(row).size > 2 &&
      row.every((cell) => cell.length === lines);
    return even ? row[0] : hung(row);
  }).filter((some) => some !== null);
  const most = Math.max(...[...held.values()].map((list) => list.length));
  if (most > 25 && most > 0.5 * count && !entered.length) return null;
  let said = 0;
  let long = 0;
  for (const list of held.values()) {
    const bands = lay(list);
    // Type set in columns within a box is a page's: an article's frame.
    const set = segsOf(bands);
    if (set.filter((b) => b.filter(wordy).length > 1).length >= 3) return null;
    const words = set.flat().reduce((sum, seg) => sum + wordCount(seg), 0);
    said += words;
    if (words > ARTICLE) long += words;
  }
  // Boxes that mostly hold articles are a magazine's, unless there are
  // enough of them with something short to be a table's.
  const more = entered.reduce((sum, some) => sum + some.length * cols, 0);
  if (long > 0.5 * said && held.size + more < 12) return null;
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
  let table = Array.from({ length: rows }, (_, r) => inRow(r));
  // A form's blank rows are to be filled in, as its blank columns are.
  const blank = new Set<R[][][]>();
  table = table.flatMap((row, r) => {
    if (r < first) return [];
    const height = ys[r + 1] - ys[r];
    if (form && height >= 10 && row.every((cell) => !cell.length))
      blank.add(row);
    return broken(row, xs, height, table, r);
  });
  // A row or a column of nothing, too thin to be one, is the gap between
  // two lines drawn close: a double border.
  const wide = Array.from(
    { length: cols },
    (_, c) => xs[c + 1] - xs[c] >= 10 || table.some((row) => row[c].length),
  );
  table = table
    .filter((row) => blank.has(row) || row.some((cell) => cell.length))
    .map((row) => row.filter((_, c) => wide[c]));
  // Its blank columns are to be filled in.
  if (form && rows > 1)
    return {
      box,
      rows: table,
      align: xs.slice(1).map((_, c) => aligned(table, c)),
    };
  return finished(table, box, runs, table.length === 1 ? 1 : 2);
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
        // One word set wide, a character to a column, is not several cells.
        const spelled = segs.every(
          (seg) => textOf(seg).length === 1 && textOf(seg).match(UNSPACED),
        );
        const whole =
          !spelled &&
          segs.every(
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

/** A row of the grid as the entries in it, where they are set with a hanging
 *  indent: each starts at the edge of the first column, and of another beside
 *  it, and its lines that wrap are set in. Null where they are not. */
function hung<R extends Inked>(row: R[][][]): R[][][][] | null {
  const sets = row.map((cell) => {
    const boxes = cell.map(boxOf);
    const size = median(cell.flat().map((run) => run.size));
    const a = Math.min(...boxes.map((box) => box.x));
    const starts = boxes.filter((box) => box.x - a <= 1);
    const set = boxes.filter((box) => box.x - a > 1);
    const step = set.length ? set[0].x - a : 0;
    const hangs =
      set.length > 0 &&
      boxes[0].x - a <= 1 &&
      step >= 0.5 * size &&
      step <= 2.5 * size &&
      set.every((box) => Math.abs(box.x - a - step) <= 1) &&
      // Bullets hang too, and are a list in one cell.
      cell.every((line) => !MARKER.test(line[0].text.trim().split(" ")[0]));
    return { size, starts, hangs };
  });
  const [first, ...others] = sets;
  if (!first || first.starts.length < 3) return null;
  if (!sets.some((set) => set.hangs)) return null;
  const near = (p: Box, q: Box) =>
    Math.abs(midY(p) - midY(q)) <= 0.5 * first.size;
  // Figures start anywhere, each on its entry's first line.
  const uneven = sets.some(
    (set, c) =>
      !set.hangs &&
      set.starts.length < row[c].length &&
      (!c ||
        !row[c].every((line) =>
          first.starts.some((box) => near(box, boxOf(line))),
        )),
  );
  if (uneven) return null;
  const level = (box: Box) =>
    others.some((set) => set.starts.some((other) => near(box, other)));
  if (!first.starts.every(level)) return null;
  // Now and then an entry has a paragraph more.
  const extra = others.some(
    (set) =>
      set.starts.filter((box) => !first.starts.some((own) => near(own, box)))
        .length >
      0.2 * first.starts.length,
  );
  if (extra) return null;
  const tops = first.starts.map((box) => midY(box) - 0.5 * first.size);
  return tops.map((top, i) =>
    row.map((cell) =>
      cell.filter((line) => {
        const y = midY(boxOf(line));
        return (i === 0 || y >= top) && !(y >= tops[i + 1]);
      }),
    ),
  );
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
  const entries = hung(row);
  if (entries) return entries;
  // One label or one figure beside lists of different lengths is one row.
  const counts = tall.map((cell) => cell.length);
  if (
    row.some((cell) => cell.length === 1) &&
    Math.min(...counts) < 0.75 * Math.max(...counts)
  )
    return [row];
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
        (NUMBER.test(said) && NUMBER.test(words)) ||
        (CODE.test(said) && CODE.test(words))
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
  return off > 0.05 * row.flat().length ? [row] : unwrapped(out);
}

/** `rows`, a line of the text each, with those that are the rest of an entry
 *  put in the row above. Such a line is set in from where its column starts
 *  and starts in lower case: an entry under a parent is set in too, and
 *  starts as an entry does. The figures are on either line, not on both. */
function unwrapped<R extends Inked>(rows: R[][][][]): R[][][][] {
  const starts = rows[0].map((_, c) =>
    Math.min(...rows.flatMap((row) => row[c].map((line) => boxOf(line).x))),
  );
  const said = (cell: R[][]) =>
    cell
      .flat()
      .map((run) => run.text)
      .join(" ")
      .trim();
  const out: R[][][][] = [];
  for (const row of rows) {
    const above = out[out.length - 1];
    const wraps = row.map((cell, c) => {
      if (!cell.length || !above?.[c].length) return false;
      const by = boxOf(cell[0]).x - starts[c];
      const size = median(cell.flat().map((run) => run.size));
      return (
        by >= 0.5 * size &&
        by <= 2.5 * size &&
        /^\p{Ll}/u.test(said(cell)) &&
        /\p{L}/u.test(said(above[c])) &&
        !LEADERS.test(said(above[c]))
      );
    });
    const only = (cells: R[][][]) =>
      cells.every((cell, c) => !cell.length || wraps[c]);
    if (above && wraps.some(Boolean) && (only(row) || only(above)))
      out[out.length - 1] = above.map((cell, c) => [...cell, ...row[c]]);
    else out.push(row);
  }
  return out;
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
function columnsOf<R extends Inked>(rows: Seg<R>[][]): Span[] {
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
  // Labels alone on their lines, beside every other column and starting where
  // each other do, are in one of their own.
  const alone = rows.flatMap((row) =>
    row.length === 1 && spans.length > 1 && !meets(row[0].box).length
      ? [row[0].box]
      : [],
  );
  const start = median(alone.map((b) => b.x));
  const own = alone.filter((b) => Math.abs(b.x - start) <= SNAP);
  if (own.length > 1 && own.length === alone.length)
    spans.push([start, Math.max(...own.map(right))]);
  spans.sort((p, q) => p[0] - q[0]);
  // A heading at the middle of two columns, and narrower than the space
  // between them, is in no column of its own.
  const [top] = rows;
  return spans.filter(([a, z], c) => {
    const [before, after] = [spans[c - 1], spans[c + 1]];
    if (c < 2 || !after || spans.length < 5) return true;
    const own = rows.flat().filter(({ box }) => midX(box) > a && midX(box) < z);
    const middle = (before[0] + after[1]) / 2;
    return !(
      own.length === 1 &&
      top.includes(own[0]) &&
      LETTERS.test(textOf(own[0])) &&
      Math.abs(midX(own[0].box) - middle) <= 0.6 * own[0].box.h
    );
  });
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
 *  the heading of. `goOn` are rows known to be the rest of the one above. A
 *  `bare` table has no heading. */
function cellsOf<R extends Inked>(
  rows: Seg<R>[][],
  columns: Span[],
  breaks: number[],
  short: Rule[] = [],
  goOn: Set<Seg<R>[]> = new Set(),
  bare = false,
): R[][][][] {
  const known = rows.map((row) => goOn.has(row));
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
  const upper = rows.filter((row) => part(row) === first);
  const figure = (seg: Seg<R>) => NUMBER.test(textOf(seg));
  // Rows with one label are a group's, and no heading's.
  const group = upper.some(
    (row, i) => i > 0 && row[0].runs[0] === upper[i - 1][0].runs[0],
  );
  // Nor are rows of figures, where the heading is in a table above.
  const counted =
    upper.length > 1 &&
    columns.length > 3 &&
    upper.every((row) => row.filter(figure).length > 0.5 * row.length);
  const ruledHead =
    !group &&
    !counted &&
    rows.some((row) => part(row) !== first) &&
    (upper.length <= 4 ||
      (upper.length <= 6 &&
        !upper.flat().some((seg) => figure(seg) && !YEAR.test(textOf(seg)))));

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
  /** The columns a stretch alone on its line is over by being set at the
   *  middle of them: all, or all but the labels'. */
  const across = (row: Seg<R>[], next: Seg<R>[] | undefined, head: boolean) => {
    const n = columns.length;
    if (row.length !== 1 || n < 4 || NUMBER.test(textOf(row[0]))) return null;
    const { box } = row[0];
    const from = [0, 1].find((c) => {
      const [a, z] = [columns[c][0], columns[n - 1][1]];
      return Math.abs(midX(box) - (a + z) / 2) <= 0.015 * (z - a);
    });
    if (from === undefined || box.x <= columns[0][1]) return null;
    const own = columns.filter(
      ([a, z]) => Math.min(z, right(box)) - Math.max(a, box.x) > 0,
    );
    // At the middle of one column too, it may be that one's alone.
    const wide = own.length !== 1 || box.w > 1.5 * (own[0][1] - own[0][0]);
    const over = columns.map((_, c) => c).slice(from);
    if (!head) return wide ? over : null;
    const at = next?.map((seg) => nearest(seg.box, columns)) ?? [];
    const each = over.slice(from ? 0 : 1).every((c) => at.includes(c));
    const under = next?.find(({ box: b }) => Math.abs(midX(b) - midX(box)) < 6);
    return each && (wide || !under || figure(under)) ? over : null;
  };
  /** The columns each stretch of a heading's line is over by being set at
   *  the middle of them, where that leaves none of the columns without a
   *  heading: null for one that is over its own only. `next` is the line
   *  under it, and `above` what the line close over it has, if there is one. */
  const amidst = (
    row: Seg<R>[],
    next: Seg<R>[] | undefined,
    above: { seg: Seg<R>; over: number[] }[],
  ): (number[] | null)[] => {
    const size = median(row.flatMap((s) => s.runs.map((r) => r.size)));
    // Each line of a heading that wraps is set at the same middle.
    const rest = row.map(
      (seg) =>
        above.find(
          (own) =>
            own.over.length > 1 &&
            Math.abs(midX(own.seg.box) - midX(seg.box)) <= 0.3 * size &&
            row.every(
              (other) =>
                other === seg ||
                !own.over.includes(nearest(other.box, columns)),
            ),
        )?.over ?? null,
    );
    if (!next || rest.some(Boolean)) return rest;
    const own = row.map((seg) => nearest(seg.box, columns));
    const under = columns.map((_, c) =>
      next.filter((seg) => nearest(seg.box, columns) === c),
    );
    const bare = columns.flatMap((_, c) =>
      c > 0 &&
      under[c].length === 1 &&
      !own.includes(c) &&
      !above.some(({ over }) => over.includes(c))
        ? [c]
        : [],
    );
    if (!bare.length) return rest;
    const spans = row.map((seg, i) => {
      let best: number[] | null = null;
      const free = (c: number) => c === own[i] || bare.includes(c);
      if (under[own[i]].length !== 1) return best;
      for (let a = own[i]; a > 0 && free(a); a--)
        for (let z = own[i]; z < columns.length && free(z); z++) {
          if (z === a) continue;
          const [first, last] = [under[a][0].box, under[z][0].box];
          const mids = [
            (first.x + right(last)) / 2,
            (midX(first) + midX(last)) / 2,
            (columns[a][0] + columns[z][1]) / 2,
          ];
          const on = mids.some(
            (x) => Math.abs(midX(seg.box) - x) <= 0.6 * size,
          );
          if (on && (!best || z - a >= best.length))
            best = Array.from({ length: z - a + 1 }, (_, k) => a + k);
        }
      return best;
    });
    // Over the rest of its own cell, it is at the middle of the columns beside
    // it as well: those are another's, if one is over them.
    spans.forEach((span, i) => {
      const own = under[nearest(row[i].box, columns)][0];
      const mine = own && Math.abs(midX(own.box) - midX(row[i].box)) < 1;
      const taken = spans.some(
        (other, k) => k !== i && other?.some((c) => span?.includes(c)),
      );
      if (span && mine && span.length % 2 && taken) spans[i] = null;
    });
    const all = spans.flatMap((span) => span ?? []);
    // At the middle of one column too, it may be the first line of that one's
    // heading, as the others in its line are of theirs.
    const wraps =
      spans.some((span) => span && span.length % 2) &&
      spans.some((span, i) => !span && own[i] > 0 && under[own[i]].length > 0);
    return !wraps &&
      new Set(all).size === all.length &&
      bare.every((c) => all.includes(c) || tall(under[c][0]))
      ? spans
      : rest;
  };
  const heads = ruledHead || bare ? 0 : headLines(rows, columns);
  const lowest = ruledHead ? upper.length - 1 : heads - 1;
  /** Whether a stretch is centered on the height of a heading of several
   *  lines: it is its column's whole heading, with none over it. */
  const tall = ({ box, runs: [{ size }] }: Seg<R>) =>
    lowest > 1 &&
    Math.abs(midY(box) - (top(rows[0]) + low(rows[lowest])) / 2) < 0.25 * size;
  rows = rows.map((row, r) => uncrowded(row, rows, columns, r === lowest));
  // The column that says what a row is: not one of ticks beside it.
  const key = Math.max(
    0,
    columns.findIndex((_, c) =>
      rows
        .slice(lowest + 1)
        .flat()
        .some(
          (seg) =>
            nearest(seg.box, columns) === c &&
            /[\p{L}\p{N}]/u.test(textOf(seg)),
        ),
    ),
  );
  const only = (row: Seg<R>[]) =>
    row.length === 1 && nearest(row[0].box, columns) === 0;
  // Labels that wrap onto the line their figures are on: every one that
  // starts in lower case is under one with nothing beside it, and no further
  // in, as one of a group would be.
  const lower = rows.flatMap((row, r) =>
    r > lowest + 1 &&
    nearest(row[0].box, columns) === 0 &&
    /^\p{Ll}/u.test(textOf(row[0]))
      ? [r]
      : [],
  );
  const wraps =
    lower.length > 0 &&
    lower.every(
      (r) =>
        only(rows[r - 1]) &&
        rows[r][0].box.x <= rows[r - 1][0].box.x + SNAP &&
        part(rows[r]) === part(rows[r - 1]),
    );
  const goesOn = wrapped(
    rows,
    columns,
    part,
    (row, next) => top(next) - low(row),
  );
  // Set level with the space between two rows, as near each other as rows
  // are, it is a cell over both of them, and is written in the first.
  const mid = (row: Seg<R>[]) => midY(row[0].box);
  const full = rows.filter((row) => row.length > 0.5 * columns.length);
  const usual = median(full.slice(1).map((row, i) => mid(row) - mid(full[i])));
  const beside = (r: number, above: R[][][], cells: R[][][]) => {
    const [over, under] = [rows[r - 1], rows[r + 1]];
    if (wraps || !under || part(under) !== part(rows[r])) return false;
    const space = mid(under) - mid(over);
    return (
      full.includes(over) &&
      full.includes(under) &&
      space <= 1.25 * usual &&
      Math.abs(mid(rows[r]) - (mid(under) + mid(over)) / 2) <= 0.15 * space &&
      cells.every((cell, c) => !cell.length || !above[c].length || !c) &&
      // The rest of a label is of a row with figures: a form has titles there.
      (!cells[0].length || !above[0].length || over.some(figure))
    );
  };
  // A line of codes, or of what looks like the line above it, is an entry.
  const entry = (row: Seg<R>[], cells: R[][][], above: R[][][]) => {
    const texts = row.map(textOf);
    const said = (lines: R[][]) =>
      (lines[lines.length - 1] ?? []).map((run) => run.text).join(" ");
    return (
      (texts.every((text) => CODE.test(text) && !text.startsWith("(")) &&
        texts.some((text) => /\p{L}/u.test(text))) ||
      cells.every((cell, c) => {
        if (!cell.length) return true;
        const [p, q] = [said(above[c]), said(cell)];
        return (
          p.length > 4 &&
          LETTERS.test(p + q) &&
          p.slice(0, 2) === q.slice(0, 2) &&
          Math.abs(p.length - q.length) <= 0.2 * p.length
        );
      })
    );
  };
  const { hanging, begun } = hangingIn(rows, columns, lowest + 1);
  const out: R[][][][] = [];
  let last: Seg<R>[] | null = null;
  let heading: { seg: Seg<R>; over: number[] }[] = [];
  for (const [r, row] of rows.entries()) {
    const head = (part(row) === first && ruledHead) || r < heads;
    const whole = across(row, rows[r + 1], head);
    const close =
      last !== null &&
      under(row) === under(last) &&
      top(row) - low(last) < 0.6 * row[0].box.h;
    // Cells centered on the heading's height put a line of one between two of
    // another, so what is under it may be further down than the next line.
    const beneath = rows.slice(r + 1).filter((_, i) => r + 1 + i <= lowest);
    const next = beneath.length > 1 ? beneath.flat() : rows[r + 1];
    const middle = head ? amidst(row, next, close ? heading : []) : [];
    const placed = row.map((seg, i) => {
      const own = head ? headed(seg) : within(seg.box, columns);
      if (own.length > 1 && head) return own;
      return whole ?? middle[i] ?? own;
    });
    const goesOver =
      close &&
      row.some(
        (_, i) => middle[i] && heading.some(({ over }) => over === middle[i]),
      );
    heading = head ? row.map((seg, i) => ({ seg, over: placed[i] })) : [];
    const cells = columns.map((): R[][] => []);
    row.forEach((seg, i) => {
      // Only a heading is written over every column it covers. A label in
      // the body that runs on over the next column is its own column's.
      const over = head || whole ? placed[i] : [nearest(seg.box, columns)];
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
      (known[r] ||
        (head
          ? under(row) === under(last) &&
            (under(rows[0]) !== under(last) ||
              short.some((r) => r.at > midY(row[0].box)) ||
              goesOver ||
              (!spans && !spanning(above)))
          : goesOn.has(row) ||
            hanging.has(row) ||
            labelGoesOn(above, cells, top(row) - low(last), loose) ||
            (wraps && lower.includes(r)) ||
            beside(r, above, cells) ||
            (cells[key].length === 0 &&
              !begun.has(row) &&
              !(filled > 1 && entry(row, cells, above)) &&
              filled <= columns.length / 2 &&
              filled < above.filter((cell) => cell.length).length &&
              top(row) - low(last) <= Math.max(1.25 * tight, 0.8 * loose))));
    if (joined) cells.forEach((cell, c) => (above[c] = [...above[c], ...cell]));
    else out.push(cells);
    last = row;
  }
  return out;
}

/** The run each piece `uncrowded` makes was cut from. */
const cutOf = new WeakMap<Inked, Inked>();

/** `row` with the words of neighboring cells apart where they are set so
 *  close that they are one run: a figure at the end of a long label, over the
 *  column of figures it is in, or, in the `lowest` line of the heading, as
 *  many words as the columns they are over, one on each. */
function uncrowded<R extends Inked>(
  row: Seg<R>[],
  rows: Seg<R>[][],
  columns: Span[],
  lowest: boolean,
): Seg<R>[] {
  return row.flatMap((seg) => {
    const run = seg.runs[seg.runs.length - 1];
    const words = run.text.split(" ");
    if (words.length < 2) return [seg];
    const unit = run.box.w / Math.max(run.text.length, 1);
    const cut = (from: number, to: number): Seg<R> => {
      const before = words.slice(0, from).join(" ").length;
      const text = words.slice(from, to).join(" ");
      const x = run.box.x + unit * (before + (from ? 1 : 0));
      const box = { ...run.box, x, w: unit * text.length };
      const piece = { ...run, text, box };
      cutOf.set(piece, cutOf.get(run) ?? run);
      return { runs: [piece], box };
    };
    const over = columns.flatMap(([a, z], c) =>
      Math.min(z, right(seg.box)) - Math.max(a, seg.box.x) > 0 ? [c] : [],
    );
    if (over.length < 2) return [seg];
    const free = (c: number) =>
      !row.some((s) => s !== seg && nearest(s.box, columns) === c);
    const used = (c: number) =>
      rows.filter((r) => r.some((s) => nearest(s.box, columns) === c)).length >=
      0.5 * rows.length;
    if (lowest) {
      const all = words.map((_, i) => cut(i, i + 1));
      const each =
        seg.runs.length === 1 &&
        words.length === over.length &&
        all.every(({ box }, i) => {
          const [a, z] = columns[over[i]];
          return (
            free(over[i]) &&
            used(over[i]) &&
            Math.abs(midX(box) - (a + z) / 2) <= Math.max(box.w, z - a) / 2
          );
        });
      return each ? all : [seg];
    }
    const c = over[over.length - 1];
    const last = cut(words.length - 1, words.length);
    const own = rows.flat().filter((s) => nearest(s.box, columns) === c);
    const crowded =
      over.length === 2 &&
      free(c) &&
      NUMBER.test(words[words.length - 1]) &&
      !NUMBER.test(run.text) &&
      own.length > 2 &&
      own.filter((s) => NUMBER.test(textOf(s))).length >= 0.6 * own.length &&
      nearest(last.box, columns) === c &&
      midX(last.box) > columns[c][0] &&
      midX(last.box) < columns[c][1];
    if (!crowded) return [seg];
    const rest = cut(0, words.length - 1);
    const label = [...seg.runs.slice(0, -1), ...rest.runs];
    return [{ runs: label, box: boxOf(label) }, last];
  });
}

/** Of the lines of `rows` from the one numbered `first` on, where they are
 *  set with a hanging indent: the `hanging` ones, the rest of the row above,
 *  whose text in each column is set in from where its entries start, and that
 *  of the label from where that row's label does; and the ones that have
 *  `begun` an entry. */
function hangingIn<R extends Inked>(
  rows: Seg<R>[][],
  columns: Span[],
  first: number,
): { hanging: Set<Seg<R>[]>; begun: Set<Seg<R>[]> } {
  const hanging = new Set<Seg<R>[]>();
  const begun = new Set<Seg<R>[]>();
  const body = rows.slice(first);
  const size = median(body.flat().flatMap((s) => s.runs.map((r) => r.size)));
  const set = (by: number) => by >= 0.5 * size && by <= 2.5 * size;
  const inColumn = (row: Seg<R>[], c: number) =>
    row.filter((seg) => nearest(seg.box, columns) === c);
  // Each column's entries, if they and what is set in are all it has.
  const starts = columns.map((_, c) => {
    const xs = body.flatMap((row) => inColumn(row, c).map((s) => s.box.x));
    if (!c || xs.length < 4) return null;
    const a = Math.min(...xs);
    const more = xs.filter((x) => x - a > 1);
    const step = median(more) - a;
    const alike = more.filter((x) => Math.abs(x - a - step) <= 1);
    return more.length > 1 &&
      set(step) &&
      alike.length >= 0.9 * more.length &&
      more.length < 0.75 * xs.length
      ? a
      : null;
  });
  // A list in a cell hangs too, and the lines around it do not start entries.
  const bulleted = body
    .flat()
    .some((seg) => MARKER.test(wordsOf(seg)[0] ?? ""));
  const setIn = (segs: Seg<R>[]) =>
    segs.every((seg) => {
      const a = starts[nearest(seg.box, columns)];
      return a !== null && set(seg.box.x - a);
    });
  let row: Seg<R>[] | null = null;
  body.forEach((line, i) => {
    const label = inColumn(line, 0)[0];
    const own = row && inColumn(row, 0)[0];
    const next = body[i + 1] && inColumn(body[i + 1], 0)[0];
    const above = body[i - 1];
    const near =
      !!above &&
      Math.min(...line.map((s) => s.box.y)) -
        Math.max(...above.map((s) => bottom(s.box))) <
        0.6 * size;
    const rest = line.filter((seg) => seg !== label);
    // Set in under a row with something in it, and no parent of what follows.
    const labels =
      !label ||
      (!!own &&
        !!row &&
        row.length > 1 &&
        set(label.box.x - own.box.x) &&
        (rest.length > 0 ||
          !next ||
          setIn(body[i + 1].filter((seg) => seg !== next)) ||
          next.box.x < label.box.x - 1));
    if (near && row && labels && setIn(rest)) hanging.add(line);
    else {
      row = line;
      const starting = ({ box }: Seg<R>) => {
        const a = starts[nearest(box, columns)];
        return a !== null && box.x - a <= 1;
      };
      if (rest.some(starting) && !bulleted) begun.add(line);
    }
  });
  // Or it wraps onto the line its figures are on, which is set in.
  body.slice(1).forEach((line, i) => {
    const above = body[i];
    const [label, own] = [inColumn(line, 0)[0], inColumn(above, 0)[0]];
    const next = body[i + 2] && inColumn(body[i + 2], 0)[0];
    if (
      label &&
      own &&
      above.length === 1 &&
      line.length > 1 &&
      set(label.box.x - own.box.x) &&
      /^\p{Ll}/u.test(textOf(label)) &&
      label.box.y - bottom(own.box) < 0.6 * size &&
      (!next || next.box.x < label.box.x - 1)
    )
      hanging.add(line);
  });
  return { hanging, begun };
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
  across: Rule[],
): R[][][][] | null {
  const n = table.rows[0].length;
  const texts = (row: R[][][]) =>
    row.map((cell) =>
      cell
        .flat()
        .map((run) => run.text)
        .join(" "),
    );
  // One row alone has a heading or is no table, whatever it holds.
  const alone = table.rows.length === 1;
  // A label with nothing beside it says no more than the row under it.
  const told = table.rows
    .map((row) => texts(row).slice(1))
    .find((row) => row.some(Boolean));
  if (!alone && !told?.some((t) => NUMBER.test(t))) return null;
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
  const heading = [spans.map((): R[][] => [])];
  // As far as one row is from the next, a heading may be from the first.
  // The last cell says where a row is: a label may be over several.
  const mids = table.rows
    .map((row) => row.filter((cell) => cell.length).at(-1))
    .flatMap((cell) => (cell ? [midY(boxOf(cell.flat()))] : []));
  const steps = mids.slice(1).map((y, i) => y - mids[i]);
  const pitch = Math.min(...steps.filter((step) => step > unit), Infinity);
  const reach = Math.max(1.8 * unit, pitch < 4 * unit ? 0.8 * pitch : 0);
  let top = table.box.y;
  let lines = 0;
  // The first group's label may be between the heading and the table.
  const [label, over] = bands;
  const labeled =
    over?.length === n &&
    n > 2 &&
    label.length === 1 &&
    wordCount(label[0]) <= 5 &&
    Math.abs(label[0].box.x - spans[0][0]) <= SNAP &&
    top - bottom(label[0].box) < reach;
  if (labeled) {
    bands.shift();
    top = label[0].box.y;
  }
  for (const band of bands) {
    if (lines === 3) break;
    const low = Math.max(...band.map((seg) => bottom(seg.box)));
    const at = band.map((seg) => nearest(seg.box, spans));
    // A heading over several others has its rule between it and them.
    const parting = across.some(
      (r) =>
        r.at > low - SNAP &&
        r.at < top + SNAP &&
        band.some(({ box }) => midX(box) > r.from && midX(box) < r.to) &&
        r.to - r.from < 0.8 * table.box.w,
    );
    const own =
      top - low < (!lines ? reach : parting ? 2 * reach : 1.5 * unit) &&
      new Set(at).size === band.length &&
      band.length >= (lines ? 1 : Math.max(2, 0.5 * n)) &&
      !CAPTION.test(textOf(band[0])) &&
      band.every(
        (seg, i) =>
          wordCount(seg) <= 5 &&
          ((lines && parting) ||
            (right(seg.box) > spans[at[i]][0] - unit &&
              seg.box.x < spans[at[i]][1] + unit &&
              (!spans[at[i] + 1] ||
                right(seg.box) < spans[at[i] + 1][0] + unit))),
      ) &&
      band.filter((seg) => NUMBER.test(textOf(seg))).length <=
        0.3 * band.length;
    if (!own) break;
    if (lines && parting) heading.unshift(spans.map((): R[][] => []));
    band.forEach((seg, i) => {
      // One over a rule of its own is over every column the rule is.
      const under = lines
        ? across.find(
            (r) =>
              r.at > midY(seg.box) &&
              r.at < top + SNAP &&
              r.from <= seg.box.x + SNAP &&
              r.to >= right(seg.box) - SNAP &&
              r.to - r.from < 0.8 * table.box.w,
          )
        : undefined;
      const over = under
        ? spans.flatMap(([a, z], c) =>
            (a + z) / 2 > under.from && (a + z) / 2 < under.to ? [c] : [],
          )
        : [];
      for (const c of over.length ? over : [at[i]])
        heading[0][c].unshift(seg.runs);
    });
    top = Math.min(...band.map((seg) => seg.box.y));
    lines += 1;
  }
  if (alone && heading.at(-1)!.some((cell) => !cell.length)) return null;
  if (!lines) return null;
  if (labeled) heading.push(spans.map((_, c) => (c ? [] : [label[0].runs])));
  return heading;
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
 *  one's alignment. Null for what has come to fewer than `least` rows, or
 *  than two columns. */
function finished<R extends Inked>(
  rows: R[][][][],
  box: Box,
  runs: R[],
  least = 2,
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
  if (!rows.length || rows[0].length < 2) return null;
  // Where the figures are from is a note under the table, though the lines
  // around it or its shading may go on past it.
  const last = rows[rows.length - 1];
  const said = [...new Set(last.map((cell) => cell[0]))].filter(Boolean);
  const text = last.flat(2).map((run) => run.text);
  if (rows.length > 2 && said.length === 1 && SOURCE.test(text[0]?.trim())) {
    rows = rows.slice(0, -1);
    const own = boxOf(last.flat(2));
    const low = Math.max(...rows.flat(3).map((run) => bottom(run.box)));
    if (own.y > low - SNAP) box = { ...box, h: low - box.y };
  }
  if (rows.length < least) return null;
  const inside = new Set(rows.flat(3));
  const around = runs.filter((r) => inside.has(r));
  if (around.length < (least === 1 ? 3 : 4)) return null;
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
const CAPTION =
  /^(?:(?:table|tab\.|tableau|tabelle|tabla)\s*[\dIVXA-Z]|图?表\s*\d)/i;

/** What a note of where a table's figures are from starts with. */
const SOURCE = /^(?:(?:data )?sources?\s*:|(?:数据|资料|图表)来源)/i;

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

/** Whether `box`, from one rule to the next, is the space between two boxes
 *  drawn one over the other, such as two charts: the first rule is the foot
 *  of one, whose sides end at it, and the second the head of the other. */
function amidBoxes(box: Box, down: Rule[]): boolean {
  const joins = (x: number, tells: (v: Rule) => boolean) =>
    down.some((v) => Math.abs(v.at - x) <= SAME_ENDS && tells(v));
  const over = (v: Rule) =>
    Math.abs(v.to - box.y) <= SNAP && v.to - v.from >= box.h;
  const under = (v: Rule) =>
    Math.abs(v.from - bottom(box)) <= SNAP && v.to - v.from >= box.h;
  return [box.x, right(box)].every((x) => joins(x, over) && joins(x, under));
}

/** `runs` without a watermark: type far over the rest's size, if there is
 *  little of it. */
function unmarked<R extends Inked>(runs: R[]): R[] {
  const unit = median(runs.map((r) => r.size));
  const sized = runs.filter((r) => r.size <= 2 * unit);
  return runs.length >= 20 && runs.length - sized.length <= 5 ? sized : runs;
}

/** Of `parts`, from `from` to `to`, the first that starts a table of its own
 *  under the same rules: it has the heading's words again, over another
 *  number of columns. -1 where there is none. */
function headedAgain<R extends Inked>(
  parts: Seg<R>[][][],
  from: number,
  to: number,
): number {
  const heading = (rows: Seg<R>[][]) =>
    rows
      .slice(0, 3)
      .map((row) => row.map(textOf))
      .filter(
        (texts) =>
          texts.length >= 3 &&
          // A heading may have a figure in it: "95% CI".
          texts.every((text) => LETTERS.test(text)),
      );
  // Word by word: set close, two columns' headings are one stretch.
  const words = (rows: Seg<R>[][]) =>
    heading(rows).map((texts) => texts.join(" ").split(" "));
  const own = words(parts[from]);
  for (let i = from + 1; i <= to; i++)
    for (const said of words(parts[i]))
      if (
        own.some(
          (first) =>
            first.length !== said.length &&
            said.every((word) => first.includes(word)),
        )
      )
        return i;
  return -1;
}

/** Whether `set` are the lines across a chart: evenly drawn, and between most
 *  of them nothing. */
function gridlines(set: Rule[], runs: Inked[]): boolean {
  const steps = set.slice(1).map((rule, i) => rule.at - set[i].at);
  const step = median(steps);
  const even = steps.filter((s) => Math.abs(s - step) <= 0.1 * step);
  // Two charts one over the other share the lines' ends, and not the space.
  if (even.length < 4 || even.length < 0.8 * steps.length) return false;
  // Lines nearer each other than the type on them is high are a pattern
  // behind it.
  const [top, low] = [set[0].at, set[set.length - 1].at];
  const over = runs.filter(
    ({ box }) =>
      midY(box) > top &&
      midY(box) < low &&
      midX(box) > set[0].from &&
      midX(box) < set[0].to,
  );
  if (over.length && step < median(over.map((run) => run.size))) return true;
  const blank = set.slice(1).filter((rule, i) =>
    runs.every(({ box }) => {
      const inside = midX(box) > rule.from && midX(box) < rule.to;
      return !inside || midY(box) < set[i].at || midY(box) > rule.at;
    }),
  );
  return blank.length > 0.5 * steps.length;
}

/** The row just past the outermost of `set`, `step` above it or below, where
 *  a rule is drawn between rows and none around them: set in `columns` as
 *  the rows inside are, with as many figures. */
function pastRules<R extends Inked>(
  set: Rule[],
  side: 1 | -1,
  rows: Seg<R>[][],
  columns: Span[],
  runs: R[],
  lay: Lay<R>,
): Seg<R>[] | null {
  const edge = side < 0 ? set[0] : set[set.length - 1];
  const step = median(set.slice(1).map((rule, i) => rule.at - set[i].at));
  const near = runs.filter(({ box }) => {
    const off = side * (midY(box) - edge.at);
    return (
      off > 0 && off < step && midX(box) > edge.from && midX(box) < edge.to
    );
  });
  const lines = near.length ? segsOf(lay(near)) : [];
  if (lines.length !== 1) return null;
  const figures = (row: Seg<R>[]) =>
    row.filter((seg) => NUMBER.test(textOf(seg))).length;
  const own = lines[0].flatMap((seg) => apart(seg, columns));
  const at = own.map((seg) => within(seg.box, columns));
  const fits =
    at.every((over) => over.length === 1) &&
    new Set(at.flat()).size === own.length;
  const usual = median(rows.map(figures));
  return fits &&
    usual > 0 &&
    own.length >= 0.5 * columns.length &&
    figures(own) >= 0.8 * usual
    ? own
    : null;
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
  // Two tables side by side may have rules at one height, no further apart
  // than a heading's pieces: other rules end where each of the two does.
  const ends = (from: number, to: number) =>
    rules.some(
      (r) =>
        Math.abs(r.from - from) <= SNAP &&
        Math.abs(r.to - to) <= SNAP &&
        to - from >= 2 * MIN_RULE,
    );
  for (const r of [...rules]) {
    const own = across.filter(
      (p) =>
        Math.abs(p.at - r.at) <= SNAP / 2 && p.from >= r.from && p.to <= r.to,
    );
    const cut = own.find(
      (p) =>
        ends(r.from, p.to) &&
        own.some((q) => q.from > p.to && ends(q.from, r.to)),
    );
    if (!cut) continue;
    const next = Math.min(
      ...own.filter((q) => q.from > cut.to).map((q) => q.from),
    );
    rules.push({ ...r, from: next });
    r.to = cut.to;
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
    if (gridlines(set, runs)) continue;
    const [a, z] = [set[0].from - SNAP, set[0].to + SNAP];
    const parts = set.slice(1).map((rule, i) => {
      const inside = runs.filter(
        ({ box }) =>
          midX(box) > a &&
          midX(box) < z &&
          midY(box) > set[i].at &&
          midY(box) < rule.at,
      );
      return inside.length ? segsOf(lay(unmarked(inside))) : [];
    });
    if (set.length === 2 && airy(parts[0], set[0].at, set[1].at)) continue;
    found.push(...entries(parts, set, across));
    const { grouped, goOn } = centered(parts);
    const tabular = parts.map((rows, at) => {
      if (grouped.has(at)) return true;
      const several = rows.filter((row) => row.length > 1);
      if (several.length === 0 || several.length < 0.5 * rows.length)
        return false;
      if (rows.length === 1 && CAPTION.test(textOf(rows[0][0]))) return false;
      // Rules under a page's head and over its foot have the page between
      // them: its paragraphs, and its tables with their captions.
      // A cell may hold paragraphs too, beside what they are about, and a
      // table its notes, under its last row.
      const lowest = several[several.length - 1][0].box.y;
      const ends = rows.flat().map((seg) => right(seg.box));
      const wide = [...paragraphs(rows)].filter(
        ({ box }) => box.w > 0.6 * (z - a) && box.y < lowest,
      );
      const alone = wide.filter(({ box }) => ends.every((x) => x >= box.x));
      const page =
        rows.some((row, k) => k > 0 && CAPTION.test(textOf(row[0]))) ||
        (wide.length > 0 && alone.length >= 0.5 * wide.length);
      if (page) return false;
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
    // Where a heading's cells are each centered on its height, its lines are
    // on many baselines, few stretches to each. It is over every column.
    parts.forEach((rows, i) => {
      if (tabular[i] || !tabular[i + 1] || rows.length < 3 || rows.length > 6)
        return;
      const columns = columnsOf(parts[i + 1]);
      const segs = rows.flat();
      const over = segs.map((seg) => within(seg.box, columns));
      const headed = columns.every((_, c) => over.some((o) => o.includes(c)));
      const short = segs.every(
        (seg) => wordCount(seg) <= 4 && !CAPTION.test(textOf(seg)),
      );
      if (columns.length > 3 && headed && short) tabular[i] = true;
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
      const again = headedAgain(parts, i, end);
      if (again > i) end = again - 1;
      while (end > i && !parts[end].length) end -= 1;
      const rows = parts.slice(i, end + 1).flat();
      // A caption set under the first rule is above the table all the same.
      const captioned =
        rows[0].length === 1 && CAPTION.test(textOf(rows[0][0]))
          ? rows.findIndex((row) => row.length > 1)
          : 0;
      rows.splice(0, captioned);
      const columns = columnsOf(rows);
      const breaks = set.slice(i + 1, end + 1).map((r) => r.at);
      const single = parts.slice(i, end + 1).every((part) => part.length === 1);
      if (single && end > i && !captioned) {
        // Another table's rules may go on, further off than a row is.
        const own = set.slice(i, end + 2);
        const step = median(own.slice(1).map((r, k) => r.at - own[k].at));
        const ends = (rule: Rule, next: Rule | undefined) =>
          !next || Math.abs(next.at - rule.at) > 2 * step;
        const past = (side: 1 | -1) =>
          pastRules(own, side, rows, columns, runs, lay);
        const over = ends(set[i], set[i - 1]) ? past(-1) : null;
        const under = ends(set[end + 1], set[end + 2]) ? past(1) : null;
        if (over) breaks.unshift(set[i].at);
        if (over) rows.unshift(over);
        if (under) breaks.push(set[end + 1].at);
        if (under) rows.push(under);
      }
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
      const between = end === i && amidBoxes(box, down);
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
        columns.length > 1 && rows.length > 1 && !slight && !boxed && !between
          ? finished(
              cellsOf(rows, columns, breaks, short, goOn),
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

/** The runs of `seg` to go on from `above` in one line, with the space that
 *  a line's end stands for. */
function spaced<R extends Inked>(above: Seg<R>, seg: Seg<R>): R[] {
  const [first, ...others] = seg.runs;
  const last = textOf(above).slice(-1);
  // Not `test`, which goes on from its last match: the pattern is global.
  if (`${last}${first.text.slice(0, 1)}`.search(UNSPACED) >= 0) return seg.runs;
  const run = { ...first, text: ` ${first.text}` };
  cutOf.set(run, cutOf.get(first) ?? first);
  return [run, ...others];
}

/** Write the label set beside the middle of each group of rows in each of
 *  them, in each of `parts` where that is how they are set: the space
 *  between groups is wider than in one, each has one label, and some label is
 *  not on its group's first line. A part with one label is one group. Returns
 *  the parts that are, and the rows that are the rest of the one above: a
 *  group whose lines wrap is one row. */
function centered<R extends Inked>(
  parts: Seg<R>[][][],
): { grouped: Set<number>; goOn: Set<Seg<R>[]> } {
  const grouped = new Set<number>();
  const goOn = new Set<Seg<R>[]>();
  parts.forEach((rows, i) => {
    const [first, second] = columnsOf(rows);
    if (!second || rows.length < 3) return;
    // Labels that are on lines of their own are in no line's columns.
    const beside = rows.flat().some(({ box }) => right(box) < first[0]);
    const [from, to] = beside ? [first[0], first[0]] : [first[1], second[0]];
    if (mathematical(rows.flat().map(textOf))) return;
    // The widest label may be on a line of its own, which shows no column.
    const own = ({ box }: Seg<R>) => box.x < from && right(box) < to;
    const beyond = rows
      .map((row) => row.filter((seg) => !own(seg)))
      .filter((row) => row.length);
    if (!beyond.length) return;
    const set = columnsOf(beyond);
    const body = beyond.map((row) => row.flatMap((seg) => apart(seg, set)));
    // What is under the last row is no label, but the next section's title.
    const end = Math.max(...body[body.length - 1].map((s) => bottom(s.box)));
    const labels = rows.flat().filter((seg) => own(seg) && seg.box.y < end);
    if (!labels.length || body.length < Math.max(3, 2 * labels.length)) return;
    if (labels.length > 1 && rows.length < 5) return;
    // Beside a heading's label are lines of cells that wrap, and not rows:
    // they do not all start in the next column.
    const next = beside ? first : second;
    const starts = ([{ box }]: Seg<R>[]) =>
      box.x < next[1] && right(box) > next[0];
    if (labels.length === 1 && !body.every(starts)) return;
    const top = (row: Seg<R>[]) => Math.min(...row.map((s) => s.box.y));
    const low = (row: Seg<R>[]) => Math.max(...row.map((s) => bottom(s.box)));
    const steps = body.slice(1).map((row, k) => top(row) - top(body[k]));
    const pitch = median(steps);
    // The widest spaces are the ones between groups, one less than there are.
    const wide = [...steps].sort((a, b) => b - a)[labels.length - 2];
    let groups: Seg<R>[][][] = [[body[0]]];
    const centers = (some: Seg<R>[][][]) =>
      some.length === labels.length &&
      some.every((group, k) => {
        const mid = (top(group[0]) + low(group[group.length - 1])) / 2;
        return Math.abs(midY(labels[k].box) - mid) <= 0.35 * pitch;
      });
    body.slice(1).forEach((row, k) => {
      if (labels.length > 1 && steps[k] >= wide) groups.push([row]);
      else groups[groups.length - 1].push(row);
    });
    const even = labels.length > 1 && (wide < 1.15 * pitch || !centers(groups));
    if (even) {
      // Lines as far apart in a group as between two: each group starts where
      // the last one stopped, and goes on until the label is at its middle.
      groups = [];
      // By the column with the most lines: the others' may be between them.
      const columns = columnsOf(body);
      const lines = columns
        .map(([a, z]) =>
          body.flatMap((row) => {
            const own = row.filter(({ box }) => midX(box) > a && midX(box) < z);
            return own.length ? [own] : [];
          }),
        )
        .sort((p, q) => q.length - p.length)[0];
      if (!lines) return;
      const gaps = lines.slice(1).map((row, k) => top(row) - top(lines[k]));
      if (gaps.some((gap) => gap > 1.5 * median(gaps))) return;
      // Level with the first line, labels are more likely on their group's
      // first than at its middle.
      if (midY(labels[0].box) < bottom(lines[0][0].box)) return;
      let from = 0;
      let cut = -Infinity;
      for (const label of labels) {
        if (from >= lines.length) return;
        const off = (end: number) =>
          Math.abs((top(lines[from]) + low(lines[end])) / 2 - midY(label.box));
        let end = from;
        while (end + 1 < lines.length && off(end + 1) < off(end)) end += 1;
        if (off(end) > 0.35 * median(gaps)) return;
        const next = lines[end + 1];
        const below = next ? (low(lines[end]) + top(next)) / 2 : Infinity;
        const own = body.filter(
          (row) => midY(row[0].box) > cut && midY(row[0].box) < below,
        );
        groups.push(own);
        cut = below;
        from = end + 1;
      }
      if (from < lines.length) return;
    } else if (!centers(groups)) return;
    if (groups.every((group) => group.length < 2)) return;
    // Lines of prose that are full wrap, and the group is one row.
    const a = columnsOf(body).slice(-1)[0][0];
    const ends = body
      .flat()
      .filter(({ box }) => midX(box) > a)
      .map(({ box }) => right(box));
    const z = Math.max(...ends);
    const wraps = groups.filter((group) => {
      const lines = group.flatMap((row) =>
        right(row[row.length - 1].box) > a + CELL_MARGIN ? [row.slice(-1)] : [],
      );
      const { free, total } = breaksIn(
        lines,
        [a - CELL_MARGIN / 2, z + CELL_MARGIN],
        [z - a],
      );
      // Lines that start alike are entries, and not one that wraps.
      const said = lines.map(([seg]) => textOf(seg).slice(0, 4));
      const alike = said.slice(1).filter((text, i) => text === said[i]);
      return (
        lines.some(([seg]) => wordy(seg)) &&
        total > 0 &&
        !free &&
        alike.length < 0.5 * total
      );
    });
    const whole = even && wraps.length > 0.5 * groups.length;
    // A cell beside the label may be over the group's rows too, and wrap.
    const besides = groups.map((group) => {
      const own = group
        .flat()
        .filter(({ box }) => midX(box) > next[0] && midX(box) < next[1]);
      const mid = (top(group[0]) + low(group[group.length - 1])) / 2;
      return own.length > 0 &&
        own.length < group.length &&
        Math.abs((top(own) + low(own)) / 2 - mid) <= 0.35 * pitch
        ? own
        : null;
    });
    const over = !whole && besides.every((own) => own !== null);
    if (even && !whole && !over && !body.every(starts)) return;
    grouped.add(i);
    // A line of that cell alone is none of the group's.
    const lines = (group: Seg<R>[][], k: number) =>
      over
        ? group.filter((row) => row.some((seg) => !besides[k]!.includes(seg)))
        : group;
    parts[i] = groups.flatMap((group, k) =>
      lines(group, k).map((row, r) => {
        const { x, w } = labels[k].box;
        const box = { x, y: row[0].box.y, w, h: row[0].box.h };
        if (whole && r > 0) {
          goOn.add(row);
          return row;
        }
        const own = over ? besides[k]! : [];
        if (!own.length) return [{ runs: labels[k].runs, box }, ...row];
        const cell = boxOf(own.flatMap((seg) => seg.runs));
        return [
          { runs: labels[k].runs, box },
          {
            runs: own.flatMap((seg, i) =>
              i ? spaced(own[i - 1], seg) : seg.runs,
            ),
            box: { ...cell, y: box.y, h: box.h },
          },
          ...row.filter((seg) => !own.includes(seg)),
        ];
      }),
    );
  });
  return { grouped, goOn };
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

// ---- rules drawn a cell at a time ---------------------------------------------

/** Where one piece of a rule ends and the next starts, at most this far
 *  apart, is the edge of a cell: the gap under a heading's rules is wider. */
const JOINT = 2;

/** What is drawn at one height, as pieces end to end: `xs` is where they
 *  meet, and the ends. */
interface Chain {
  at: number;
  xs: number[];
  /** Whether it is only edges of shading, and no line. */
  edge: boolean;
}

/** A table by its rules alone: where its columns meet, and each rule. */
interface Jointed {
  edges: number[];
  chains: Chain[];
}

const amid = (xs: number[], x: number) =>
  xs.some((other) => Math.abs(other - x) <= SNAP);

/** The rules of `across`, each height's pieces end to end. */
function chainsOf(across: Rule[]): Chain[] {
  const out: Chain[] = [];
  for (const level of levels(across)) {
    const at = median(level.map((r) => r.at));
    let open: number[] = [];
    // A cell's shading may have its text's inside it: only the cell's counts,
    // but not a line drawn over several cells.
    const within = (p: Rule, q: Rule) =>
      p !== q &&
      p.from >= q.from - SNAP / 2 &&
      p.to <= q.to + SNAP / 2 &&
      p.to - p.from < q.to - q.from;
    const nested = level.filter((p) =>
      level.some(
        (q) =>
          within(p, q) &&
          !level.some(
            (o) => within(o, q) && (o.from >= p.to - 1 || o.to <= p.from + 1),
          ),
      ),
    );
    // The shortest first: a line drawn over its own pieces hides the joints.
    const outer = level.filter((p) => !nested.includes(p));
    for (const { from, to, edge } of outer.sort(
      (p, q) => p.from - q.from || p.to - q.to,
    )) {
      if (to - from < 2 * SNAP) continue;
      const end = open.length ? open[open.length - 1] : -Infinity;
      if (Math.abs(from - end) <= JOINT) {
        open.push(to);
        out[out.length - 1].edge &&= edge;
      } else if (from > end) out.push({ at, xs: (open = [from, to]), edge });
    }
  }
  return out;
}

/** The tables whose rules are drawn a cell at a time, as Word draws them:
 *  where the pieces meet is where the columns do, though no line is drawn
 *  down between them. */
function jointed(across: Rule[]): Jointed[] {
  const chains = chainsOf(across);
  const out: Jointed[] = [];
  for (const chain of chains) {
    if (chain.xs.length < 3) continue;
    const { xs } = chain;
    const own = out.find(({ edges }) => {
      const same = xs.filter((x) => amid(edges, x)).length;
      const inside = (p: number[], q: number[]) =>
        p[0] >= q[0] - SNAP && p[p.length - 1] <= q[q.length - 1] + SNAP;
      return same >= 2 && (inside(xs, edges) || inside(edges, xs));
    });
    if (own) own.edges = positions([...own.edges, ...xs]);
    else out.push({ edges: positions(xs), chains: [] });
  }
  for (const table of out) {
    const { edges } = table;
    // The shading behind some cells' text ends between lines of a cell.
    const whole = ({ xs }: Chain) =>
      xs[0] <= edges[1] + SNAP &&
      xs[xs.length - 1] >= edges[edges.length - 2] - SNAP;
    table.chains = chains.filter(
      (chain) =>
        chain.xs.every((x) => amid(edges, x)) && (!chain.edge || whole(chain)),
    );
    // The last rows may end at a frame around several tables.
    const [left, far] = [edges[0], edges[edges.length - 1]];
    const low = Math.max(...table.chains.map(({ at }) => at));
    const frame = across.find(
      (r) =>
        !r.edge &&
        r.at > low + SNAP &&
        r.from < left + SNAP &&
        r.to > far - SNAP &&
        r.to - r.from > far - left + 2 * SNAP,
    );
    if (table.chains.length && frame)
      table.chains.push({ at: frame.at, xs: [left, far], edge: false });
  }
  return out.filter(({ edges, chains }) => {
    if (chains.length < 2) return false;
    if (chains.some(({ xs, edge }) => !edge && xs.length > 2)) return true;
    // Shading alone, with lines that run on past it, is behind some of a
    // table's columns only.
    const [left, far] = [edges[0], edges[edges.length - 1]];
    return !across.some(
      (r) =>
        !r.edge &&
        r.at > chains[0].at - SNAP &&
        r.at < chains[chains.length - 1].at + SNAP &&
        r.from < left + SNAP &&
        r.to > far - SNAP &&
        (r.from < left - CELL_MARGIN || r.to > far + CELL_MARGIN),
    );
  });
}

/** Whether `rows` are a few labels somewhere between two lines of a chart, at
 *  `from` and `to`: they fill under a quarter of what is between, and more
 *  than a row or two is blank. Rows down to the foot of a page fill more. */
function airy<R extends Inked>(
  rows: Seg<R>[][],
  from: number,
  to: number,
): boolean {
  const said = rows.flat().flatMap((seg) => seg.runs);
  if (!said.length) return false;
  const { h } = boxOf(said);
  const blank = to - from - h;
  return blank > 3 * h && blank > 2 * FAR * median(said.map((r) => r.size));
}

/** The tables of `runs` whose rules `jointed` finds. */
function pieced<R extends Inked>(
  across: Rule[],
  runs: R[],
  lay: Lay<R>,
  cutFrom: Map<R, R>,
): Found<R>[] {
  const found: Found<R>[] = [];
  for (const { edges, chains } of jointed(across)) {
    const [left, far] = [edges[0], edges[edges.length - 1]];
    const inner = edges.slice(1, -1);
    if (far - left < MIN_RULE) continue;
    const parts = chains.slice(1).map((chain, i) => {
      const inside = runs.filter(
        ({ box }) =>
          midX(box) > left &&
          midX(box) < far &&
          midY(box) > chains[i].at &&
          midY(box) < chain.at,
      );
      return inside.length ? segsOf(lay(inside)) : [];
    });
    const { grouped, goOn } = centered(parts);
    // A cell over several columns has no joint in the rules around it.
    const over = (seg: Seg<R>, i: number) =>
      inner.some(
        (x) =>
          crossing(seg, x) &&
          amid(chains[i].xs, x) &&
          amid(chains[i + 1].xs, x),
      );
    const unit = median(parts.flat(2).map((seg) => seg.box.h));
    const size = median(
      parts.flat(3).flatMap((seg) => seg.runs.map((r) => r.size)),
    );
    const height = (i: number) => chains[i + 1].at - chains[i].at;
    const joints = (i: number) => chains[i].xs.length > 2;
    const headed = (rows: Seg<R>[][]) =>
      rows[0]?.length > 1 ? rows[0].map(textOf).join("|") : null;
    // A lone line before a heading that was there already: the next table's
    // title.
    const again = (i: number) => {
      const next = headed(parts.slice(i + 1).find((rows) => rows.length) ?? []);
      return (
        parts[i].length === 1 &&
        parts[i][0].length === 1 &&
        next !== null &&
        parts.slice(0, i).some((rows) => headed(rows) === next)
      );
    };
    // What is between two tables is not set in their columns: the next one's
    // title, or a page.
    const foreign = parts.map((rows, i) => {
      if (!rows.length) return height(i) > 2 * unit;
      const segs = rows.flat();
      const lone = rows.filter((row) => row.length < 2);
      const words = segs.reduce((sum, seg) => sum + wordCount(seg), 0);
      const gap = rows.some(
        (row, k) =>
          k > 0 &&
          row[0].box.y - Math.max(...rows[k - 1].map((s) => bottom(s.box))) >
            FAR * size,
      );
      // A title over a drawing, whose lines are no text.
      const drawing =
        segs.length === 1 &&
        Math.max(
          chains[i + 1].at - bottom(segs[0].box),
          segs[0].box.y - chains[i].at,
        ) >
          FAR * size;
      const prosy = rows.filter((row) =>
        row.some((seg) => inner.filter((x) => crossing(seg, x)).length > 1),
      );
      return (
        gap ||
        drawing ||
        again(i) ||
        (rows.length > 2 && prosy.length > 0.5 * rows.length) ||
        rows.some((row) => CAPTION.test(textOf(row[0]))) ||
        (rows.length === 1 &&
          segs.length === 1 &&
          /[:\uff1a]$/.test(textOf(segs[0]))) ||
        (lone.length === rows.length && words > ARTICLE) ||
        ((!joints(i) || !joints(i + 1)) &&
          rows.length > 2 &&
          lone.length > 0.5 * rows.length &&
          new Set(lone.map(([{ box }]) => stretch(edges, midX(box)))).size <
            2) ||
        segs.some((seg) => seg.runs.some((r) => r.size > 1.5 * size)) ||
        rows.filter((row) => row.some((seg) => over(seg, i))).length > 2
      );
    });
    for (let i = 0; i < parts.length;) {
      if (foreign[i] || !parts[i].length) {
        i += 1;
        continue;
      }
      let end = i;
      while (end + 1 < parts.length && !foreign[end + 1]) end += 1;
      // A lone line under the last rows is a note, or the next table's title.
      const after = (rows: Seg<R>[][]) =>
        inner.length > 1 && rows.length === 1 && rows[0].length === 1;
      const stop = end;
      while (end > i && (!parts[end].length || after(parts[end]))) end -= 1;
      const own = chains.slice(i, end + 2);
      const rows = parts.slice(i, end + 1);
      const known = [...grouped].some((at) => at >= i && at <= end);
      const table = joinedAt(
        own,
        rows,
        runs,
        lay,
        cutFrom,
        known ? goOn : null,
      );
      const chart = own.length === 2 && airy(rows[0], own[0].at, own[1].at);
      if (table && !chart) found.push(table);
      i = stop + 1;
    }
  }
  return found;
}

/** Whether a word of `seg` is on both sides of `x`: by more than a cell's text
 *  runs over its edge. */
const crossing = <R extends Inked>(seg: Seg<R>, x: number) =>
  seg.runs.some(
    (r) => r.box.x < x - CELL_MARGIN && right(r.box) > x + CELL_MARGIN,
  );

/** Of the lines of `rows`, what is between two rules, how many break off
 *  though the next one's first word would have fit: those are rows of their
 *  own, and the others wrap. `widest` is each column's longest line. */
function breaksIn<R extends Inked>(
  rows: Seg<R>[][],
  edges: number[],
  widest: number[],
): { free: number; total: number } {
  let free = 0;
  let total = 0;
  edges.slice(1).forEach((z, c) => {
    const own = rows.flatMap((row) => {
      const runs = row
        .filter(({ box }) => midX(box) > edges[c] && midX(box) < z)
        .flatMap((seg) => seg.runs);
      return runs.length ? [{ runs, box: boxOf(runs) }] : [];
    });
    const room = z - edges[c] - 1.25 * CELL_MARGIN;
    own.slice(1).forEach((seg, i) => {
      const [above, below] = [textOf(own[i]), textOf(seg)];
      const first = below.search(UNSPACED) === 0 ? 1 : below.search(/ |$/);
      const word = (seg.box.w * first) / below.length;
      const need = own[i].box.w + word + 3;
      // One more word fits beside the longest line: nothing wraps here.
      const loose = widest[c] + word + 3 < 0.85 * room;
      total += 1;
      if (
        (NUMBER.test(above) && NUMBER.test(below)) ||
        need < Math.min(room, widest[c]) ||
        need < 0.75 * room ||
        loose
      )
        free += 1;
    });
  });
  return { free, total };
}

/** `parts`, what is between each two of `chains`, as a table in the columns
 *  their pieces are drawn in. `goOn` are the rows that are the rest of the one
 *  above, where the labels beside them say so. */
function joinedAt<R extends Inked>(
  chains: Chain[],
  parts: Seg<R>[][][],
  runs: R[],
  lay: Lay<R>,
  cutFrom: Map<R, R>,
  goOn: Set<Seg<R>[]> | null,
): Found<R> | null {
  const edges = positions(chains.flatMap(({ xs }) => xs));
  const n = edges.length - 1;
  const [left, far] = [edges[0], edges[n]];
  const rows = parts.flat();
  const cut = parts.flatMap((part, i) =>
    part
      .flat()
      .filter((seg) =>
        edges
          .slice(1, -1)
          .some(
            (x) =>
              crossing(seg, x) &&
              amid(chains[i].xs, x) &&
              amid(chains[i + 1].xs, x),
          ),
      ),
  );
  if (n < 2 || rows.length < 2 || cut.length > 0.2 * rows.flat().length)
    return null;
  // Columns set closer than the rules' pieces are: a heading's rule is over
  // several of them.
  const cells = rows.flatMap((row) => row.map(({ box }) => midX(box)));
  const full = rows.flatMap((row) => [
    ...new Set(row.map(({ box }) => stretch(edges, midX(box)))),
  ]);
  if (cells.length > 1.25 * full.length) return null;
  // With few rules between the rows, their lines are level in several
  // columns, or they are a page's: slides side by side on a sheet.
  const beside = rows.filter((row) => row.length > 1);
  const loose = rows.length >= 8 * parts.filter((part) => part.length).length;
  if (loose && beside.length < 0.3 * rows.length) return null;
  // A line in a column that the rules around it leave out is a label over the
  // rows beside it, unless there are none: then it is a row's title.
  const titled = parts.some((part, i) => {
    const [{ xs: over }, { xs: under }] = [chains[i], chains[i + 1]];
    const out = ({ box }: Seg<R>) =>
      [over, under].some(
        (xs) => midX(box) < xs[0] || midX(box) > xs[xs.length - 1],
      );
    return part.length > 0 && part.flat().every(out);
  });
  const lined = parts.filter((part) => part.length > 1);
  const widest = edges.slice(1).map((z, c) =>
    Math.max(
      0,
      ...rows
        .flat()
        .filter(({ box }) => midX(box) > edges[c] && midX(box) < z)
        .map(({ box }) => box.w),
    ),
  );
  const several = (part: Seg<R>[][]) => {
    const { free, total } = breaksIn(part, edges, widest);
    return total > 1 && free > 0.5 * total;
  };
  const apart = lined.filter(several);
  // Nor is each line of sentences set side by side a row.
  const lengths = rows.flat().map(wordCount);
  if (loose && apart.length && median(lengths) > 8) return null;
  if (!goOn && !titled && apart.length <= 0.25 * lined.length) {
    const web: Rules = { across: [], down: [] };
    for (const { at, xs } of chains)
      web.across.push({ at, from: xs[0], to: xs[xs.length - 1], edge: false });
    parts.forEach((part, i) => {
      for (const at of edges)
        if (!part.flat().some((seg) => crossing(seg, at)))
          web.down.push({
            at,
            from: chains[i].at,
            to: chains[i + 1].at,
            edge: false,
          });
    });
    return grid(web, runs, lay, cutFrom);
  }

  const columns = edges.slice(1).map((z, c): Span => {
    const a = edges[c];
    const own = rows
      .flat()
      .filter(({ box }) => box.x > a - SNAP && right(box) < z + SNAP);
    return own.length
      ? [
          Math.min(...own.map((s) => s.box.x)),
          Math.max(...own.map((s) => right(s.box))),
        ]
      : [a, z];
  });
  // A part whose lines all wrap is one row, and so is a heading over figures.
  const figures = (part: Seg<R>[][]) =>
    part.flat().filter((seg) => NUMBER.test(textOf(seg))).length;
  const whole = new Set(
    parts.flatMap((part, i) => {
      const { free, total } = breaksIn(part, edges, widest);
      const heading =
        i === 0 &&
        part.length <= 6 &&
        figures(part) === 0 &&
        figures(rows) >= 0.3 * rows.flat().length;
      return heading || (total > 0 && free <= 0.5 * total) ? part.slice(1) : [];
    }),
  );
  // A heading's shading may end at each of its lines: one that wraps past the
  // end of it goes on.
  const goesOn = new Set<number>();
  for (let i = 1; i < parts.length && chains[i].edge; i++) {
    const { free, total } = breaksIn(
      [...parts[i - 1].slice(-1), ...parts[i]],
      edges,
      widest,
    );
    if (figures(parts.slice(0, i + 1).flat()) || !total || free) break;
    parts[i].forEach((row) => whole.add(row));
    goesOn.add(chains[i].at);
  }
  const breaks = chains
    .slice(1, -1)
    .map(({ at }) => at)
    .filter((at) => !goesOn.has(at));
  let top = chains[0].at;
  // With no rule over it, the heading is above the first: as near it as the
  // rows are to each other, and something over every column.
  const line = median(rows.flat().map((seg) => seg.box.h));
  const above = runs.filter(
    ({ box }) =>
      midX(box) > left &&
      midX(box) < far &&
      bottom(box) < top + SNAP &&
      top - bottom(box) < 1.5 * line,
  );
  const lines = above.length ? segsOf(lay(above)) : [];
  const said = columns.filter(([a, z], c) =>
    rows.flat().some(({ box }) => midX(box) >= a && midX(box) <= z && c < n),
  );
  if (
    parts[0].length > 1 &&
    lines.length === 1 &&
    lines[0].length >= Math.max(2, said.length - 1) &&
    lines[0].every((seg) => wordCount(seg) <= 5) &&
    new Set(lines[0].map(({ box }) => stretch(edges, midX(box)))).size ===
      lines[0].length
  ) {
    breaks.unshift(top);
    top = Math.min(...lines[0].map((seg) => seg.box.y));
    rows.unshift(lines[0]);
  }
  // Rows go on past the last rule where it is a total's.
  let low = chains[chains.length - 1].at;
  const mids = rows.map((row) => midY(row[0].box));
  const pitch = median(mids.slice(1).map((y, i) => y - mids[i]));
  const usual = median(rows.map((row) => figures([row])));
  const under = runs.filter(
    ({ box }) => midX(box) > left && midX(box) < far && midY(box) > low,
  );
  let last = mids[mids.length - 1];
  for (const row of under.length && usual > 1 ? segsOf(lay(under)) : []) {
    const mid = midY(row[0].box);
    if (
      mid - last > 1.6 * pitch ||
      figures([row]) < 0.8 * usual ||
      row.some((seg) => edges.some((x) => crossing(seg, x)))
    )
      break;
    if (!breaks.includes(low)) breaks.push(low);
    rows.push(row);
    last = mid;
  }
  if (last > low)
    low = Math.max(...rows[rows.length - 1].map((s) => bottom(s.box)));
  return finished(
    cellsOf(rows, columns, breaks, [], goOn ?? whole),
    { x: left, y: top, w: far - left, h: low - top },
    rows.flat().flatMap((s) => s.runs),
  );
}

// ---- with no lines -----------------------------------------------------------

const NUMBER = /^[^\p{L}]{0,3}\d[\d.,:/%±\s–-]*\S{0,3}$/u;
const LETTERS = /\p{L}{2}/u;
/** A year, which is a column's heading: "2023E", "22A", "(23E)". */
const YEAR = /^[(（]?(?:(?:19|20)\d\d[A-Z]?|\d\d[AEF])[)）]?$/;
/** A word with a figure in it, such as a part's number: it is said whole. */
const CODE = /^\S*\d\S*$/;
/** A formula's next term, which starts at its sign. */
const TERM = /^[=+×÷]\s*\p{L}/u;
/** A word that is only the dots leading from a label to its figure. */
const DOTS = /^\.{4,}$/;
const LEADERS = /\.{4,}|(?:\. ){3,}/;
const OUTLINE = /^\d+(?:\.\d+)*\.?$/;
const MARKER = /^(?:[(]?(?:\d{1,3}|[a-z]|[ivx]{1,4})[.)]|[•▪■●○◦\-–*])$/i;

/** The boxes drawn on the page that stand alone: two lines down it, as long
 *  as each other, one across between them at both ends, and no line that goes
 *  on from a corner, as a table's do from cell to cell. With `open`, one end
 *  is enough: a panel down the side of a page may have no foot. */
function framesOf({ across, down }: Rules, open = false): Box[] {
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
          [l.from, l.to].filter((y) => covered(across, y, l.at, r.at) > 0.9)
            .length >= (open ? 1 : 2) &&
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
  const found = among(
    bands.map((band) => band.filter((seg) => !read.has(seg))),
    0,
    [...read].map((seg) => seg.box),
  );
  // A few loosely set lines of a paragraph, which goes on right above them
  // and right below, are no table.
  return found.filter(({ box, rows }) => {
    const words = rows.flat(3);
    const held = new Set(words);
    const own = bands
      .map((band) => band.filter((seg) => seg.runs.some((r) => held.has(r))))
      .filter((band) => band.length);
    const others = bands
      .flat()
      .filter((seg) => !seg.runs.some((r) => held.has(r)));
    if (flowing(own, others) || adrift(own)) return false;
    // Nor are a few lines with hardly a figure in them: captions side by side,
    // such as the names under a chart's bars, each wrapped in its own width.
    const cells = own.flat();
    const figures = cells.filter((seg) => /\d/.test(textOf(seg)));
    if (own.length <= 4 && figures.length < 0.25 * cells.length) return false;
    if (rows.length > 4 || words.some((run) => /\d/.test(run.text)))
      return true;
    const pitch = box.h / rows.length;
    const goesOn = (gap: (other: Box) => number) =>
      bands
        .flat()
        .some(
          (seg) =>
            gap(seg.box) > -SNAP &&
            gap(seg.box) < 0.75 * pitch &&
            wordCount(seg) >= 5 &&
            Math.min(right(box), right(seg.box)) - Math.max(box.x, seg.box.x) >
              0.8 * box.w,
        );
    return !(
      goesOn((other) => box.y - bottom(other)) &&
      goesOn((other) => other.y - bottom(box))
    );
  });
}

/** Whether the columns of `rows` are a page's, whose lines happen to be level:
 *  two or more of them go on above the rows, or below, among `others`, on the
 *  same edge, in the same type and at the same pitch. A table's end together. */
function flowing<R extends Inked>(rows: Seg<R>[][], others: Seg<R>[]): boolean {
  const columns = columnsOf(rows);
  const sizeOf = (seg: Seg<R>) => median(seg.runs.map((run) => run.size));
  const ends = columns.map((_, c) => {
    const own = rows
      .flat()
      .filter((seg) => {
        const at = within(seg.box, columns);
        return at.length === 1 && at[0] === c;
      })
      .sort((p, q) => p.box.y - q.box.y);
    if (own.length < 2) return { above: false, below: false };
    const pitch = Math.min(
      ...own
        .slice(1)
        .map((seg, i) => seg.box.y - own[i].box.y)
        .filter((step) => step > 1),
    );
    // The space between two lines varies a little as they are justified.
    const next = (from: Seg<R>, to: Seg<R>, step: number) =>
      step > 0 &&
      step <= 1.15 * pitch &&
      Math.abs(to.box.x - from.box.x) <= 2 &&
      Math.abs(sizeOf(to) - sizeOf(from)) <= 0.1 * sizeOf(from);
    const [first, last] = [own[0], own[own.length - 1]];
    return {
      above: others.some((seg) => next(first, seg, first.box.y - seg.box.y)),
      below: others.some((seg) => next(last, seg, seg.box.y - last.box.y)),
    };
  });
  return (
    ends.filter((end) => end.above).length > 1 ||
    ends.filter((end) => end.below).length > 1
  );
}

/** Whether most neighbors in `rows` are not on one line, nor as far off it as
 *  the others of their two columns: labels on a map, or columns each at a
 *  pitch of its own. A table's cells may be set higher than their labels, but
 *  all by as much. */
function adrift<R extends Inked>(rows: Seg<R>[][]): boolean {
  const pairs = rows.flatMap((row) =>
    row.slice(1).map((seg, i) => {
      const beside = row[i];
      const size = Math.max(
        ...[...beside.runs, ...seg.runs].map((r) => r.size),
      );
      return { beside, seg, size, off: bottom(seg.box) - bottom(beside.box) };
    }),
  );
  const over = (p: Box, q: Box) => p.x < right(q) && right(p) > q.x;
  const steady = pairs.filter(({ beside, seg, size, off }) => {
    if (Math.abs(off) <= 0.15 * size) return true;
    const same = pairs.filter(
      (p) => over(p.beside.box, beside.box) && over(p.seg.box, seg.box),
    );
    const alike = same.filter((p) => Math.abs(p.off - off) <= 0.1 * size);
    return alike.length >= Math.max(3, 0.5 * same.length);
  });
  return steady.length < 0.5 * pairs.length;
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
  const sizeOf = (band: Seg<R>[]) =>
    median(band.flatMap((s) => s.runs.map((r) => r.size)));
  for (const [i, band] of bands.entries()) {
    const prev = open[open.length - 1];
    // A lone line in larger type than the ones around it is a title, and what
    // is above has ended.
    const over = (other: Seg<R>[] | undefined) =>
      !!other && sizeOf(band) > 1.15 * sizeOf(other);
    const clear =
      !!prev &&
      band[0].box.y - Math.max(...prev.map((s) => bottom(s.box))) >
        0.5 * sizeOf(band);
    if (band.length === 1 && clear && over(prev) && over(bands[i + 1])) {
      close();
      continue;
    }
    // So have labels and their values, at a note under them.
    if (
      band.length === 1 &&
      wordCount(band[0]) >= 5 &&
      open.length >= 5 &&
      columnsOf(open).length === 2 &&
      valued(open, columnsOf(open))
    ) {
      close();
      continue;
    }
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

/** Whether two columns are labels and what each comes to: the labels start on
 *  one edge and the values, most of them with a figure in them, end on
 *  another, wherever they start. */
function valued<R extends Inked>(rows: Seg<R>[][], columns: Span[]): boolean {
  const twos = rows.filter((row) => row.length === 2);
  if (twos.length < 5 || twos.length < 0.8 * rows.length) return false;
  const [labels, values] = [0, 1].map((c) => twos.map((row) => row[c]));
  const starts = values.map(({ box }) => Math.round(box.x));
  return (
    labels.filter(({ box }) => Math.abs(box.x - columns[0][0]) <= 2).length >=
      0.9 * labels.length &&
    values.filter(({ box }) => Math.abs(right(box) - columns[1][1]) <= 2)
      .length >=
      0.9 * values.length &&
    new Set(starts).size > 0.5 * values.length &&
    values.filter((seg) => /\d/.test(textOf(seg))).length >=
      0.6 * values.length &&
    [...labels, ...values].every((seg) => wordCount(seg) <= 8)
  );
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
 *  at a time. A dash is a table's, for a cell with nothing to say, and so is
 *  a decimal, however few its digits. */
function mathematical(texts: string[]): boolean {
  const bare = texts.filter(
    (t) =>
      !/[\p{L}\p{N}]{2}|^[\p{N}\p{Pd}−…]$|^\d+\s*:\s*[\d.]+$|^[\p{Pd}−+±]?\d[.,]\d\s?%?$/u.test(
        t,
      ),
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
  const worth = n === 2 && valued(rows, columns);
  if (!short && !worth && !(n === 2 && paired(rows, columns))) return null;
  if (n === 2) {
    const numbers = own[1].filter((s) => NUMBER.test(textOf(s)));
    const figures = rows.length >= 4 && numbers.length >= 0.6 * own[1].length;
    if (!figures && !worth && !paired(rows, columns)) return null;
  }
  const words = segs.reduce((sum, s) => sum + wordCount(s), 0);
  if (words > 3.5 * segs.length) return null;
  if (edged(own) < ALIGNED) return null;
  // A few rows could line up by chance, unless they leave little blank.
  const full = (rows.length < 5 ? 0.8 : SPARSE) * rows.length * n;
  if (n > 3 * rows.length || segs.length < full) return null;
  return finished(
    cellsOf(rows, columns, [], [], new Set(), worth),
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
        // Or the shading of the whole cell, which goes on past the line's.
        (!v.edge || (v.from < r.at - SNAP && v.to > r.at + SNAP)) &&
        v.from <= r.at &&
        v.to >= r.at &&
        gap(v) > 0.6 * SNAP &&
        gap(v) < CELL_MARGIN,
    );
  return r.edge && beside((v) => r.from - v.at) && beside((v) => v.at - r.to);
}

/** Whether `v`, one of `all` the lines one way, is the side of shading that
 *  stops short of a cell's border, by the cell's margin: beside it is a line,
 *  or the longer side of the shading of the whole cell. No column is as
 *  narrow, and few rows are. */
function inset(v: Rule, all: Rule[]): boolean {
  const long = ({ from, to }: Rule) => to - from;
  return (
    v.edge &&
    all.some((side) => {
      const gap = Math.abs(side.at - v.at);
      return (
        gap > SNAP &&
        gap < CELL_MARGIN &&
        side.from <= v.from + SNAP &&
        side.to >= v.to - SNAP &&
        (!side.edge || long(side) > long(v) + 0.5)
      );
    })
  );
}

/** `web` without the edges of its shading, where the lines drawn in it are a
 *  grid as wide and as high by themselves, with every column: what is shaded
 *  there is a line of a cell, or the space under one. */
function lined(web: Rules): Rules {
  const own = (lines: Rule[]) => lines.filter((line) => !line.edge);
  const at = (lines: Rule[]) => positions(lines.map((line) => line.at));
  const [all, drawn] = [at(web.across), at(own(web.across))];
  const whole =
    drawn.length > 2 &&
    drawn[0] <= all[0] + SNAP &&
    drawn[drawn.length - 1] >= all[all.length - 1] - SNAP;
  const sides = at(own(web.down)).length;
  return whole && sides > 2 && sides === at(web.down).length
    ? { across: own(web.across), down: own(web.down) }
    : web;
}

/** What the shading of every other row leaves undrawn: the lines around the
 *  rows between, which are as white as the page. Bands of shaded cells in the
 *  same columns are one table where what is between each two of them is set
 *  in those columns too, or is a label over some of them. */
function striped<R extends Inked>(
  { across, down }: Rules,
  runs: R[],
  lay: Lay<R>,
): Rules {
  const added: Rules = { across: [], down: [] };
  const bands = webs({ across, down })
    .filter(
      (web) => web.down.every((v) => v.edge) && !shades(web, across, runs),
    )
    .map((web) => ({
      xs: positions(web.down.map((v) => v.at)),
      ys: positions(web.across.map((h) => h.at)),
    }))
    .filter(({ xs, ys }) => xs.length > 1 && ys.length > 1)
    .sort((p, q) => p.ys[0] - q.ys[0]);
  for (const set of alike(bands)) {
    // A box around a title or a note shows no columns: it is between two
    // bands that do, or it is not the table's.
    while (set.length && set[0].xs.length < 3) set.shift();
    while (set.length && set[set.length - 1].xs.length < 3) set.pop();
    if (set.length < 2) continue;
    const xs = set
      .map((band) => band.xs)
      .reduce((a, b) => (b.length > a.length ? b : a));
    const n = xs.length - 1;
    const row = Math.min(
      ...set.flatMap(({ ys }) => ys.slice(1).map((y, i) => y - ys[i])),
    );
    const linesIn = (from: number, to: number) => {
      const own = runs.filter(
        ({ box }) =>
          midX(box) > xs[0] &&
          midX(box) < xs[n] &&
          midY(box) > from &&
          midY(box) < to,
      );
      return own.length
        ? segsOf(lay(own)).sort((p, q) => midY(p[0].box) - midY(q[0].box))
        : [];
    };
    // A line with something in every column is in them all, though a word of
    // it, a heading's, be wider than its column.
    const placed = (line: Seg<R>[]) =>
      line.every((seg, c) => stretch(xs, midX(seg.box)) === c) &&
      line.length === n;
    const crosses = (line: Seg<R>[], x: number) =>
      !placed(line) &&
      line.some((seg) =>
        seg.runs.some((r) => r.box.x < x - SNAP && right(r.box) > x + SNAP),
      );
    const fits = (line: Seg<R>[]) =>
      line.length > 1 && !xs.some((x) => crosses(line, x));
    // Between each two bands, the rows there: none where they nearly touch.
    const gaps = set.slice(1).map((band, i) => {
      const top = set[i].ys[set[i].ys.length - 1];
      const low = band.ys[0];
      return { top, low, lines: linesIn(top, low) };
    });
    const lines = gaps.flatMap((gap) => gap.lines);
    const rows = lines.filter((line) => line.length > 1);
    const together = gaps.every(({ top, low, lines }) =>
      lines.length ? low - top >= 0.6 * row : low - top < 0.6 * row,
    );
    if (
      !together ||
      (lines.length ? rows.length < 0.5 * lines.length : set.length < 3) ||
      rows.filter(fits).length < 0.7 * rows.length
    ) {
      // Labels alone, one between each two bands, are a table's as well.
      const labels = together && gaps.every((gap) => gap.lines.length === 1);
      if (!labels) continue;
    }
    /** Draw the lines around the rows that `lines` are, from `top` to `low`. */
    const draw = (lines: Seg<R>[][], top: number, low: number) => {
      let from = top;
      let open = lines.slice(0, 1);
      const close = (to: number) => {
        for (const x of xs)
          if (!open.some((line) => crosses(line, x)))
            added.down.push({ at: x, from, to, edge: true });
        from = to;
      };
      lines.slice(1).forEach((line, i) => {
        const above = lines[i];
        // Closer than one row is to the next, it is the same row's.
        if (midY(line[0].box) - midY(above[0].box) < 0.9 * row) {
          open.push(line);
          return;
        }
        const at = (midY(line[0].box) + midY(above[0].box)) / 2;
        close(at);
        open = [line];
        // Under a label with none beside it, a row is of the label's group.
        const labeled = line.length < 2 || line[0].box.x < xs[1] - SNAP;
        const start = labeled ? xs[0] : xs[1];
        added.across.push({ at, from: start, to: xs[n], edge: true });
      });
      close(low);
    };
    for (const { top, low, lines } of gaps) draw(lines, top, low);
    // The rows before the first band, and after the last, have none either.
    for (const side of [-1, 1] as const) {
      const { ys } = side < 0 ? set[0] : set[set.length - 1];
      const edge = side < 0 ? ys[0] : ys[ys.length - 1];
      const ahead =
        side < 0
          ? linesIn(edge - 4 * row, edge).reverse()
          : linesIn(edge, edge + 4 * row);
      const past: Seg<R>[][] = [];
      let at = edge;
      let kept = 0;
      for (const line of ahead) {
        const mid = midY(line[0].box);
        const step = Math.abs(mid - at);
        if (step > (past.length ? 1.25 : 0.75) * row || step < 0.3 * row) break;
        past.push(line);
        at = mid;
        // A label is a table's if a row of it is on the other side.
        if (fits(line) && line.length >= 0.5 * n) kept = past.length;
        else if (line.length > 1) break;
      }
      if (!kept) continue;
      past.length = kept;
      if (side < 0) past.reverse();
      const outer = past[side < 0 ? 0 : kept - 1];
      const end = midY(outer[0].box) + (side * row) / 2;
      added.across.push({ at: end, from: xs[0], to: xs[n], edge: true });
      draw(past, Math.min(end, edge), Math.max(end, edge));
    }
  }
  return added;
}

/** `bands` by table, top to bottom: ones as wide as each other, whose sides
 *  between are all among those of the one with the most, and none further
 *  from the last than rows are. */
function alike<B extends { xs: number[]; ys: number[] }>(bands: B[]): B[][] {
  const near = (a: number, b: number) => Math.abs(a - b) <= SNAP;
  const within = (p: B, q: B) =>
    p.xs.every((x) => q.xs.some((other) => near(x, other)));
  const sets: B[][] = [];
  for (const band of bands) {
    const set = sets.find((own) => {
      const last = own[own.length - 1];
      const height = Math.min(
        ...[last, band].map(({ ys }) => ys[ys.length - 1] - ys[0]),
      );
      return (
        near(last.xs[0], band.xs[0]) &&
        near(last.xs[last.xs.length - 1], band.xs[band.xs.length - 1]) &&
        band.ys[0] >= last.ys[last.ys.length - 1] - SNAP &&
        band.ys[0] - last.ys[last.ys.length - 1] < 8 * height &&
        own.every((other) => within(other, band) || within(band, other))
      );
    });
    if (set) set.push(band);
    else sets.push([band]);
  }
  return sets;
}

/** Whether `web` is only the shading of some cells of a table set between
 *  two of `rules`, which run past it above and below: some of `runs` are in
 *  its rows and beside it, or in rows of their own under it. That is no
 *  heading's if it is the `stripes` of a table. */
function shades(
  web: Rules,
  rules: Rule[],
  runs: Inked[],
  stripes = false,
): boolean {
  if (web.down.some((v) => !v.edge)) return false;
  const top = Math.min(...web.down.map((v) => v.from));
  const low = Math.max(...web.down.map((v) => v.to));
  const from = Math.min(...web.down.map((v) => v.at));
  const to = Math.max(...web.down.map((v) => v.at));
  const over = rules.filter(
    (r) =>
      !r.edge &&
      r.from <= from + SAME_ENDS &&
      r.to >= to - SAME_ENDS &&
      r.to - r.from > MIN_RULE,
  );
  const ends = (p: Rule, q: Rule) =>
    Math.abs(p.from - q.from) <= SAME_ENDS &&
    Math.abs(p.to - q.to) <= SAME_ENDS;
  // Under a heading's shading, the next rules up and down are the table's
  // own, if there are rows over the lower one and no other shading.
  const head = over.filter((p) => p.at <= top + SNAP).pop();
  const last = over.find((q) => q.at > low + SNAP);
  if (!stripes && head && last && ends(head, last)) {
    const rows = runs.some(
      ({ box }) =>
        midX(box) > from - SAME_ENDS &&
        midX(box) < to + SAME_ENDS &&
        midY(box) > low &&
        midY(box) < last.at,
    );
    const more = rules.some(
      (r) =>
        r.edge &&
        r.from < to &&
        r.to > from &&
        ((r.at > head.at + SNAP && r.at < top - SNAP) ||
          (r.at > low + SNAP && r.at < last.at - SNAP)),
    );
    if (rows && !more) return true;
  }
  return over.some(
    (p) =>
      p.at <= top + SNAP &&
      over.some(
        (q) =>
          q.at >= low - SNAP && ends(p, q) && q.at - p.at > 2 * (low - top),
      ) &&
      runs.some(
        ({ box }) =>
          midY(box) > top &&
          midY(box) < low &&
          ((midX(box) < from && midX(box) > p.from) ||
            (midX(box) > to && midX(box) < p.to)),
      ),
  );
}

// ---- listings ---------------------------------------------------------------

/** Characters are as wide as each other when their widths differ by less: in
 *  type that is not fixed in width, words differ by a tenth and more. */
const SAME_WIDTH = 0.01;

/** The runs of the page's code listings: line numbers that count up down one
 *  edge, and beside them words in type of a fixed width. They line up, in a
 *  box with lines around it, as a table's cells do. A ranking counts up too,
 *  and so its words are what tell: figures are of one width in any type, and
 *  so are Han characters, and neither is looked at. */
function listings<R extends Inked>(runs: R[]): Set<R> {
  const out = new Set<R>();
  const advance = ({ box, text }: R) => box.w / text.length;
  const numbered = runs.filter((run) => /^\d{1,4}$/.test(run.text));
  // Every listing on the page has its numbers on one edge, and a short one
  // has too few words to tell by.
  const edges: R[][] = [];
  for (const run of numbered.sort((p, q) => p.box.y - q.box.y)) {
    const edge = edges.find(
      ([{ box, size }]) =>
        Math.abs(size - run.size) < 0.1 * size &&
        Math.abs(right(box) - right(run.box)) <= 0.1 * size,
    );
    if (edge) edge.push(run);
    else edges.push([run]);
  }
  for (const numbers of edges) {
    const { size } = numbers[0];
    const slack = 0.2 * size;
    const beside = numbers.map(({ box }) =>
      runs
        .filter(
          (run) =>
            run.box.x > right(box) &&
            midY(run.box) > box.y - slack &&
            midY(run.box) < bottom(box) + slack,
        )
        .sort((p, q) => p.box.x - q.box.x),
    );
    const lines = beside.filter((line) => line.length);
    // A table set in such type has figures in its columns, well apart.
    const figures = lines.filter(
      ([run, next]) =>
        NUMBER.test(run.text) &&
        !(next && next.box.x - right(run.box) < 1.5 * size),
    );
    if (figures.length >= 0.5 * lines.length) continue;
    // What is further off may be the page's next column.
    const words = lines.flatMap((line) => {
      const end = line.findIndex(
        (run, k) => k > 0 && run.box.x - right(line[k - 1].box) > 4 * size,
      );
      return (end < 0 ? line : line.slice(0, end)).filter((run) =>
        /[a-z]{2}/i.test(run.text),
      );
    });
    const width = median(words.map(advance));
    const fixed = (run: R) =>
      Math.abs(advance(run) - width) <= SAME_WIDTH * width;
    const same = words.filter(fixed);
    // Dates and codes of one form are as wide as each other in any type.
    if (new Set(same.map((run) => run.text.length)).size < 2) continue;
    if (same.length < 0.8 * words.length) continue;
    const far = Math.max(
      ...lines
        .flat()
        .filter(fixed)
        .map(({ box }) => right(box)),
    );
    let open: R[] = [];
    const close = () => {
      // One that is not a first line's is a figure in a table.
      if (open.length < 2 && open[0].text !== "1") return;
      const top = open[0].box.y - slack;
      const low = bottom(open[open.length - 1].box) + slack;
      for (const run of runs)
        if (
          midX(run.box) > open[0].box.x &&
          midX(run.box) <= far &&
          midY(run.box) > top &&
          midY(run.box) < low
        )
          out.add(run);
      for (const run of open) out.add(run);
    };
    for (const run of numbers) {
      const last = open[open.length - 1];
      const next =
        last &&
        Number(run.text) === Number(last.text) + 1 &&
        run.box.y - last.box.y < 4 * size;
      if (last && !next) {
        close();
        open = [];
      }
      open.push(run);
    }
    close();
  }
  return out;
}

// ---- side by side -------------------------------------------------------------

/** What a cell says. */
const said = <R extends Inked>(cell: R[][]) =>
  cell
    .flat()
    .map((run) => run.text)
    .join(" ")
    .trim();

/** Of a table's first rows, how many may be above its heading: a title. */
const TITLES = 3;

/** `table` as the tables it is, where a report sets several side by side
 *  between the same rules: the figures' headings, a year each, start over
 *  past a second column of labels, and the two are titled apart. The same
 *  title over both is one table's, wrapped to fit the page. Those set one
 *  under another in either half are parted too, where the headings are said
 *  again. `left` is what is over them all, and in none. */
function abreast<R extends Inked>(
  table: Found<R>,
): { tables: Found<R>[]; left: R[] } {
  const whole = { tables: [table], left: [] };
  const { rows } = table;
  const n = rows[0].length;
  const words = rows.map((row) => row.map(said));
  const labels = (c: number, from: number) => {
    const own = words.slice(from).flatMap((row) => (row[c] ? [row[c]] : []));
    const figures = own.filter((text) => NUMBER.test(text));
    return own.length >= 3 && figures.length <= 0.3 * own.length;
  };
  for (let r = 0; r <= Math.min(TITLES, rows.length - 4); r++)
    for (let cut = 3; cut <= n - 3; cut++) {
      const over = words[r].slice(1, cut);
      const again = words[r].slice(cut + 1);
      const same = again.filter((text, c) => text && text === over[c]);
      if (
        over.some((text) => !text) ||
        new Set(over).size < over.length ||
        same.length < 2 ||
        same.length < again.filter(Boolean).length ||
        words.slice(0, r + 1).every((row) => row[0] === row[cut]) ||
        !labels(0, r + 1) ||
        !labels(cut, r + 1)
      )
        continue;
      const halves = [
        [0, cut],
        [cut, n],
      ];
      // A title over both is neither one's.
      const both = (row: R[][][]) =>
        row
          .slice(0, cut)
          .some((cell) => cell.length && row.indexOf(cell, cut) > 0);
      const first = rows.slice(0, r).filter(both).length;
      const tables = halves.flatMap(([a, z]) => {
        const heading = words[r].slice(a + 1, z);
        const starts = [first];
        for (let i = r + 3; i < rows.length - 1; i++) {
          const row = words[i].slice(a, z);
          if (row.slice(1).some((text, c) => text !== heading[c])) continue;
          // The title is beside the headings, or on the row above them.
          const above = words[i - 1].slice(a, z);
          const titled = !row[0] && above[0] && !above.slice(1).some(Boolean);
          starts.push(titled ? i - 1 : i);
        }
        return starts.flatMap((from, i) => {
          const own = rows
            .slice(from, starts[i + 1])
            .map((row) => row.slice(a, z))
            .filter((row) => row.some((cell) => cell.length));
          const runs = own.flat(3);
          return runs.length
            ? [{ rows: own, box: boxOf(runs), align: table.align.slice(a, z) }]
            : [];
        });
      });
      const held = new Set(tables.flatMap((own) => own.rows.flat(3)));
      const left = [...new Set(rows.flat(3))].filter((run) => !held.has(run));
      return { tables, left };
    }
  return whole;
}

// ---- a page -----------------------------------------------------------------

/** How many labels must be off their figures' line alike before it is taken
 *  for how the table is set, and not for two lines that happen to be near. */
const OFFSET = 3;

/** `lay`, with labels set a little off the line of their figures put back on
 *  it, as where the two are in different type and centered in the row apart. */
function level<R extends Inked>(lay: Lay<R>): Lay<R> {
  const figures = (line: R[][]) =>
    line.length > 1 &&
    line.filter((part) => /^[^\p{L}]+$/u.test(part.map((r) => r.text).join("")))
      .length >=
      0.75 * line.length;
  return (runs) => {
    const lines = lay(runs);
    const boxes = lines.map((line) => boxOf(line.flat()));
    const pairs = lines.slice(1).flatMap((line, i) => {
      const [p, q] = [boxes[i], boxes[i + 1]];
      const over = Math.min(bottom(p), bottom(q)) - Math.max(p.y, q.y);
      // Tables set side by side have a label each on the line.
      const labels = (some: R[][], beside: R[][]) => {
        const spans = beside.map(boxOf);
        return (
          figures(beside) &&
          2 * some.length <= beside.length &&
          some
            .map(boxOf)
            .every(
              (own) =>
                spans.some((span) => span.x > right(own)) &&
                spans.every(
                  (span) => span.x > right(own) || right(span) < own.x,
                ),
            )
        );
      };
      return over > 0.33 * Math.min(p.h, q.h) &&
        (labels(lines[i], line) || labels(line, lines[i]))
        ? [{ i, by: midY(q) - midY(p) }]
        : [];
    });
    const by = median(pairs.map((pair) => pair.by));
    const alike = new Set(
      pairs.filter((pair) => Math.abs(pair.by - by) < 1).map(({ i }) => i),
    );
    if (alike.size < OFFSET) return lines;
    const out: R[][][] = [];
    for (let i = 0; i < lines.length; i++) {
      if (!alike.has(i)) out.push(lines[i]);
      else {
        const both = [...lines[i], ...lines[i + 1]];
        out.push(both.sort((a, b) => a[0].box.x - b[0].box.x));
        i += 1;
      }
    }
    return out;
  };
}

/** Two tables that meet within this, in points, and end level with each other
 *  at both sides, are drawn as one. */
const FLUSH = 1;

/** Whether a table's first row is set as a heading: bold, over rows that are
 *  not. */
function headed<R extends Inked>({ rows }: Found<R>): boolean {
  const bold = (row: R[][][]) =>
    row.flat(2).length > 0 && row.flat(2).every((run) => run.bold);
  return bold(rows[0]) && !rows.slice(1).every(bold);
}

/** Make one of each two of `tables` where the lower goes on from the upper:
 *  in the same columns, with no heading of its own, and between them nothing
 *  or one line, the title of what follows; its rows are of figures, or the
 *  two are drawn as one. Returns `rest` without the titles
 *  it takes. */
function continued<R extends Inked>(
  tables: Found<R>[],
  rest: R[],
  lay: Lay<R>,
): R[] {
  const said = (cell: R[][]) =>
    cell
      .flat()
      .map((run) => run.text)
      .join(" ")
      .trim();
  const figures = (row: R[][][]) =>
    row.filter((cell) => NUMBER.test(said(cell))).length;
  const spans = ({ rows }: Found<R>) =>
    rows[0].map((_, c): Span | null => {
      const own = rows.flatMap((row) =>
        row[c].length &&
        row[c][0] !== row[c - 1]?.[0] &&
        row[c][0] !== row[c + 1]?.[0]
          ? row[c].flat()
          : [],
      );
      return own.length ? [boxOf(own).x, right(boxOf(own))] : null;
    });
  for (let i = 0; i < tables.length; i++)
    for (let j = 0; j < tables.length; j++) {
      const [upper, lower] = [tables[i], tables[j]];
      const n = lower.rows[0].length;
      if (i === j || upper.rows[0].length !== n || n < 3) continue;
      const pitch = lower.box.h / lower.rows.length;
      const gap = lower.box.y - bottom(upper.box);
      if (gap < -SNAP || gap > 2.5 * pitch) continue;
      const usual = median(lower.rows.map(figures));
      // Years are figures too, and a heading.
      const first = lower.rows[0].map(said);
      const heads =
        first.slice(1).every((text) => /^(?:19|20)\d\d\D{0,2}$/.test(text)) ||
        upper.rows.some((row) => row.map(said).join("|") === first.join("|"));
      // Drawn as one: its shading or its lines change there, and no more.
      const flush = [
        gap,
        lower.box.x - upper.box.x,
        right(lower.box) - right(upper.box),
      ].every((off) => Math.abs(off) <= FLUSH);
      const tabular = usual >= 0.5 * n && figures(lower.rows[0]) >= 0.8 * usual;
      if (heads || !(tabular || (flush && !headed(lower)))) continue;
      const [p, q] = [spans(upper), spans(lower)];
      const same = p.every((own, c) => {
        const other = q[c];
        return (
          !own ||
          !other ||
          (Math.min(own[1], other[1]) > Math.max(own[0], other[0]) &&
            q.every((s, k) => k === c || !s || s[0] > own[1] || s[1] < own[0]))
        );
      });
      if (!same) continue;
      const between = rest.filter(
        ({ box }) =>
          midY(box) > bottom(upper.box) - SNAP &&
          midY(box) < lower.box.y + SNAP &&
          right(box) > lower.box.x &&
          box.x < right(lower.box),
      );
      const lines = between.length ? segsOf(lay(between)) : [];
      const title = lines[0]?.[0];
      if (lines.length > 1 || (lines[0]?.length ?? 0) > 1) continue;
      if (!title && gap > 0.5 * pitch) continue;
      if (title && (CAPTION.test(textOf(title)) || wordCount(title) > 8))
        continue;
      if (title) {
        const cell = [title.runs];
        upper.rows.push(lower.rows[0].map(() => cell));
        rest = rest.filter((run) => !title.runs.includes(run));
      }
      upper.rows.push(...lower.rows);
      upper.box = union(upper.box, lower.box);
      upper.align = lower.align;
      tables.splice(j, 1);
      // What it goes on in may be anywhere in the list.
      i = -1;
      break;
    }
  return rest;
}

/** Every table on a page, and the runs that are in none. */
export function findTables<R extends Inked>(
  runs: R[],
  drawn: Rules,
  set: Lay<R>,
): { tables: Found<R>[]; rest: R[] } {
  const lay = level(set);
  const tables: Found<R>[] = [];
  // Type turned up the margin is no table's.
  const turned = runs.filter(
    ({ text, box }) => text.length > 3 && box.h > 2 * box.w,
  );
  const listed = listings(runs);
  // Numbered steps with lines drawn down between their columns are a table's.
  const around = listed.size ? boxOf([...listed]) : null;
  const parting = around
    ? merged(drawn.down.filter((v) => !v.edge)).filter(
        (v) =>
          v.at > around.x &&
          v.at < right(around) &&
          v.from < midY(around) &&
          v.to - v.from > BORDERED * around.h,
      )
    : [];
  const code = parting.length > 1 ? new Set<R>() : listed;
  const aside = new Set([...turned, ...code]);
  let rest = aside.size ? runs.filter((run) => !aside.has(run)) : runs;
  /** A piece of a run cut between two cells, and the run. */
  const cutFrom = new Map<R, R>();
  /** Whether `table` is in type too small to read beside the page's: in a
   *  picture of another page, or on a drawing's axes. */
  const pictured = ({ box, rows }: Found<R>) => {
    const beside = runs.filter(
      (run) =>
        midX(run.box) < box.x ||
        midX(run.box) > right(box) ||
        midY(run.box) < box.y ||
        midY(run.box) > bottom(box),
    );
    return (
      beside.reduce((sum, { text }) => sum + text.length, 0) > PAGEFUL &&
      typeOf(rows.flat(3)) <= PICTURED * typeOf(beside)
    );
  };
  const take = (found: Found<R>[]) => {
    for (const table of found) {
      if (pictured(table)) continue;
      const held = new Set(table.rows.flat(3));
      const whole = (run: R) =>
        cutFrom.get(run) ?? (cutOf.get(run) as R | undefined) ?? run;
      const inside = new Set([...held].map(whole));
      const left = new Set(rest);
      // Single letters in some of the cells name the points of a drawing.
      const cells = table.rows.flat().map((cell) => cell.flat());
      if (
        cells.some((cell) => !cell.length) &&
        cells.every(
          (cell) =>
            !cell.length ||
            (cell.length === 1 && /^\p{L}$/u.test(cell[0].text.trim())),
        )
      )
        continue;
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
  const sides = merged(drawn.down);
  const down = sides.filter((v) => !inset(v, sides));
  const across = merged(drawn.across).filter((r) => !shading(r, sides));
  const rules = { across: across.filter((r) => !inset(r, across)), down };
  // As they are drawn: made one with a longer line, a frame's side is lost.
  const own = (r: Rule) => !r.edge;
  // Or with sides in a piece for each line of text, as a panel's are.
  const long = {
    across: drawn.across,
    down: merged(drawn.down.filter(own)).filter(
      (v) =>
        drawn.down.filter(
          (r) => own(r) && Math.abs(r.at - v.at) <= SNAP && r.to > v.from,
        ).length > FRAMED,
    ),
  };
  const frames = [...framesOf(drawn), ...framesOf(long, true)];
  // The edge of a shape at the page's own bounds no cell.
  const bleeds = (r: Rule, end: number) => r.edge && end <= 1;
  rules.across = rules.across.filter((r) => !bleeds(r, r.at));
  rules.down = rules.down.filter((r) => !bleeds(r, r.from));
  const lines = {
    across: merged(drawn.across.filter(own)),
    down: merged(drawn.down.filter(own)),
  };
  const between = striped(rules, rest, lay);
  rules.across = merged([...rules.across, ...between.across]);
  rules.down = merged([...rules.down, ...between.down]);
  /** Take the heading set above `table`, if there is one. */
  const head = (table: Found<R>) => {
    const heading = headingOf(table, rest, lay, lines.across);
    if (!heading) return;
    const held = new Set(heading.flat(3));
    rest = rest.filter((run) => !held.has(run));
    table.rows.unshift(...heading);
    table.box = union(table.box, boxOf([...held]));
  };
  /** The tables found that are drawn inside `table`'s own lines. */
  const drawnIn = (table: Found<R>) =>
    tables.filter(
      ({ box }) =>
        box.x > table.box.x + SNAP &&
        right(box) < right(table.box) - SNAP &&
        box.y > table.box.y + SNAP &&
        bottom(box) < bottom(table.box) - SNAP,
    );
  const grids = (some: Rules[]) => {
    for (const web of some) {
      const table = grid(web, rest, lay, cutFrom);
      // A frame with a table drawn in it is not one, unless it has more in it.
      const around =
        table &&
        drawnIn(table).some(
          ({ rows }) => rows.flat().length >= table.rows.flat().length,
        );
      if (around) {
        cutFrom.clear();
        continue;
      }
      // One row is a table with a heading above it, if lines are drawn around
      // it: shading may be the first of a table's stripes.
      if (table?.rows.length === 1) {
        const shade = web.down.every((v) => v.edge);
        if (shade || !headingOf(table, rest, lay, lines.across)) {
          cutFrom.clear();
          continue;
        }
        take([table]);
        head(table);
      } else take(table ? [table] : []);
    }
  };
  // What is drawn inside another's lines first.
  const extent = ({ across: h, down: v }: Rules) =>
    (Math.max(...h.map((r) => r.to)) - Math.min(...h.map((r) => r.from))) *
    (Math.max(...v.map((r) => r.to)) - Math.min(...v.map((r) => r.from)));
  const all = webs(rules)
    .map(lined)
    .sort((p, q) => extent(p) - extent(q));
  const stripes = (web: Rules) =>
    between.down.some((added) =>
      web.down.some(
        (v) => v.at === added.at && v.from <= added.from && v.to >= added.to,
      ),
    );
  const shaded = all.filter((web) =>
    shades(web, rules.across, rest, stripes(web)),
  );
  grids(all.filter((web) => !shaded.includes(web)));
  // Rules around one are a page's, such as a sheet of slides: it is not drawn
  // over the columns between them.
  take(
    pieced(drawn.across, rest, lay, cutFrom).filter(
      (table) => !drawnIn(table).length,
    ),
  );
  for (const set of framed(rest, lay, frames)) take(ruled(lines, set, lay));
  grids(shaded);
  for (const set of framed(rest, lay, frames)) take(unruled(set, lay));
  for (const table of tables) head(table);
  rest = continued(tables, rest, lay);
  const parts = tables.map(abreast);
  return {
    tables: parts.flatMap((part) => part.tables),
    rest: [...rest, ...parts.flatMap((part) => part.left), ...aside],
  };
}
