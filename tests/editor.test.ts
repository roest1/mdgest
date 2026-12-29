/** The editor over the real engine, at the address it is opened on: one
 *  the workspace holds opens as a tab, and one it does not -- mistyped, or
 *  kept from before a document went -- is let go of rather than opened. An
 *  open document's pages are drawn in the PDF pane, through pdf.js.
 *
 * As in `landing.test.ts`, nothing is mocked between the page and OPFS. The
 * workspace is committed through the engine, and the browser's copy of it
 * discarded before and after each test, so each starts from nothing. */

import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { createRoot, type Root } from "react-dom/client";
import { createElement } from "react";
import { RouterProvider, createMemoryRouter } from "react-router";
import { READER } from "src/lib/analysis";
import { commitEdits, saved } from "src/lib/editing";
import { engine } from "src/lib/engine";
import type * as Opfs from "src/lib/opfs";
import { useEditor, type Reading } from "src/lib/store";
import { cacheDir } from "src/lib/workspace";
import { ACTIONS_OUT as OUT } from "src/components/editor/blocks";
import { inView, layout } from "src/components/editor/column";
import Editor from "src/routes/Editor";
// The app's own layout: which panes are hidden, and what scrolls.
import "src/index.css";
import { Client, pdfOf, type PdfExtras } from "./harness";
import { prose, TOP, X } from "./cases/text";
import { buildPdf, PARAGRAPH, type Pen } from "./fixtures/pdf";

let root: Root | null = null;
let host: HTMLElement | null = null;
let router: ReturnType<typeof createMemoryRouter> | null = null;

/** The editor at `path`, routed as the app routes it. */
function mount(path: string): void {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  router = createMemoryRouter(
    [
      { path: "/edit", element: createElement(Editor) },
      { path: "/edit/*", element: createElement(Editor) },
    ],
    { initialEntries: ["/", path], initialIndex: 1 },
  );
  root.render(createElement(RouterProvider, { router }));
}

// Wide enough for the explorer, both panes and the PDF pane's sidebar, as
// on the desktops and tablets the editor is for.
beforeAll(() => page.viewport(1280, 800));

/** The browser's workspace, staged on a first look and discarded, which
 *  empties OPFS. */
async function discard(): Promise<void> {
  await engine.stageView();
  await engine.discardWorkspace();
}

// Before as well as after: test files share one OPFS, and one that runs
// earlier, like `stage.test.ts`, may leave a workspace of its own behind.
beforeEach(discard);

afterEach(async () => {
  root?.unmount();
  host?.remove();
  root = host = router = null;
  // What the page draws is the editor's, not a document's, and outlives
  // the mount.
  useEditor.getState().setBoxes({ text: true, images: true });
  useEditor.getState().setIndices(true);
  useEditor.getState().deselect();
  await discard();
});

/** A workspace of `files`, committed. A name alone is a file whose bytes
 *  are its name: enough to list and open, not to draw. */
async function workspace(...files: (string | File)[]): Promise<void> {
  await engine.stage(
    files.map((f) => (typeof f === "string" ? new File([f], f) : f)),
  );
  await engine.commit();
}

/** US Letter, in points. */
const LETTER: [number, number] = [612, 792];

/** `a.pdf`, of `pages` letter pages, with `extras`. */
const pdf = (pages: number, extras?: PdfExtras) =>
  new File([pdfOf(Array(pages).fill(LETTER), extras)], "a.pdf");

/** The page the PDF pane says is current, once it says `n`. */
const onPage = (n: number) =>
  expect.element(page.getByLabelText("Page")).toHaveValue(String(n));

/** The PDF pane's three dots: the first of the two panes' menus. */
const pdfMenu = () => page.getByTitle("More").first();

/** The pages laid out in the PDF pane, and how many of them are drawn. */
const laidOut = () => document.querySelectorAll("[data-paper]").length;
const drawn = () => document.querySelectorAll("[data-paper] canvas").length;

/** Until the PDF pane has drawn a page. Longer than a poll's own second:
 *  the first document a test run opens starts pdf.js's worker. */
const pagesDrawn = () =>
  expect.poll(drawn, { timeout: 15_000 }).toBeGreaterThan(0);

/** The open tabs, by the id each one's title carries. */
const tabs = () =>
  Array.from(document.querySelectorAll('[role="tab"]')).map((t) =>
    t.getAttribute("title"),
  );

test("a document the workspace holds opens as a tab", async () => {
  await workspace("a.pdf", "deep/b.pdf");
  mount("/edit/deep/b");
  await expect.poll(tabs).toEqual(["deep/b"]);
  expect(router!.state.location.pathname).toBe("/edit/deep/b");
});

test("the autosave note stays clear of export, however long the workspace's name", async () => {
  await workspace("a.pdf");
  // As wide as the name is ever drawn: it is cut off past 24rem.
  await engine.renameWorkspace(
    "A workspace with a name long enough to be cut off",
  );
  mount("/edit");
  const note = page.getByText("Autosaved in this browser · export to keep it");
  const exportButton = page.getByRole("button", { name: "export" });
  // The narrowest window it is shown in, where it comes closest.
  await expect.element(note).toBeVisible();
  expect(note.element().getBoundingClientRect().right).toBeLessThan(
    exportButton.element().getBoundingClientRect().left,
  );
  // Any narrower, and it is not shown at all.
  await page.viewport(1279, 800);
  try {
    await expect.element(note).not.toBeVisible();
  } finally {
    await page.viewport(1280, 800);
  }
});

test("an address the workspace does not hold opens nothing, and says so", async () => {
  await workspace("a.pdf");
  mount("/edit/gone/missing");
  await expect.element(page.getByText("No such document")).toBeVisible();
  await expect.element(page.getByText("gone/missing")).toBeVisible();
  expect(router!.state.location.pathname).toBe("/edit");
  expect(tabs()).toEqual([]);
  // In place of the address, so Back does not return to it.
  expect(router!.state.historyAction).toBe("REPLACE");
});

test("an open document's pages are laid out, and the ones in view drawn", async () => {
  await workspace(new File([pdfOf([LETTER, LETTER, LETTER])], "a.pdf"));
  mount("/edit/a");
  await expect.element(page.getByText("/ 3")).toBeVisible();
  expect(laidOut()).toBe(3);
  await pagesDrawn();
  await expect.element(page.getByLabelText("Page")).toHaveValue("1");
});

test("the zoom steps from the fit, and two-page view pairs the pages", async () => {
  await workspace(new File([pdfOf([LETTER, LETTER, LETTER])], "a.pdf"));
  mount("/edit/a");
  await pagesDrawn();
  const width = () =>
    document.querySelector<HTMLElement>("[data-paper]")!.offsetWidth;
  const before = width();
  await page.getByTitle("Zoom in").click();
  await expect.poll(width).toBeGreaterThan(before);

  await pdfMenu().click();
  await page.getByRole("menuitemcheckbox", { name: "Two page view" }).click();
  // Three pages in two rows: the first two side by side, the third alone.
  await expect
    .poll(
      () =>
        document.querySelector("[data-paper]")!.parentElement!.children.length,
    )
    .toBe(2);
});

test("a page typed into the bar is the one it shows, however short the pages", () => {
  // Twelve Letter pages at 25%: rows about 264px tall, and a 900px view
  // whose probe, a third of the way down, falls in the row after the top one.
  const rows = layout(
    Array(12).fill({ w: 612, h: 792 }),
    0.25 * (96 / 72),
    false,
  );
  const top = rows[4].top - 8; // where `goTo(5)` scrolls
  expect(inView(rows, top, 900, false).current).toBe(5);
  // A tall page holding the probe, with the next starting below it, stays.
  const tall = layout(Array(3).fill({ w: 612, h: 792 }), 1.5, false);
  expect(inView(tall, tall[0].top + 200, 900, false).current).toBe(1);
});

test("fitted, two-page view fits both pages in the pane", async () => {
  await workspace(pdf(4));
  mount("/edit/a");
  await pagesDrawn();
  const zoom = () => document.querySelector("[data-paper]")!.clientWidth;
  const single = zoom();
  await pdfMenu().click();
  await page.getByRole("menuitemcheckbox", { name: "Two page view" }).click();
  await expect.poll(zoom).toBeLessThan(single);
  // Nothing to scroll sideways to.
  const column = document
    .querySelector("[data-paper]")!
    .closest(".overflow-auto")!;
  expect(column.scrollWidth).toBeLessThanOrEqual(column.clientWidth);
});

test("two-page view goes back to fitting, whatever zoom was picked", async () => {
  await workspace(pdf(4));
  mount("/edit/a");
  await pagesDrawn();
  await page.getByTitle("Zoom in").click();
  await page.getByTitle("Zoom in").click();
  await pdfMenu().click();
  await page.getByRole("menuitemcheckbox", { name: "Two page view" }).click();
  const column = () =>
    document.querySelector("[data-paper]")!.closest(".overflow-auto")!;
  await expect
    .poll(() => column().scrollWidth <= column().clientWidth)
    .toBe(true);
});

test("dragging the split moves the pages with it, and draws them once, after", async () => {
  await workspace(pdf(4));
  mount("/edit/a");
  await pagesDrawn();
  const paper = () => document.querySelector<HTMLElement>("[data-paper]")!;
  // Every canvas put into the first page's slot is one drawing of it.
  let drawings = 0;
  new MutationObserver(() => drawings++).observe(paper().firstElementChild!, {
    childList: true,
  });
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  const divider = document.querySelector('[role="separator"]')!;
  const widths: number[] = [paper().offsetWidth];
  // A step a frame, as a drag moves it: each one re-lays the page by the
  // frame after, well inside the beat a drawing waits for.
  for (let i = 0; i < 4; i++) {
    divider.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }),
    );
    await frame();
    await frame();
    widths.push(paper().offsetWidth);
  }
  for (let i = 1; i < widths.length; i++)
    expect(widths[i]).toBeLessThan(widths[i - 1]);
  expect(drawings).toBe(0);
  await expect.poll(() => drawings).toBe(1);
});

test("the sidebar slides in, the pages follow it every frame, and both are drawn after", async () => {
  await workspace(pdf(4));
  mount("/edit/a");
  await pagesDrawn();
  const paper = () => document.querySelector<HTMLElement>("[data-paper]")!;
  // Every canvas put into the first page's slot is one drawing of it.
  let drawings = 0;
  new MutationObserver(() => drawings++).observe(paper().firstElementChild!, {
    childList: true,
  });
  const thumbs = () =>
    document.querySelectorAll('[role="tabpanel"] canvas').length;
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  const widths: number[] = [paper().offsetWidth];
  await page.getByTitle("Show sidebar").click();
  for (let i = 0; i < 5; i++) {
    await frame();
    widths.push(paper().offsetWidth);
  }
  // Narrower a step at a time, not all at once -- each frame's re-lay lands
  // after that frame's callback, so a reading can repeat -- and nothing
  // drawn meanwhile.
  const steps = widths.filter((w, i) => i === 0 || w !== widths[i - 1]);
  expect(steps.length).toBeGreaterThanOrEqual(4);
  for (let i = 1; i < steps.length; i++)
    expect(steps[i]).toBeLessThan(steps[i - 1]);
  expect(drawings).toBe(0);
  expect(thumbs()).toBe(0);
  await expect.poll(() => drawings).toBe(1);
  await expect.poll(thumbs).toBeGreaterThan(0);
});

