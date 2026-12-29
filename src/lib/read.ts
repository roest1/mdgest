/** Reading a page with pdf.js: every line of text with its box and style,
 *  every picture with its drawn bounds and its pixels.
 *
 * Runs on the page's thread, where pdf.js already has the document open,
 * and hands what it reads to `structure.ts` for blocks and to the engine
 * to keep. pdf.js does the parsing in its own worker; what happens here is
 * geometry, joining, and drawing decoded images into a canvas for a PNG.
 *
 * Boxes come out in the analysis frame: points, origin top-left, y down,
 * rotation applied -- see analysis.ts. */

import {
  AnnotationMode,
  ImageKind,
  OPS,
  Util,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from "pdfjs-dist";
import {
  overlapX,
  overlapY,
  union,
  type Box,
  type Destination,
  type Line,
  type Picture,
  type Span,
} from "./analysis";
import { resolve } from "./pdf";
import type { Figure } from "./protocol";
import { closed, FULL_SPACE, isLoose, respaced, unspaced } from "./spacing";
import {
  BULLET_ONLY,
  MARKER_ONLY,
  type ReadPage,
  type ReadTable,
} from "./structure";
import { findTables, type Rule, type Rules } from "./tables";
import { figureName } from "./workspace";

export interface Read {
  page: ReadPage;
  figures: Figure[];
  /** Every run's text on the page as it was read, before any of it was
   *  made into lines: what the fidelity check (`fidelity.ts`) holds the
   *  markdown to, so a word the grouping loses is still expected. */
  text: string;
}

type Matrix = [number, number, number, number, number, number];

// ---- pdf.js internals this file reaches into -----------------------------------

/** `page.objs` and `page.commonObjs`: pdf.js's store of decoded things.
 *  Typed narrowly, to the two calls used. With a callback, `get` waits for
 *  the object to arrive from pdf.js's worker. */
interface Objects {
  has(id: string): boolean;
  get(id: string, callback?: (data: unknown) => void): unknown;
}

/** A decoded image as pdf.js hands it to its canvas: a bitmap where the
 *  browser could make one, packed pixels otherwise. */
interface ImageObj {
  width: number;
  height: number;
  kind?: number;
  data?: Uint8ClampedArray | Uint8Array | null;
  bitmap?: ImageBitmap | null;
}

/** What `paintImageMaskXObject` carries: the mask's pixels, or the id they
 *  were sent under. */
interface MaskArg extends Omit<ImageObj, "data"> {
  data: string | Uint8ClampedArray | Uint8Array | null;
}

/** A loaded font, as pdf.js keeps it under the text items' `fontName`. */
interface FontObj {
  name?: string;
  bold?: boolean;
  italic?: boolean;
  black?: boolean;
}

function isImageObj(value: unknown): value is ImageObj {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as ImageObj).width === "number" &&
    typeof (value as ImageObj).height === "number"
  );
}

/** How long to wait for pdf.js's worker to send an image the operator list
 *  named before giving up on its pixels and drawing the page region instead. */
const OBJECT_WAIT = 15_000;
/** How long to wait for a font the text names to be loaded before reading
 *  its style off its name alone. A font arrives from pdf.js's worker with
 *  the operator list, so this waits only on the browser loading it. */
const FONT_WAIT = 5_000;

function resolveObject(
  page: PDFPageProxy,
  id: string,
  wait = OBJECT_WAIT,
): Promise<unknown> {
  const objs = (id.startsWith("g_")
    ? page.commonObjs
    : page.objs) as unknown as Objects;
  if (objs.has(id)) return Promise.resolve(objs.get(id));
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), wait);
    objs.get(id, (data) => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

// ---- geometry -------------------------------------------------------------------

function mul(a: Matrix, b: Matrix): Matrix {
  return Util.transform(a, b) as Matrix;
}

/** The box around `points`, in whatever frame they are in. */
function around(points: [number, number][]): Box {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

function round(v: number): number {
  return Math.round(v * 100) / 100;
}

function rounded(box: Box): Box {
  return { x: round(box.x), y: round(box.y), w: round(box.w), h: round(box.h) };
}

// ---- pictures -------------------------------------------------------------------

/** Below this, in points, an image is a rule or a glyph, not a figure. */
const MIN_PICTURE_PT = 4;
/** With fewer pixels than this on either side, an image is decoration -- a
 *  stretched strip of gradient, a bullet drawn as a bitmap -- unless it is
 *  drawn large on the page, where a few pixels blown up are still a
 *  picture. A single pixel never is. */
const MIN_PICTURE_PX = 64;
/** How large, in points each way, a few-pixel image has to be drawn to
 *  count as a picture anyway. */
const BIG_ENOUGH_PT = 24;
/** The most pixels a figure is written at, per side. */
const MAX_SIDE_PX = 4096;
/** The fewest pixels per point a figure is written at: enough for a mask or
 *  a small image to stay legible. */
const MIN_DENSITY = 2;

/** Where an image was drawn: its transform, and where its pixels are. */
interface Drawn {
  ctm: Matrix;
  source:
    | { kind: "object"; id: string }
    | { kind: "inline"; data: unknown }
    | { kind: "mask"; arg: MaskArg };
}

/** Walk the page's operators with the transform pdf.js's canvas would
 *  have at each, and note every image painted and every path. Forms are inlined in the
 *  list between begin and end operators, which save and restore around
 *  their matrix; transparency groups save and restore too.
 *
 * The list is pdf.js's unoptimized one: what drawing a page merges -- runs
 * of inline images or masks into one group or repeat operator -- comes
 * here one image at a time (`pictures-inline-run` and the two after it). */
async function findDrawn(
  page: PDFPageProxy,
): Promise<{ images: Drawn[]; rules: Rules }> {
  const { fnArray, argsArray } = await page.getOperatorList({
    annotationMode: AnnotationMode.DISABLE,
  });
  const found: Drawn[] = [];
  const rules: Rules = { across: [], down: [] };
  const toPage = page.getViewport({ scale: 1 }).transform as Matrix;
  let ctm: Matrix = [1, 0, 0, 1, 0, 0];
  // Where on the page what is drawn can be seen, taking a clip to be the box
  // around its path. The path that sets one comes after the operator that
  // says so, and is itself drawn under the clip before it.
  const { width: w, height: h } = page.getViewport({ scale: 1 });
  let seen: Box = { x: 0, y: 0, w, h };
  let clips = false;
  const stack: { ctm: Matrix; seen: Box }[] = [];
  const restore = () => {
    ({ ctm, seen } = stack.pop() ?? { ctm, seen });
  };
  for (let i = 0; i < fnArray.length; i++) {
    const args = argsArray[i] as unknown[] | null;
    switch (fnArray[i]) {
      case OPS.save:
      case OPS.beginGroup:
        stack.push({ ctm, seen });
        break;
      case OPS.restore:
      case OPS.endGroup:
      case OPS.paintFormXObjectEnd:
        restore();
        break;
      case OPS.clip:
      case OPS.eoClip:
        clips = true;
        break;
      case OPS.transform:
        ctm = mul(ctm, args as Matrix);
        break;
      case OPS.paintFormXObjectBegin: {
        stack.push({ ctm, seen });
        // pdf.js packs it as a Float32Array, not the array the types say.
        const m = args?.[0] as ArrayLike<number> | null | undefined;
        if (m?.length === 6) ctm = mul(ctm, Array.from(m) as Matrix);
        break;
      }
      case OPS.paintImageXObject:
        found.push({ ctm, source: { kind: "object", id: args![0] as string } });
        break;
      case OPS.paintImageXObjectRepeat: {
        const [id, sx, sy, positions] = args as [
          string,
          number,
          number,
          number[],
        ];
        for (let k = 0; k + 1 < positions.length; k += 2) {
          found.push({
            ctm: mul(ctm, [sx, 0, 0, sy, positions[k], positions[k + 1]]),
            source: { kind: "object", id },
          });
        }
        break;
      }
      case OPS.paintInlineImageXObject:
        found.push({ ctm, source: { kind: "inline", data: args![0] } });
        break;
      case OPS.paintImageMaskXObject:
        found.push({ ctm, source: { kind: "mask", arg: args![0] as MaskArg } });
        break;
      case OPS.constructPath: {
        const [op, data] = args as [number, unknown[]];
        const path = data?.[0];
        if (path instanceof Float32Array) {
          const m = mul(toPage, ctm);
          const shapes = shapesOf(path, m);
          // Not a path only clipped to, which draws nothing.
          if (op !== OPS.endPath)
            noteRules(rules, shapes, STROKES.has(op), seen);
          const points = shapes.flatMap((shape) => shape.points);
          if (clips && points.length) seen = overlap(seen, around(points));
        }
        clips = false;
        break;
      }
    }
  }
  return { images: found, rules };
}

// ---- drawn lines ----------------------------------------------------------------

/** The operators that draw a path's outline. */
const STROKES = new Set<number>([
  OPS.stroke,
  OPS.closeStroke,
  OPS.fillStroke,
  OPS.eoFillStroke,
  OPS.closeFillStroke,
  OPS.closeEOFillStroke,
]);
/** A filled shape no thicker than this is a line. */
const RULE_PT = 3;
/** How far off straight a line may be, and the shortest that is a rule: a
 *  table's lines, not a letter's drawn as a shape. */
const SLANT_PT = 1;
const MIN_ACROSS = 8;
const MIN_DOWN = 5;

/** The steps of a path as pdf.js packs them, each followed by its points:
 *  one, one, three, two and none. */
const PATH_POINTS = [1, 1, 3, 2, 0];

/** One stretch of a path, drawn without lifting the pen, on the page: its
 *  points, and which of its sides are straight. */
interface Shape {
  points: [number, number][];
  sides: [number, number][][];
  curved: boolean;
}

function shapesOf(path: Float32Array, m: Matrix): Shape[] {
  const shapes: Shape[] = [];
  let shape: Shape = { points: [], sides: [], curved: false };
  for (let i = 0; i < path.length;) {
    const step = path[i++];
    const count = PATH_POINTS[step];
    if (count === undefined) break;
    if (step === 0 || !shapes.length)
      shapes.push((shape = { points: [], sides: [], curved: false }));
    const { points, sides } = shape;
    if (count === 0) {
      if (points.length > 1) sides.push([points[points.length - 1], points[0]]);
      continue;
    }
    const p: [number, number] = [
      path[i + 2 * count - 2],
      path[i + 2 * count - 1],
    ];
    i += 2 * count;
    Util.applyTransform(p, m); // in place
    if (step === 1 && points.length) sides.push([points[points.length - 1], p]);
    if (count > 1) shape.curved = true;
    points.push(p);
  }
  return shapes;
}

/** What `a` and `b` share: a box of no size where they share nothing. */
function overlap(a: Box, b: Box): Box {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x,
    y,
    w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x),
    h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y),
  };
}

