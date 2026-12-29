/** What `readPage` hands back beyond the blocks the drawn cases check: the
 *  style of a font still loading, and the pixels of a fallback picture.
 *
 * pdf.js registers a font only once the browser has loaded it, which can
 * be after the operator list that sent it has come back. The drawn cases
 * cannot catch a reader that asks too soon -- their standard faces are
 * never embedded, so there is nothing to wait for -- so that one runs over
 * a stand-in page. */

import { OPS } from "pdfjs-dist";
import { expect, test, vi } from "vitest";
import { openPdf, type PDFPageProxy } from "src/lib/pdf";
import { readPage } from "src/lib/read";
import { structure } from "src/lib/structure";
import { buildPdf } from "./fixtures/pdf";

const H = 792;

/** pdf.js's store of decoded things, holding nothing, ever: what a page
 *  whose objects never arrive looks like. */
const nothing = {
  has: () => false,
  get: (id: string, callback?: (data: unknown) => void) => {
    if (!callback) throw new Error(`${id} has not resolved yet`);
  },
};

/** A letter page with nothing on it, standing in for pdf.js's, with any
 *  of its parts replaced. */
function standIn(over: Record<string, unknown>): PDFPageProxy {
  const viewport = ({ scale = 1 }: { scale?: number } = {}) => ({
    width: 612 * scale,
    height: H * scale,
    transform: [scale, 0, 0, -scale, 0, H * scale],
    convertToViewportPoint: (x: number, y: number) => [
      x * scale,
      (H - y) * scale,
    ],
  });
  return {
    pageNumber: 1,
    commonObjs: nothing,
    objs: nothing,
    getViewport: viewport,
    getOperatorList: async () => ({ fnArray: [], argsArray: [] }),
    getTextContent: async () => ({ items: [], styles: {} }),
    getAnnotations: async () => [],
    render: () => ({ promise: Promise.resolve() }),
    cleanup: () => true,
    ...over,
  } as unknown as PDFPageProxy;
}

/** A page of one line, "Safety Rules", in a bold face whose name says
 *  nothing about its weight -- only the font object does -- and which pdf.js
 *  registers `delay` ms after it is first asked for. */
function pageWithLateFont(delay: number): PDFPageProxy {
  const font = { name: "ABCDEF+Face2", bold: true };
  let arrived = false;
  const commonObjs = {
    has: (id: string) => id === "g_d0_f1" && arrived,
    get(id: string, callback?: (data: unknown) => void) {
      if (callback) {
        setTimeout(() => {
          arrived = true;
          callback(font);
        }, delay);
        return undefined;
      }
      if (!arrived) throw new Error(`${id} has not resolved yet`);
      return font;
    },
  };
  return standIn({
    commonObjs,
    getTextContent: async () => ({
      items: [
        {
          str: "Safety Rules",
          transform: [16, 0, 0, 16, 72, 700],
          width: 100,
          height: 16,
          fontName: "g_d0_f1",
          dir: "ltr",
          hasEOL: false,
        },
      ],
      styles: {
        g_d0_f1: { ascent: 0.9, descent: -0.2, vertical: false },
      },
    }),
  });
}

test("a font still loading is waited for, not read as regular", async () => {
  const { page } = await readPage(pageWithLateFont(50));
  expect(page.lines).toHaveLength(1);
  expect(page.lines[0]).toMatchObject({
    text: "Safety Rules",
    font: "Face2",
    bold: true,
  });
});

test("a glyph named only by a control character is written as U+FFFD, in place", async () => {
  const run = (str: string, y: number) => ({
    str,
    transform: [12, 0, 0, 12, 72, y],
    width: 100,
    height: 12,
    fontName: "g_d0_f1",
    dir: "ltr",
    hasEOL: false,
  });
  const { page } = await readPage(
    standIn({
      getTextContent: async () => ({
        // A bracket from a math face between two words, one such glyph on
        // a line of its own, and a line with none.
        items: [
          run("Radiative\u0000 transfer\u001b", 700),
          run("\u0001", 650),
          run("where the constants are arbitrary", 600),
        ],
        styles: { g_d0_f1: { ascent: 0.9, descent: -0.2, vertical: false } },
      }),
    }),
  );
  expect(page.lines.map((line) => line.text)).toEqual([
    "Radiative\uFFFD transfer\uFFFD",
    "\uFFFD",
    "where the constants are arbitrary",
  ]);
});