test("the explorer slides away, and the pages follow it every frame and are drawn after", async () => {
  await workspace(pdf(4));
  mount("/edit/a");
  await pagesDrawn();
  const paper = () => document.querySelector<HTMLElement>("[data-paper]")!;
  let drawings = 0;
  new MutationObserver(() => drawings++).observe(paper().firstElementChild!, {
    childList: true,
  });
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  const widths: number[] = [paper().offsetWidth];
  await page.getByTitle("Hide explorer").click();
  for (let i = 0; i < 5; i++) {
    await frame();
    widths.push(paper().offsetWidth);
  }
  // Wider a step at a time, as the split widens with the editor.
  const steps = widths.filter((w, i) => i === 0 || w !== widths[i - 1]);
  expect(steps.length).toBeGreaterThanOrEqual(4);
  for (let i = 1; i < steps.length; i++)
    expect(steps[i]).toBeGreaterThan(steps[i - 1]);
  expect(drawings).toBe(0);
  await expect.poll(() => drawings).toBe(1);
});

test("a picked zoom is drawn again on a screen of another pixel density", async () => {
  // The queries the pane asks the ratio through, so a change of screen can
  // be announced on them; and the ratio itself, put back after.
  const queries: MediaQueryList[] = [];
  const matchMedia = window.matchMedia.bind(window);
  const spy = vi.spyOn(window, "matchMedia").mockImplementation((q: string) => {
    const mql = matchMedia(q);
    if (q.includes("dppx")) queries.push(mql);
    return mql;
  });
  const ratio = Object.getOwnPropertyDescriptor(window, "devicePixelRatio");
  try {
    await workspace(pdf(1));
    mount("/edit/a");
    await pagesDrawn();
    await page.getByTitle("Zoom in").click();
    const backing = () =>
      document.querySelector<HTMLCanvasElement>("[data-paper] canvas")!.width;
    const css = () =>
      document.querySelector<HTMLElement>("[data-paper]")!.clientWidth;
    await expect.poll(() => Math.abs(backing() - css())).toBeLessThan(2);

    Object.defineProperty(window, "devicePixelRatio", {
      value: 2,
      configurable: true,
    });
    for (const mql of [...queries]) mql.dispatchEvent(new Event("change"));
    await expect.poll(() => Math.abs(backing() - 2 * css())).toBeLessThan(3);
  } finally {
    spy.mockRestore();
    if (ratio) Object.defineProperty(window, "devicePixelRatio", ratio);
    else delete (window as { devicePixelRatio?: number }).devicePixelRatio;
  }
});

test("a long document holds only the pages near the view", async () => {
  await workspace(pdf(60));
  mount("/edit/a");
  await pagesDrawn();
  expect(laidOut()).toBeLessThan(10);
  const input = page.getByLabelText("Page");
  await input.fill("45");
  await userEvent.keyboard("{Enter}");
  await onPage(45);
  await expect
    .poll(() => document.querySelector('[data-paper="45"] canvas'))
    .not.toBeNull();
  expect(document.querySelector('[data-paper="1"]')).toBeNull();
  expect(laidOut()).toBeLessThan(10);
});

test("a file that is not a PDF opens to a word on why, not a spinner", async () => {
  await workspace("a.pdf");
  mount("/edit/a");
  await expect
    .element(
      page.getByText(
        "This file is damaged or is not a PDF, and could not be opened.",
        { exact: true },
      ),
    )
    .toBeVisible();
  expect(laidOut()).toBe(0);
  // Nor is it read: the markdown pane says why instead of spinning.
  await expect
    .element(
      page.getByText(
        "Not read: This file is damaged or is not a PDF, and could not be opened.",
      ),
    )
    .toBeVisible();
  expect(document.querySelector('[role="status"]')).toBeNull();
});

test("document properties are the file's own, and close again", async () => {
  await workspace(pdf(2, { info: { Title: "Pump manual", Author: "Acme" } }));
  mount("/edit/a");
  await pagesDrawn();
  await pdfMenu().click();
  await page.getByRole("menuitem", { name: "Document properties" }).click();
  const dialog = page.getByRole("dialog");
  await expect.element(dialog.getByText("Pump manual")).toBeVisible();
  await expect.element(dialog.getByText("Acme")).toBeVisible();
  await expect.element(dialog.getByText("a.pdf")).toBeVisible();
  await expect
    .element(dialog.getByText("8.50 × 11.00 in (portrait)"))
    .toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
});

test("document properties close from the backdrop, not from a selection dragged onto it", async () => {
  await workspace(pdf(1, { info: { Title: "Pump manual" } }));
  mount("/edit/a");
  await pagesDrawn();
  await pdfMenu().click();
  await page.getByRole("menuitem", { name: "Document properties" }).click();
  const dialog = page.getByRole("dialog");
  await expect.element(dialog).toBeVisible();
  const box = dialog.element() as HTMLDialogElement;
  const title = dialog.getByText("Pump manual").element();
  // Pressed on the title, let go of over the backdrop: the click is the
  // dialog's own, as a backdrop click is.
  title.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  box.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect(box.open).toBe(true);
  box.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  box.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await expect.element(dialog).not.toBeInTheDocument();
});

test("the thumbnails are drawn when shown, follow the page, and go to one", async () => {
  await workspace(pdf(10));
  mount("/edit/a");
  await pagesDrawn();
  const thumbs = () =>
    document.querySelectorAll('[role="tabpanel"] [data-page] canvas').length;
  // Hidden, none is drawn.
  expect(thumbs()).toBe(0);

  await page.getByTitle("Show sidebar").click();
  await expect.poll(thumbs).toBeGreaterThan(0);
  await page.getByTitle("Page 6").click();
  await onPage(6);
  await expect
    .element(page.getByTitle("Page 6"))
    .toHaveAttribute("aria-current", "page");
});

test("an outline entry goes to where it points", async () => {
  await workspace(
    pdf(10, {
      outline: [
        { title: "Intake", page: 4 },
        { title: "Outlet", page: 7 },
      ],
    }),
  );
  mount("/edit/a");
  await pagesDrawn();
  await page.getByTitle("Show sidebar").click();
  await page.getByRole("tab", { name: "Outline" }).click();
  await page.getByRole("button", { name: "Outlet" }).click();
  await onPage(7);
  await page.getByRole("button", { name: "Intake" }).click();
  await onPage(4);
});

test("a document with no outline has its tab, disabled", async () => {
  await workspace(pdf(2));
  mount("/edit/a");
  await pagesDrawn();
  await page.getByTitle("Show sidebar").click();
  await expect
    .element(page.getByTitle("This document has no outline"))
    .toBeDisabled();
});

// ---- the markdown pane ----------------------------------------------------

const GUIDE = "https://example.com/pumps/guide";

/** `a.pdf`: a title, three paragraphs -- the first a link to the guide --
 *  and a picture, drawn so the reader has something to read. */
const written = async (title = "Pump Care", name = "a.pdf") =>
  new File(
    [
      await buildPdf([
        (pen) => {
          pen.text(X, TOP, title, { size: 16, face: "bold" });
          pen.lines(X, TOP + PARAGRAPH, prose(3), { leading: PARAGRAPH });
          pen.link(X - 2, TOP + PARAGRAPH - 10, 420, 14, GUIDE);
          pen.image(X, TOP + 5 * PARAGRAPH, 200, 120, [100, 60]);
        },
      ]),
    ],
    name,
  );

/** Where `a`'s reading stands in the store. */
const readingOf = (doc = "a") => useEditor.getState().readings[doc];

/** The raw view's lines, as written. */
const sourceLines = () =>
  Array.from(document.querySelectorAll(".source > li")).map(
    (li) => li.textContent,
  );

test("an open document is read, and its markdown shown as it reads and as its source", async () => {
  await workspace(await written());
  mount("/edit/a");
  await expect
    .element(page.getByRole("heading", { name: "Pump Care" }), {
      timeout: 15_000,
    })
    .toBeVisible();
  await expect.element(page.getByText(prose(1)[0])).toBeVisible();
  // A link the document carries opens in a tab of its own, not over the
  // editor and every document open in it.
  const link = page.getByRole("link", { name: prose(1)[0] });
  await expect.element(link).toHaveAttribute("href", GUIDE);
  await expect.element(link).toHaveAttribute("target", "_blank");
  await expect.element(link).toHaveAttribute("rel", "noopener noreferrer");
  // The figure, from the workspace, at the size it is printed: 200pt wide
  // is 267 CSS px, whatever pixels it was drawn at.
  await expect
    .poll(() => document.querySelector<HTMLImageElement>(".markdown img")?.src)
    .toMatch(/^blob:/);
  expect(document.querySelector(".markdown img")?.getAttribute("width")).toBe(
    "267",
  );

  await page.getByRole("radio", { name: "raw" }).click();
  await expect.poll(sourceLines).toContain("# Pump Care");
  // A blank line copies as nothing, not a space.
  expect(sourceLines()[1]).toBe("");
  const rows = document.querySelectorAll<HTMLElement>(".source > li");
  expect(rows[1].offsetHeight).toBe(rows[0].offsetHeight);
  expect(sourceLines()).toContain("![page 1 figure 1](a.assets/p1-i0.png)");
});

test("the markdown's document properties measure what was written, figures and all", async () => {
  await workspace(await written());
  mount("/edit/a");
  // Nothing to measure until the markdown is there.
  const menu = page.getByTitle("More").last();
  await expect.element(menu).toBeDisabled();
  await expect.element(menu, { timeout: 15_000 }).toBeEnabled();
  await menu.click();
  await page.getByRole("menuitem", { name: "Document properties" }).click();
  const dialog = page.getByRole("dialog");
  const reading = readingOf();
  if (reading?.status !== "ready") throw new Error("not read");
  const text = reading.markdown.text;
  const row = (label: string) =>
    dialog.getByText(`${label}:`).element().nextElementSibling?.textContent;
  await expect.element(dialog.getByText("a.md")).toBeVisible();
  // Every line ends in a break, the last one included.
  expect(row("Lines")).toBe(String(text.split("\n").length - 1));
  expect(row("Text")).toBe(`${new TextEncoder().encode(text).length} B`);
  await expect.poll(() => row("Media")).toMatch(/ \(1 figure\)$/);
  expect(row("Renders in")).toBe("CommonMark");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
});

test("a reading goes on while its tab is switched away from, and the next pane shows it", async () => {
  // The reading is held at its last step -- the engine writing it down --
  // long enough to switch tabs under it.
  const write = engine.convert.bind(engine);
  const convert = vi
    .spyOn(engine, "convert")
    .mockImplementation(async (...args) => {
      await new Promise((r) => setTimeout(r, 600));
      return write(...args);
    });
  const forgotten: boolean[] = [];
  const unsubscribe = useEditor.subscribe((s) =>
    forgotten.push(s.readings["a"] === undefined),
  );
  try {
    await workspace(await written(), await written("Valve Care", "b.pdf"));
    mount("/edit/a");
    await expect
      .poll(
        () => {
          const reading = readingOf();
          return reading?.status === "reading" && reading.page >= reading.pages;
        },
        { timeout: 15_000 },
      )
      .toBe(true);
    await router!.navigate("/edit/b");
    await expect.poll(() => tabs().slice(0, 2)).toEqual(["a", "b"]);
    await expect
      .element(page.getByRole("heading", { name: "Valve Care" }), {
        timeout: 15_000,
      })
      .toBeVisible();
    await router!.navigate("/edit/a");
    await expect
      .element(page.getByRole("heading", { name: "Pump Care" }), {
        timeout: 15_000,
      })
      .toBeVisible();
    // Read once, never from page one again, and never shown as unread.
    expect(convert).toHaveBeenCalledTimes(2); // Once each document.
    expect(forgotten).not.toContain(true);
  } finally {
    unsubscribe();
    convert.mockRestore();
  }
});