/** Note the lines across and down the page that a path draws: its straight
 *  sides where they are stroked, a filled shape thin enough to be a line,
 *  and the sides of any other filled box, whose edges bound what is in it
 *  as a line would. Only what is in `seen` is there to be read: a pattern
 *  runs on under the edge of the picture it is clipped to. */
function noteRules(rules: Rules, shapes: Shape[], stroked: boolean, seen: Box) {
  // A line along the clip's own edge still shows half its width.
  const [left, top] = [seen.x - SLANT_PT, seen.y - SLANT_PT];
  const [right, low] = [seen.x + seen.w + SLANT_PT, seen.y + seen.h + SLANT_PT];
  const note = ([x0, y0]: number[], [x1, y1]: number[], edge: boolean) => {
    const [w, h] = [Math.abs(x1 - x0), Math.abs(y1 - y0)];
    const [x, y] = [(x0 + x1) / 2, (y0 + y1) / 2];
    if (h <= SLANT_PT && w >= MIN_ACROSS) {
      const from = Math.max(Math.min(x0, x1), left);
      const to = Math.min(Math.max(x0, x1), right);
      if (y >= top && y <= low && to - from >= MIN_ACROSS)
        rules.across.push({ at: y, from, to, edge });
    } else if (w <= SLANT_PT && h >= MIN_DOWN) {
      const from = Math.max(Math.min(y0, y1), top);
      const to = Math.min(Math.max(y0, y1), low);
      if (x >= left && x <= right && to - from >= MIN_DOWN)
        rules.down.push({ at: x, from, to, edge });
    }
  };
  for (const { points, sides, curved } of shapes) {
    if (points.length < 2) continue;
    const { x, y, w, h } = around(points);
    if (stroked) for (const [a, b] of sides) note(a, b, false);
    else if (Math.min(w, h) <= RULE_PT) {
      if (w > h) note([x, y + h / 2], [x + w, y + h / 2], false);
      else note([x + w / 2, y], [x + w / 2, y + h], false);
    } else if (!curved && points.length <= 5)
      for (const [a, b] of sides) note(a, b, true);
  }
}

function canvasOf(w: number, h: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(w));
  canvas.height = Math.max(1, Math.ceil(h));
  return canvas;
}

/** A packed 1-bit image as pdf.js decodes it: rows padded to a byte, a
 *  clear bit black. `blank` is what a set bit becomes: white for an image,
 *  nothing for a mask. */
function unpackBits(
  src: Uint8Array | Uint8ClampedArray,
  w: number,
  h: number,
  blank: number,
): ImageData {
  const out = new ImageData(w, h);
  const px = new Uint32Array(out.data.buffer);
  const rowBytes = (w + 7) >> 3;
  const black = 0xff000000;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const byte = src[y * rowBytes + (x >> 3)] ?? 0xff;
      px[y * w + x] = byte & (0x80 >> (x & 7)) ? blank : black;
    }
  }
  return out;
}

/** The image's pixels as something a canvas can draw, or null for a shape
 *  this does not know. A mask's set pixels come out black on nothing. */
