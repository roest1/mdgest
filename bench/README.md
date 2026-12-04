# bench

Three measures of mdgest, all run by hand and none part of CI.

- [`accuracy/`](accuracy/README.md): what the reader makes of public
  PDF-to-Markdown benchmarks, scored by each benchmark's own scorer.
  `bun run bench:accuracy <benchmark>`.
- [`speed/`](speed/README.md): how long an edit takes to show on a long
  book. `bun run bench:speed`.
- [`links/`](links/README.md): where a link within a document lands, checked
  against the document's own outline and section names.
  `bun run bench:links`.