test("closing a tab mid-read gives the reading up, and the next open reads afresh", async () => {
  // The first reading held before its first page until the close has
  // landed, so the close is mid-read however long the click takes -- held
  // for a time instead, a slow click lands after the reading has got as far
  // as the write, which it then finishes, unshown, as it should.
  const analysis = engine.analysis.bind(engine);
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  const spy = vi
    .spyOn(engine, "analysis")
    .mockImplementationOnce(async (id) => {
      await held;
      return analysis(id);
    });
  const convert = vi.spyOn(engine, "convert");
  try {
    await workspace(await written());
    mount("/edit/a");
    await expect.poll(() => readingOf()?.status).toBe("reading");
    await page.getByRole("button", { name: "Close a" }).click();
    await expect.poll(tabs).toEqual([]);
    await expect.poll(() => readingOf()).toBeUndefined();
    expect(spy).toHaveBeenCalledTimes(1);
    release();
    // Given up, so nothing was written down for it: it stops as its
    // analysis comes back, before any page.
    await spy.mock.results[0].value;
    await new Promise((r) => setTimeout(r, 0));
    // By count: the calls themselves hold bytes sent to the worker, which
    // cannot be printed.
    expect(convert.mock.calls.length).toBe(0);
    expect(readingOf()).toBeUndefined();

    await router!.navigate("/edit/a");
    await expect
      .element(page.getByRole("heading", { name: "Pump Care" }), {
        timeout: 15_000,
      })
      .toBeVisible();
    expect(convert.mock.calls.length).toBe(1);
  } finally {
    release();
    convert.mockRestore();
    spy.mockRestore();
  }
});

test("a figure holds its place at its size while its pixels are read", async () => {
  const asset = vi
    .spyOn(engine, "asset")
    .mockImplementation(() => new Promise(() => {}));
  try {
    await workspace(await written());
    mount("/edit/a");
    await expect
      .poll(() => document.querySelector<HTMLElement>(".figure-wait"), {
        timeout: 15_000,
      })
      .not.toBeNull();
    expect(
      document.querySelector<HTMLElement>(".figure-wait")!.style.width,
    ).toBe("267px");
    expect(document.querySelector(".markdown img")).toBeNull();
    expect(document.querySelector(".markdown")!.textContent).not.toContain(
      "[page 1 figure 1]",
    );
  } finally {
    asset.mockRestore();
  }
});

test("a document that cannot be read says why in the markdown pane", async () => {
  const convert = vi
    .spyOn(engine, "convert")
    .mockRejectedValue(new Error("no room"));
  try {
    await workspace(await written());
    mount("/edit/a");
    await expect
      .element(page.getByText("This document could not be read (no room)."), {
        timeout: 15_000,
      })
      .toBeVisible();
  } finally {
    convert.mockRestore();
  }
});

test("closing a document's tab lets go of its reading", async () => {
  await workspace(await written());
  mount("/edit/a");
  await expect
    .element(page.getByRole("heading", { name: "Pump Care" }), {
      timeout: 15_000,
    })
    .toBeVisible();
  expect(useEditor.getState().readings["a"]?.status).toBe("ready");
  await page.getByRole("button", { name: "Close a" }).click();
  await expect.poll(tabs).toEqual([]);
  // Once the tab's panes are gone, which is after the tab is.
  await expect.poll(() => useEditor.getState().readings["a"]).toBeUndefined();
});

test("an edit shows in the markdown at once, and is there when the document is opened again", async () => {
  await workspace(await written());
  mount("/edit/a");
  const heading = page.getByRole("heading", { name: "Pump Care" });
  await expect.element(heading, { timeout: 15_000 }).toBeVisible();
  const { markdown } = await ready();
  const id = markdown.order.find((b) => markdown.blocks[b].n === 1)!;
  commitEdits("a", (edits) => ({
    ...edits,
    blocks: { ...edits.blocks, [id]: { hidden: true } },
  }));
  // Out of the rendered view, a comment in the source.
  await expect.element(heading).not.toBeInTheDocument();
  await page.getByRole("radio", { name: "raw" }).click();
  await expect.poll(sourceLines).toContain("<!-- # Pump Care -->");
  await saved("a");

  // Closed, and opened again from the workspace: the edit is kept.
  await page.getByRole("button", { name: "Close a" }).click();
  await expect.poll(() => useEditor.getState().readings["a"]).toBeUndefined();
  root!.unmount();
  host!.remove();
  mount("/edit/a");
  await expect
    .poll(() => readingOf()?.status, { timeout: 15_000 })
    .toBe("ready");
  // Rendered, with the rest of the page and without the heading.
  await expect
    .element(page.getByRole("link", { name: prose(1)[0] }))
    .toBeVisible();
  expect(document.querySelector(".markdown h1")).toBeNull();
  await page.getByRole("radio", { name: "raw" }).click();
  await expect.poll(sourceLines).toContain("<!-- # Pump Care -->");
});

test("a document of the same name in the next workspace is read afresh", async () => {
  await workspace(await written());
  mount("/edit/a");
  await expect
    .element(page.getByRole("heading", { name: "Pump Care" }), {
      timeout: 15_000,
    })
    .toBeVisible();
  // Out to the landing, where the workspace is discarded and another made.
  root!.unmount();
  host!.remove();
  await engine.stageView();
  await engine.discardWorkspace();
  await workspace(await written("Valve Care"));
  mount("/edit/a");
  await expect
    .element(page.getByRole("heading", { name: "Valve Care" }), {
      timeout: 15_000,
    })
    .toBeVisible();
});

// ---- the blocks on the page -----------------------------------------------

/** Page `n` as laid out in the PDF pane. */
const paper = (n = 1) =>
  document.querySelector<HTMLElement>(`[data-paper="${n}"]`)!;
/** The boxes drawn over page `n`, in the order they are stacked. */
const boxesOn = (n = 1) =>
  Array.from(paper(n).querySelectorAll<HTMLElement>(".hit"));
/** The numbers on page `n`'s boxes, in the order they are stacked. */
const numbersOn = (n = 1) =>
  boxesOn(n).flatMap((b) => {
    const note = b.querySelector(".note");
    return note ? [note.textContent] : [];
  });
/** `a`'s reading, once it is ready. */
async function ready(): Promise<Extract<Reading, { status: "ready" }>> {
  await expect
    .poll(() => readingOf()?.status, { timeout: 15_000 })
    .toBe("ready");
  return readingOf() as Extract<Reading, { status: "ready" }>;
}
/** Where `el` is on page `n`, in CSS px. */
function onPaper(el: Element, n = 1) {
  const at = el.getBoundingClientRect();
  const p = paper(n).getBoundingClientRect();
  return {
    x: at.left - p.left,
    y: at.top - p.top,
    right: at.right - p.left,
    w: at.width,
    h: at.height,
  };
}
/** Toggle the Boxes flyout's option for `kind`, leaving it open: what is
 *  clicked next in the bar must be reachable with it so. */
async function toggleBoxes(kind: "text" | "images"): Promise<void> {
  await page.getByRole("button", { name: "Boxes" }).click();
  await page
    .getByRole("group", { name: "Boxes on the page" })
    .getByRole("button", { name: kind, exact: true })
    .click();
}

test("every block the page read is boxed where it is printed, numbered as the markdown counts it", async () => {
  await workspace(await written());
  mount("/edit/a");
  const { analysis, markdown } = await ready();
  await pagesDrawn();
  const blocks = analysis.pages[0].blocks;
  expect(blocks.map((b) => b.kind)).toContain("image");
  await expect.poll(() => boxesOn().length).toBe(blocks.length);

  // Each box is its block's, a hair outside the box the reading gave at the
  // page's scale: at 3px and 2px, whatever the zoom.
  const check = () => {
    const scale = paper().getBoundingClientRect().width / LETTER[0];
    for (const block of blocks) {
      const at = onPaper(paper().querySelector(`[data-block="${block.id}"]`)!);
      expect(Math.abs(at.x - (block.box.x * scale - 3))).toBeLessThan(1);
      expect(Math.abs(at.y - (block.box.y * scale - 2))).toBeLessThan(1);
      expect(Math.abs(at.w - (block.box.w * scale + 6))).toBeLessThan(1);
      expect(Math.abs(at.h - (block.box.h * scale + 4))).toBeLessThan(1);
    }
  };
  check();
  const before = paper().getBoundingClientRect().width;
  await page.getByTitle("Zoom in").click();
  await expect
    .poll(() => paper().getBoundingClientRect().width)
    .toBeGreaterThan(before);
  check();

  // The number on a box is the one the markdown counts its block by: one
  // list, from 1 on the page, the picture's under the text's.
  for (const el of boxesOn())
    expect(el.querySelector(".note")?.textContent).toBe(
      String(markdown.blocks[el.dataset.block!].n),
    );
  expect(
    numbersOn()
      .map(Number)
      .sort((a, b) => a - b),
  ).toEqual(blocks.map((_, i) => i + 1));
  expect(boxesOn()[0].dataset.kind).toBe("image");

  // And a click on one reaches it, to pick its block.
  const box = boxesOn()[0].getBoundingClientRect();
  const under = document.elementFromPoint(
    box.left + box.width / 2,
    box.top + box.height / 2,
  );
  expect(under?.closest(".hit")).toBe(boxesOn()[0]);
});

test("the tool bar turns the boxes and the numbers off and on, for every document", async () => {
  await workspace(await written());
  mount("/edit/a");
  const { analysis } = await ready();
  await pagesDrawn();
  const all = analysis.pages[0].blocks.length;
  await expect.poll(() => boxesOn().length).toBe(all);
  const ringed = () => boxesOn().filter((b) => !b.matches(".quiet"));

  // The numbers off: every box, none numbered.
  await page.getByRole("button", { name: "Indices" }).click();
  await expect.poll(() => numbersOn()).toEqual([]);
  expect(boxesOn()).toHaveLength(all);

  // The text's boxes off: the picture's alone is ringed, and every block
  // is still there to be clicked.
  await toggleBoxes("text");
  await expect
    .poll(() => ringed().map((b) => b.dataset.kind))
    .toEqual(["image"]);
  expect(boxesOn()).toHaveLength(all);

  // Both off: nothing ringed over the page, every block still clickable.
  await toggleBoxes("images");
  await expect.poll(() => ringed().length).toBe(0);
  expect(boxesOn()).toHaveLength(all);

  // The numbers on again, with no boxes: each on a box that draws nothing.
  // Clicked with the flyout still open, which lies clear of the button.
  await expect
    .element(page.getByRole("group", { name: "Boxes on the page" }))
    .toBeVisible();
  await page.getByRole("button", { name: "Indices" }).click();
  await expect.poll(() => numbersOn().length).toBe(all);
  expect(ringed()).toEqual([]);

  // And it is the editor's setting, not the document's: the next document
  // opened is drawn the same.
  expect(useEditor.getState().boxes).toEqual({ text: false, images: false });
  expect(useEditor.getState().indices).toBe(true);
});