function sourceOf(img: ImageObj, mask: boolean): CanvasImageSource | null {
  const { width: w, height: h } = img;
  if (img.bitmap) {
    if (!mask) return img.bitmap;
    const canvas = canvasOf(w, h);
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img.bitmap, 0, 0);
    ctx.globalCompositeOperation = "source-in";
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, w, h);
    return canvas;
  }
  const data = img.data;
  if (!data || typeof data === "string") return null;
  let pixels: ImageData;
  if (mask || img.kind === ImageKind.GRAYSCALE_1BPP) {
    pixels = unpackBits(data, w, h, mask ? 0 : 0xffffffff);
  } else if (img.kind === ImageKind.RGBA_32BPP && data.length >= w * h * 4) {
    pixels = new ImageData(w, h);
    pixels.data.set(data.subarray(0, w * h * 4));
  } else if (img.kind === ImageKind.RGB_24BPP && data.length >= w * h * 3) {
    pixels = new ImageData(w, h);
    for (let i = 0, j = 0; i < w * h * 3; i += 3, j += 4) {
      pixels.data[j] = data[i];
      pixels.data[j + 1] = data[i + 1];
      pixels.data[j + 2] = data[i + 2];
      pixels.data[j + 3] = 255;
    }
  } else {
    return null;
  }
  const canvas = canvasOf(w, h);
  canvas.getContext("2d")!.putImageData(pixels, 0, 0);
  return canvas;
}

async function png(canvas: HTMLCanvasElement): Promise<ArrayBuffer | null> {
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png"),
  );
  return blob ? blob.arrayBuffer() : null;
}

/** Draw the image as the page shows it -- through its transform, so a
 *  rotated or mirrored picture comes out the way it is seen -- at its own
 *  resolution, into a canvas the size of its bounds. */
function drawFigure(
  source: CanvasImageSource,
  box: Box,
  imageToPage: Matrix,
  srcW: number,
  srcH: number,
): HTMLCanvasElement {
  const cap = MAX_SIDE_PX / Math.max(box.w, box.h);
  const native = Math.sqrt((srcW * srcH) / (box.w * box.h));
  const s = Math.max(Math.min(native, cap), Math.min(MIN_DENSITY, cap));
  const canvas = canvasOf(box.w * s, box.h * s);
  const ctx = canvas.getContext("2d")!;
  const out = mul([s, 0, 0, s, -box.x * s, -box.y * s], imageToPage);
  // A few pixels blown up are squares, not a gradient: no smoothing once
  // each source pixel covers several of the output's, as the page draws it.
  ctx.imageSmoothingEnabled = Math.hypot(out[0], out[1]) < 4;
  ctx.setTransform(...out);
  ctx.drawImage(source, 0, 0);
  return canvas;
}

/** The page rendered whole, and the scale it was rendered at: what a
 *  picture falls back to when its pixels cannot be had on their own. Once
 *  per page however many fall back, since each render runs the page's
 *  every operator whatever part of it is kept. */
async function drawPage(
  page: PDFPageProxy,
): Promise<{ canvas: HTMLCanvasElement; s: number }> {
  const { width, height } = page.getViewport({ scale: 1 });
  const s = Math.min(3, MAX_SIDE_PX / Math.max(width, height));
  const canvas = canvasOf(width * s, height * s);
  await page.render({ canvas, viewport: page.getViewport({ scale: s }) })
    .promise;
  return { canvas, s };
}

/** The part of the page's render under `box`, copied pixel for pixel: cut
 *  on whole pixels, a picture is a shift of under one from where it was
 *  drawn rather than a blur. */
function cut(
  { canvas: whole, s }: { canvas: HTMLCanvasElement; s: number },
  box: Box,
): HTMLCanvasElement {
  const canvas = canvasOf(box.w * s, box.h * s);
  const [x, y] = [Math.floor(box.x * s), Math.floor(box.y * s)];
  const { width: w, height: h } = canvas;
  canvas.getContext("2d")!.drawImage(whole, x, y, w, h, 0, 0, w, h);
  return canvas;
}

/** A drawn image's decoded pixels, or null when pdf.js has none to give. */
async function imageOf(
  page: PDFPageProxy,
  source: Drawn["source"],
): Promise<ImageObj | null> {
  let got: unknown;
  if (source.kind === "object") got = await resolveObject(page, source.id);
  else if (source.kind === "inline") got = source.data;
  else {
    const { arg } = source;
    got =
      typeof arg.data === "string" ? await resolveObject(page, arg.data) : arg;
  }
  return isImageObj(got) ? got : null;
}

async function readPictures(
  page: PDFPageProxy,
): Promise<{ pictures: Picture[]; figures: Figure[]; rules: Rules }> {
  const viewport = page.getViewport({ scale: 1 });
  const toPage = viewport.transform as Matrix;
  const pictures: Picture[] = [];
  const figures: Figure[] = [];
  const clip = { x: 0, y: 0, w: viewport.width, h: viewport.height };
  let whole: Promise<{ canvas: HTMLCanvasElement; s: number }> | null = null;

  // Where each image lands, and its pixels asked for: every one at once, so
  // a page naming images pdf.js is slow to send waits for the slowest, not
  // for each in turn.
  const { images, rules } = await findDrawn(page);
  const placed = images.flatMap((drawn) => {
    // The unit square under the transform is where the image lands.
    const m = mul(toPage, drawn.ctm);
    const corners = (
      [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ] as [number, number][]
    ).map((p) => {
      Util.applyTransform(p, m); // in place
      return p;
    });
    let box = around(corners);
    // Clipped to the page: a scan pasted larger than its page is the page.
    const x = Math.max(box.x, clip.x);
    const y = Math.max(box.y, clip.y);
    box = {
      x,
      y,
      w: Math.min(box.x + box.w, clip.w) - x,
      h: Math.min(box.y + box.h, clip.h) - y,
    };
    if (box.w < MIN_PICTURE_PT || box.h < MIN_PICTURE_PT) return [];
    const mask = drawn.source.kind === "mask";
    return [{ m, box, mask, image: imageOf(page, drawn.source) }];
  });

  for (const { m, box, mask, image } of placed) {
    const img = await image;
    if (img) {
      if (img.width * img.height <= 1) continue;
      const few = img.width < MIN_PICTURE_PX || img.height < MIN_PICTURE_PX;
      if (few && (box.w < BIG_ENOUGH_PT || box.h < BIG_ENOUGH_PT)) continue;
    }

    let canvas: HTMLCanvasElement;
    const pixels = img ? sourceOf(img, mask) : null;
    if (img && pixels) {
      const w = img.bitmap?.width ?? img.width;
      const h = img.bitmap?.height ?? img.height;
      // Image pixels fill the unit square top-down, the way pdf.js paints
      // them: (0,0) at the square's top-left.
      canvas = drawFigure(
        pixels,
        box,
        mul(m, [1 / w, 0, 0, -1 / h, 0, 1]),
        w,
        h,
      );
    } else {
      whole ??= drawPage(page);
      canvas = cut(await whole, box);
    }
    const bytes = await png(canvas);
    if (!bytes) continue;
    const name = figureName(page.pageNumber, pictures.length);
    pictures.push({
      box: rounded(box),
      path: name,
      px: [canvas.width, canvas.height],
    });
    figures.push({ name, bytes });
  }
  return { pictures, figures, rules };
}

// ---- text -----------------------------------------------------------------------

/** A run of text as pdf.js reads it: one string in one font on one line, or
 *  a piece of one. */
