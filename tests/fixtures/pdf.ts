/** Drawing fixture PDFs: text at exact positions, in exact sizes and faces,
 *  so a case can sit a known distance either side of a threshold.
 *
 * Coordinates are the analysis frame's: points, origin top-left, y down. A
 * text's `y` is its baseline. Letter-size pages, the PDF standard faces, and
 * no metadata that changes per run, so a fixture written twice is the same
 * file. */

import {
  PDFArray,
  PDFDocument,
  PDFName,
  PDFNull,
  PDFString,
  StandardFontEmbedder,
  StandardFonts,
  clip,
  degrees,
  endPath,
  grayscale,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  type PDFFont,
} from "pdf-lib";
import { solidPng } from "./png";

export const PAGE_W = 612;
export const PAGE_H = 792;

export type Face =
  "regular" | "bold" | "italic" | "boldItalic" | "mono" | "symbol" | "dingbats";

const FONTS: Record<Face, StandardFonts> = {
  regular: StandardFonts.Helvetica,
  bold: StandardFonts.HelveticaBold,
  italic: StandardFonts.HelveticaOblique,
  boldItalic: StandardFonts.HelveticaBoldOblique,
  mono: StandardFonts.Courier,
  symbol: StandardFonts.Symbol,
  dingbats: StandardFonts.ZapfDingbats,
};

export interface Style {
  size?: number;
  face?: Face;
  /** Points above the baseline the run is set on, as `Ts` raises a
   *  superscript. Negative for a subscript. */
  rise?: number;
  /** Set up the page: a table turned to fit it reads so. */
  up?: boolean;
}

type Op =
  /** `x` is a position, or `{ gap }` past where the run before it ends. */
  | {
      kind: "text";
      x: number | { gap: number };
      /** Where the run is drawn: its baseline, raised. */
      y: number;
      /** The baseline it is raised off, which a run after it continues. */
      base: number;
      text: string;
      size: number;
      face: Face;
      up?: boolean;
    }
  | {
      kind: "image";
      x: number;
      y: number;
      w: number;
      h: number;
      px: [number, number];
    }
  | { kind: "link"; x: number; y: number; w: number; h: number; url: string }
  | {
      kind: "goto";
      x: number;
      y: number;
      w: number;
      h: number;
      to: Place;
    }
  /** A filled box: a line drawn as one, or the shade behind a cell. */
  | { kind: "fill"; x: number; y: number; w: number; h: number; shade: number }
  | { kind: "stroke"; x: number; y: number; to: [number, number] }
  | { kind: "clip"; x: number; y: number; w: number; h: number }
  | { kind: "unclip" }
  | { kind: "undecodable"; x: number; y: number; w: number; h: number }
  | {
      kind: "inline";
      x: number;
      y: number;
      w: number;
      h: number;
      px: number;
      mask: boolean;
      shade: number;
    };

/** How wide `text` is set, in points: for a case that places one run where
 *  another ends, as a column's edge does. */
export function widthOf(
  text: string,
  size: number = BODY,
  face: Face = "regular",
): number {
  // pdf-lib's own names for the standard faces, which `StandardFonts`
  // spells out the same strings of.
  const name = FONTS[face] as unknown as Parameters<
    typeof StandardFontEmbedder.for
  >[0];
  return StandardFontEmbedder.for(name).widthOfTextAtSize(text, size);
}

/** The body size every case sets its paragraphs in, unless it says otherwise. */
export const BODY = 10;
/** Baseline to baseline within a paragraph. */
export const LEADING = 12;
/** Baseline to baseline across a paragraph break: an ink gap far over the
 *  1.1 × line height that ends a paragraph. */
export const PARAGRAPH = 24;

/** What a case draws on one page. Records, then `buildPdf` lays it out. */
export class Pen {
  readonly ops: Op[] = [];

  /** One run of text, baseline at `y`. Returns `y`, for chaining. */
  text(x: number, y: number, text: string, style: Style = {}): number {
    this.ops.push({
      kind: "text",
      x,
      y: y - (style.rise ?? 0),
      base: y,
      text,
      size: style.size ?? BODY,
      face: style.face ?? "regular",
      up: style.up,
    });
    return y;
  }

  /** A run on the previous run's baseline, `gap` points past its end: for
   *  two runs of one line at a chosen distance apart. */
  then(gap: number, text: string, style: Style = {}): void {
    const last = this.ops.findLast((op) => op.kind === "text");
    if (!last) throw new Error("`then` needs a run before it");
    this.ops.push({
      kind: "text",
      x: { gap },
      y: last.base - (style.rise ?? 0),
      base: last.base,
      text,
      size: style.size ?? BODY,
      face: style.face ?? "regular",
    });
  }