test("a number hangs in the margin, and a block printed to the edge is boxed and numbered on the paper", async () => {
  await workspace(
    new File(
      [
        await buildPdf([
          (pen) => {
            pen.text(X, TOP, "Edge to Edge", { size: 16, face: "bold" });
            pen.lines(X, TOP + PARAGRAPH, prose(10), { leading: PARAGRAPH });
            // Full bleed, after enough blocks that its number has two
            // digits: no margin to the left of it at all.
            pen.image(0, TOP + 11 * PARAGRAPH, LETTER[0], 160, [100, 60]);
          },
        ]),
      ],
      "a.pdf",
    ),
  );
  mount("/edit/a");
  await ready();
  await pagesDrawn();
  await expect.poll(() => numbersOn().length).toBe(12);

  const [picture, heading] = boxesOn();
  expect(picture.dataset.kind).toBe("image");
  const noteOf = (b: HTMLElement) => b.querySelector(".note")!;
  expect(noteOf(picture).textContent).toBe("12");
  // The heading's number left of its box, clear of the words in it.
  const words = onPaper(heading);
  const hung = onPaper(noteOf(heading));
  expect(hung.right).toBeLessThanOrEqual(words.x + 3);
  expect(hung.x).toBeGreaterThan(0);
  // The picture's box on the paper, ring and all, though the picture
  // runs to both its edges -- and its number slid back over its corner,
  // its whole width on the page, not cut off past the page's edge.
  const bleed = onPaper(picture);
  const width = paper().getBoundingClientRect().width;
  expect(bleed.x).toBeGreaterThanOrEqual(1);
  expect(bleed.right).toBeLessThanOrEqual(width - 1);
  const slid = onPaper(noteOf(picture));
  expect(slid.x).toBeGreaterThanOrEqual(0);
  expect(slid.x).toBeLessThan(2);
});

// ---- the scroll sync ------------------------------------------------------

/** `a.pdf`: `count` pages, three unless said, each a section title over a
 *  column of paragraphs, long enough that both panes scroll. */
const sections = async (count = 3) =>
  new File(
    [
      await buildPdf(
        Array.from({ length: count }, (_, i) => i + 1).map(
          (n) => (pen: Pen) => {
            pen.text(X, TOP, `Section ${n}`, { size: 16, face: "bold" });
            pen.lines(X, TOP + PARAGRAPH, prose(24, n), { leading: PARAGRAPH });
          },
        ),
      ),
    ],
    "a.pdf",
  );

const pdfScroller = () =>
  document
    .querySelector("[data-paper]")!
    .closest<HTMLElement>(".overflow-auto")!;
const markdownScroller = () =>
  document.querySelector(".markdown")!.parentElement!;
/** Scroll `el` to `top`, as a person would: nothing else is needed for
 *  it to lead, whatever moved it. */
async function scrollTo(el: HTMLElement, top: number): Promise<void> {
  el.scrollTop = top;
  // A scroll event is sent before the next frame is drawn -- or not at all,
  // if it was there already.
  await new Promise((done) =>
    requestAnimationFrame(() => requestAnimationFrame(done)),
  );
}
const room = (el: HTMLElement) => el.scrollHeight - el.clientHeight;
/** How long to wait on the other pane: a follow may wait on the layout
 *  holding still and a frame after, which under the whole suite's load runs
 *  well past the default second. */
const settle = { timeout: 5_000 };

test("scrolling either pane takes the other to the same place", async () => {
  await workspace(await sections());
  mount("/edit/a");
  await expect
    .element(page.getByRole("heading", { name: "Section 1" }), {
      timeout: 15_000,
    })
    .toBeVisible();
  await pagesDrawn();
  const [pdf, md] = [pdfScroller(), markdownScroller()];
  expect(room(pdf)).toBeGreaterThan(0);
  expect(room(md)).toBeGreaterThan(0);

  // The ends go to the ends.
  await scrollTo(pdf, room(pdf));
  await expect.poll(() => md.scrollTop, settle).toBeCloseTo(room(md), 0);
  await scrollTo(pdf, 0);
  await expect.poll(() => md.scrollTop, settle).toBe(0);

  // The sync lines up the line each pane is looking at: from the view's
  // top edge when scrolled to the top to its bottom edge at the bottom.
  const probe = (el: HTMLElement) =>
    el.scrollTop + (el.scrollTop / room(el)) * el.clientHeight;
  /** Where `el`'s child starts in its content. */
  const inContent = (el: HTMLElement, child: Element) =>
    child.getBoundingClientRect().top -
    el.getBoundingClientRect().top +
    el.scrollTop;
  // Section 2's title on the markdown's line puts the PDF's on page 2,
  // near its top: where that title is printed.
  const heading = await page
    .getByRole("heading", { name: "Section 2" })
    .element();
  // Aimed at where the title is printed once the pages above it are laid
  // out, which until a scroll brings them into view they may not be: a
  // page out of view is skipped at an estimate, and laid out as it comes
  // in -- moving the title down past where it was aimed at. So scrolled
  // again, as a person would, until the title and the markdown's length
  // hold still.
  let aimed = "";
  for (let tries = 0; tries < 5; tries++) {
    const at = inContent(md, heading);
    const now = `${Math.round(at)}:${md.scrollHeight}`;
    if (now === aimed) break;
    aimed = now;
    await scrollTo(md, at / (1 + md.clientHeight / room(md)));
  }
  // By number: the column holds only the pages near the view, so which is
  // second in the DOM depends on where it is scrolled.
  const second = document.querySelector('[data-paper="2"]')!;
  const pageTop = inContent(pdf, second);
  const pageHeight = second.getBoundingClientRect().height;
  // Both bounds in the one poll: the pages may be seen on their way.
  await expect
    .poll(() => probe(pdf) - pageTop, settle)
    .toSatisfy((into: number) => into > 0 && into < pageHeight / 4);

  // And the markdown leads as well as follows.
  await scrollTo(md, room(md));
  await expect.poll(() => pdf.scrollTop, settle).toBeCloseTo(room(pdf), 0);

  // Whatever moves it -- keys, a trackpad's glide, the scrollbar -- with no
  // pointer anywhere near: a pane that scrolls on its own leads.
  await scrollTo(pdf, 0);
  await expect.poll(() => md.scrollTop, settle).toBe(0);
  md.scrollTop = room(md);
  await expect.poll(() => pdf.scrollTop, settle).toBeCloseTo(room(pdf), 0);

  // The source view is followed too, laid out anew -- and put where the
  // pages are as soon as it is, not left at the rendered view's offset.
  await scrollTo(pdf, room(pdf));
  await page.getByRole("radio", { name: "raw" }).click();
  await expect.poll(sourceLines).toContain("# Section 2");
  await expect.poll(() => md.scrollTop, settle).toBeCloseTo(room(md), 0);
  await scrollTo(pdf, 0);
  await expect.poll(() => md.scrollTop, settle).toBe(0);
  await scrollTo(pdf, room(pdf));
  await expect.poll(() => md.scrollTop, settle).toBeCloseTo(room(md), 0);
}, 30_000);

/** A click on a link within the document: as soon as it can be made, or
 *  (`skipped`) once all the pages are drawn and the browser skips the one
 *  linked to for being far off screen, so that where its heading is is an
 *  estimate until the pane gets there. */
const followsLink = (skipped: boolean) => async () => {
  // A contents page, then forty sections: the one linked to is far past
  // what the pane draws first.
  const count = 40;
  await workspace(
    new File(
      [
        await buildPdf([
          (pen) => {
            pen.text(X, TOP, "Section 30");
            pen.goto(X - 2, TOP - 10, 420, 14, {
              page: 31,
              left: X,
              top: TOP - 20,
            });
          },
          ...Array.from({ length: count }, (_, i) => i + 1).map(
            (n) => (pen: Pen) => {
              pen.text(X, TOP, `Section ${n}`, { size: 16, face: "bold" });
              pen.lines(X, TOP + PARAGRAPH, prose(24, n), {
                leading: PARAGRAPH,
              });
            },
          ),
        ]),
      ],
      "a.pdf",
    ),
  );
  mount("/edit/a");
  const link = page.getByRole("link", { name: "Section 30" });
  await expect.element(link, { timeout: 30_000 }).toBeVisible();
  await pagesDrawn();
  // Within this document: no browser tab of its own.
  await expect.element(link).toHaveAttribute("href", "#section-30");
  await expect.element(link).not.toHaveAttribute("target");
  if (skipped) {
    await expect
      .poll(() => document.querySelectorAll("[data-wait]").length, settle)
      .toBe(0);
    // The browser says what it skips in the frames after, not at once.
    await new Promise((done) => setTimeout(done, 250));
    // Clicked from here and then left alone until the jump is over: with
    // Playwright's mouse and its queries in between, the heading was
    // sometimes come to even by a jump that stops at the estimate.
    (link.element() as HTMLElement).click();
    await new Promise((done) => setTimeout(done, 1_000));
  } else await link.click();
  const heading = page.getByRole("heading", {
    name: "Section 30",
    exact: true,
  });
  await expect.element(heading, settle).toBeInViewport();
  // Near the top of the pane, where the jump put it.
  const md = markdownScroller();
  await expect
    .poll(
      () =>
        heading.element().getBoundingClientRect().top -
        md.getBoundingClientRect().top,
      settle,
    )
    .toBeLessThan(60);
  // The address the editor is at did not change, and the pages followed.
  expect(router!.state.location.hash).toBe("");
  // Asked of the page and not of the number the pane shows: the panes are
  // lined up partway down the view, so the page before is still at its top.
  await expect
    .poll(() => {
      const view = pdfScroller().getBoundingClientRect();
      const at = document
        .querySelector('[data-paper="31"]')
        ?.getBoundingClientRect();
      return at !== undefined && at.top < view.bottom && at.bottom > view.top;
    }, settle)
    .toBe(true);
};

test(
  "a link within the document goes to its heading in the markdown, and the pages follow",
  followsLink(false),
  90_000,
);
test(
  "a link to a page the browser is skipping goes to its heading all the same",
  followsLink(true),
  90_000,
);

test("a long document's markdown is there at once, and the rest drawn in while the panes keep in step", async () => {
  // Sixty pages are more than the pane draws in one go, so it draws the
  // first and waits the rest -- each a placeholder named by its page.
  await workspace(await sections(60));
  const seen = new Set<string>();
  const watch = new MutationObserver((changes) => {
    for (const change of changes)
      for (const node of change.addedNodes)
        if (node instanceof HTMLElement)
          for (const el of [
            node,
            ...node.querySelectorAll<HTMLElement>("[data-wait]"),
          ])
            if (el.dataset.wait) seen.add(el.dataset.wait);
  });
  watch.observe(document.body, { childList: true, subtree: true });
  try {
    mount("/edit/a");
    await expect
      .element(page.getByRole("heading", { name: "Section 1", exact: true }), {
        timeout: 30_000,
      })
      .toBeVisible();
    await pagesDrawn();
    const [pdf, md] = [pdfScroller(), markdownScroller()];
    // Taken to the end while the pages are drawn in: the markdown is put at
    // its end, however much of it is drawn yet, and stays there as the
    // rest arrives.
    await scrollTo(pdf, room(pdf));
    await expect
      .poll(
        () => document.querySelector(".markdown")!.getAttribute("aria-busy"),
        {
          timeout: 15_000,
        },
      )
      .toBe("false");
    expect(seen.size).toBeGreaterThan(0);
    expect(seen.has("1")).toBe(false);
    expect(document.querySelector("[data-wait]")).toBeNull();
    await expect.poll(() => md.scrollTop, settle).toBeCloseTo(room(md), 0);
    const last = Array.from(
      document.querySelectorAll('.markdown [data-block^="p60b"]'),
    ).at(-1)!;
    await expect.element(page.elementLocator(last)).toBeInViewport();
    // Every page's markdown is there, once each, in order.
    const titles = Array.from(
      document.querySelectorAll(".markdown h1, .markdown h2"),
      (h) => h.textContent,
    );
    expect(titles).toEqual(
      Array.from({ length: 60 }, (_, i) => `Section ${i + 1}`),
    );
  } finally {
    watch.disconnect();
  }
}, 90_000);