interface Run {
  text: string;
  /** Whether pdf.js's string had a space before or after `text`. The run's
   *  width already covers it, so no gap on the page will show it. */
  lead: boolean;
  trail: boolean;
  /** Whether the spaces in its string are only Chinese or Japanese type set
   *  loose (`isLoose`). `text` keeps them: a table's columns are told by
   *  them. */
  loose: boolean;
  box: Box;
  /** Where the run sits, as against where its ink reaches: the y its
   *  glyphs stand on. Two runs of one line share it however tall either
   *  one's ink is. */
  base: number;
  /** The x it starts at on that line: for type set up or down the page, the
   *  line it stands on. */
  foot: number;
  /** Which way it reads: 0 across the page, -1 up it, 1 down it. */
  turn: -1 | 0 | 1;
  size: number;
  bold: boolean;
  italic: boolean;
  font: string;
}

/** Runs whose vertical middles fall in one another's span, with at least
 *  this much of a run's height in the overlap, share a baseline. */
const BASELINE_OVERLAP = 0.5;
/** How far off a band's baseline a run may stand and still be of its line
 *  (× the smaller of the two sizes): enough for a superscript or a
 *  subscript, which is set small and shifted by a third of the body's
 *  size, and not enough for the line above or below. */
const BASELINE_SHIFT = 0.8;
/** Runs within this ratio of each other's size are set in one size. */
const SAME_SIZE = 1.25;
/** Runs closer than this (× the taller one's height) are one line... */
const JOIN_GAP_RATIO = 0.6;
/** ...and after a list marker, this much: the gap behind a bullet is wide. */
const MARKER_GAP_RATIO = 3;
/** A wider gap than that, up to this (× the font size), can still be a
 *  space: justified type stored one run per word spreads its spaces past an
 *  em on a loose line, and a gutter can be narrower than that. Which it is,
 *  the lines around it say (`spaceBetween`)... */
const WORD_SPACE = 2.5;
/** ...looked for this far above and below (× the font size)... */
const GUTTER_LOOK = 5;
/** ...on this many lines each way, and clear on at least this many of
 *  them... */
const GUTTER_LINES = 3;
const GUTTER_CLEAR = 3;
/** ...in each half of the gap, short of its edge by this much (× the font
 *  size): a column's edge wanders that far from line to line. */
const GUTTER_INSET = 0.15;
/** A gap this wide (× height) between two runs of a line is a space. */
const SPACE_GAP_RATIO = 0.15;

/** How far the ink reaches, in fractions of the font size: up to the capitals
 *  or only to the x-height, and down past the baseline only for a descender.
 *  Measured against pdfium's ink boxes. Every gap ratio in `structure.ts` is
 *  tuned to boxes of this height, so changing these moves those. */
const CAP_HEIGHT = 0.7;
const X_HEIGHT = 0.5;
const DESCENDER = -0.22;
/** Characters that put ink above the x-height, below the baseline, and only
 *  between the two. Only their presence matters. */
const TALL = new Set(
  "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789bdfhklt|/\\()[]{}!?\"'*#$&@£€%",
);
const DESCENDING = new Set("gjpqy()[]{}/|\\,;_@JQ");
const XHEIGHT_ONLY = new Set("acemnorsuvwxz");
/** Faces whose glyphs are pictures, bullets among them, and fill about half
 *  their em box: there are no letters in them to measure by. */
const SYMBOLIC = /wingding|dingbat|symbol|webding/i;
/** Faces that are only pictures, with no Unicode for them: pdf.js reports
 *  the glyph's code in whatever form it finds it -- `§`, `¡`, a control
 *  character, a private-use one -- and none of those is what is drawn. */
const PICTURE_FACE = /wingding|webding/i;
/** The Symbol face's bullet, where Word maps it into the private-use area.
 *  Symbol's other private-use glyphs are mathematics, and stay as they are. */
const SYMBOL_BULLET = "\uf0b7";

/** Faces of mathematics: the pieces of a tall bracket or radical are in
 *  the private-use area in many of them (Computer Modern's and Euler's
 *  extension faces, MathJax's size faces, STIX's, Word's MT Extra), and a
 *  page of display math can set nothing else in one. Each such glyph is
 *  ink a reader of the markdown should know was there. */
const MATH_FACE = /math|^(cm|eu|ms[ab]m|stix|mt ?extra)/i;

/** A character whose meaning only its font knows. */
const PRIVATE_USE = /\p{Co}/u;

/** The faces on a page that set icons: every character they set there is
 *  private-use, and they are not the faces of symbols or mathematics, whose
 *  private-use glyphs are what was printed. A web page printed to PDF sets
 *  its icon font's this way -- the arrow after a link, an envelope before
 *  an address -- and pdf.js hands each over as a code that means nothing
 *  outside the font: a blank in the markdown, or a box.
 *
 *  Told by the font's name, and by pdf.js's own name for it only where it
 *  has none: a PDF can carry one font as several, and the one a book sets
 *  its old-style figures in is all private-use where the one it sets the
 *  words in is not. Returns pdf.js's names for the icon faces. */
function iconFaces(
  items: { str: string; face: string; font: string }[],
): Set<string> {
  const seen = new Map<string, boolean>();
  for (const { str, font, face } of items) {
    const key = font || face;
    if (SYMBOLIC.test(font) || MATH_FACE.test(font)) {
      seen.set(key, false);
      continue;
    }
    for (const ch of str) {
      if (/\s/.test(ch)) continue;
      seen.set(key, (seen.get(key) ?? true) && PRIVATE_USE.test(ch));
    }
  }
  return new Set(
    items.flatMap(({ font, face }) => (seen.get(font || face) ? [face] : [])),
  );
}

/** The control characters: what pdf.js hands over for a glyph whose font
 *  does not say which character it is -- the glyph's code in the font,
 *  which for a mathematical or symbol face is often under 32. Nobody
 *  printed a NUL or an escape; in the markdown they show as nothing, and a
 *  tool handed the file can take it for binary. Each is written as
 *  U+FFFD, the character for one that could not be named, after `glyphOf`
 *  has had its say on a lone one.
 *
 *  Written, not left out: the glyph is ink on the page -- a minus sign, a
 *  delta, a bracket -- and the run it is in is part of how lines and
 *  paragraphs are told apart. Taking the run away reads "mol⁻¹" as two
 *  lines; and a person shown "mol � 1" knows to look, where "mol 1" is
 *  simply wrong. */
const UNNAMED = /\p{Cc}/gu;

/** A run of one picture glyph, as `•`. Set at the start of a line, such a
 *  glyph is a bullet all but always; read as the code pdf.js reports, it is
 *  neither a bullet to `structure.ts` nor a character anyone printed. */
function glyphOf(text: string, face: string): string {
  if ([...text].length !== 1 || BULLET_ONLY.test(text)) return text;
  return PICTURE_FACE.test(face) || text === SYMBOL_BULLET ? "•" : text;
}

/** Where a run's ink is, above the baseline: `[bottom, top]` in points.
 *
 * Not the font's ascent and descent. Those bound every glyph the face has,
 * so each line's box reaches the next line's and the leading between them --
 * the gap `structure.ts` tells lines, paragraphs and bands apart by -- is
 * gone. The characters in the run say most of what the ink would. */