test("a face that sets only private-use glyphs on a page is an icon font, and is left out; mathematics and symbols are not", async () => {
  const faces: Record<string, string> = {
    g_d0_f1: "ABCDEF+PalatinoETW02-Roman",
    g_d0_f2: "hssCustom",
    g_d0_f3: "CMEX10",
    g_d0_f4: "Symbol",
    g_d0_f5: "Custom",
    // One font carried twice, the second copy setting only its private-use
    // figures: the font sets words, so it is no icon font.
    g_d0_f6: "MyriadPro-BoldSemiCn",
    g_d0_f7: "MyriadPro-BoldSemiCn",
  };
  const run = (str: string, x: number, y: number, fontName: string) => ({
    str,
    transform: [12, 0, 0, 12, x, y],
    width: 12 * [...str].length * 0.5,
    height: 12,
    fontName,
    dir: "ltr",
    hasEOL: false,
  });
  const style = { ascent: 0.9, descent: -0.2, vertical: false };
  const { page } = await readPage(
    standIn({
      commonObjs: {
        has: (id: string) => id in faces,
        get: (id: string) => ({ name: faces[id] }),
      },
      getTextContent: async () => ({
        items: [
          // A contents line with the link arrow a web reader prints after
          // it, and a line with only the arrow.
          run("1.1 What Is AI? 1", 72, 700, "g_d0_f1"),
          run("", 180, 700, "g_d0_f2"),
          run("", 72, 650, "g_d0_f2"),
          // A bracket piece from a math extension face, alone in it.
          run("", 72, 600, "g_d0_f3"),
          // Word's Symbol face: its alpha is private-use.
          run("", 72, 550, "g_d0_f4"),
          // A face that sets a letter as well is not an icon font.
          run(" x", 72, 500, "g_d0_f5"),
        ],
        styles: Object.fromEntries(Object.keys(faces).map((f) => [f, style])),
      }),
    }),
  );
  expect(page.lines.map((line) => line.text)).toEqual([
    "1.1 What Is AI? 1",
    "",
    "",
    " x",
  ]);
});

test("Chinese type has a space only where the page sets one apart", async () => {
  // At 12 points a character is 12 wide, and what is left of a run's width
  // is its spaces'.
  const run = (str: string, x: number, y: number, width: number) => ({
    str,
    transform: [12, 0, 0, 12, x, y],
    width,
    height: 12,
    fontName: "g_d0_f1",
    dir: "ltr",
    hasEOL: false,
  });
  const { page } = await readPage(
    standIn({
      getTextContent: async () => ({
        items: [
          // Set loose, a seventh of an em between characters.
          run("主 营 业务收入", 72, 700, 6 * 12 + 2 * 1.7),
          // Two names, half an em apart: in one run, and in two.
          run("车玉明 董海峻", 72, 650, 6 * 12 + 6),
          run("车玉明", 72, 600, 36),
          run("董海峻", 114, 600, 36),
          // A word spread out to its column's width, in one run and in two.
          run("名 称", 72, 550, 24 + 9),
          run("名", 72, 500, 12),
          run("称", 91, 500, 12),
          // Two runs that a kerned pair leaves a little apart.
          run("业务", 72, 450, 24),
          run("收入", 98.5, 450, 24),
          // A number keeps its spaces.
          run("自 2024 年起", 72, 400, 3 * 12 + 24 + 8),
        ],
        styles: { g_d0_f1: { ascent: 0.9, descent: -0.2, vertical: false } },
      }),
    }),
  );
  expect(page.lines.map((line) => line.text)).toEqual([
    "主营业务收入",
    "车玉明 董海峻",
    "车玉明 董海峻",
    "名称",
    "名称",
    "业务收入",
    "自 2024 年起",
  ]);
  // The end of a line is no space.
  const line = { ...page.lines[0], box: { x: 72, y: 80, w: 72, h: 11 } };
  const below = { ...line, text: "增长", box: { ...line.box, y: 94 } };
  const { pages } = structure([{ ...page, lines: [line, below] }]);
  expect(pages[0].blocks.map((block) => block.text)).toEqual([
    "主营业务收入增长",
  ]);
});