// ---- selecting blocks -----------------------------------------------------

/** The ids selected, in the markdown's order, or none. */
const selectedIds = () => useEditor.getState().selection?.ids ?? [];
/** Block `id`'s box on page 1, and what it wrote in the markdown pane. */
const boxOf = (id: string) =>
  paper().querySelector<HTMLElement>(`[data-block="${id}"]`)!;
const writtenBy = (id: string) =>
  document.querySelector<HTMLElement>(`.markdown [data-block="${id}"]`)!;
/** `a` open with its markdown shown and its page drawn: its blocks, in
 *  the markdown's order, text only -- a click on the figure's box is a
 *  click on the figure, which these do not need. */
async function opened(): Promise<string[]> {
  await workspace(await written());
  mount("/edit/a");
  const { markdown } = await ready();
  await pagesDrawn();
  await expect
    .element(page.getByRole("heading", { name: "Pump Care" }))
    .toBeVisible();
  return markdown.order.filter((id) => id.includes("b"));
}
/** A press on page 1's bare paper at (`x`, `y`) on it, dragged to each
 *  point in turn and let go, with `keys` held -- as a mouse does it, which
 *  ends in a click where it was let go. `during` runs before the release. */
function drag(
  points: [number, number][],
  keys: { ctrlKey?: boolean } = {},
  during?: () => void,
) {
  const p = paper().getBoundingClientRect();
  const at = ([x, y]: [number, number]) => ({
    clientX: p.left + x,
    clientY: p.top + y,
    bubbles: true,
    button: 0,
    pointerType: "mouse",
    ...keys,
  });
  const [first, ...rest] = points;
  paper().dispatchEvent(new PointerEvent("pointerdown", at(first)));
  for (const point of rest)
    window.dispatchEvent(new PointerEvent("pointermove", at(point)));
  during?.();
  const last = points.at(-1)!;
  window.dispatchEvent(new PointerEvent("pointerup", at(last)));
  paper().dispatchEvent(new MouseEvent("click", at(last)));
}
/** Where block `id`'s box is on page 1. */
const placeOf = (id: string) => onPaper(boxOf(id));

test("a block is selected by a click on its box or on what it wrote, and let go by a click again", async () => {
  const [heading, para] = await opened();
  await userEvent.click(boxOf(para));
  expect(selectedIds()).toEqual([para]);
  expect(boxOf(para).matches(".selection.on-paper")).toBe(true);
  // Lit in the markdown pane too, with its number on a note.
  expect(writtenBy(para).matches(".selection")).toBe(true);
  expect(writtenBy(para).querySelector(".note")?.textContent).toBe(
    boxOf(para).querySelector(".note")?.textContent,
  );

  // A click in the markdown pane picks there, and the page shows it.
  await userEvent.click(writtenBy(heading));
  expect(selectedIds()).toEqual([heading]);
  await expect.poll(() => boxOf(heading).matches(".selection")).toBe(true);
  expect(boxOf(para).matches(".selection")).toBe(false);
  // Again on the one selected lets it go.
  await userEvent.click(writtenBy(heading));
  expect(selectedIds()).toEqual([]);
  await expect.poll(() => document.querySelector(".selection")).toBeNull();
});

test("a selection in the markdown is drawn whole: its ring, glint and note inside the box its page may paint in", async () => {
  // The first block of the first page: the top and the left are the edges
  // nothing before it clears. Then a paragraph -- not the second block,
  // whose words are a link, which a click follows rather than picks.
  const ids = await opened();
  for (const id of [ids[0], ids[2]]) {
    await userEvent.click(writtenBy(id));
    await expect.poll(() => writtenBy(id).matches(".selection")).toBe(true);
    const el = writtenBy(id);
    // A piece paints nothing past its padding box (`content-visibility`).
    const piece = el.closest(".piece")!.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    // The ring and the glint, an outline 1px wide at the reach, and the
    // note, turned a little, so measured with room for its corners.
    const reach = 4 + 1;
    expect(box.left - reach).toBeGreaterThanOrEqual(piece.left);
    expect(box.right + reach).toBeLessThanOrEqual(piece.right);
    expect(box.top - reach).toBeGreaterThanOrEqual(piece.top);
    const note = el.querySelector(".note")!.getBoundingClientRect();
    expect(note.left - 2).toBeGreaterThanOrEqual(piece.left);
    expect(note.top - 2).toBeGreaterThanOrEqual(piece.top);
    // The ring is a line, not a band: past the fill, nothing but the 1px.
    const style = getComputedStyle(el);
    expect(style.outlineWidth).toBe("1px");
    expect(style.boxShadow.match(/rgb/g)).toHaveLength(1);
    // The glint's band lies on the ring, corners and all: an outline rounds
    // out by its offset and width, 3 + 4 + 1.
    expect(getComputedStyle(el, "::after").borderTopRightRadius).toBe("8px");
  }
});

test("shift ranges from the block picked last, and ctrl toggles one, in either pane", async () => {
  const ids = await opened();
  expect(ids.length).toBeGreaterThanOrEqual(4);
  await userEvent.click(boxOf(ids[1]));
  await userEvent.click(writtenBy(ids[3]), { modifiers: ["Shift"] });
  expect(selectedIds()).toEqual(ids.slice(1, 4));
  // The other way, from the same anchor.
  await userEvent.click(boxOf(ids[0]), { modifiers: ["Shift"] });
  expect(selectedIds()).toEqual(ids.slice(0, 2));
  await userEvent.click(writtenBy(ids[3]), { modifiers: ["Control"] });
  expect(selectedIds()).toEqual([ids[0], ids[1], ids[3]]);
  await userEvent.click(boxOf(ids[0]), { modifiers: ["Control"] });
  expect(selectedIds()).toEqual([ids[1], ids[3]]);
  // A shift-click leaves no text selected behind it.
  expect(window.getSelection()?.isCollapsed ?? true).toBe(true);
});

test("a click off every block, or Escape, lets the selection go -- but not Escape in the page box", async () => {
  const [, para] = await opened();
  await userEvent.click(boxOf(para));
  await userEvent.click(paper(), { position: { x: 4, y: 4 } });
  expect(selectedIds()).toEqual([]);

  await userEvent.click(writtenBy(para));
  // The article's top padding, over its middle.
  const article = document.querySelector<HTMLElement>(".markdown")!;
  await userEvent.click(article, {
    position: { x: article.offsetWidth / 2, y: 4 },
  });
  expect(selectedIds()).toEqual([]);

  await userEvent.click(boxOf(para));
  await page.getByLabelText("Page").click();
  await userEvent.keyboard("{Escape}");
  expect(selectedIds()).toEqual([para]);
  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard("{Escape}");
  expect(selectedIds()).toEqual([]);
});

test("a click on a link, or one ending a drag over the words, picks nothing", async () => {
  await opened();
  const link = page.getByRole("link", { name: prose(1)[0] }).element();
  // Not followed here: the test's page is the editor.
  const stay = (e: Event) => e.preventDefault();
  document.addEventListener("click", stay, true);
  try {
    link.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
  } finally {
    document.removeEventListener("click", stay, true);
  }
  expect(selectedIds()).toEqual([]);

  const words = document.querySelector<HTMLElement>(".markdown h1")!;
  window.getSelection()!.selectAllChildren(words);
  words.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect(selectedIds()).toEqual([]);
  window.getSelection()!.removeAllRanges();
});

test("a box drawn from bare paper selects every block it touches, adds to the selection with ctrl, and Escape puts it back", async () => {
  const ids = await opened();
  const [a, b, c] = ids.map(placeOf);
  // From the margin left of the blocks, down through the first two.
  drag([
    [a.x - 10, a.y - 2],
    [a.x - 5, a.y + 2],
    [a.x + 20, b.y + 2],
  ]);
  expect(selectedIds()).toEqual(ids.slice(0, 2));
  expect(document.querySelector("[data-lasso]")).toBeNull();
  // The click it ended in let nothing go.
  await expect.poll(() => boxOf(ids[0]).matches(".selection")).toBe(true);

  // Held ctrl, a box over the third adds it.
  drag(
    [
      [c.x - 10, c.y - 2],
      [c.x + 20, c.y + 2],
    ],
    { ctrlKey: true },
  );
  expect(selectedIds()).toEqual(ids.slice(0, 3));

  // Escape mid-drag puts back what was selected before it.
  drag(
    [
      [c.x - 10, c.y - 2],
      [c.x + 20, c.y + 2],
    ],
    {},
    () => {
      expect(selectedIds()).toEqual([ids[2]]);
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    },
  );
  expect(selectedIds()).toEqual(ids.slice(0, 3));

  // A press that barely moves is a click on the paper, which lets go.
  drag([
    [a.x - 10, a.y - 2],
    [a.x - 9, a.y - 1],
  ]);
  expect(selectedIds()).toEqual([]);
});

test("a selected box is ringed and numbered whatever the tool bar says, and an unselected one ringed under the pointer", async () => {
  const [, para, other] = await opened();
  await page.getByRole("button", { name: "Indices" }).click();
  await toggleBoxes("text");
  await expect.poll(() => numbersOn()).toEqual([]);
  await userEvent.click(boxOf(para));
  expect(numbersOn()).toEqual([
    String((await ready()).markdown.blocks[para].n),
  ]);
  const ring = (el: HTMLElement) => getComputedStyle(el).boxShadow;
  expect(ring(boxOf(para))).not.toBe("none");
  expect(ring(boxOf(other))).toBe("none");
  await userEvent.hover(boxOf(other));
  expect(ring(boxOf(other))).not.toBe("none");
});

// ---- hiding and deleting --------------------------------------------------

/** `a.pdf` for hiding and deleting: a title, a paragraph of three lines, one
 *  of a line, and a picture. */
const toEdit = async () =>
  new File(
    [
      await buildPdf([
        (pen) => {
          pen.text(X, TOP, "Pump Care", { size: 16, face: "bold" });
          pen.lines(X, TOP + PARAGRAPH, prose(3));
          pen.text(X, TOP + 3 * PARAGRAPH, prose(1, 3)[0]);
          pen.image(X, TOP + 5 * PARAGRAPH, 200, 120, [100, 60]);
        },
      ]),
    ],
    "a.pdf",
  );

/** `a` open for editing: its title, three-line paragraph, one-line
 *  paragraph and picture, by id. */
async function openedToEdit() {
  await workspace(await toEdit());
  mount("/edit/a");
  const { analysis } = await ready();
  await pagesDrawn();
  await expect
    .element(page.getByRole("heading", { name: "Pump Care" }))
    .toBeVisible();
  const blocks = analysis.pages[0].blocks;
  const text = blocks.filter((b) => b.kind === "text");
  const picture = blocks.find((b) => b.kind === "image")!;
  return {
    title: text[0].id,
    para: text[1],
    line: text[2].id,
    picture: picture.id,
  };
}