function inkOf(
  text: string,
  face: string,
  size: number,
  ascent: number,
  descent: number,
): [number, number] {
  const has = (set: Set<string>) => [...text].some((c) => set.has(c));
  const tall = has(TALL);
  if (SYMBOLIC.test(face) || !(tall || has(XHEIGHT_ONLY))) {
    // Nothing to reason about: half the em box, centered.
    const middle = ((ascent + descent) / 2) * size;
    const reach = ((ascent - descent) * size) / 4;
    return [middle - reach, middle + reach];
  }
  return [
    has(DESCENDING) ? DESCENDER * size : 0,
    (tall ? CAP_HEIGHT : X_HEIGHT) * size,
  ];
}

function isMarker(text: string): boolean {
  const t = text.trim();
  return BULLET_ONLY.test(t) || MARKER_ONLY.test(t);
}

/** What a face's name says about its weight and slant: spelled out, or cut
 *  short the way `HelveticaNeueLTW1G-BdIt` does. Black and heavy are
 *  weights past bold. */
const BOLD_NAME = /bold|black|heavy|-bd/i;
const ITALIC_NAME = /italic|oblique|-it/i;

/** The font's own name without the subset prefix a PDF writer adds:
 *  `ABCDEF+Helvetica-Bold` is `Helvetica-Bold`. */
function fontName(raw: string | undefined): string {
  const name = raw ?? "";
  return name.includes("+") ? name.slice(name.indexOf("+") + 1) : name;
}

/** The same words this close to where they were drawn (× the font size) are
 *  the same ink. */
const TWICE = 0.15;

async function readRuns(page: PDFPageProxy): Promise<Run[]> {
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  // pdf.js registers a font only once the browser has loaded it, which can
  // be after the operator list that sent it has come back. Asked before
  // then, a bold face reads as regular -- and bold decides headings and
  // where paragraphs join, so the same PDF would read into other blocks.
  const names = new Set(
    content.items.flatMap((item) =>
      "fontName" in item ? [item.fontName] : [],
    ),
  );
  const loaded = new Map(
    await Promise.all(
      [...names].map(
        async (name) =>
          [name, await resolveObject(page, name, FONT_WAIT)] as const,
      ),
    ),
  );
  const fonts = new Map<
    string,
    { font: string; bold: boolean; italic: boolean }
  >();
  const styleOf = (loadedName: string) => {
    let style = fonts.get(loadedName);
    if (style) return style;
    // A font pdf.js could not load arrives as its error, and one it never
    // sent not at all; the name says what it can.
    const got = loaded.get(loadedName);
    const obj =
      typeof got === "object" && got !== null ? (got as FontObj) : null;
    const font = fontName(obj?.name);
    style = {
      font,
      bold: !!(obj?.bold || obj?.black) || BOLD_NAME.test(font),
      italic: !!obj?.italic || ITALIC_NAME.test(font),
    };
    fonts.set(loadedName, style);
    return style;
  };

  const icons = iconFaces(
    content.items.flatMap((item) =>
      "str" in item
        ? [
            {
              str: item.str,
              face: item.fontName,
              font: styleOf(item.fontName).font,
            },
          ]
        : [],
    ),
  );

  /** Where each text starts, wherever on the page it is. */
  const drawn = new Map<string, [number, number][]>();
  const runs: Run[] = [];
  for (const item of content.items) {
    if (!("str" in item) || !("transform" in item)) continue;
    // An icon is not text: left in, it is a blank between a link's words
    // and its closing bracket.
    if (icons.has(item.fontName)) continue;
    const raw = item.str.replace(/\s+/g, " ");
    if (!raw.trim()) continue;
    const [a, b, c, d, e, f] = item.transform as Matrix;
    const style = content.styles[item.fontName];
    // pdf.js reports a vertical font's two fields the other way round:
    // `width` is the size the glyphs are set at and `height` is how far
    // the run runs, which for these is down the page. Read the wrong way
    // round, a column of tategaki comes out as one run a fraction of a
    // point wide and as tall as the column, and that length -- taken for
    // a font size -- is the size most of the page's characters are set
    // in, so nothing on the page is a heading and every column is a
    // sliver. Read the right way round the page is still read across
    // rather than down, which is wrong, but it is wrong in a way a person
    // can see and work with.
    const vertical = !!style?.vertical;
    const size = vertical ? item.width : item.height;
    if (!(size > 0)) continue;
    const ascent = style?.ascent > 0 ? style.ascent : 0.9;
    const descent = style?.descent < 0 ? style.descent : -0.21;
    const face = styleOf(item.fontName);
    const text = glyphOf(raw.trim(), face.font).replace(UNNAMED, "\uFFFD");
    // The run in its own frame, on the two axes `transform` lays down,
    // each divided by its own length to take a step along it.
    //
    // The two are the same length only while the type is set at its
    // natural width. `Tz` -- condensed or stretched type, which a word
    // processor sets to justify a line and a designer to fit a heading --
    // makes the x axis shorter or longer than the y. `item.width` is
    // already in terms of the x axis, so dividing it by the y axis's
    // length would count `Tz` twice and draw every run of such a line at
    // the wrong width.
    const tall = Math.hypot(c, d) || size;
    const wide = Math.hypot(a, b) || tall;
    const at = (t: number, y: number): [number, number] => {
      const [vx, vy] = viewport.convertToViewportPoint(
        e + (t * a) / wide + (y * c) / tall,
        f + (t * b) / wide + (y * d) / tall,
      ) as [number, number];
      return [vx, vy];
    };
    // Along the x axis for a horizontal run, as far as its ink reaches up
    // and down; along the y axis for a vertical one, which advances the
    // way y falls, across the em the glyphs are centered on.
    const box = vertical
      ? around([
          at(-size / 2, 0),
          at(size / 2, 0),
          at(-size / 2, -item.height),
          at(size / 2, -item.height),
        ])
      : (() => {
          const [bottom, top] = inkOf(text, face.font, size, ascent, descent);
          const w = item.width;
          return around([at(0, bottom), at(w, bottom), at(0, top), at(w, top)]);
        })();
    const [foot, base] = at(0, 0);
    // Drawn again where it is, to look bold or to throw a shadow.
    const near = Math.min(TWICE * size, item.width / 2);
    const same = drawn.get(text) ?? [];
    if (same.some(([x, y]) => Math.hypot(x - foot, y - base) <= near)) continue;
    drawn.set(text, [...same, [foot, base]]);
    const advance = vertical ? item.height : (item.width * tall) / wide;
    const [ahead, along] = [at(1, 0)[0] - foot, at(1, 0)[1] - base];
    const turn = Math.abs(ahead) > 0.1 ? 0 : along < 0 ? -1 : 1;
    runs.push({
      text,
      lead: raw.startsWith(" "),
      trail: raw.endsWith(" "),
      loose: isLoose(raw, advance / size),
      box,
      base,
      foot,
      turn: vertical ? 0 : turn,
      size,
      ...face,
    });
  }
  return runs;
}

/** Whether a run shares a band's baseline: the middle of either falls in
 *  the other's span, with at least half of that one's height in the overlap.
 *  Either way round, because a superscript sorts first, being higher, and
 *  the line it sits on has to be able to join it. */