  /** Lines stacked `leading` apart, the first baseline at `y`. Returns the
   *  last line's baseline. */
  lines(
    x: number,
    y: number,
    texts: string[],
    style: Style & { leading?: number } = {},
  ): number {
    const leading = style.leading ?? LEADING;
    texts.forEach((t, i) => this.text(x, y + i * leading, t, style));
    return y + (texts.length - 1) * leading;
  }

  /** A solid image of `px` pixels drawn into the box at (`x`, `y`), top-left. */
  image(
    x: number,
    y: number,
    w: number,
    h: number,
    px: [number, number],
  ): void {
    this.ops.push({ kind: "image", x, y, w, h, px });
  }

  /** An image whose data is not a JPEG though it says it is, drawn into the
   *  box at (`x`, `y`), top-left: one pdf.js cannot hand over the pixels of,
   *  so the reader renders the page under it instead. Drawn after
   *  everything else on the page, as inline images are. */
  undecodable(x: number, y: number, w: number, h: number): void {
    this.ops.push({ kind: "undecodable", x, y, w, h });
  }

  /** An inline image (`BI … EI`) of `px` × `px` pixels, drawn into the box
   *  at (`x`, `y`), top-left, between its own save and restore: the shape
   *  pdf.js merges into one operator when ten or more come in a row. A
   *  `mask` is a stencil painted black, which the same `shade` makes the
   *  same image -- pdf.js then repeats one mask rather than group several.
   *  Drawn after everything else on the page. */
  inline(
    x: number,
    y: number,
    w: number,
    h: number,
    { px = 16, mask = false, shade = 0 } = {},
  ): void {
    this.ops.push({ kind: "inline", x, y, w, h, px, mask, shade });
  }

  /** A hairline from (`x`, `y`) to (`x1`, `y1`). */
  stroke(x: number, y: number, x1: number, y1: number): void {
    this.ops.push({ kind: "stroke", x, y, to: [x1, y1] });
  }

  /** A box filled gray at (`x`, `y`), top-left: `shade` 0 is black. */
  fill(x: number, y: number, w: number, h: number, shade = 0): void {
    this.ops.push({ kind: "fill", x, y, w, h, shade });
  }

  /** What `draw` draws, seen only inside the box at (`x`, `y`), top-left.
   *  Inline images are not held to it: they are drawn after the rest. */
  clipped(x: number, y: number, w: number, h: number, draw: Draw): void {
    this.ops.push({ kind: "clip", x, y, w, h });
    draw(this);
    this.ops.push({ kind: "unclip" });
  }

  /** A link annotation over the box at (`x`, `y`), top-left. */
  link(x: number, y: number, w: number, h: number, url: string): void {
    this.ops.push({ kind: "link", x, y, w, h, url });
  }

  /** A link annotation over the box at (`x`, `y`), top-left, to a place in
   *  the document. */
  goto(x: number, y: number, w: number, h: number, to: Place): void {
    this.ops.push({ kind: "goto", x, y, w, h, to });
  }
}

/** A place in the document a link goes to: page `page`, 1-based, at
 *  (`left`, `top`) in the analysis frame -- either left out where the link
 *  does not say -- as an `XYZ` destination, or `Fit` with neither. Given a
 *  `name`, the link names it and the document's table of names says where
 *  it is, as LaTeX writes its links; else the link holds the place. */
export interface Place {
  page: number;
  left?: number;
  top?: number;
  name?: string;
}

export type Draw = (pen: Pen) => void;

async function fonts(doc: PDFDocument): Promise<Record<Face, PDFFont>> {
  const entries = await Promise.all(
    (Object.keys(FONTS) as Face[]).map(
      async (f) => [f, await doc.embedFont(FONTS[f])] as const,
    ),
  );
  return Object.fromEntries(entries) as Record<Face, PDFFont>;
}

const hex = (n: number) => n.toString(16).padStart(2, "0");

/** The content-stream operators for one inline image, in hex. A mask's
 *  rows are bits padded to a byte, a clear bit painted; its `shade` sets
 *  which bits are, so that two shades are two images. */
function inlineImage(op: Extract<Op, { kind: "inline" }>): string {
  const { x, y, w, h, px, mask, shade } = op;
  const row = mask
    ? hex(shade & 0xff).repeat(Math.ceil(px / 8))
    : [90, 120, 160].map(hex).join("").repeat(px);
  const kind = mask ? "/IM true" : "/CS /RGB /BPC 8";
  return (
    `q ${w} 0 0 ${h} ${x} ${PAGE_H - y - h} cm\n` +
    `BI /W ${px} /H ${px} ${kind} /F /AHx ID\n${row.repeat(px)}>\nEI Q\n`
  );
}