/** The pointer come onto `el`, as the buttons hear it. Not Playwright's
 *  hover: the locator vitest builds for a box or a page is from the text
 *  in it and around it, which the buttons, appearing, change -- so it
 *  never holds still long enough to be hovered. */
const pointAt = (el: Element) =>
  el.dispatchEvent(
    new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }),
  );
/** The selection's buttons, where they are shown, or null. */
const actions = () =>
  Array.from(
    document.querySelectorAll<HTMLElement>("[data-block-actions]"),
  ).find((el) => !el.hidden) ?? null;
/** What the buttons shown say: their labels, or the tip of one that is
 *  an icon alone -- parked while the pointer is on it (`Tooltip.tsx`). */
const offered = () =>
  Array.from(
    actions()?.querySelectorAll<HTMLElement>("button") ?? [],
    (b) => b.textContent?.trim() || b.title || b.dataset.title,
  );
/** Block `id`'s placing in the markdown, as it stands. */
const placedOf = (id: string) =>
  readingOf()?.status === "ready"
    ? (readingOf() as Extract<Reading, { status: "ready" }>).markdown.blocks[id]
    : undefined;

test("the selection's buttons hang on the selected block under the pointer, in either pane and view, and act on all of it", async () => {
  const { title, para } = await openedToEdit();
  // On the page, as soon as it is picked -- the pointer is already on it --
  // off the box's top-right corner, across from its note, `OUT.page` past.
  await userEvent.click(boxOf(para.id));
  await expect.poll(offered).toEqual(["Hide", "Delete"]);
  // Labeled, so no tip saying it again.
  expect(actions()!.querySelector("[title], [data-title]")).toBeNull();
  pointAt(boxOf(para.id));
  const box = boxOf(para.id).getBoundingClientRect();
  let bar = actions()!.getBoundingClientRect();
  expect(bar.right).toBeCloseTo(box.right + OUT.page.x, 0);
  expect((bar.top + bar.bottom) / 2).toBeCloseTo(box.top - OUT.page.y, 0);
  // Not on a block that is not selected.
  // The real pointer, which a dispatched event would not move: what is
  // under it is heard again as the buttons come and go.
  await userEvent.hover(boxOf(title));
  await expect.poll(actions).toBeNull();

  // Two selected, from the markdown: the buttons say so, and act on both.
  await userEvent.click(writtenBy(title), { modifiers: ["Shift"] });
  expect(selectedIds()).toEqual([title, para.id]);
  pointAt(writtenBy(para.id));
  await expect.poll(offered).toEqual(["Hide 2", "Delete 2"]);
  const lit = writtenBy(para.id).getBoundingClientRect();
  bar = actions()!.getBoundingClientRect();
  // Off the ring, its 4px reach past the element, and `OUT.markdown` past --
  // once the layout settles: the figure above loads and moves it.
  const middle = () => {
    const at = actions()!.getBoundingClientRect();
    return (at.top + at.bottom) / 2;
  };
  const ringTop = () => writtenBy(para.id).getBoundingClientRect().top - 4;
  expect(bar.right).toBeCloseTo(lit.right + 4 + OUT.markdown.x, 0);
  await expect
    .poll(() => middle() - (ringTop() - OUT.markdown.y))
    .toBeCloseTo(0, 0);
  // And it follows the block when the layout moves it with nothing drawn
  // again: here, room made above it by hand.
  const before = ringTop();
  writtenBy(title).style.paddingTop = "40px";
  await expect.poll(ringTop).toBeGreaterThan(before + 30);
  await expect
    .poll(() => middle() - (ringTop() - OUT.markdown.y))
    .toBeCloseTo(0, 0);
  writtenBy(title).style.paddingTop = "";
  await page.getByRole("button", { name: "Hide 2" }).click();
  await expect.poll(() => placedOf(title)?.hidden).toBe(true);
  expect(placedOf(para.id)?.hidden).toBe(true);
  // The button is not a click off every block: the selection stands.
  expect(selectedIds()).toEqual([title, para.id]);
  // Gone from the rendered view; veiled on the page, numbered still.
  await expect
    .element(page.getByRole("heading", { name: "Pump Care" }))
    .not.toBeInTheDocument();
  // Nor its comment, as text: a comment is drawn as nothing.
  expect(document.querySelector(".markdown")!.textContent).not.toContain(
    "<!--",
  );
  for (const id of [title, para.id]) {
    expect(boxOf(id).querySelector(".veil")).not.toBeNull();
    expect(boxOf(id).querySelector(".note")).not.toBeNull();
  }

  // In the source: a comment, grayed, with Show at the end of its line --
  // icons alone, in the line, each saying what it does in its tip.
  await page.getByRole("radio", { name: "raw" }).click();
  await expect.poll(sourceLines).toContain("<!-- # Pump Care -->");
  const row = document.querySelector<HTMLElement>(
    `.source > li[data-block="${title}"]`,
  )!;
  expect(row.dataset.kind).toBe("comment");
  pointAt(row);
  await expect
    .poll(offered)
    .toEqual(["Show all 2 selected blocks", "Delete all 2 selected blocks"]);
  expect(actions()!.textContent).toBe("");
  const line = row.getBoundingClientRect();
  bar = actions()!.getBoundingClientRect();
  expect(bar.right).toBeLessThanOrEqual(line.right);
  expect((bar.top + bar.bottom) / 2).toBeCloseTo(
    (line.top + line.bottom) / 2,
    0,
  );
  await page
    .getByRole("button", { name: "Show all 2 selected blocks" })
    .click();
  await expect.poll(sourceLines).toContain("# Pump Care");
  expect(placedOf(para.id)?.hidden).toBe(false);
});

test("the selection's buttons stay in the pane's view, at its top and its right", async () => {
  const { para } = await openedToEdit();
  // Zoomed in until the page overflows the pane both ways.
  for (let i = 0; i < 5; i++)
    await page.getByRole("button", { name: "Zoom in" }).click();
  await userEvent.click(boxOf(para.id));
  pointAt(boxOf(para.id));
  await expect.poll(actions).not.toBeNull();
  const pane = actions()!.parentElement!;
  expect(pane.scrollWidth).toBeGreaterThan(pane.clientWidth);
  // The real pointer out of the pane, so the scroll below brings no block
  // under it in place of this one.
  await page.getByRole("button", { name: "Zoom in" }).hover();
  // The block's top at the view's top, and its right edge past the view's
  // right -- as far as the pane scrolls: hung off its corner, the buttons
  // would be cut off at both.
  const frame = pane.getBoundingClientRect();
  const box = boxOf(para.id).getBoundingClientRect();
  pane.scrollTop += box.top - frame.top - 2;
  pane.scrollLeft += box.right - (frame.left + pane.clientWidth) - 40;
  await expect
    .poll(() => {
      const at = boxOf(para.id).getBoundingClientRect();
      return [
        Math.round(at.top - frame.top),
        at.right > frame.left + pane.clientWidth,
      ];
    })
    .toEqual([2, true]);
  pointAt(boxOf(para.id));
  await expect
    .poll(() => {
      const bar = actions()!.getBoundingClientRect();
      return [
        bar.top - frame.top >= 3.5,
        frame.left + pane.clientWidth - bar.right >= 3.5,
      ];
    })
    .toEqual([true, true]);
});

test("a deleted block is struck through on the page and restored from there, and kept", async () => {
  const { para, line, picture } = await openedToEdit();
  expect(para.lines).toHaveLength(3);
  await userEvent.click(boxOf(para.id));
  pointAt(boxOf(para.id));
  await page.getByRole("button", { name: "Delete" }).click();
  await expect.poll(() => placedOf(para.id)?.deleted).toBe(true);
  // Out of the markdown; on the page, unnumbered, each line struck.
  expect(writtenBy(para.id)).toBeNull();
  const struck = boxOf(para.id);
  expect(struck.querySelector(".note")).toBeNull();
  const strikes = Array.from(struck.querySelectorAll(".strike"), (s) =>
    s.getBoundingClientRect(),
  );
  expect(strikes).toHaveLength(3);
  const at = struck.getBoundingClientRect();
  for (const s of strikes) {
    expect(s.top).toBeGreaterThan(at.top);
    expect(s.bottom).toBeLessThan(at.bottom);
  }
  expect(strikes[1].top - strikes[0].top).toBeGreaterThan(8);

  // Still selected, and only Restore offered: it has nothing to hide.
  expect(selectedIds()).toEqual([para.id]);
  await expect.poll(offered).toEqual(["Restore"]);
  await page.getByRole("button", { name: "Restore" }).click();
  await expect.poll(() => placedOf(para.id)?.deleted).toBe(false);
  expect(boxOf(para.id).querySelector(".strike")).toBeNull();
  expect(boxOf(para.id).querySelector(".note")).not.toBeNull();

  // Deleted again, and a picture: crossed corner to corner.
  await page.getByRole("button", { name: "Delete" }).click();
  await expect.poll(() => placedOf(para.id)?.deleted).toBe(true);
  await userEvent.click(boxOf(picture));
  pointAt(boxOf(picture));
  await page.getByRole("button", { name: "Delete" }).click();
  await expect.poll(() => placedOf(picture)?.deleted).toBe(true);
  expect(boxOf(picture).querySelector(".cross")).not.toBeNull();

  // Closed, and opened again: kept.
  await saved("a");
  await page.getByRole("button", { name: "Close a" }).click();
  await expect.poll(() => readingOf()).toBeUndefined();
  root!.unmount();
  host!.remove();
  mount("/edit/a");
  await ready();
  await pagesDrawn();
  await expect
    .poll(() => boxOf(para.id)?.querySelectorAll(".strike").length)
    .toBe(3);
  expect(boxOf(picture).querySelector(".cross")).not.toBeNull();
  expect(placedOf(line)?.deleted).toBe(false);
});

// ---- tables ---------------------------------------------------------------

/** `a.pdf`: a title, a table in a grid, and a paragraph. */
const withTable = async () =>
  new File(
    [
      await buildPdf([
        (pen) => {
          pen.text(X, TOP, "Pump Care", { size: 16, face: "bold" });
          const top = TOP + PARAGRAPH;
          const rows = ["Part Stock", "Gasket 12", "Bearing 8"];
          rows.forEach((row, r) =>
            row
              .split(" ")
              .forEach((cell, c) =>
                pen.text(X + 4 + 120 * c, top + 12 + 18 * r, cell),
              ),
          );
          for (let r = 0; r <= 3; r++)
            pen.stroke(X, top + 18 * r, X + 240, top + 18 * r);
          for (let c = 0; c <= 2; c++)
            pen.stroke(X + 120 * c, top, X + 120 * c, top + 54);
          pen.lines(X, top + 100, prose(3));
        },
      ]),
    ],
    "a.pdf",
  );