function oneBaseline(span: [number, number], box: Box): boolean {
  const overlap = Math.min(span[1], box.y + box.h) - Math.max(span[0], box.y);
  const inside = (
    [lo, hi]: [number, number],
    [top, bottom]: [number, number],
  ) => {
    const middle = (top + bottom) / 2;
    return (
      lo <= middle &&
      middle <= hi &&
      overlap >= BASELINE_OVERLAP * (bottom - top)
    );
  };
  const run: [number, number] = [box.y, box.y + box.h];
  return inside(span, run) || inside(run, span);
}

/** Runs on one baseline, top to bottom.
 *
 * Ink alone does not say which line a run is of: a drop cap, a tall
 * bracket or a big integral reaches over the lines beside it, and its
 * middle falls among them, so by ink it shares a baseline with two lines
 * at once and would draw them into one -- their words interleaved, since
 * `neighbors` then sorts both lines' runs by x together. Where it stands
 * does say: whatever its ink does, a run of a line stands on that line.
 * So the ink test decides, and the baseline has a veto. */
function baselines(runs: Run[]): Run[][] {
  const bands: Run[][] = [];
  // Bands a later run can still reach. The runs come top to bottom, so a
  // band whose ink ends above this run's top is out of reach for good; and
  // one beside a newer one is not: two columns whose baselines do not meet
  // take turns, and the run after one column's band can be the other's.
  // The newest band takes any run that stands on it; an older one only a
  // run of its own size, so a drop cap is not drawn into the line it
  // stands on by the order the runs came in.
  let open: {
    runs: Run[];
    span: [number, number];
    base: number;
    size: number;
  }[] = [];
  for (const run of [...runs].sort(
    (p, q) => p.box.y - q.box.y || p.box.x - q.box.x,
  )) {
    const { y, h } = run.box;
    open = open.filter((band) => band.span[1] >= y);
    let best: (typeof open)[number] | null = null;
    for (const band of open) {
      const off = Math.abs(run.base - band.base);
      const alike =
        Math.max(run.size, band.size) <=
        SAME_SIZE * Math.min(run.size, band.size);
      if (
        (band.runs === bands[bands.length - 1] || alike) &&
        off <= BASELINE_SHIFT * Math.min(run.size, band.size) &&
        oneBaseline(band.span, run.box) &&
        (best === null || off < Math.abs(run.base - best.base))
      )
        best = band;
    }
    if (best) {
      best.runs.push(run);
      best.span = [Math.min(best.span[0], y), Math.max(best.span[1], y + h)];
      // The band stands where its plainest run does: a superscript joins
      // the line, and the line does not move up to meet the next one.
      if (run.size > best.size) [best.base, best.size] = [run.base, run.size];
    } else {
      const band = {
        runs: [run],
        span: [y, y + h] as [number, number],
        base: run.base,
        size: run.size,
      };
      open.push(band);
      bands.push(band.runs);
    }
  }
  return bands;
}

/** Whether any of `band`'s ink is in `[a, b]` across the page, and whether
 *  it starts before the strip and ends after it -- a line that runs across. */
function across(band: Run[], a: number, b: number) {
  let inside = false;
  let left = false;
  let right = false;
  for (const { box } of band) {
    if (box.x < b && box.x + box.w > a) inside = true;
    if (box.x < a) left = true;
    if (box.x + box.w > b) right = true;
  }
  return { spans: left && right, free: !inside };
}

/** What the lines around band `i` say of the strip `[a, b]`: the nearest
 *  `GUTTER_LINES` above it and below it, within `GUTTER_LOOK`, that run
 *  across it in type of its size. A line that does not reach across the
 *  strip -- the short last line of a paragraph, a column whose baselines do
 *  not meet the other's -- says nothing, and nor does a headline or a note
 *  set larger or smaller. Of the rest, how many are clear there and how
 *  many have ink, and whether one side's lines, all `GUTTER_LINES` of them,
 *  are clear. */
function lined(
  bands: Run[][],
  i: number,
  a: number,
  b: number,
  size: number,
): { clear: number; ink: number; side: boolean } {
  const y = bands[i][0].box.y;
  let clear = 0;
  let ink = 0;
  let whole = false;
  for (const step of [-1, 1]) {
    let side = 0;
    let inked = false;
    for (let k = i + step; k >= 0 && k < bands.length; k += step) {
      if (Math.abs(bands[k][0].box.y - y) > GUTTER_LOOK * size) break;
      const near = bands[k].filter(
        (r) => Math.max(r.size, size) <= SAME_SIZE * Math.min(r.size, size),
      );
      const { spans, free } = across(near, a, b);
      if (!spans) continue;
      if (free) clear += 1;
      else [ink, inked] = [ink + 1, true];
      side += 1;
      if (side === GUTTER_LINES) break;
    }
    if (side === GUTTER_LINES && !inked) whole = true;
  }
  return { clear, ink, side: whole };
}

/** Whether a gap between two runs, wider than a plain space, is still one.
 *  It is a gutter, not a space, where the lines around it are clear in one
 *  half of it -- the half by a left-aligned column's edge, or by a
 *  right-aligned one's -- on `GUTTER_CLEAR` lines or more, and on more of
 *  the lines that run across it than not: a strip empty down the page, a
 *  title or a rule across the top of it notwithstanding -- or on every
 *  line on one side of it, where a column ends above a table or a list
 *  that runs the width of the page. Word spaces line up now and then, two
 *  lines at a time; they do not do it for long. It is a space where a line
 *  around it has ink in it. With no line around it to say either, it is
 *  not: a lone line keeps the reading it had. */
function spaceBetween(
  bands: Run[][],
  i: number,
  edge: number,
  start: number,
  size: number,
): boolean {
  const inset = GUTTER_INSET * size;
  const middle = (edge + start) / 2;
  const halves = [
    lined(bands, i, edge + inset, middle, size),
    lined(bands, i, middle, start - inset, size),
  ];
  if (
    halves.some((h) => h.side || (h.clear >= GUTTER_CLEAR && h.clear > h.ink))
  )
    return false;
  return halves.some((h) => h.ink > 0);
}

/** A band's runs left to right, cut where the gap is wide enough to be a
 *  column, not a space. */
function neighbors(bands: Run[][], i: number): Run[][] {
  const band = bands[i];
  const groups: Run[][] = [];
  let edge = 0;
  let previous: Run | null = null;
  for (const run of [...band].sort((p, q) => p.box.x - q.box.x)) {
    // A marker opens its line: "54)" at the end of one, as in "(Hom. 54)",
    // is not a bullet, and the gap after it may be a gutter.
    const marker =
      previous !== null &&
      groups[groups.length - 1].length === 1 &&
      isMarker(previous.text);
    const ratio = marker ? MARKER_GAP_RATIO : JOIN_GAP_RATIO;
    const reach = ratio * Math.max(previous?.box.h ?? 0, run.box.h);
    const gap = run.box.x - edge;
    // A space is set in the type on either side of it: between a headline
    // and a line of body text, a gap is not one.
    const size = Math.min(previous?.size ?? 0, run.size);
    const spaced = () =>
      previous !== null &&
      !marker &&
      Math.max(previous.size, run.size) <= SAME_SIZE * size &&
      gap <= WORD_SPACE * size &&
      spaceBetween(bands, i, edge, run.box.x, size);
    if (groups.length && (gap <= reach || spaced())) {
      groups[groups.length - 1].push(run);
      edge = Math.max(edge, run.box.x + run.box.w);
    } else {
      groups.push([run]);
      edge = run.box.x + run.box.w;
    }
    previous = run;
  }
  return groups;
}

