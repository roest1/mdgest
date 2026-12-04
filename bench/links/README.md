# bench/links

Where a link within a document lands. A PDF's link goes to a page and a point
on it. The markdown can only go to a heading, so `src/lib/links.ts` follows the
point to the block it lands on, then back to the nearest heading the markdown
shows (`[2.1 Agents](#21-agents)`). This checks that mapping on real PDFs,
against what each PDF says about itself. Run by hand, never in CI: the PDFs
aren't ours to commit.

```sh
mkdir -p .vitest/bench/links                         # gitignored
cp ~/books/*.pdf .vitest/bench/links/                # any PDFs, in folders or not
bun run bench:links                                  # every PDF there
VITE_LINKS=arxiv VITE_LINKS_LIMIT=50 bun run bench:links   # the first 50 whose paths match /arxiv/
```

The READoc PDFs that `bench:accuracy readoc` fetches have the most to check
(LaTeX papers, which name their sections' places). Unpack them under the
folder:

```sh
D=~/.cache/mdgest-bench/data/readoc/782bf954e4d9a31ae2bcfe14ff59f1f4b2467592
unzip -q $D/arxiv.zip -d .vitest/bench/links/readoc/
unzip -q $D/github.zip -d .vitest/bench/links/readoc/
```

## What it checks

Every PDF is read the way the app reads it (`readPage` with the document,
then `structure`). Then two sources of truth are compared with where
`landing` puts each place:

- **outline**: each bookmark gives a title and a place. The place should be
  under a heading with that title. Titles are compared as letters and digits
  only, allowing 15% of characters to differ (a bookmark drops what its font
  can't say, like "Poincar" for "Poincaré") and allowing a number the bookmark
  leaves out ("1 Introduction" for "Introduction").
- **named**: LaTeX's hyperref names a section's place `section.3.2`. Every link
  naming one should land under the heading numbered 3.2 (or III, in IEEE's
  styles). Starred sections have no number and aren't checked.

Each check comes to one verdict:

| Verdict    | Meaning                                                                                                                                            |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `heading`  | Under the right heading: the link the markdown writes is right.                                                                                    |
| `unheaded` | Lands on the right block, but the reader didn't make it a heading, so the link goes to the heading before. A reader miss.                          |
| `page`     | The place names only a page (no point, or one above everything on it), and the page's first block isn't under that heading.                        |
| `early`    | The place is above the heading it names, which is further down the same page. The PDF's own place is wrong, and a viewer stops short the same way. |
| `wrong`    | Lands somewhere else.                                                                                                                              |
| `nowhere`  | Lands on no block, or under no heading.                                                                                                            |

The results line gives two rates per source:

- **heading**: right links out of all checks. This is what a reader of the
  markdown gets, and it depends on the reader's headings too.
- **placed**: `heading` plus `unheaded`, out of the checks whose place is
  right and names more than a page (all but `page` and `early`). This is the
  mapping's own accuracy.

Each run appends to `.vitest/bench/links/results.txt`: the commit (`+changes`
for a dirty tree), then a line per document, then a line per folder, then the
total. `misses.json` holds up to 40 misses per document, from the last run, to
read through.