test("a table is one block in both panes: picked, hidden, deleted, and brought back", async () => {
  await workspace(await withTable());
  mount("/edit/a");
  const { analysis } = await ready();
  await pagesDrawn();
  const table = analysis.pages[0].blocks.find((b) => b.kind === "table")!;
  expect(analysis.pages[0].blocks.map((b) => b.role)).toEqual([
    "heading",
    "table",
    "para",
  ]);
  const id = table.id;
  await expect.poll(() => writtenBy(id)).not.toBeNull();

  // Drawn as a table, in one box that a click on any cell picks.
  const cells = () =>
    Array.from(writtenBy(id).querySelectorAll("th, td"), (c) => c.textContent);
  expect(cells()).toEqual(["Part", "Stock", "Gasket", "12", "Bearing", "8"]);
  expect(document.querySelectorAll(`.markdown [data-block="${id}"]`).length) //
    .toBe(1);
  await userEvent.click(writtenBy(id).querySelector("td")!);
  expect(selectedIds()).toEqual([id]);
  await expect.poll(() => boxOf(id).matches(".selection")).toBe(true);
  // Its note is not in the table, whose cells stay as they were.
  expect(writtenBy(id).querySelector(".note")?.textContent).toBe("2");
  expect(writtenBy(id).querySelector("table .note")).toBeNull();
  // Not text: no headings or lists are offered for it.
  expect(page.getByRole("toolbar", { name: /format/i }).query()).toBeNull();

  // The pointer is over the markdown: the page's buttons are the ones
  // pressed, of the two.
  const press = (action: string) => {
    pointAt(boxOf(id));
    document
      .querySelector<HTMLElement>(
        `[data-block-actions]:not([hidden]) [data-action="${action}"]`,
      )!
      .click();
  };
  // Deleted: out of the markdown, each line of it struck on the page.
  await expect.poll(offered).toEqual(["Hide", "Delete"]);
  press("delete");
  await expect.poll(() => placedOf(id)?.deleted).toBe(true);
  expect(writtenBy(id)).toBeNull();
  expect(boxOf(id).querySelectorAll(".strike")).toHaveLength(6);
  await undoButton().click();
  await expect.poll(() => placedOf(id)?.deleted).toBe(false);
  await expect.poll(() => writtenBy(id) && cells().length).toBe(6);

  // Hidden: in the source, a comment a row, and in the rendered view not.
  press("hide");
  await expect.poll(() => placedOf(id)?.hidden).toBe(true);
  await expect.poll(() => writtenBy(id)).toBeNull();
  expect(boxOf(id).matches(".hidden-block")).toBe(true);
  await undoButton().click();
  await expect.poll(() => writtenBy(id) && cells().length).toBe(6);
});

test("a table wider than the pane scrolls on its own, and not the pane", async () => {
  await workspace(await withTable());
  mount("/edit/a");
  const { analysis } = await ready();
  const { id } = analysis.pages[0].blocks.find((b) => b.kind === "table")!;
  await expect.poll(() => writtenBy(id)).not.toBeNull();
  const wide = writtenBy(id).querySelector<HTMLElement>(".wide")!;
  wide.querySelector("td")!.textContent = "x".repeat(600);
  expect(wide.scrollWidth).toBeGreaterThan(wide.clientWidth);
  const article = wide.closest<HTMLElement>(".markdown")!;
  expect(article.scrollWidth).toBeLessThanOrEqual(article.clientWidth);
});

// ---- undo, redo, revert ---------------------------------------------------

const undoButton = () => page.getByRole("button", { name: "Undo (Ctrl+Z)" });
const redoButton = () =>
  page.getByRole("button", { name: "Redo (Ctrl+Shift+Z)" });
const revertButton = () =>
  page.getByRole("button", { name: /^Revert to original/ });

test("undo, redo and revert to original, from the tool bar and the keys, kept with the document", async () => {
  const { title, para } = await openedToEdit();
  // Nothing done yet: nothing to take back.
  await expect.element(undoButton()).toBeDisabled();
  await expect.element(redoButton()).toBeDisabled();
  await expect.element(revertButton()).toBeDisabled();

  await userEvent.click(boxOf(para.id));
  pointAt(boxOf(para.id));
  await page.getByRole("button", { name: "Hide" }).click();
  await expect.poll(() => placedOf(para.id)?.hidden).toBe(true);

  // The buttons.
  await undoButton().click();
  await expect.poll(() => placedOf(para.id)?.hidden).toBe(false);
  await expect.element(undoButton()).toBeDisabled();
  await redoButton().click();
  await expect.poll(() => placedOf(para.id)?.hidden).toBe(true);
  await expect.element(redoButton()).toBeDisabled();

  // The keys: Ctrl+Z, then Ctrl+Shift+Z or Ctrl+Y.
  await userEvent.keyboard("{Control>}z{/Control}");
  await expect.poll(() => placedOf(para.id)?.hidden).toBe(false);
  await userEvent.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
  await expect.poll(() => placedOf(para.id)?.hidden).toBe(true);
  await userEvent.keyboard("{Control>}z{/Control}");
  await expect.poll(() => placedOf(para.id)?.hidden).toBe(false);
  await userEvent.keyboard("{Control>}y{/Control}");
  await expect.poll(() => placedOf(para.id)?.hidden).toBe(true);
  // Not in a field, which keeps its own undo.
  await page.getByLabelText("Page").click();
  await userEvent.keyboard("{Control>}z{/Control}");
  expect(placedOf(para.id)?.hidden).toBe(true);

  // Revert: the title deleted as well, then both taken back at once --
  // the heading is in the rendered view again -- and undone in one.
  await userEvent.click(boxOf(title));
  pointAt(boxOf(title));
  await page.getByRole("button", { name: "Delete" }).click();
  await expect.poll(() => placedOf(title)?.deleted).toBe(true);
  await revertButton().click();
  await expect.poll(() => placedOf(title)?.deleted).toBe(false);
  expect(placedOf(para.id)?.hidden).toBe(false);
  await expect
    .element(page.getByRole("heading", { name: "Pump Care" }))
    .toBeVisible();
  await expect.element(revertButton()).toBeDisabled();
  await undoButton().click();
  await expect.poll(() => placedOf(title)?.deleted).toBe(true);
  expect(placedOf(para.id)?.hidden).toBe(true);

  // Closed and opened again: the history is the document's, kept with it.
  await saved("a");
  await page.getByRole("button", { name: "Close a" }).click();
  await expect.poll(() => readingOf()).toBeUndefined();
  root!.unmount();
  host!.remove();
  mount("/edit/a");
  await ready();
  await expect.element(redoButton()).toBeEnabled();
  await undoButton().click();
  await expect.poll(() => placedOf(title)?.deleted).toBe(false);
  expect(placedOf(para.id)?.hidden).toBe(true);
});

// ---- read again -------------------------------------------------------------

/** Writes beside the engine, into the same OPFS, the way another tab would. */
const opfs = new Client(new URL("./worker.ts", import.meta.url)).bind<
  typeof Opfs
>("opfs");
const readAgainButton = () =>
  page.getByRole("button", { name: "Read again", exact: true });

test("a document its edits hold on an older reader's read can be read again, once a person says the edits may go", async () => {
  const { para } = await openedToEdit();
  // Read by this reader: nothing to offer.
  expect(readAgainButton().query()).toBeNull();
  await userEvent.click(boxOf(para.id));
  pointAt(boxOf(para.id));
  await page.getByRole("button", { name: "Hide" }).click();
  await expect.poll(() => placedOf(para.id)?.hidden).toBe(true);
  await saved("a");

  // Closed, its read made out to be an older reader's, and opened again:
  // the edits hold it there.
  await page.getByRole("button", { name: "Close a" }).click();
  await expect.poll(() => readingOf()).toBeUndefined();
  root!.unmount();
  host!.remove();
  const analysis = [...cacheDir("a"), "analysis.json"];
  const old = JSON.parse((await opfs("readText", analysis))!) as {
    reader: number;
  };
  await opfs(
    "writeText",
    analysis,
    JSON.stringify({ ...old, reader: READER - 1 }),
  );
  mount("/edit/a");
  expect((await ready()).analysis.reader).toBe(READER - 1);
  await pagesDrawn();
  expect(placedOf(para.id)?.hidden).toBe(true);

  // Asked first, and Keep keeps it all.
  await readAgainButton().click();
  await expect
    .element(page.getByText(/Its edits and their history go/))
    .toBeVisible();
  await page.getByRole("button", { name: "Keep" }).click();
  await expect.element(readAgainButton()).toBeVisible();
  expect(readingOf()?.status).toBe("ready");
  expect(placedOf(para.id)?.hidden).toBe(true);

  // Read again: by this reader, the edits and their history gone, and
  // nothing more to offer.
  await userEvent.click(boxOf(para.id));
  expect(selectedIds()).toEqual([para.id]);
  await readAgainButton().click();
  await page.getByRole("button", { name: "Read again", exact: true }).click();
  await expect.poll(selectedIds).toEqual([]);
  await expect
    .poll(
      () =>
        readingOf()?.status === "ready" &&
        (readingOf() as Extract<Reading, { status: "ready" }>).analysis.reader,
      { timeout: 15_000 },
    )
    .toBe(READER);
  await expect.poll(() => placedOf(para.id)?.hidden).toBe(false);
  await expect.element(undoButton()).toBeDisabled();
  expect(readAgainButton().query()).toBeNull();
  expect(await engine.edits("a")).toBeNull();
});

// ---- formatting -------------------------------------------------------------

/** The format bar, where it is shown, or null. */
const formatBar = () =>
  document.querySelector<HTMLElement>("[data-format-bar]");
/** The bar's button for `action`: `h2`, `para`, `quote`, `bold`... */
const formatButton = (action: string) =>
  formatBar()!.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!;
const pressed = (action: string) =>
  formatBar()?.querySelector(`[data-action="${action}"]`)?.ariaPressed;
/** The source line block `id` wrote, as it stands. */
const sourceOf = (id: string) =>
  readingOf()?.status === "ready"
    ? (
        readingOf() as Extract<Reading, { status: "ready" }>
      ).markdown.lines.find((l) => l.block === id)?.text
    : undefined;