/** Whether there is a space between two runs of a line, `gap` apart: the page
 *  left one, or pdf.js's strings had it. */
function spaceAfter(previous: Run, run: Run, gap: number): boolean {
  if (unspaced(previous.text, run.text))
    return (
      (previous.trail && !previous.loose) ||
      (run.lead && !run.loose) ||
      gap > FULL_SPACE * run.size
    );
  return (
    previous.trail || run.lead || gap > SPACE_GAP_RATIO * Math.max(run.box.h, 1)
  );
}

/** A cell's line in a script without spaces that ends this far short of the
 *  cell's widest (× the font size) was ended by the writer, and does not go
 *  on in the next. A line that wraps ends short by a character, or two where
 *  the next may not start with a punctuation mark. */
const ENDED_SHORT = 2.5;

/** What a run says, without the spaces that are only loose setting. */
const saidBy = (run: Run) => (run.loose ? closed(run.text) : run.text);

/** One line from the runs that make it: the words joined, spaced where the
 *  page left a gap or pdf.js's strings had a space, and the style most of
 *  the characters have. */
function lineOf(group: Run[]): Line {
  let text = saidBy(group[0]);
  let box = group[0].box;
  let edge = box.x + box.w;
  let previous = group[0];
  for (const run of group.slice(1)) {
    const gap = run.box.x - edge;
    text += (spaceAfter(previous, run, gap) ? " " : "") + saidBy(run);
    box = union(box, run.box);
    edge = Math.max(edge, run.box.x + run.box.w);
    previous = run;
  }
  const chars = (r: Run) => r.text.length;
  const total = group.reduce((n, r) => n + chars(r), 0);
  const bold =
    group.filter((r) => r.bold).reduce((n, r) => n + chars(r), 0) * 2 > total;
  const italic =
    group.filter((r) => r.italic).reduce((n, r) => n + chars(r), 0) * 2 > total;
  const most = group.reduce((p, q) => (chars(q) > chars(p) ? q : p));
  return {
    text: respaced(text.replace(/\s+/g, " ").trim()),
    box: rounded(box),
    size: Math.round(most.size * 10) / 10,
    bold,
    italic,
    font: most.font,
  };
}

/** Runs as the lines they make: each baseline's, cut at its gutters. */
function layLines(runs: Run[]): Run[][][] {
  const bands = baselines(runs);
  return bands.map((_, i) => neighbors(bands, i));
}

const downThePage = (p: Line, q: Line) =>
  p.box.y - q.box.y || p.box.x - q.box.x;

// ---- tables ---------------------------------------------------------------------

const boxAround = (runs: Run[]): Box =>
  runs.map((run) => run.box).reduce(union);

/** A cell's lines as its spans: the runs, those next to one another in one
 *  style and of one link together. `linkOf` says where a run links. */
function spansOf(
  lines: Run[][],
  linkOf: (run: Run) => LinkTarget | undefined,
): Span[] {
  const spans: (Span & { target?: LinkTarget })[] = [];
  const widths = lines.map((line) => boxAround(line).w);
  const widest = Math.max(...widths);
  for (const [i, line] of lines.entries()) {
    const above = i > 0 ? widths[i - 1] : widest;
    let previous: Run | null = null;
    for (const run of line) {
      const gap = previous ? run.box.x - previous.box.x - previous.box.w : 0;
      const target = linkOf(run);
      const open = spans[spans.length - 1];
      const spaced = previous
        ? spaceAfter(previous, run, gap)
        : !unspaced(open?.text ?? "", run.text) ||
          above + ENDED_SHORT * run.size < widest;
      const glue = open && spaced ? " " : "";
      if (
        open &&
        open.bold === run.bold &&
        open.italic === run.italic &&
        open.target === target
      )
        open.text += glue + saidBy(run);
      else {
        if (open) open.text += glue;
        spans.push({
          text: saidBy(run),
          bold: run.bold,
          italic: run.italic,
          target,
        });
      }
      previous = run;
    }
  }
  return spans.map(({ target, ...span }) => ({
    ...span,
    text: respaced(span.text),
    ...(target && ("url" in target ? { href: target.url } : { to: target.to })),
  }));
}

/** A cell without the dots that lead from it to the next: the table's own
 *  columns say what they did. */
function undotted(spans: Span[]): Span[] {
  const last = spans[spans.length - 1];
  const text = last?.text.replace(/\s*(?:\.{4,}|(?:\. ){3,}\.?)\s*$/, "");
  if (!last || text === last.text) return spans;
  return [...spans.slice(0, -1), ...(text ? [{ ...last, text }] : [])];
}

/** Fewer runs than this set up the page are labels, and not a table. */
const MIN_TURNED = 12;

/** The tables set sideways on the page: looked for among the runs turned one
 *  way, in the frame that has them upright, where a table is as any other.
 *  `box` is where each is on the page, and `home` takes a box there back. */
function findTurned(runs: Run[], rules: Rules, turn: -1 | 1) {
  const own = runs.filter((run) => run.turn === turn);
  if (own.length < MIN_TURNED) return [];
  // Type that runs up the page has its right at the top and its foot at the
  // right; type that runs down it, the other way about.
  const upright = ({ x, y, w, h }: Box): Box =>
    turn < 0
      ? { x: -y - h, y: x, w: h, h: w }
      : { x: y, y: -x - w, w: h, h: w };
  const home = ({ x, y, w, h }: Box): Box =>
    turn < 0
      ? { x: y, y: -x - w, w: h, h: w }
      : { x: -y - h, y: x, w: h, h: w };
  const from = new Map(
    own.map((run) => [
      {
        ...run,
        box: upright(run.box),
        base: turn < 0 ? run.foot : -run.foot,
      },
      run,
    ]),
  );
  // A line across the page is one down it, and the other way about.
  const flip = ({ from, to, ...rule }: Rule) => ({
    ...rule,
    from: -to,
    to: -from,
  });
  const turned: Rules =
    turn < 0
      ? {
          across: rules.down.map(flip),
          down: rules.across.map((r) => ({ ...r, at: -r.at })),
        }
      : {
          across: rules.down.map((r) => ({ ...r, at: -r.at })),
          down: rules.across.map(flip),
        };
  const { tables } = findTables([...from.keys()], turned, layLines);
  return tables.map((table) => ({
    table,
    home,
    held: [...new Set(table.rows.flat(3))].map((run) => from.get(run)!),
  }));
}

/** The page's lines, in order down it, and its tables. A table's text is
 *  lines too, one for each line of each cell. */