export async function buildPdf(
  pages: Draw[],
): Promise<Uint8Array<ArrayBuffer>> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const faces = await fonts(doc);
  // Every page made before any is drawn on: a link can go to a page after
  // its own.
  const made = pages.map(() => doc.addPage([PAGE_W, PAGE_H]));
  const names = new Map<string, PDFArray>();
  const destination = (to: Place) => {
    const at = made[to.page - 1].ref;
    if (to.left === undefined && to.top === undefined)
      return doc.context.obj([at, PDFName.of("Fit")]);
    return doc.context.obj([
      at,
      PDFName.of("XYZ"),
      to.left ?? PDFNull,
      to.top === undefined ? PDFNull : PAGE_H - to.top,
      PDFNull,
    ]);
  };
  for (const [n, draw] of pages.entries()) {
    const pen = new Pen();
    draw(pen);
    const page = made[n];
    let end = 0;
    let inline = "";
    for (const op of pen.ops) {
      if (op.kind === "text") {
        const font = faces[op.face];
        const x = typeof op.x === "number" ? op.x : end + op.x.gap;
        page.drawText(op.text, {
          x,
          y: PAGE_H - op.y,
          size: op.size,
          font,
          ...(op.up && { rotate: degrees(90) }),
        });
        end = x + font.widthOfTextAtSize(op.text, op.size);
      } else if (op.kind === "image") {
        const img = await doc.embedPng(solidPng(op.px[0], op.px[1]));
        page.drawImage(img, {
          x: op.x,
          y: PAGE_H - op.y - op.h,
          width: op.w,
          height: op.h,
        });
      } else if (op.kind === "fill") {
        page.drawRectangle({
          x: op.x,
          y: PAGE_H - op.y - op.h,
          width: op.w,
          height: op.h,
          color: grayscale(op.shade),
        });
      } else if (op.kind === "stroke") {
        page.drawLine({
          start: { x: op.x, y: PAGE_H - op.y },
          end: { x: op.to[0], y: PAGE_H - op.to[1] },
          thickness: 0.5,
        });
      } else if (op.kind === "clip") {
        page.pushOperators(
          pushGraphicsState(),
          rectangle(op.x, PAGE_H - op.y - op.h, op.w, op.h),
          clip(),
          endPath(),
        );
      } else if (op.kind === "unclip") {
        page.pushOperators(popGraphicsState());
      } else if (op.kind === "inline") {
        inline += inlineImage(op);
      } else if (op.kind === "undecodable") {
        const image = doc.context.register(
          doc.context.stream(new Uint8Array(400).fill(7), {
            Type: "XObject",
            Subtype: "Image",
            Width: 64,
            Height: 64,
            ColorSpace: "DeviceRGB",
            BitsPerComponent: 8,
            Filter: "DCTDecode",
          }),
        );
        const name = page.node.newXObject("Im", image).toString();
        inline += `q ${op.w} 0 0 ${op.h} ${op.x} ${PAGE_H - op.y - op.h} cm ${name} Do Q\n`;
      } else if (op.kind === "goto") {
        const { to } = op;
        if (to.name) names.set(to.name, destination(to));
        const annot = doc.context.register(
          doc.context.obj({
            Type: "Annot",
            Subtype: "Link",
            Rect: [op.x, PAGE_H - op.y - op.h, op.x + op.w, PAGE_H - op.y],
            Border: [0, 0, 0],
            Dest: to.name ? PDFString.of(to.name) : destination(to),
          }),
        );
        page.node.addAnnot(annot);
      } else {
        const annot = doc.context.register(
          doc.context.obj({
            Type: "Annot",
            Subtype: "Link",
            Rect: [op.x, PAGE_H - op.y - op.h, op.x + op.w, PAGE_H - op.y],
            Border: [0, 0, 0],
            A: { Type: "Action", S: "URI", URI: PDFString.of(op.url) },
          }),
        );
        page.node.addAnnot(annot);
      }
    }
    if (inline)
      page.node.addContentStream(
        doc.context.register(doc.context.stream(inline)),
      );
  }
  if (names.size) {
    // The names in a name tree are sorted, and pdf.js looks them up so.
    const sorted = [...names].sort(([a], [b]) => (a < b ? -1 : 1));
    doc.catalog.set(
      PDFName.of("Names"),
      doc.context.obj({
        Dests: doc.context.obj({
          Names: sorted.flatMap(([name, dest]) => [PDFString.of(name), dest]),
        }),
      }),
    );
  }
  const bytes = await doc.save();
  return new Uint8Array(bytes);
}