test("a cell's lines in Chinese are one text where they wrap, and apart where each is an entry", async () => {
  const run = (str: string, x: number, y: number) => ({
    str,
    transform: [12, 0, 0, 12, x, y],
    width: 12 * str.length,
    height: 12,
    fontName: "g_d0_f1",
    dir: "ltr",
    hasEOL: false,
  });
  // Two rows of two cells, 100 wide and 40 high, down from 700.
  const lines = [
    ...[700, 660, 620].map((y) => [0, 72, y, 1, 272, y]),
    ...[72, 172, 272].map((x) => [0, x, 700, 1, x, 620]),
  ];
  const { page } = await readPage(
    standIn({
      getOperatorList: async () => ({
        fnArray: lines.map(() => OPS.constructPath),
        argsArray: lines.map((path) => [OPS.stroke, [new Float32Array(path)]]),
      }),
      getTextContent: async () => ({
        items: [
          run("阶段", 78, 676),
          run("数据仓库使用", 178, 684),
          run("情况", 178, 668),
          run("成熟", 78, 636),
          run("计分卡", 178, 644),
          run("数据仓库和报表", 178, 628),
        ],
        styles: { g_d0_f1: { ascent: 0.9, descent: -0.2, vertical: false } },
      }),
    }),
  );
  const said = page.tables![0].rows.map((row) =>
    row.map((cell) => cell.map((span) => span.text).join("")),
  );
  expect(said).toEqual([
    ["阶段", "数据仓库使用情况"],
    ["成熟", "计分卡 数据仓库和报表"],
  ]);
});

/** The RGB of the pixel at (`x`, `y`) in a PNG. */
async function pixel(png: ArrayBuffer, x: number, y: number) {
  const bitmap = await createImageBitmap(new Blob([png]));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(bitmap, 0, 0);
  return [...ctx.getImageData(x, y, 1, 1).data.slice(0, 3)];
}

test("a picture with no pixels of its own is the page under it, in place", async () => {
  // The right half of the undecodable image's box is a solid picture, drawn
  // first; the left half is the page.
  const bytes = await buildPdf([
    (pen) => {
      pen.image(122, 100, 50, 100, [100, 60]);
      pen.undecodable(72, 100, 100, 100);
    },
  ]);
  const task = openPdf(bytes);
  try {
    const pdf = await task.promise;
    const { page, figures } = await readPage(await pdf.getPage(1));
    expect(page.pictures.map((p) => p.px)).toEqual([
      [100, 200],
      [300, 300],
    ]);
    const fallback = figures[1].bytes;
    // 3 pixels a point: the solid picture starts 150 pixels in.
    expect(await pixel(fallback, 146, 150)).toEqual([255, 255, 255]);
    expect(await pixel(fallback, 154, 150)).toEqual([90, 120, 160]);
  } finally {
    await task.destroy();
  }
});

test("images that never arrive are waited for together, not in turn", async () => {
  // Three images, each a box of the page, whose pixels pdf.js never sends.
  const ids = ["img_p0_1", "img_p0_2", "img_p0_3"];
  const page = standIn({
    getOperatorList: async () => ({
      fnArray: ids.flatMap(() => [
        OPS.save,
        OPS.transform,
        OPS.paintImageXObject,
        OPS.restore,
      ]),
      argsArray: ids.flatMap((id, i) => [
        null,
        [100, 0, 0, 100, 72 + i * 150, 500],
        [id, 64, 64],
        null,
      ]),
    }),
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  let read: Promise<Awaited<ReturnType<typeof readPage>>>;
  try {
    read = readPage(page);
    // One wait's length: enough for all three, if they are waited for at
    // once, and for the first alone if one after another.
    await vi.advanceTimersByTimeAsync(15_000);
  } finally {
    vi.useRealTimers();
  }
  // Waited for in turn, the second wait is a fake timer that never fires
  // now, and the reading never ends: the test's own timeout says so. What
  // is left after the waits -- the page rendered once, three fallbacks cut
  // from it and encoded -- is three seconds on a machine held to two cores
  // and busy besides, so it is awaited, not polled for against a clock it
  // ran past.
  expect((await read).page.pictures).toHaveLength(3);
});
