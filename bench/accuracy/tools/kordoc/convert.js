/** kordoc over a job's PDFs: its defaults, with OCR off, and the pictures'
 *  bytes left out, which no scorer reads.
 *
 *  OCR is off because the comparison is between readers of the text layer;
 *  left to its default, it would run only where its models happen to have
 *  been fetched. This is `tools/peer.py`'s `run`, for the one peer that is
 *  not in Python. */

import { parse } from "kordoc";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

// Its package.json is not one of its exports; its entry is in `dist/`.
const { version } = createRequire(import.meta.url)(
  join(
    dirname(createRequire(import.meta.url).resolve("kordoc")),
    "../package.json",
  ),
);

const job = JSON.parse(await readFile(process.argv[2], "utf8"));
const files = {};
let done = 0;
for (const file of job.files) {
  const to = join(job.out, file.replace(/\.pdf$/i, ".md"));
  await mkdir(dirname(to), { recursive: true });
  let markdown = "";
  const started = performance.now();
  try {
    const read = await parse(await readFile(join(job.pdfs, file)), {
      ocr: false,
      images: false,
    });
    if (!read.success) throw new Error(`${read.code}: ${read.error}`);
    markdown = read.markdown;
    files[file] = { pages: read.pageCount, ms: performance.now() - started };
  } catch (cause) {
    // One document's failure is its own.
    files[file] = { pages: 0, ms: 0, error: String(cause) };
  }
  await writeFile(to, markdown);
  if (++done % 100 === 0) console.log(`  ${done}/${job.files.length}`);
}
await writeFile(join(job.out, job.run), JSON.stringify({ version, files }));
