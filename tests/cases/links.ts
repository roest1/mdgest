/** Links: a link annotation over a line makes that line's block a link.
 *
 * A line is the finest grain a link is tied to -- half a line's area under
 * the link's box carries it -- and a block is a link only when every line
 * of it points the same way.
 *
 * A link to a place in the document goes, in the markdown, to the heading
 * that place is under, by the id GitHub gives it (`links.ts`). */

import { LEADING, PARAGRAPH, type Pen, type Place } from "../fixtures/pdf";
import type { Case } from "./case";
import { joined, prose, TOP, X } from "./text";

const GUIDE = "https://example.com/pumps/guide";

/** Lines narrow enough to leave a right column beside them. */
const LEFT = [
  "Pumps are inspected yearly by",
  "the facility engineering group.",
  "Spare gaskets are kept in the",
];

/** A link box over the line whose baseline is `y`, `w` points wide. */
const over = (y: number, w = 420) => [X - 2, y - 10, w, 14] as const;

export const links: Case[] = [
  {
    name: "links-whole-block",
    about:
      "A paragraph whose every line is under one link is written [text](url).",
    pages: [
      (pen) => {
        pen.lines(X, TOP, prose(2));
        pen.link(...over(TOP), GUIDE);
        pen.link(...over(TOP + LEADING), GUIDE);
        pen.lines(X, TOP + 3 * PARAGRAPH, prose(3, 2), { leading: PARAGRAPH });
      },
    ],
    blocks: [
      `p ${joined(prose(2))} -> ${GUIDE}`,
      ...prose(3, 2).map((l) => `p ${l}`),
    ],
    markdown: [
      `[${joined(prose(2))}](${GUIDE})`,
      "",
      ...prose(3, 2).flatMap((l) => [l, ""]),
    ].join("\n"),
  },
  {
    name: "links-part-of-a-block",
    about:
      "A link over one line of two, or over under half of a line, links nothing: a block is a link only when all of it is.",
    pages: [
      (pen) => {
        pen.lines(X, TOP, prose(2));
        pen.link(...over(TOP), GUIDE);
        pen.text(X, TOP + PARAGRAPH + LEADING, prose(1, 2)[0]);
        pen.link(...over(TOP + PARAGRAPH + LEADING, 100), GUIDE);
        pen.lines(X, TOP + 3 * PARAGRAPH, prose(3, 3), { leading: PARAGRAPH });
      },
    ],
    blocks: [
      `p ${joined(prose(2))}`,
      `p ${prose(1, 2)[0]}`,
      ...prose(3, 3).map((l) => `p ${l}`),
    ],
    markdown: [
      joined(prose(2)),
      "",
      prose(1, 2)[0],
      "",
      ...prose(3, 3).flatMap((l) => [l, ""]),
    ].join("\n"),
  },
  {
    name: "links-unsafe-characters",
    about:
      "Spaces and parentheses in a link's URL are percent-encoded, so they cannot end the markdown link early.",
    pages: [
      (pen) => {
        pen.text(X, TOP, "Read the maintenance guide online.");
        pen.link(...over(TOP), "https://example.com/pump guide (rev 2).pdf");
        pen.lines(X, TOP + PARAGRAPH, prose(3), { leading: PARAGRAPH });
      },
    ],
    blocks: [
      // pdf.js hands the URL over with its spaces encoded, its parentheses
      // not: the markdown is left to encode those.
      "p Read the maintenance guide online. -> https://example.com/pump%20guide%20(rev%202).pdf",
      ...prose(3).map((l) => `p ${l}`),
    ],
    markdown: [
      "[Read the maintenance guide online.](https://example.com/pump%20guide%20%28rev%202%29.pdf)",
      "",
      ...prose(3).flatMap((l) => [l, ""]),
    ].join("\n"),
  },
  {
    name: "links-elsewhere-on-the-page",
    about:
      "A link marks only the lines under its box: a line apart from it on both axes -- the left column, below the link's baseline -- is not, however far apart.",
    pages: [
      (pen) => {
        pen.lines(X, TOP, LEFT, { leading: PARAGRAPH });
        pen.text(X + 258, TOP, "See the pump guide online.");
        pen.link(X + 258 - 2, TOP - 10, 140, 14, GUIDE);
      },
    ],
    blocks: [
      ...LEFT.map((l) => `p ${l}`),
      `p See the pump guide online. -> ${GUIDE}`,
    ],
    markdown: [
      ...LEFT.flatMap((l) => [l, ""]),
      `[See the pump guide online.](${GUIDE})`,
      "",
    ].join("\n"),
  },

  {
    name: "links-within-contents",
    about:
      "A contents line links to the heading its place lands on: on another page, through a name in the document's table, and for a link to a whole page, the heading the page's first block is under.",
    pages: [
      (pen) => {
        pen.text(X, 100, "Contents", { size: 18 });
        contents(pen, [
          ["1 Pumps 2", { page: 2, left: X, top: 80 }],
          ["2 Valves 2", { page: 2, left: X, top: 240 }],
          ["3 Seals 3", { page: 3, left: X, top: 80, name: "section.3" }],
          ["Seal sizes 4", { page: 4 }],
        ]);
      },
      (pen) => {
        pen.text(X, 100, "1 Pumps", { size: 18 });
        pen.lines(X, 140, prose(3));
        pen.text(X, 260, "2 Valves", { size: 18 });
        pen.lines(X, 300, prose(3, 3));
      },
      (pen) => {
        pen.text(X, 100, "3 Seals", { size: 18 });
        pen.lines(X, 140, prose(3, 6));
      },
      (pen) => pen.lines(X, TOP, prose(3, 1)),
    ],
    blocks: [
      "h1 Contents",
      "p 1 Pumps 2 -> page 2 (72, 80)",
      "p 2 Valves 2 -> page 2 (72, 240)",
      "p 3 Seals 3 -> page 3 (72, 80)",
      "p Seal sizes 4 -> page 4",
      "---",
      "h1 1 Pumps",
      `p ${joined(prose(3))}`,
      "h1 2 Valves",
      `p ${joined(prose(3, 3))}`,
      "---",
      "h1 3 Seals",
      `p ${joined(prose(3, 6))}`,
      "---",
      `p ${joined(prose(3, 1))}`,
    ],
    markdown: [
      "# Contents",
      "",
      "[1 Pumps 2](#1-pumps)",
      "",
      "[2 Valves 2](#2-valves)",
      "",
      "[3 Seals 3](#3-seals)",
      "",
      "[Seal sizes 4](#3-seals)",
      "",
      "---",
      "",
      "# 1 Pumps",
      "",
      joined(prose(3)),
      "",
      "# 2 Valves",
      "",
      joined(prose(3, 3)),
      "",
      "---",
      "",
      "# 3 Seals",
      "",
      joined(prose(3, 6)),
      "",
      "---",
      "",
      joined(prose(3, 1)),
      "",
    ].join("\n"),
  },
  {
    name: "links-within-repeated-headings",
    about:
      "Two headings of the same words have ids GitHub numbers on, summary and summary-1, and each link goes to its own.",
    pages: [
      (pen) =>
        contents(pen, [
          ["Pumps: summary", { page: 2, left: X, top: 160 }],
          ["Valves: summary", { page: 3, left: X, top: 160 }],
        ]),
      (pen) => {
        pen.text(X, 100, "Pumps", { size: 18 });
        pen.lines(X, 140, prose(1));
        pen.text(X, 180, "Summary", { size: 18 });
        pen.lines(X, 220, prose(1, 1));
      },
      (pen) => {
        pen.text(X, 100, "Valves", { size: 18 });
        pen.lines(X, 140, prose(1, 2));
        pen.text(X, 180, "Summary", { size: 18 });
        pen.lines(X, 220, prose(1, 3));
      },
    ],
    blocks: [
      "p Pumps: summary -> page 2 (72, 160)",
      "p Valves: summary -> page 3 (72, 160)",
      "---",
      "h1 Pumps",
      `p ${prose(1)[0]}`,
      "h1 Summary",
      `p ${prose(1, 1)[0]}`,
      "---",
      "h1 Valves",
      `p ${prose(1, 2)[0]}`,
      "h1 Summary",
      `p ${prose(1, 3)[0]}`,
    ],
    markdown: [
      "[Pumps: summary](#summary)",
      "",
      "[Valves: summary](#summary-1)",
      "",
      "---",
      "",
      "# Pumps",
      "",
      prose(1)[0],
      "",
      "# Summary",
      "",
      prose(1, 1)[0],
      "",
      "---",
      "",
      "# Valves",
      "",
      prose(1, 2)[0],
      "",
      "# Summary",
      "",
      prose(1, 3)[0],
      "",
    ].join("\n"),
  },
  {
    name: "links-within-under-a-heading",
    about:
      "A link to a paragraph goes to the heading it is under; one to a place before every heading goes nowhere, and its words are written as they are.",
    pages: [
      (pen) =>
        contents(pen, [
          ["The bearing schedule", { page: 2, left: X, top: 210 }],
          ["The foreword", { page: 2, left: X, top: 85 }],
        ]),
      (pen) => {
        pen.lines(X, TOP, prose(2));
        pen.text(X, 160, "Bearings", { size: 18 });
        pen.lines(X, 200, prose(1, 2), { leading: PARAGRAPH });
        pen.lines(X, 230, prose(2, 3));
      },
    ],
    blocks: [
      "p The bearing schedule -> page 2 (72, 210)",
      "p The foreword -> page 2 (72, 85)",
      "---",
      `p ${joined(prose(2))}`,
      "h1 Bearings",
      `p ${prose(1, 2)[0]}`,
      `p ${joined(prose(2, 3))}`,
    ],
    markdown: [
      "[The bearing schedule](#bearings)",
      "",
      "The foreword",
      "",
      "---",
      "",
      joined(prose(2)),
      "",
      "# Bearings",
      "",
      prose(1, 2)[0],
      "",
      joined(prose(2, 3)),
      "",
    ].join("\n"),
  },
  {
    name: "links-within-two-columns",
    about:
      "A place in the right column lands on the heading there, not on the left column's text beside and below it.",
    pages: [
      (pen) =>
        contents(pen, [["Valves", { page: 2, left: X + 258, top: 175 }]]),
      (pen) => {
        pen.text(X, 100, "Pumps", { size: 18 });
        pen.lines(X, 140, [...LEFT, ...LEFT, ...LEFT, ...LEFT]);
        pen.lines(X + 258, 140, ["Valves are kept in the", "store room."]);
        pen.text(X + 258, 196, "Valves", { size: 18 });
        pen.lines(X + 258, 236, ["Each valve is tagged.", "Tags are red."]);
      },
    ],
    blocks: [
      "p Valves -> page 2 (330, 175)",
      "---",
      "h1 Pumps",
      `p ${joined([...LEFT, ...LEFT, ...LEFT, ...LEFT])}`,
      "p Valves are kept in the store room.",
      "h1 Valves",
      "p Each valve is tagged. Tags are red.",
    ],
    markdown: [
      "[Valves](#valves)",
      "",
      "---",
      "",
      "# Pumps",
      "",
      joined([...LEFT, ...LEFT, ...LEFT, ...LEFT]),
      "",
      "Valves are kept in the store room.",
      "",
      "# Valves",
      "",
      "Each valve is tagged. Tags are red.",
      "",
    ].join("\n"),
  },
];

/** Contents lines a paragraph apart from the top, each linked to its
 *  place. */
function contents(pen: Pen, entries: [string, Place][]): void {
  entries.forEach(([text, to], i) => {
    const y = 150 + i * PARAGRAPH;
    pen.text(X, y, text);
    pen.goto(...over(y), to);
  });
}