test("the format bar is there while the selection is text, and sets how it is written, lit for what it is", async () => {
  const { title, para, picture } = await openedToEdit();
  expect(formatBar()).toBeNull();
  await userEvent.click(boxOf(para.id));
  await expect.poll(() => pressed("para")).toBe("true");
  expect(pressed("h2")).toBe("false");
  // Indent is a list's, and this is a paragraph: there, but not pressable.
  expect(formatButton("indent").disabled).toBe(true);
  expect(formatButton("outdent").disabled).toBe(true);

  // A heading, in the source and the rendered view, and the selection kept.
  await userEvent.click(formatButton("h2"));
  await expect.poll(() => sourceOf(para.id)?.startsWith("## ")).toBe(true);
  await expect.poll(() => writtenBy(para.id).tagName).toBe("H2");
  expect(selectedIds()).toEqual([para.id]);
  await expect.poll(() => pressed("h2")).toBe("true");
  expect(pressed("para")).toBe("false");
  // A heading is set in its own weight.
  expect(formatButton("bold").disabled).toBe(true);
  // One step, which undo takes back.
  await page.getByRole("button", { name: "Undo (Ctrl+Z)" }).click();
  await expect.poll(() => writtenBy(para.id).tagName).toBe("P");

  // Bulleted, then bulleted again: a paragraph once more. Alone in its
  // list it is the first item, which has nothing to nest under.
  await userEvent.click(formatButton("bullet"));
  await expect.poll(() => sourceOf(para.id)?.startsWith("- ")).toBe(true);
  await expect.poll(() => pressed("bullet")).toBe("true");
  expect(formatButton("indent").disabled).toBe(true);
  await userEvent.click(formatButton("bullet"));
  await expect.poll(() => writtenBy(para.id).tagName).toBe("P");
  await expect.poll(() => pressed("para")).toBe("true");

  // Two quoted: one quote in the rendered view, each block lit in it, the
  // quote itself no block of its own.
  await userEvent.click(writtenBy(title), { modifiers: ["Shift"] });
  expect(selectedIds()).toEqual([title, para.id]);
  await userEvent.click(formatButton("quote"));
  await expect
    .poll(() => document.querySelectorAll(".markdown blockquote").length)
    .toBe(1);
  const quote = document.querySelector(".markdown blockquote")!;
  expect(quote.hasAttribute("data-block")).toBe(false);
  expect(quote.contains(writtenBy(title))).toBe(true);
  expect(quote.contains(writtenBy(para.id))).toBe(true);
  expect(writtenBy(title).matches(".selection")).toBe(true);
  expect(writtenBy(para.id).matches(".selection")).toBe(true);
  expect(pressed("quote")).toBe("true");
  // In the source, each line tinted for what follows its `>`.
  await page.getByRole("radio", { name: "raw" }).click();
  const rawLine = (id: string) =>
    document.querySelector<HTMLElement>(`.source > li[data-block="${id}"]`);
  await expect.poll(() => rawLine(title)?.dataset.kind).toBe("heading");
  expect(rawLine(title)!.textContent).toMatch(/^> # /);

  // A picture is not formatted: alone, the bar goes.
  await userEvent.click(boxOf(picture));
  expect(selectedIds()).toEqual([picture]);
  await expect.poll(formatBar).toBeNull();
});

test("the page column ends far enough below the last page to scroll it clear of the format bar", async () => {
  const { line } = await openedToEdit();
  await userEvent.click(boxOf(line));
  await expect.poll(formatBar).not.toBeNull();
  const scroller = pdfScroller();
  await scrollTo(scroller, room(scroller));
  const bar = formatBar()!.getBoundingClientRect();
  const view = scroller.getBoundingClientRect();
  // Over the pane: it is the page it would cover.
  expect(bar.top).toBeLessThan(view.bottom);
  expect(paper().getBoundingClientRect().bottom).toBeLessThanOrEqual(bar.top);
});

test("the bar lights what was pressed in the frame the page shows it, with no fade", async () => {
  const { para } = await openedToEdit();
  await userEvent.click(boxOf(para.id));
  await expect.poll(() => pressed("para")).toBe("true");
  const ground = (action: string) =>
    getComputedStyle(formatButton(action)).backgroundColor;
  const on = ground("para");
  const off = ground("h2");
  formatButton("h2").click();
  await new Promise((r) => requestAnimationFrame(r));
  expect(writtenBy(para.id).tagName).toBe("H2");
  expect(ground("h2")).toBe(on);
  expect(ground("para")).toBe(off);
});

// ---- headers, footers and page numbers --------------------------------------

/** `a.pdf` of three pages, each with a running head in the top band, two
 *  lines of body, and its page number in the bottom band. */
const withFurniture = async () =>
  new File(
    [
      await buildPdf(
        [1, 2, 3].map((n) => (pen: Pen) => {
          pen.text(X, 40, "Field Maintenance Manual");
          pen.lines(X, TOP + PARAGRAPH, prose(2, n));
          pen.text(300, 760, String(n));
        }),
      ),
    ],
    "a.pdf",
  );
const markdownText = () =>
  readingOf()?.status === "ready"
    ? (readingOf() as Extract<Reading, { status: "ready" }>).markdown.text
    : "";

test("page numbers are decided in the Headers & footers panel, beside each repeated line, as edits", async () => {
  await workspace(await withFurniture());
  mount("/edit/a");
  await ready();
  // One button for what is printed around the text, counting what there
  // is to decide: the page numbers and the one repeated line.
  const buttons = () => Array.from(document.querySelectorAll("button"));
  const button = () =>
    buttons().find((b) => b.textContent?.startsWith("Headers & footers"));
  await expect.poll(() => button()?.textContent).toBe("Headers & footers2");
  expect(buttons().some((b) => b.textContent?.startsWith("Page numbers"))).toBe(
    false,
  );
  await userEvent.click(button()!);
  const group = (name: string) =>
    document.querySelector<HTMLElement>(`[role="group"][aria-label="${name}"]`);
  /** The button of group `name` that says `word`. */
  const move = (name: string, word: string) =>
    Array.from(group(name)?.querySelectorAll("button") ?? []).find(
      (b) => b.textContent?.trim() === word,
    );
  await expect.poll(() => group("Page numbers")?.textContent).toMatch(/123/);
  expect(group("Repeated lines")?.textContent).toContain(
    "Field Maintenance Manual",
  );

  // Hidden: each page number a comment in the markdown.
  await userEvent.click(move("Page numbers", "hide")!);
  await expect.poll(markdownText).toContain("<!-- page 2 -->");
  await expect.poll(() => move("Page numbers", "show")).toBeTruthy();
  // The line deleted on its own: gone from every page, the numbers as they
  // were.
  await userEvent.click(move("Repeated lines", "delete")!);
  await expect.poll(markdownText).not.toContain("Field Maintenance Manual");
  expect(markdownText()).toContain("<!-- page 3 -->");
  // Each its own step: undo brings the line back and leaves the numbers.
  await page.getByRole("button", { name: "Undo (Ctrl+Z)" }).click();
  await expect.poll(markdownText).toContain("Field Maintenance Manual");
  expect(markdownText()).toContain("<!-- page 2 -->");

  // Kept with the document.
  await saved("a");
  await page.getByRole("button", { name: "Close a" }).click();
  await expect.poll(() => readingOf()).toBeUndefined();
  root!.unmount();
  host!.remove();
  mount("/edit/a");
  const again = await ready();
  expect(again.edits.page_numbers).toBe("hide");
  expect(again.markdown.text).toContain("<!-- page 1 -->");
});

test("the Headers & footers panel stays inside the window, and its rows scroll", async () => {
  await workspace(await withFurniture());
  mount("/edit/a");
  await ready();
  await page.viewport(1280, 250);
  try {
    const button = () =>
      Array.from(document.querySelectorAll("button")).find((b) =>
        b.textContent?.startsWith("Headers & footers"),
      );
    await expect.poll(() => button()?.disabled).toBe(false);
    await userEvent.click(button()!);
    const panel = () =>
      document.querySelector<HTMLElement>(
        '[role="dialog"][aria-label="Headers and footers"]',
      );
    await expect.poll(panel).not.toBeNull();
    const at = panel()!.getBoundingClientRect();
    expect(at.bottom).toBeLessThanOrEqual(window.innerHeight);
    expect(at.right).toBeLessThanOrEqual(window.innerWidth);
    // What does not fit scrolls, under the panel's name.
    const rows = panel()!.querySelector<HTMLElement>(".overflow-y-auto")!;
    expect(rows.scrollHeight).toBeGreaterThan(rows.clientHeight);
    rows.scrollTop = rows.scrollHeight;
    expect(rows.scrollTop).toBeGreaterThan(0);
    expect(panel()!.textContent).toContain("Headers & footers");
  } finally {
    await page.viewport(1280, 800);
  }
});

test("scrolling the pages keeps the current page's thumbnail lit and in sight", async () => {
  await workspace(pdf(40));
  mount("/edit/a");
  await pagesDrawn();
  await page.getByTitle("Show sidebar").click();
  const strip = () => document.querySelector<HTMLElement>('[role="tabpanel"]')!;
  const lit = () => strip().querySelector<HTMLElement>('[aria-current="page"]');
  await expect.poll(() => lit()?.dataset.page ?? lit()?.title).toBeTruthy();
  /** Whether the lit thumbnail is wholly inside what the strip shows. */
  const inSight = () => {
    const thumb = lit()?.getBoundingClientRect();
    const view = strip().getBoundingClientRect();
    return (
      !!thumb && thumb.top >= view.top - 1 && thumb.bottom <= view.bottom + 1
    );
  };
  // Three quarters down the book, then back to the start.
  for (const at of [0.75, 0.4, 0]) {
    const scroller = pdfScroller();
    await scrollTo(scroller, room(scroller) * at);
    const want = at === 0 ? "Page 1" : null;
    await expect
      .poll(() => lit()?.title, settle)
      .toSatisfy((t: string | undefined) =>
        want ? t === want : !!t && t !== "Page 1",
      );
    await expect.poll(inSight, settle).toBe(true);
  }
});

test("scrolling the thumbnails scrolls the pages with them, end to end, and the strip stays where it was put", async () => {
  await workspace(pdf(40));
  mount("/edit/a");
  await pagesDrawn();
  await page.getByTitle("Show sidebar").click();
  const strip = () =>
    document.querySelector<HTMLElement>('[role="tabpanel"] .overflow-y-auto')!;
  const lit = () =>
    document.querySelector<HTMLElement>(
      '[role="tabpanel"] [aria-current="page"]',
    )?.title;
  await expect.poll(lit).toBe("Page 1");
  // Slid in, and the pane done resizing under it: its thumbnails drawn.
  await expect
    .poll(() => document.querySelectorAll('[role="tabpanel"] canvas').length)
    .toBeGreaterThan(0);
  await new Promise((r) => setTimeout(r, 300));
  const pages = pdfScroller();
  const through = () => pages.scrollTop / room(pages);

  // Half way down the strip: half way down the pages, and the page lit is
  // one in the middle of the book.
  await scrollTo(strip(), room(strip()) * 0.5);
  await expect.poll(through, settle).toBeCloseTo(0.5, 1);
  await expect
    .poll(() => Number(lit()?.replace("Page ", "")), settle)
    .toSatisfy((n: number) => n >= 15 && n <= 26);
  // Led by the strip, the pages do not pull it back.
  const left = strip().scrollTop;
  await new Promise((r) => setTimeout(r, 500));
  expect(strip().scrollTop).toBeCloseTo(left, 0);

  // Its ends are the book's.
  await scrollTo(strip(), room(strip()));
  await expect
    .poll(() => room(pages) - pages.scrollTop, settle)
    .toBeLessThan(2);
  await expect.poll(lit, settle).toBe("Page 40");
  await scrollTo(strip(), 0);
  await expect.poll(() => pages.scrollTop, settle).toBeLessThan(2);
  await expect.poll(lit, settle).toBe("Page 1");

  // And the pages, scrolled, lead the strip again.
  await new Promise((r) => setTimeout(r, 400));
  await scrollTo(pages, room(pages) * 0.75);
  const put = pages.scrollTop;
  await expect
    .poll(() => Number(lit()?.replace("Page ", "")), settle)
    .toBeGreaterThan(25);
  await expect.poll(() => strip().scrollTop, settle).toBeGreaterThan(left);
  // The strip following is not a person scrolling it: the pages stay put.
  await new Promise((r) => setTimeout(r, 300));
  expect(pages.scrollTop).toBeCloseTo(put, 0);
});

test("in a window short enough to show one thumbnail, the strip still leads without being pulled back", async () => {
  await workspace(pdf(40));
  mount("/edit/a");
  await pagesDrawn();
  await page.viewport(1280, 330);
  try {
    await page.getByTitle("Show sidebar").click();
    await expect
      .poll(() => document.querySelectorAll('[role="tabpanel"] canvas').length)
      .toBeGreaterThan(0);
    await new Promise((r) => setTimeout(r, 300));
    const strip = document.querySelector<HTMLElement>(
      '[role="tabpanel"] .overflow-y-auto',
    )!;
    // A person's scroll comes as many small ones, each a frame apart.
    for (let i = 1; i <= 20; i++) {
      strip.scrollTop = i * 37;
      await new Promise((r) => requestAnimationFrame(r));
    }
    await new Promise((r) => setTimeout(r, 500));
    expect(strip.scrollTop).toBeCloseTo(20 * 37, 0);
  } finally {
    await page.viewport(1280, 800);
  }
});