function readLines(
  runs: Run[],
  rules: Rules,
  links: { box: Box; target: LinkTarget }[],
): { lines: Line[]; tables: ReadTable[] } {
  // On a page set mostly sideways, its tables are looked for that way first:
  // short figures line up level across them too, a row for each column.
  const first = ([-1, 1] as const).find(
    (turn) => 2 * runs.filter((run) => run.turn === turn).length > runs.length,
  );
  const mostly = first ? findTurned(runs, rules, first) : [];
  const theirs = new Set(mostly.flatMap((found) => found.held));
  const level = findTables(
    runs.filter((run) => !theirs.has(run)),
    rules,
    layLines,
  );
  // Labels turned to fit a table's narrow columns are not one of their own.
  const labels = ([-1, 1] as const)
    .flatMap((turn) => findTurned(level.rest, rules, turn))
    .filter(
      ({ home, table }) =>
        !level.tables.some(
          ({ box }) =>
            overlapX(box, home(table.box)) > 0 &&
            overlapY(box, home(table.box)) > 0,
        ),
    );
  const sideways = [...mostly, ...labels];
  const held = new Set(sideways.flatMap((found) => found.held));
  const rest = level.rest.filter((run) => !held.has(run));
  const tables = [
    ...level.tables.map((table) => ({ ...table, home: (box: Box) => box })),
    ...sideways.map(({ table, home }) => ({ ...table, home })),
  ];
  const lines = layLines(rest).flat().map(lineOf);
  const linkOf = (on: Box) =>
    links.find(
      ({ box }) =>
        Math.max(0, overlapX(box, on)) * Math.max(0, overlapY(box, on)) >=
        LINK_COVER * on.w * on.h,
    )?.target;
  const own = tables.map((table) => {
    const said = [...new Set(table.rows.flat(2))].map((runs) => {
      const line = lineOf(runs);
      return { ...line, box: table.home(line.box) };
    });
    lines.push(...said);
    return said;
  });
  lines.sort(downThePage);
  const at = new Map(lines.map((line, i) => [line, i]));
  return {
    lines,
    tables: tables.map(({ home, ...table }, i) => ({
      box: rounded(home(table.box)),
      lines: own[i].map((line) => at.get(line)!).sort((a, b) => a - b),
      rows: table.rows.map((row) =>
        row.map((cell) =>
          undotted(spansOf(cell, (run) => linkOf(home(run.box)))),
        ),
      ),
      align: table.align,
    })),
  };
}

// ---- links ----------------------------------------------------------------------

/** The slice of a link annotation this reads. `url` is pdf.js's resolved
 *  external target; a link within the document has a `dest` instead: a
 *  name the document's table of them looks up, or the place itself. */
interface LinkAnnotation {
  subtype?: string;
  url?: string;
  dest?: string | unknown[] | null;
  rect?: number[];
}

/** Where a link goes: out of the document, or to a place in it. */
type LinkTarget = { url: string } | { to: Destination };

/** This much of a line's area under a link's box makes it that link's text.
 *  Half, because a link rectangle is drawn around the words and a line's
 *  ink box reaches past them -- a descender, a wider last run. */
const LINK_COVER = 0.5;

/** Each document's destinations as they are looked up, by the name or the
 *  place a link gives: a book's contents send dozens of links to one page,
 *  and each look-up is a trip to pdf.js's worker. */
const destinations = new WeakMap<
  PDFDocumentProxy,
  Map<string, Promise<Destination | null>>
>();

/** Where in the document `dest` is, in the frame of the page it is on, or
 *  null where the document has no such place -- a name missing from its
 *  table, which a PDF put together from others can lose. A link's or an
 *  outline entry's: `bench/links` reads the outline's with it. */
export function destinationOf(
  doc: PDFDocumentProxy,
  dest: string | unknown[],
): Promise<Destination | null> {
  let known = destinations.get(doc);
  if (!known) destinations.set(doc, (known = new Map()));
  const key = typeof dest === "string" ? `#${dest}` : JSON.stringify(dest);
  let found = known.get(key);
  if (!found) {
    found = (async () => {
      const target = await resolve(doc, dest).catch(() => null);
      if (!target) return null;
      const viewport = (await doc.getPage(target.page)).getViewport({
        scale: 1,
      });
      // A coordinate the link leaves out stays out: on a page turned a
      // quarter, the PDF's left edge is the page's top as shown.
      const sideways = viewport.rotation % 180 !== 0;
      const [vx, vy] = viewport.convertToViewportPoint(
        target.left ?? 0,
        target.top ?? 0,
      ) as [number, number];
      const across = sideways ? target.top : target.left;
      const down = sideways ? target.left : target.top;
      return {
        page: target.page,
        x: across === null ? null : Math.round(vx * 100) / 100,
        y: down === null ? null : Math.round(vy * 100) / 100,
      };
    })();
    known.set(key, found);
  }
  return found;
}

/** The page's links: each box in the page frame, with where it goes. A
 *  link within the document is read only given the document, whose table
 *  of destinations it may name. */
async function readLinks(
  page: PDFPageProxy,
  doc?: PDFDocumentProxy,
): Promise<{ box: Box; target: LinkTarget }[]> {
  const viewport = page.getViewport({ scale: 1 });
  const annotations = (await page.getAnnotations()) as LinkAnnotation[];
  const out: { box: Box; target: LinkTarget }[] = [];
  for (const a of annotations) {
    if (a.subtype !== "Link" || a.rect?.length !== 4) continue;
    let target: LinkTarget;
    if (typeof a.url === "string") target = { url: a.url };
    else if (doc && a.dest) {
      const to = await destinationOf(doc, a.dest);
      if (!to) continue;
      target = { to };
    } else continue;
    const [x1, y1, x2, y2] = a.rect;
    out.push({
      box: around([
        viewport.convertToViewportPoint(x1, y1) as [number, number],
        viewport.convertToViewportPoint(x2, y2) as [number, number],
      ]),
      target,
    });
  }
  return out;
}

/** Mark each line a link covers with where it points. The first link that
 *  covers a line wins -- two links on one line is a line this reader does
 *  not split. Each overlap is clamped at zero before they are multiplied:
 *  two boxes apart on both axes have two negative overlaps, whose product
 *  would pass for an area. */
function markLinks(
  lines: Line[],
  links: { box: Box; target: LinkTarget }[],
): void {
  if (links.length === 0) return;
  for (const line of lines) {
    const area = line.box.w * line.box.h;
    if (area <= 0) continue;
    for (const { box, target } of links) {
      const shared =
        Math.max(0, overlapX(box, line.box)) *
        Math.max(0, overlapY(box, line.box));
      if (shared >= LINK_COVER * area) {
        if ("url" in target) line.href = target.url;
        else line.to = target.to;
        break;
      }
    }
  }
}

// ---- a page ---------------------------------------------------------------------

/** Everything on `page`. The pictures first: reading the operator list is
 *  what loads the page's fonts, which the text's styles are read from.
 *  Given `doc`, the document the page is of, its links within the document
 *  are read as well. */
export async function readPage(
  page: PDFPageProxy,
  doc?: PDFDocumentProxy,
): Promise<Read> {
  const { width, height } = page.getViewport({ scale: 1 });
  const { pictures, figures, rules } = await readPictures(page);
  const runs = await readRuns(page);
  // Taken before the runs are grouped, whatever the grouping does to them.
  const text = runs.map((run) => run.text).join(" ");
  const links = await readLinks(page, doc);
  const { lines, tables } = readLines(runs, rules, links);
  markLinks(lines, links);
  // The decoded images are the bulk of what pdf.js holds per page, and a
  // page being drawn keeps its own; this only frees what nothing is using.
  page.cleanup();
  return {
    page: {
      n: page.pageNumber,
      width: round(width),
      height: round(height),
      lines,
      pictures,
      tables,
    },
    figures,
    text,
  };
}
