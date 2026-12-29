/** Tables: the three ways one is set -- in a grid, between rules, with no
 *  lines -- what their cells hold, and what only looks like one. */

import { LEADING, widthOf, type Pen, type Style } from "../fixtures/pdf";
import type { Case } from "./case";
import { joined, prose, TOP, X } from "./text";

/** Baseline to baseline between a table's rows. */
const ROW = 18;

interface Spec {
  x?: number;
  y?: number;
  widths: number[];
  rows: string[][];
  /** Columns set to the right. */
  right?: number[];
  style?: (r: number, c: number) => Style;
}

/** A table's words, the first row's baseline at `y`. */
function words(pen: Pen, spec: Spec): void {
  const { x = X, y = TOP, widths, rows, right = [], style } = spec;
  rows.forEach((row, r) => {
    let left = x;
    row.forEach((text, c) => {
      const look = style?.(r, c) ?? {};
      const at = right.includes(c)
        ? left + widths[c] - 4 - widthOf(text, look.size, look.face)
        : left + 4;
      if (text) pen.text(at, y + r * ROW, text, look);
      left += widths[c];
    });
  });
}

/** Where row `r`'s top line goes. */
const above = (r: number, y = TOP) => y - 12 + r * ROW;

/** A table's words, and lines around every cell. */
function grid(pen: Pen, spec: Spec): void {
  words(pen, spec);
  const { x = X, y = TOP, widths, rows } = spec;
  const w = widths.reduce((a, b) => a + b, 0);
  for (let r = 0; r <= rows.length; r++)
    pen.stroke(x, above(r, y), x + w, above(r, y));
  let left = x;
  for (const width of [0, ...widths]) {
    left += width;
    pen.stroke(left, above(0, y), left, above(rows.length, y));
  }
}

/** A rule at `y` as Word draws it: a piece for each cell, not quite meeting. */
function pieces(pen: Pen, y: number, widths: number[], x = X): void {
  for (const w of widths) {
    pen.stroke(x, y, x + w - 0.5, y);
    x += w;
  }
}

const MARKS = [
  "Buy: returns over 20% in the next six months",
  "Hold: returns between 10% and 20% in that time",
  "Neutral: returns within 10% of the market",
  "Avoid: returns 10% to 20% under the market",
  "Sell: returns over 20% less in six months",
];

/** Two columns of a page, whose lines are short in the middle. */
const NOTICES = [
  ["The clinic is open to all every", "The pool is open to all every"],
  ["day of the week but one, and", "day of the week but one, and"],
  ["no letter from home is needed.", "no towel is lent at the door."],
  ["Doctor Reed", "Swimming hall"],
  ["Mondays, 9 to 12", "Quay Street 13"],
  ["Doctor Lane", "Phone 555 0133"],
  ["Tuesdays, 2 to 5", "Cinema"],
  ["Eye tests", "Mill Street 8"],
  ["Doctor Shaw", "Phone 555 0155"],
  ["Fridays, 9 to 11", "Shows at 8"],
  ["Children are seen first on any", "Seats are sold at the door on"],
  ["day that the school is closed.", "any day that a film is shown."],
];

/** Lines of a text, for color behind each. */
const SHADED = [
  "The society meets on the first Monday",
  "of the month in the hall by the quay,",
  "Lending: | the library",
  "Members pay ten a year for the letter",
  "and the lessons, which begin in the",
  "autumn and go on until late in April,",
  "Letters: | the keeper",
  "A stall is kept at the summer fair, and",
  "Lessons: | the long room",
  "The hall is shut for all of August, as",
  "is the library, though its box by the",
  "gate is not: put books in it there.",
  "The keeper has the key and will open",
  "it for anyone who writes a day before.",
];

/** Five columns, for headings over some of them. */
const YARDS = [
  ["Yard", "North", "South", "East", "West"],
  ["Spring", "12.5", "14.1", "9.8", "11.2"],
  ["Summer", "10.3", "11.9", "8.4", "10.6"],
  ["Autumn", "13.7", "15.2", "10.1", "12.4"],
];

/** Two cells, each as the lines it wraps to. */
const WRAPPED = [
  [
    "The pumps are drained once a year",
    "and their gauges are read against",
    "the one kept in the office.",
  ],
  [
    "New gaskets are cut here and sent",
    "to the other sites, packed in sand",
    "and marked by size.",
  ],
];

const PARTS = [
  ["Part", "Stock", "Price"],
  ["Gasket", "12", "4.50"],
  ["Bearing", "8", "19.25"],
  ["Coupling", "140", "102.00"],
];
const widths = [120, 80, 80];

const FLOWS = [
  ["North", "12.1", "340"],
  ["South", "9.4", "287"],
  ["East", "11.0", "310"],
  ["West", "8.8", "265"],
];
const FLOW_WIDTHS = [110, 110, 110];

const MEASURES = [
  ["Pump gauge A", "3 days 5 hours", "50 hours"],
  ["Pump gauge B", "4 days 6 hours", "23 hours"],
  ["Pump gauge C", "3 days 9 hours", "35 hours"],
  ["Pump gauge D", "5 days 2 hours", "1 minute"],
  ["Pump gauge E", "5 days 6 hours", "3 hours"],
];

/** Where each listing starts, and its lines. */
const LISTINGS: [number, string[]][] = [
  [TOP, ["cd pumps/build", "make", "cd ./gauges", "bash compile.sh"]],
  [TOP + 90, ["pump check --all"]],
];

const YEARS = ["2021", "2022", "2023"];
/** Labels, and a figure for each of the years. */
const STATEMENT = [
  ["Cash", "974", "1,574", "1,755"],
  ["Stock on hand", "690", "739", "992"],
  ["Owed to us", "828", "946", "444"],
  ["Buildings", "3,410", "3,597", "3,610"],
  ["Machines", "184", "187", "195"],
  ["Tools", "24", "36", "40"],
  ["Total", "6,110", "7,079", "8,036"],
  ["Sales", "5,356", "5,827", "7,827"],
  ["Wages", "905", "1,170", "1,650"],
  ["Profit", "4,451", "4,657", "6,177"],
  ["Growth", "9.6%", "3.1%", "12.6%"],
  ["Margin", "35.5%", "35.7%", "34.7%"],
  ["Turnover", "0.59", "0.55", "0.56"],
];

/** Lines of prose that break anywhere, as a narrow column's do. */
const ARTICLE = Array.from({ length: 8 }, (_, i) =>
  i % 2
    ? "kept beside the loading dock now."
    : "Pumps are inspected yearly, parts",
);
const OTHER = Array.from({ length: 8 }, (_, i) =>
  i % 2
    ? "grease goes on the pump bearings."
    : "Any gauge is checked yearly, and",
);

/** The same as wide as a page. */
const WIDE = ARTICLE.slice(0, 6).map((line, i) => `${line} ${OTHER[i]}`);

const PAIRS = [
  ["Jagger", "23.0", "Karl", "32.3"],
  ["Trego", "13.5", "Jagger", "22.7"],
  ["Karl", "12.9", "Trego", "11.7"],
  ["Ogallala", "7.5", "Dominator", "7.2"],
  ["Dominator", "4.3", "Ogallala", "6.5"],
];

/** Who, and the lines of what they said. */
const ENTRIES = [
  [
    "Bates, Ann",
    "Advises the board of a pump maker, and",
    "is paid for travel.",
  ],
  ["Cole, Roy", "Holds no shares in any supplier."],
  ["Dunn, Lee", "Was given parts to test by two makers", "of gaskets."],
  ["Ford, May", "Has nothing to declare."],
];

/** A list in two columns, the second starting further down. */
const LISTED = [
  ["Apples"],
  ["Beans"],
  ["Bread (whole grain)"],
  ["Cabbage", "Pickles"],
  ["Cottage cheese (low fat)", "Pineapple"],
  ["Cream", "Popcorn, unsalted"],
  ["Cucumbers", "Radishes"],
  ["Kale", "Salsa"],
];

/** The outline of a box. */
function box(pen: Pen, x: number, y: number, w: number, h: number): void {
  for (const at of [y, y + h]) pen.stroke(x, at, x + w, at);
  for (const at of [x, x + w]) pen.stroke(at, y, at, y + h);
}

const VALUES = [
  ["Rating", "Good (kept)"],
  ["Rent", "USD18.38"],
  ["Rent next year", "USD24.50"],
  ["Worth", "USD9.94bn"],
  ["Traded a day", "USD15.46mn"],
  ["Parts", "540.85mn"],
  ["Free to trade", "50%"],
];

const FIGURES = ["117", "1.22", "129", "1.19"];

const CODES = [
  ["Residue", "Primer", "Order", "Melts at"],
  ["603", "S603A_fp", "K1-TGGGTTCCTG", "61"],
  ["", "S603A_rp", "K1-TGCCTTAGAG", ""],
  ["608", "S608A_fp", "K1-GCCCATCTGT", "58"],
  ["", "S608A_rp", "K1-GCCCATCTGA", ""],
  ["744", "S744A_fp", "K1-CCCAACGCCC", "64"],
  ["", "S744A_rp", "K1-CCGTGAGCGG", ""],
];

const DOCKETS = [
  ["Tree frog of the northern hills", "FWS-R2-ES-2016-0111-0001"],
  ["Darter of the lower river", "FWS-R6-ES-2016-0113-0001"],
  ["Black snail of the upper river", "FWS-R4-ES-2016-0112-0001"],
  ["Tiger beetle of the highlands", "FWS-R4-ES-2016-0114-0001"],
  ["Cave beetle of the two caves", "FWS-R4-ES-2016-0115-0001"],
];

/** A parser's steps, numbered. */
const STEPS = [
  ["", "Stack", "Input", "Action"],
  ["1", "a0", "int x", "shift 3"],
  ["2", "a0 int 3", "x y", "reduce 2"],
  ["3", "a0 T 2", "x y z", "shift 6"],
  ["4", "a0 T 2 id", "y z", "reduce 5"],
  ["5", "a0 T 2 V", "z", "shift 7"],
  ["6", "a0 D 1", "end", "accept"],
];

/** Rows of words, each with where it starts. */
const SCATTERED: [number, string][][] = [
  [
    [0, "Pump"],
    [110, "gasket"],
    [230, "yearly"],
  ],
  [
    [14, "Play"],
    [131, "dry"],
    [212, "grease"],
  ],
  [
    [5, "Keep"],
    [98, "gauge"],
    [249, "parts"],
  ],
  [
    [22, "Log"],
    [120, "pressure"],
    [222, "supply"],
  ],
  [
    [10, "Page"],
    [142, "any"],
    [238, "group"],
  ],
];

const table = (rows: string[][]) =>
  `table ${rows.map((row) => row.join(" | ")).join(" / ")}`;

export const tables: Case[] = [
  // ---- a grid -------------------------------------------------------------
  {
    name: "tables-grid",
    about:
      "Lines around every cell make a table, and each column is set as the page sets it.",
    pages: [(pen) => grid(pen, { widths, rows: PARTS, right: [1, 2] })],
    blocks: [table(PARTS)],
    markdown: [
      "| Part | Stock | Price |",
      "| --- | --: | --: |",
      "| Gasket | 12 | 4.50 |",
      "| Bearing | 8 | 19.25 |",
      "| Coupling | 140 | 102.00 |",
      "",
    ].join("\n"),
  },
  {
    name: "tables-grid-filled-lines",
    about:
      "The same, the lines drawn as thin filled boxes, as Word writes them.",
    pages: [
      (pen) => {
        words(pen, { widths, rows: PARTS });
        for (let r = 0; r <= 4; r++) pen.fill(X, above(r), 280, 0.5);
        for (const x of [0, 120, 200, 280]) pen.fill(X + x, above(0), 0.5, 72);
      },
    ],
    blocks: [table(PARTS)],
  },
  {
    name: "tables-grid-merged",
    about:
      "A heading over two columns and a label beside two rows are written in each: markdown has no merged cells.",
    pages: [
      (pen) => {
        const rows = [
          ["Site", "Sales", ""],
          ["", "Q1", "Q2"],
          ["North", "10", "20"],
          ["South", "30", "40"],
        ];
        words(pen, { widths, rows });
        for (const r of [0, 2, 3, 4])
          pen.stroke(X, above(r), X + 280, above(r));
        pen.stroke(X + 120, above(1), X + 280, above(1));
        for (const x of [0, 120, 280])
          pen.stroke(X + x, above(0), X + x, above(4));
        pen.stroke(X + 200, above(1), X + 200, above(4));
      },
    ],
    blocks: [
      table([
        ["Site", "Sales", "Sales"],
        ["Site", "Q1", "Q2"],
        ["North", "10", "20"],
        ["South", "30", "40"],
      ]),
    ],
  },
  {
    name: "tables-grid-wrapped",
    about: "A cell's wrapped lines are one cell, and an empty cell is kept.",
    pages: [
      (pen) => {
        pen.text(X + 4, TOP, "Step");
        pen.text(X + 64, TOP, "What to do");
        pen.text(X + 224, TOP, "Sign");
        pen.text(X + 4, TOP + 18, "First");
        pen.lines(X + 64, TOP + 18, [
          "Grease the pump bearings with",
          "the approved lithium type",
        ]);
        pen.text(X + 4, TOP + 48, "Next");
        pen.text(X + 64, TOP + 48, "Log the repair");
        for (const y of [-12, 6, 36, 54])
          pen.stroke(X, TOP + y, X + 280, TOP + y);
        for (const x of [0, 60, 220, 280])
          pen.stroke(X + x, TOP - 12, X + x, TOP + 54);
      },
    ],
    blocks: [
      table([
        ["Step", "What to do", "Sign"],
        [
          "First",
          "Grease the pump bearings with the approved lithium type",
          "",
        ],
        ["Next", "Log the repair", ""],
      ]),
    ],
  },
  {
    name: "tables-grid-some-columns",
    about:
      "A grid that draws a line between only some of its columns still has the others.",
    pages: [
      (pen) => {
        const rows = [
          ["Site", "Q1", "Q2"],
          ["North", "10", "20"],
          ["South", "30", "40"],
          ["East", "50", "60"],
        ];
        words(pen, { widths, rows });
        for (let r = 0; r <= 4; r++) pen.stroke(X, above(r), X + 280, above(r));
        for (const x of [0, 120, 280])
          pen.stroke(X + x, above(0), X + x, above(4));
      },
    ],
    blocks: [
      table([
        ["Site", "Q1", "Q2"],
        ["North", "10", "20"],
        ["South", "30", "40"],
        ["East", "50", "60"],
      ]),
    ],
  },
  {
    name: "tables-grid-run-across",
    about:
      "Words of two cells written as one run are parted at the line between them.",
    pages: [
      (pen) => {
        const rows = [
          ["Month", "Spent", "Left"],
          ["June", "", "140"],
          ["July", "51805 78513", ""],
          ["August", "75415", "75354"],
        ];
        words(pen, { widths: [80, 34, 60], rows });
        for (let r = 0; r <= 4; r++) pen.stroke(X, above(r), X + 174, above(r));
        for (const x of [0, 80, 114, 174])
          pen.stroke(X + x, above(0), X + x, above(4));
      },
    ],
    blocks: [
      table([
        ["Month", "Spent", "Left"],
        ["June", "", "140"],
        ["July", "51805", "78513"],
        ["August", "75415", "75354"],
      ]),
    ],
  },
  {
    name: "tables-side-by-side",
    about: "Two grids beside one another are two tables.",
    pages: [
      (pen) => {
        const two = (rows: string[][]) => rows.map((row) => row.slice(0, 2));
        grid(pen, { widths: [100, 80], rows: two(PARTS) });
        grid(pen, { x: X + 260, widths: [100, 80], rows: two(PARTS) });
      },
    ],
    blocks: [0, 1].map(() => table(PARTS.map((row) => row.slice(0, 2)))),
  },
  {
    name: "tables-between-paragraphs",
    about: "A table is read where it is among the text around it.",
    pages: [
      (pen) => {
        pen.lines(X, TOP, prose(2));
        grid(pen, { y: TOP + 60, widths, rows: PARTS });
        pen.lines(X, TOP + 160, prose(2, 2));
      },
    ],
    blocks: [`p ${joined(prose(2))}`, table(PARTS), `p ${joined(prose(2, 2))}`],
  },

  // ---- between rules --------------------------------------------------------
  {
    name: "tables-ruled",
    about:
      "Three rules across and no line down: the columns are told by the text.",
    pages: [
      (pen) => {
        words(pen, { widths, rows: PARTS, right: [1, 2] });
        for (const r of [0, 1, 4]) pen.stroke(X, above(r), X + 280, above(r));
      },
    ],
    blocks: [table(PARTS)],
  },
  {
    name: "tables-ruled-in-a-column",
    about: "A ruled table in one column of a page, beside another's prose.",
    pages: [
      (pen) => {
        const short = Array.from({ length: 8 }, (_, i) =>
          i % 2
            ? "kept beside the loading dock now."
            : "Pumps are inspected yearly, parts",
        );
        pen.lines(X, TOP, short);
        const rows = PARTS.map((row) => row.slice(0, 2));
        words(pen, { x: 330, widths: [110, 60], rows });
        for (const r of [0, 1, 4]) pen.stroke(330, above(r), 500, above(r));
      },
    ],
    blocks: [
      `p ${Array.from({ length: 8 }, (_, i) => (i % 2 ? "kept beside the loading dock now." : "Pumps are inspected yearly, parts")).join(" ")}`,
      table(PARTS.map((row) => row.slice(0, 2))),
    ],
  },

  {
    name: "tables-ruled-wrapped-rows",
    about:
      "Every column of a row wraps, and the space between rows tells them apart: a date starts each.",
    pages: [
      (pen) => {
        const rows = [
          [
            ["Begin the design"],
            ["March 10"],
            ["Report sent to", "the office"],
          ],
          [
            ["Finish the design", "at the sixty mark"],
            ["May 2"],
            ["Drawings sent to", "the office"],
          ],
          [
            ["Build the pump", "house and test it"],
            ["July 22"],
            ["Certificate"],
          ],
          [["Hand it over"], ["October 4"], ["Keys"]],
        ];
        pen.text(X + 4, TOP, "Milestone");
        pen.text(X + 134, TOP, "Date");
        pen.text(X + 224, TOP, "Deliverable");
        rows.forEach((row, r) =>
          row.forEach((lines, c) =>
            pen.lines(X + 4 + [0, 130, 220][c], TOP + 20 + 36 * r, lines),
          ),
        );
        for (const y of [-12, 6, 160]) pen.stroke(X, TOP + y, X + 340, TOP + y);
      },
    ],
    blocks: [
      table([
        ["Milestone", "Date", "Deliverable"],
        ["Begin the design", "March 10", "Report sent to the office"],
        [
          "Finish the design at the sixty mark",
          "May 2",
          "Drawings sent to the office",
        ],
        ["Build the pump house and test it", "July 22", "Certificate"],
        ["Hand it over", "October 4", "Keys"],
      ]),
    ],
  },
  {
    name: "tables-ruled-every-row",
    about:
      "A rule under every row: a row is what is between two, however it wraps.",
    pages: [
      (pen) => {
        pen.text(X + 4, TOP, "Option");
        pen.text(X + 124, TOP, "Description");
        pen.text(X + 4, TOP + 20, "Speed");
        pen.lines(X + 124, TOP + 20, prose(3));
        pen.text(X + 4, TOP + 66, "Pressure");
        pen.lines(X + 124, TOP + 66, prose(2, 3));
        for (const y of [-12, 6, 52, 88])
          pen.stroke(X, TOP + y, X + 460, TOP + y);
      },
    ],
    blocks: [
      table([
        ["Option", "Description"],
        ["Speed", joined(prose(3))],
        ["Pressure", joined(prose(2, 3))],
      ]),
    ],
  },

  // ---- with no lines ----------------------------------------------------------
  {
    name: "tables-unruled",
    about: "Columns that hold down the page are a table with no line drawn.",
    pages: [(pen) => words(pen, { widths, rows: PARTS, right: [1, 2] })],
    blocks: [table(PARTS)],
  },
  {
    name: "tables-unruled-beside-an-article",
    about:
      "A list of figures beside an article, on the article's own baselines, is a table without it, and what is past the article is no column of it.",
    pages: [
      (pen) => {
        FLOWS.forEach(([place, , total], i) => {
          pen.text(X, TOP + i * LEADING, place);
          pen.text(X + 60, TOP + i * LEADING, total);
        });
        pen.lines(210, TOP, ARTICLE);
        pen.lines(450, TOP, ["Gaskets kept", "yearly"]);
      },
    ],
    blocks: [
      table(FLOWS.map(([place, , total]) => [place, total])),
      `p ${joined(ARTICLE)}`,
      "p Gaskets kept yearly",
    ],
  },

  // ---- cells --------------------------------------------------------------------
  {
    name: "tables-cell-style",
    about:
      "Bold and italic in a cell are kept, a link in one links, and a heading's bold is the heading's.",
    pages: [
      (pen) => {
        grid(pen, {
          widths,
          rows: PARTS,
          style: (r, c) => ({
            face:
              r === 0
                ? "bold"
                : r === 1 && c === 0
                  ? "bold"
                  : r === 2 && c === 0
                    ? "italic"
                    : "regular",
          }),
        });
        pen.link(X + 2, TOP + 3 * ROW - 9, 60, 12, "https://example.com/c");
      },
    ],
    blocks: [table(PARTS)],
    markdown: [
      "| Part | Stock | Price |",
      "| --- | --- | --- |",
      "| **Gasket** | 12 | 4.50 |",
      "| *Bearing* | 8 | 19.25 |",
      "| [Coupling](https://example.com/c) | 140 | 102.00 |",
      "",
    ].join("\n"),
  },
  {
    name: "tables-cell-escapes",
    about:
      "A pipe in a cell does not end it, and a mark with nothing to pair with is left as printed.",
    pages: [
      (pen) =>
        grid(pen, {
          widths,
          rows: [
            ["a|b", "0.31*", "A & B"],
            ["*x*", "<.001", "[25]"],
          ],
        }),
    ],
    blocks: ["table a|b | 0.31* | A & B / *x* | <.001 | [25]"],
    markdown: [
      "| a\\|b | 0.31* | A & B |",
      "| --- | --- | --- |",
      "| \\*x\\* | <.001 | [25] |",
      "",
    ].join("\n"),
  },

  // ---- a heading's lines ------------------------------------------------------
  {
    name: "tables-heading-of-two-lines",
    about:
      "With no rule under it, a heading is the lines before the first with figures in most of the columns that hold them.",
    pages: [
      (pen) =>
        words(pen, {
          widths: FLOW_WIDTHS,
          rows: [["", "Mean", "Total"], ["Site", "flow", "volume"], ...FLOWS],
        }),
    ],
    blocks: [table([["Site", "Mean flow", "Total volume"], ...FLOWS])],
  },
  {
    name: "tables-heading-above-the-grid",
    about: "A heading set just above the lines around the rest is the table's.",
    pages: [
      (pen) => {
        words(pen, { widths: FLOW_WIDTHS, rows: [["Site", "Flow", "Volume"]] });
        grid(pen, { y: TOP + 20, widths: FLOW_WIDTHS, rows: FLOWS });
      },
    ],
    blocks: [table([["Site", "Flow", "Volume"], ...FLOWS])],
  },

  {
    name: "tables-grid-rows-in-one-box",
    about:
      "Rows with no line between them, their labels led to the figures by dots, are the rows they are, and the dots are no one's words.",
    pages: [
      (pen) => {
        const dots = ".".repeat(20);
        const rows = FLOWS.map(([place, rate, total]) => [
          `${place} ${dots}`,
          rate,
          total,
        ]);
        words(pen, { widths, rows: [["Site", "Rate", "Total"], ...rows] });
        for (const r of [0, 1, 5]) pen.stroke(X, above(r), X + 280, above(r));
        for (const x of [0, 120, 200, 280])
          pen.stroke(X + x, above(0), X + x, above(5));
      },
    ],
    blocks: [table([["Site", "Rate", "Total"], ...FLOWS])],
  },
  {
    name: "tables-unruled-measures",
    about: "A figure and its unit is as short an entry as a figure alone.",
    pages: [(pen) => words(pen, { widths: [130, 130, 100], rows: MEASURES })],
    blocks: [table(MEASURES)],
  },
  {
    name: "tables-label-broken-at-a-hyphen",
    about: "The rest of a label broken at a hyphen is not a row of its own.",
    pages: [
      (pen) => {
        const rows = [
          ["Part", "Stock", "Price"],
          ["Gasket", "12", "4.50"],
          ["Coupling-", "140", "102.00"],
          ["sleeve", "", ""],
          ["Bearing", "8", "19.25"],
        ];
        words(pen, { widths, rows });
        for (const r of [0, 1, 5]) pen.stroke(X, above(r), X + 280, above(r));
      },
    ],
    blocks: [
      table([
        ["Part", "Stock", "Price"],
        ["Gasket", "12", "4.50"],
        ["Coupling- sleeve", "140", "102.00"],
        ["Bearing", "8", "19.25"],
      ]),
    ],
  },

  {
    name: "tables-grid-of-one-row",
    about: "One row of cells is a table with the heading set above it.",
    pages: [
      (pen) => {
        words(pen, { widths, rows: [["Task", "Who", "Due"]] });
        grid(pen, {
          y: TOP + 20,
          widths,
          rows: [["Oil it", "A. Bates", "May"]],
        });
      },
    ],
    blocks: ["table Task | Who | Due / Oil it | A. Bates | May"],
  },
  {
    name: "tables-striped",
    about:
      "Every other row shaded and no line drawn: the rows between are the table's, and a label over a shaded group, or one that is not, is on each of its rows.",
    pages: [
      (pen) => {
        const rows = [
          ["Seals", "Gasket", "12"],
          ["Rollers", "Bearing", "8"],
          ["", "Race", "31"],
          ["Shafts", "Coupling", "140"],
        ];
        for (const r of [0, 3])
          widths.forEach((w, c) =>
            pen.fill(X + [0, 120, 200][c], above(r), w, ROW, 0.85),
          );
        words(pen, { widths, rows });
      },
    ],
    blocks: [
      "table Seals | Gasket | 12 / Rollers | Bearing | 8 / Rollers | Race | 31 / Shafts | Coupling | 140",
    ],
  },
  {
    name: "tables-striped-with-labels",
    about:
      "A label over several columns between two stripes is a row, and so is the group's label under the heading.",
    pages: [
      (pen) => {
        const rows = [
          ["Code", "Title", "Hours"],
          ["First year", "", ""],
          ["PU 100", "Pumps", "3"],
          ["PU 110", "Gaskets", "4"],
          ["PU 120", "Bearings", "3"],
          ["", "", ""],
          ["PU 200", "Couplings", "2"],
          ["PU 210", "Drains", "3"],
        ];
        for (const r of [2, 4, 6])
          widths.forEach((w, c) =>
            pen.fill(X + [0, 120, 200][c], above(r), w, ROW, 0.85),
          );
        words(pen, { widths, rows });
        pen.text(X + 4, TOP + 5 * ROW, "Two more from the second year");
      },
    ],
    blocks: [
      "table Code | Title | Hours / First year |  |  / PU 100 | Pumps | 3 / PU 110 | Gaskets | 4 / PU 120 | Bearings | 3 / Two more from the second year | Two more from the second year |  / PU 200 | Couplings | 2 / PU 210 | Drains | 3",
    ],
  },
  {
    name: "tables-shaded-in-part",
    about:
      "Shading behind some columns of a table between rules leaves it the labels beside them.",
    pages: [
      (pen) => {
        for (const r of [1, 3]) {
          pen.fill(X + 110, above(r), 110, ROW, 0.85);
          pen.fill(X + 220, above(r), 110, ROW, 0.85);
        }
        words(pen, {
          widths: FLOW_WIDTHS,
          rows: [["Site", "Flow", "Volume"], ...FLOWS],
        });
        for (const r of [0, 1, 5]) pen.stroke(X, above(r), X + 330, above(r));
      },
    ],
    blocks: [table([["Site", "Flow", "Volume"], ...FLOWS])],
  },
  {
    name: "tables-rules-between-rows",
    about:
      "Rules drawn between the rows and none around them: the first row, the last and the heading are the table's, and the lines across a chart beside it are not one's.",
    pages: [
      (pen) => {
        const at = { x: 300, widths: [80, 60, 60] };
        words(pen, { ...at, rows: [["Site", "Flow", "Volume"], ...FLOWS] });
        for (const r of [2, 3, 4]) pen.stroke(300, above(r), 500, above(r));
        for (let i = 0; i <= 6; i++) pen.stroke(X, above(i), X + 180, above(i));
        pen.text(X + 40, TOP + ROW, "+0.34");
        pen.text(X + 120, TOP + ROW, "+0.36");
      },
    ],
    blocks: [
      "p +0.34",
      "p +0.36",
      table([["Site", "Flow", "Volume"], ...FLOWS]),
    ],
  },
  {
    name: "tables-heading-over-a-rule",
    about:
      "A heading set above the table's first rule is its own, and one over a shorter rule is over each column the rule is.",
    pages: [
      (pen) => {
        pen.text(X + 160, TOP, "In use");
        pen.stroke(X + 110, TOP + 5, X + 330, TOP + 5);
        const rows = [["", "Leased", "Bought"], ...FLOWS];
        words(pen, { y: TOP + ROW, widths: FLOW_WIDTHS, rows });
        for (const r of [2, 6]) pen.stroke(X, above(r), X + 330, above(r));
      },
    ],
    blocks: [
      table([["", "In use", "In use"], ["", "Leased", "Bought"], ...FLOWS]),
    ],
  },
  {
    name: "tables-label-over-its-figures",
    about:
      "A label that wraps, its figures level with the last line of it, is one.",
    pages: [
      (pen) => {
        const rows = [
          ["Site", "Flow", "Volume"],
          ["Mean of all", "", ""],
          ["pumps in use", "12.1", "340"],
          ["Mean of the", "", ""],
          ["ones leased", "9.4", "287"],
        ];
        words(pen, { widths: FLOW_WIDTHS, rows });
        for (const r of [0, 1, 5]) pen.stroke(X, above(r), X + 330, above(r));
      },
    ],
    blocks: [
      "table Site | Flow | Volume / Mean of all pumps in use | 12.1 | 340 / Mean of the ones leased | 9.4 | 287",
    ],
  },
  {
    name: "tables-label-between-two-rows",
    about:
      "A label level with the space between two rows is the label of both, and not a row.",
    pages: [
      (pen) => {
        const rows = [["", "Kind", "Flow", "Volume"]];
        FLOWS.forEach(([, flow, volume], i) =>
          rows.push(["", i % 2 ? "Bought" : "Leased", flow, volume]),
        );
        words(pen, { widths: [80, 80, 80, 80], rows });
        pen.text(X + 4, TOP + 1.5 * ROW, "North");
        pen.text(X + 4, TOP + 3.5 * ROW, "South");
        for (const r of [0, 1, 5]) pen.stroke(X, above(r), X + 320, above(r));
      },
    ],
    blocks: [
      "table  | Kind | Flow | Volume / North | Leased | 12.1 | 340 / North | Bought | 9.4 | 287 / South | Leased | 11.0 | 310 / South | Bought | 8.8 | 265",
    ],
  },
  {
    name: "tables-ticks-before-names",
    about:
      "A column of ticks is blank in most rows, which does not make them the rest of the row above.",
    pages: [
      (pen) => {
        const names = ["Bates, Ann", "Cole, Roy", "Dunn, Lee", "Ford, May"];
        words(pen, {
          widths: [40, 130, 130],
          rows: names.map((name, i) => [i % 2 ? "" : "*", name, ""]),
        });
        ["Chair: Bates", "Notes: Cole"].forEach((text, i) =>
          pen.text(X + 174, TOP + 2 * i * ROW, text),
        );
        for (const r of [0, 4]) pen.stroke(X, above(r), X + 300, above(r));
      },
    ],
    blocks: [
      "table * | Bates, Ann | Chair: Bates /  | Cole, Roy |  / * | Dunn, Lee | Notes: Cole /  | Ford, May | ",
    ],
  },
  {
    name: "tables-cells-set-close",
    about:
      "Two headings a space apart, and a figure a space after a long label, are in the columns they are over.",
    pages: [
      (pen) => {
        const long = "Pumps leased by the south district";
        const x = X + widthOf(`${long} `);
        const flow = x + widthOf("Leased ");
        pen.text(X, TOP, "Kind");
        pen.text(x, TOP, "Leased Bought");
        pen.text(flow + 70, TOP, "Lent");
        const rows = [
          ["Pumps", "18", "27", "12"],
          [long, "", "82", "15"],
          ["Gauges", "66", "60", "26"],
          ["Valves", "90", "47", "15"],
          ["Drains", "19", "13", "20"],
        ];
        rows.forEach((row, r) =>
          row.forEach((text, c) => {
            const said = text === long ? `${long} 60` : text;
            const at = [X, x, flow, flow + 70][c];
            if (said) pen.text(at, TOP + (r + 1) * ROW, said);
          }),
        );
      },
    ],
    blocks: [
      "table Kind | Leased | Bought | Lent / Pumps | 18 | 27 | 12 / Pumps leased by the south district | 60 | 82 | 15 / Gauges | 66 | 60 | 26 / Valves | 90 | 47 | 15 / Drains | 19 | 13 | 20",
    ],
  },

  // ---- beside other blocks ----------------------------------------------------
  {
    name: "tables-before-numbered-headings",
    about:
      "A table is not counted among the text blocks, and a numbered heading after one is still told from an item by the blocks next to it.",
    pages: [
      (pen) => {
        grid(pen, { widths, rows: PARTS });
        pen.lines(X, 180, prose(3, 0));
        pen.text(X, 240, "1. Introduction", { size: 14 });
        pen.lines(X, 270, prose(3, 3));
        pen.lines(X, 330, ["2. Grease", "3. Gaskets"], {
          size: 14,
          leading: 17,
        });
      },
    ],
    blocks: [
      table(PARTS),
      `p ${joined(prose(3, 0))}`,
      "h1 1. Introduction",
      `p ${joined(prose(3, 3))}`,
      "numbered 2. Grease",
      "numbered 3. Gaskets",
    ],
  },

  {
    name: "tables-close-over-columns",
    about:
      "A table with no space under it, over a page set in columns, does not hide them: each column is read down.",
    pages: [
      (pen) => {
        grid(pen, { widths: [150, 150, 150], rows: PARTS });
        pen.lines(X, 168, ARTICLE);
        pen.lines(310, 168, OTHER);
      },
    ],
    blocks: [table(PARTS), `p ${joined(ARTICLE)}`, `p ${joined(OTHER)}`],
  },

  // ---- not a table -----------------------------------------------------------
  {
    name: "tables-sideways",
    about:
      "A table turned to run up the page is read as one set across it, and a paragraph beside it is not in its rows.",
    pages: [
      (pen) => {
        FLOWS.forEach((row, r) =>
          row.forEach((text, c) =>
            pen.text(TOP + r * ROW, 500 - c * 110, text, { up: true }),
          ),
        );
        for (const x of [-12, 4 * ROW - 12])
          pen.stroke(TOP + x, 504, TOP + x, 200);
        pen.lines(300, TOP, ARTICLE);
      },
    ],
    blocks: [
      `table ${FLOWS.map((row) => row.join(" | ")).join(" / ")}`,
      `p ${joined(ARTICLE)}`,
    ],
  },
  {
    name: "tables-caption-under-the-rule",
    about:
      "A caption between a table's first rule and its heading is above the table, and not its first row.",
    pages: [
      (pen) => {
        pen.text(X + 4, TOP - ROW, "Table 2. Flows by region, in a year");
        words(pen, { widths, rows: PARTS, right: [1, 2] });
        for (const r of [-1, 1, 4]) pen.stroke(X, above(r), X + 280, above(r));
      },
    ],
    blocks: [
      "p Table 2. Flows by region, in a year",
      `table ${PARTS.map((row) => row.join(" | ")).join(" / ")}`,
    ],
  },
  {
    name: "tables-heading-over-pairs",
    about:
      "A heading of one line, each of its cells over two columns, is the heading of both.",
    pages: [
      (pen) => {
        pen.text(X + 10, TOP, "North district, acreage");
        pen.text(X + 190, TOP, "South district, acreage");
        PAIRS.forEach((row, r) =>
          row.forEach((text, c) =>
            pen.text(X + [0, 80, 180, 260][c], TOP + (r + 1) * ROW, text),
          ),
        );
        for (const r of [0, 6]) pen.stroke(X, above(r), X + 300, above(r));
      },
    ],
    blocks: [
      `table North district, acreage | North district, acreage | South district, acreage | South district, acreage / ${PAIRS.map((row) => row.join(" | ")).join(" / ")}`,
    ],
  },
  {
    name: "tables-two-between-the-same-rules",
    about:
      "Two tables between the same rules, each with its title and the years over again, are read apart, and so is one set under another.",
    pages: [
      (pen) => {
        const left = [["Balance", ...YEARS], ...STATEMENT.slice(0, 7)];
        const right = [
          ["Income", ...YEARS],
          ...STATEMENT.slice(7, 10),
          ["Ratios", ...YEARS],
          ...STATEMENT.slice(10),
        ];
        const cols = [90, 45, 45, 45];
        const numbers = [1, 2, 3];
        words(pen, { widths: cols, rows: left, right: numbers });
        words(pen, { x: X + 235, widths: cols, rows: right, right: numbers });
        for (const r of [0, 1, 8]) pen.stroke(X, above(r), X + 460, above(r));
      },
    ],
    blocks: [
      table([["Balance", ...YEARS], ...STATEMENT.slice(0, 7)]),
      table([["Income", ...YEARS], ...STATEMENT.slice(7, 10)]),
      table([["Ratios", ...YEARS], ...STATEMENT.slice(10)]),
    ],
  },
  {
    name: "tables-wrapped-beside-itself",
    about:
      "One table wrapped into two halves, with the same headings over both, stays one.",
    pages: [
      (pen) => {
        const heads = ["Part", ...YEARS];
        const rows = STATEMENT.slice(0, 5).map((row, i) => [
          ...row,
          ...STATEMENT[i + 5],
        ]);
        words(pen, {
          widths: [90, 45, 45, 45, 90, 45, 45, 45],
          rows: [[...heads, ...heads], ...rows],
        });
        for (const r of [0, 1, 6]) pen.stroke(X, above(r), X + 450, above(r));
      },
    ],
    blocks: [
      table([
        ["Part", ...YEARS, "Part", ...YEARS],
        ...STATEMENT.slice(0, 5).map((row, i) => [...row, ...STATEMENT[i + 5]]),
      ]),
    ],
  },
  {
    name: "tables-label-beside-its-group",
    about:
      "A label set beside the middle of a group of rows is the label of each, whether it is level with one or between two.",
    pages: [
      (pen) => {
        pen.text(X + 4, TOP, "Region");
        pen.text(X + 124, TOP, "Pumps");
        const top = TOP + ROW + 4;
        ["Under ten", "Ten or more", "None in use"].forEach((text, i) =>
          pen.text(X + 124, top + i * 14, text),
        );
        pen.text(X + 4, top + 14, "North");
        ["Leased", "Bought", "Lent", "Returned"].forEach((text, i) =>
          pen.text(X + 124, top + 50 + i * 14, text),
        );
        pen.text(X + 4, top + 50 + 21, "South and east");
        for (const y of [above(0), above(1), top + 106])
          pen.stroke(X, y, X + 280, y);
      },
    ],
    blocks: [
      "table Region | Pumps / North | Under ten / North | Ten or more / North | None in use / South and east | Leased / South and east | Bought / South and east | Lent / South and east | Returned",
    ],
  },
  {
    name: "tables-labels-beside-even-lines",
    about:
      "Lines set evenly, with labels beside them, part where each label is at the middle of its own: here every line is a row.",
    pages: [
      (pen) => {
        const lines = [...MARKS, ...MARKS.slice(0, 3)];
        for (const y of [above(0), above(lines.length)])
          pen.stroke(X, y, X + 400, y);
        lines.forEach((line, i) => pen.text(X + 100, TOP + i * ROW, line));
        pen.text(X + 4, TOP + 2 * ROW, "Pumps");
        pen.text(X + 4, TOP + 6 * ROW, "Gauges");
      },
    ],
    blocks: [
      table([
        ...MARKS.map((line) => ["Pumps", line]),
        ...MARKS.slice(0, 3).map((line) => ["Gauges", line]),
      ]),
    ],
  },
  {
    name: "tables-labels-beside-lines-that-wrap",
    about:
      "Lines set evenly beside labels, and full but for the last of each group, are one row a label.",
    pages: [
      (pen) => {
        for (const r of [0, 1, 7]) pieces(pen, above(r), [90, 190]);
        words(pen, {
          widths: [90, 190],
          rows: [["Site", "What is done there"]],
        });
        WRAPPED.flat().forEach((line, i) =>
          pen.text(X + 94, TOP + (i + 1) * ROW, line),
        );
        pen.text(X + 4, TOP + 2 * ROW, "North");
        pen.text(X + 4, TOP + 5 * ROW, "South");
      },
    ],
    blocks: [
      `table Site | What is done there / North | ${joined(WRAPPED[0])} / South | ${joined(WRAPPED[1])}`,
    ],
  },
  {
    name: "tables-entries-below-a-title",
    about:
      "Entries with a rule under each are a table with the heading above them, and the title between the first two rules is not in it.",
    pages: [
      (pen) => {
        pen.text(X, TOP, "DISCLOSURES");
        let y = TOP + 24;
        pen.text(X, y, "Speaker");
        pen.text(X + 140, y, "Details");
        pen.stroke(X, TOP - 14, X + 400, TOP - 14);
        for (const [who, ...lines] of ENTRIES) {
          y += 20;
          pen.text(X, y, who);
          y = pen.lines(X + 140, y, lines);
          pen.stroke(X, y + 6, X + 400, y + 6);
        }
      },
    ],
    blocks: [
      "p DISCLOSURES",
      `table Speaker | Details / ${ENTRIES.map(([who, ...lines]) => `${who} | ${joined(lines)}`).join(" / ")}`,
    ],
  },
  {
    name: "tables-caption-in-the-box",
    about:
      "A caption in a box of its own at the top of a grid is above the table, and not its first row.",
    pages: [
      (pen) => {
        grid(pen, { widths, rows: PARTS });
        pen.text(X + 4, TOP - ROW, "Table 3. Parts in stock");
        box(pen, X, above(-1), 280, ROW);
      },
    ],
    blocks: [
      "p Table 3. Parts in stock",
      `table ${PARTS.map((row) => row.join(" | ")).join(" / ")}`,
    ],
  },
  {
    name: "tables-not-line-numbers",
    about: "The numbers of a page's lines, down both margins, are no table.",
    pages: [
      (pen) => {
        pen.lines(X, TOP, ARTICLE);
        pen.lines(310, TOP, OTHER);
        ARTICLE.forEach((_, i) => {
          pen.text(40, TOP + i * LEADING, `${i + 11}`);
          pen.text(550, TOP + i * LEADING, `${i + 31}`);
        });
      },
    ],
    blocks: [
      `p ${ARTICLE.map((_, i) => i + 11).join(" ")}`,
      `p ${joined(ARTICLE)}`,
      `p ${joined(OTHER)}`,
      `p ${ARTICLE.map((_, i) => i + 31).join(" ")}`,
    ],
  },
  {
    name: "tables-ruled-a-cell-at-a-time",
    about:
      "Rules drawn a piece for each cell show the columns where the pieces meet, though no line is drawn down: what wraps between two of them is one row.",
    pages: [
      (pen) => {
        [0, 1, 3, 5].forEach((r) => pieces(pen, above(r), [100, 170, 130]));
        words(pen, {
          widths: [100, 170, 130],
          rows: [
            ["Option", "What it does", "Set by"],
            ["Drain", "Empties the pump and its", "The group that"],
            ["", "gauge before a repair", "keeps the pump"],
            ["Hold", "Keeps the pressure it has", "Anyone with a"],
            ["", "until the valve opens", "key to the room"],
          ],
        });
      },
    ],
    blocks: [
      "table Option | What it does | Set by / Drain | Empties the pump and its gauge before a repair | The group that keeps the pump / Hold | Keeps the pressure it has until the valve opens | Anyone with a key to the room",
    ],
  },
  {
    name: "tables-rows-between-pieced-rules",
    about:
      "Lines that break off where another word would have fit are rows of their own, though each is as long as the longest of its column.",
    pages: [
      (pen) => {
        [0, 1, 4].forEach((r) => pieces(pen, above(r), [60, 340]));
        words(pen, {
          widths: [60, 340],
          rows: [
            ["Mark", "Meaning"],
            ["Buy", "The pump returns over 7% more than the market"],
            ["Own", "The pump returns within 7% of what the market does"],
            ["Sell", "The pump returns over 7% less than the market"],
          ],
        });
      },
    ],
    blocks: [
      "table Mark | Meaning / Buy | The pump returns over 7% more than the market / Own | The pump returns within 7% of what the market does / Sell | The pump returns over 7% less than the market",
    ],
  },
  {
    name: "tables-one-under-the-other",
    about:
      "A title between rules, over the heading the table above has too, starts a table of its own, which ends at the frame around both.",
    pages: [
      (pen) => {
        const head = ["", "2024", "2025"];
        [0, 1, 5].forEach((r) => pieces(pen, above(r), FLOW_WIDTHS));
        words(pen, {
          widths: FLOW_WIDTHS,
          rows: [head, ...FLOWS],
          right: [1, 2],
        });
        pen.text(X + 4, TOP + 5 * ROW, "Volumes by site");
        pieces(pen, above(6), FLOW_WIDTHS);
        words(pen, {
          y: TOP + 6 * ROW,
          widths: FLOW_WIDTHS,
          rows: [head, ...FLOWS],
          right: [1, 2],
        });
        pen.stroke(X - 10, above(11), X + 420, above(11));
      },
    ],
    blocks: [
      table([["", "2024", "2025"], ...FLOWS]),
      "p Volumes by site",
      table([["", "2024", "2025"], ...FLOWS]),
    ],
  },
  {
    name: "tables-one-label-between-rules",
    about:
      "A label beside the middle of all the rows between two rules is the label of each of them.",
    pages: [
      (pen) => {
        const across = [80, 110, 110];
        [0, 1, 5, 9].forEach((r) => pieces(pen, above(r), across));
        words(pen, {
          widths: across,
          rows: [
            ["Area", "Site", "Flow"],
            ...[...FLOWS, ...FLOWS].map(([site, flow]) => ["", site, flow]),
          ],
        });
        pen.text(X + 4, TOP + 2.5 * ROW, "Coast");
        pen.text(X + 4, TOP + 6.5 * ROW, "Inland");
      },
    ],
    blocks: [
      table([
        ["Area", "Site", "Flow"],
        ...FLOWS.map(([site, flow]) => ["Coast", site, flow]),
        ...FLOWS.map(([site, flow]) => ["Inland", site, flow]),
      ]),
    ],
  },
  {
    name: "tables-heading-shaded-a-line-at-a-time",
    about:
      "Shading behind each line of a heading that wraps does not part it into rows, nor does a cell's text shaded inside its shading.",
    pages: [
      (pen) => {
        const lines = [
          ["As a result of the course", "Count", "Percent"],
          ["able to read a gauge and", "", ""],
          ["a valve", "", ""],
        ];
        const across = [150, 90, 90];
        let x = X;
        for (const w of across) {
          pen.fill(x, above(0), w, 42, 0.8);
          for (const r of [0, 1, 2])
            pen.fill(x + 5, above(0) + r * 14, w - 10, 14, 0.85);
          x += w;
        }
        lines.forEach((row, r) =>
          row.forEach((text, c) => {
            if (text)
              pen.text(X + 4 + [0, 150, 240][c], TOP - 1 + r * 14, text);
          }),
        );
        const y = TOP + 42;
        [0, 1, 2, 3, 4].forEach((r) => pieces(pen, above(r, y), across));
        words(pen, { y, widths: across, rows: FLOWS });
      },
    ],
    blocks: [
      table([
        [
          "As a result of the course able to read a gauge and a valve",
          "Count",
          "Percent",
        ],
        ...FLOWS,
      ]),
    ],
  },
  {
    name: "tables-not-the-page-over-pieced-rules",
    about:
      "A paragraph under a box's edge, over a table with rules a piece for each cell, is not in the table, and nor is the note under it.",
    pages: [
      (pen) => {
        const across = [140, 140, 140];
        pen.stroke(X, TOP - 20, X + 420, TOP - 20);
        pen.lines(X, TOP, WIDE);
        const y = TOP + 100;
        [0, 1, 5, 6].forEach((r) => pieces(pen, above(r, y), across));
        words(pen, {
          y,
          widths: across,
          rows: [["Site", "Flow", "Volume"], ...FLOWS],
          right: [1, 2],
        });
        pen.text(X + 4, y + 5 * ROW, "Source: the group");
      },
    ],
    blocks: [
      `p ${joined(WIDE)}`,
      table([["Site", "Flow", "Volume"], ...FLOWS]),
      "p Source: the group",
    ],
  },
  {
    name: "tables-labels-off-their-line",
    about:
      "Labels set a little above their figures, all by as much, are on their line: it is one row and not two.",
    pages: [
      (pen) => {
        for (const r of [0, 1, 9]) pen.stroke(X, above(r), X + 330, above(r));
        words(pen, {
          widths: FLOW_WIDTHS,
          rows: [["", "2024", "2025"]],
          right: [1, 2],
        });
        [...FLOWS, ...FLOWS].forEach(([site, ...figures], i) => {
          const y = TOP + (i + 1) * ROW;
          pen.text(X + 4, y - 4, site);
          words(pen, {
            y,
            widths: FLOW_WIDTHS,
            rows: [["", ...figures]],
            right: [1, 2],
          });
        });
      },
    ],
    blocks: [table([["", "2024", "2025"], ...FLOWS, ...FLOWS])],
  },
  {
    name: "tables-shaded-inside-the-borders",
    about:
      "Shading that stops short of each cell's borders, a piece for each line of it, adds no column and no row.",
    pages: [
      (pen) => {
        const rows = PARTS.map((row, r) => (r === 2 ? ["", "", ""] : row));
        widths.forEach((w, c) => {
          const x = X + [0, 120, 200][c];
          PARTS.forEach((_, r) => {
            pen.fill(x + 5, above(r), w - 10, ROW / 2, 0.9);
            pen.fill(x + 5, above(r) + ROW / 2, w - 10, ROW / 2, 0.85);
          });
        });
        grid(pen, { widths, rows });
        PARTS[2].forEach((text, c) =>
          pen.text(X + [4, 124, 204][c], TOP + 2 * ROW, text),
        );
      },
    ],
    blocks: [table(PARTS)],
  },
  {
    name: "tables-a-form-to-fill-in",
    about:
      "A small grid whose second column is blank, to be filled in, is a table: every box of it is drawn.",
    pages: [
      (pen) => {
        grid(pen, {
          widths: [80, 80],
          rows: [
            ["Score", ""],
            ["Marked by", ""],
          ],
        });
        pen.lines(X, TOP + 80, prose(3));
      },
    ],
    blocks: ["table Score |  / Marked by | ", `p ${joined(prose(3))}`],
  },
  {
    name: "tables-in-a-page-between-rules",
    about:
      "Rules under a page's head and over its foot have the page between them: its paragraphs are read, and the table among them.",
    pages: [
      (pen) => {
        for (const y of [TOP - 20, TOP + 270])
          pen.stroke(X - 20, y, X + 420, y);
        pen.lines(X, TOP, WIDE);
        words(pen, {
          y: TOP + 90,
          widths: FLOW_WIDTHS,
          rows: [["Site", "Flow", "Volume"], ...FLOWS, ...FLOWS],
          right: [1, 2],
        });
      },
    ],
    blocks: [
      `p ${joined(WIDE)}`,
      table([["Site", "Flow", "Volume"], ...FLOWS, ...FLOWS]),
    ],
  },
  {
    name: "tables-heading-centered-on-its-height",
    about:
      "Each cell of a heading is centered on its height, so its lines are on five baselines: one cell is one line, one is two, and one is over four years.",
    pages: [
      (pen) => {
        const at = [0, 70, 115, 160, 212, 264, 316, 370];
        const put = (c: number, y: number, text: string) =>
          pen.text(X + at[c] + 15 - widthOf(text) / 2, y, text);
        pen.text(X, TOP + 11, "Place");
        put(1, TOP + 11, "Flow");
        put(2, TOP, "Cost");
        put(2, TOP + 22, "each");
        put(7, TOP + 4, "Read");
        put(7, TOP + 17, "by");
        pen.text(X + 253 - widthOf("Yield") / 2, TOP, "Yield");
        ["22A", "23E", "24E", "25E"].forEach((year, i) =>
          put(3 + i, TOP + 22, year),
        );
        FLOWS.forEach(([place, flow, cost], r) => {
          const y = TOP + 44 + r * ROW;
          pen.text(X, y, place);
          put(1, y, flow);
          put(2, y, cost);
          [1.2, 1.4, 1.7, 1.9].forEach((n, i) =>
            put(3 + i, y, (n + r).toFixed(1)),
          );
          put(7, y, "Ann");
        });
        for (const y of [TOP - 14, TOP + 29, TOP + 44 + 4 * ROW])
          pen.stroke(X - 4, y, X + 410, y);
      },
    ],
    blocks: [
      table([
        ["", "", "Cost", "Yield", "Yield", "Yield", "Yield", ""],
        ["Place", "Flow", "each", "22A", "23E", "24E", "25E", "Read by"],
        ...FLOWS.map(([place, flow, cost], r) => [
          place,
          flow,
          cost,
          ...[1.2, 1.4, 1.7, 1.9].map((n) => (n + r).toFixed(1)),
          "Ann",
        ]),
      ]),
    ],
  },
  {
    name: "tables-label-that-wraps-onto-its-figure",
    about:
      "With lines only between the columns, a label's second line, set in and in lower case, is in its row, whether the figure is on that line or the first; an entry set in under its parent is a row.",
    pages: [
      (pen) => {
        const lines: [number, string, string][] = [
          [0, "Pump house", "340"],
          [0, "Gauge room and the", ""],
          [8, "spare parts", "287"],
          [0, "Drain", "310"],
          [8, "Upper gate", "120"],
          [0, "Valves by the old", "265"],
          [8, "north wall", ""],
          [0, "Boiler", "118"],
        ];
        pen.text(X + 4, TOP, "Place");
        pen.text(X + 124, TOP, "Flow");
        lines.forEach(([by, label, figure], i) => {
          const y = TOP + 24 + i * LEADING;
          pen.text(X + 4 + by, y, label);
          if (figure) pen.text(X + 134, y, figure);
        });
        const low = TOP + 18 + lines.length * LEADING;
        for (const at of [TOP - 12, TOP + 8, low])
          pen.stroke(X, at, X + 180, at);
        for (const at of [X, X + 120, X + 180])
          pen.stroke(at, TOP - 12, at, low);
      },
    ],
    blocks: [
      table([
        ["Place", "Flow"],
        ["Pump house", "340"],
        ["Gauge room and the spare parts", "287"],
        ["Drain", "310"],
        ["Upper gate", "120"],
        ["Valves by the old north wall", "265"],
        ["Boiler", "118"],
      ]),
    ],
  },
  {
    name: "tables-entries-with-a-hanging-indent",
    about:
      "With lines only between the columns, an entry starts at a column's edge and its lines that wrap are set in from it.",
    pages: [
      (pen) => {
        const rows: [string[], string[]][] = [
          [
            ["Pump house"],
            ["Read on the first of every month by the", "north crew."],
          ],
          [
            ["Gauge room, with the", "spare parts"],
            ["Read weekly by the south crew."],
          ],
          [
            ["Drain"],
            ["Read once a year, when it is dry and the", "gates are shut."],
          ],
          [["Valves"], ["Read daily by whoever is there."]],
        ];
        pen.text(X + 4, TOP, "Place");
        pen.text(X + 144, TOP, "Reading");
        let y = TOP + 24;
        for (const [name, said] of rows) {
          for (const [at, lines] of [
            [X + 4, name],
            [X + 144, said],
          ] as const)
            lines.forEach((line, i) =>
              pen.text(at + (i ? 10 : 0), y + i * LEADING, line),
            );
          y += Math.max(name.length, said.length) * LEADING;
        }
        for (const at of [TOP - 12, TOP + 8, y]) pen.stroke(X, at, X + 400, at);
        pen.stroke(X + 140, TOP - 12, X + 140, y);
      },
    ],
    blocks: [
      table([
        ["Place", "Reading"],
        ["Pump house", "Read on the first of every month by the north crew."],
        ["Gauge room, with the spare parts", "Read weekly by the south crew."],
        ["Drain", "Read once a year, when it is dry and the gates are shut."],
        ["Valves", "Read daily by whoever is there."],
      ]),
    ],
  },
  {
    name: "tables-lists-beside-one-label",
    about:
      "Lists of different lengths beside one label, in a row with lines around it, are cells of that row.",
    pages: [
      (pen) => {
        const rows = [
          [
            "Pumps",
            ["Oil", "Drain", "Test", "Paint", "Seal", "Log"],
            ["North", "South", "East"],
          ],
          [
            "Gauges",
            ["Read", "Clean", "Set", "Swap", "Send", "File"],
            ["West", "Yard", "Dock"],
          ],
        ] as const;
        let y = TOP;
        pen.stroke(X, y, X + 300, y);
        for (const [label, jobs, places] of rows) {
          pen.text(X + 4, y + 12 + 2.5 * LEADING, label);
          jobs.forEach((job, i) =>
            pen.text(X + 104, y + 12 + i * LEADING, job),
          );
          places.forEach((place, i) =>
            pen.text(X + 204, y + 12 + (i + 1) * LEADING, place),
          );
          y += 6 * LEADING + 6;
          pen.stroke(X, y, X + 300, y);
        }
        for (const x of [0, 100, 200, 300]) pen.stroke(X + x, TOP, X + x, y);
      },
    ],
    blocks: [
      table([
        ["Pumps", "Oil Drain Test Paint Seal Log", "North South East"],
        ["Gauges", "Read Clean Set Swap Send File", "West Yard Dock"],
      ]),
    ],
  },
  {
    name: "tables-labels-and-their-values",
    about:
      "Labels on one edge and values that end on another, with no lines, are a table, and it ends at the note under it.",
    pages: [
      (pen) => {
        VALUES.forEach(([label, value], i) => {
          pen.text(X, TOP + i * ROW, label);
          pen.text(X + 240 - widthOf(value), TOP + i * ROW, value);
        });
        pen.text(
          X,
          TOP + VALUES.length * ROW,
          "The rent is as of the first of May",
        );
      },
    ],
    blocks: [table(VALUES), "p The rent is as of the first of May"],
  },
  {
    name: "tables-a-panel-with-no-foot",
    about:
      "A panel drawn a line at a time down the side of the page keeps its labels and values out of the article beside it.",
    pages: [
      (pen) => {
        const end = TOP - 14 + 8 * ROW;
        pen.stroke(X - 6, TOP - 14, X + 200, TOP - 14);
        for (let y = TOP - 14; y < end; y += ROW)
          for (const x of [X - 6, X + 200]) pen.stroke(x, y, x, y + ROW);
        VALUES.forEach(([label, value], i) => {
          pen.text(X, TOP + i * ROW, label);
          pen.text(X + 194 - widthOf(value), TOP + i * ROW, value);
        });
        ["Parts", "Kept dry", "Yearly", "Gasket", "Grease", "Seals"].forEach(
          (word, i) => pen.text(X + 230 + 20 * (i % 3), TOP + i * ROW, word),
        );
      },
    ],
    blocks: [
      table(VALUES),
      ...["Parts", "Kept dry Yearly", "Gasket", "Grease", "Seals"].map(
        (word) => `p ${word}`,
      ),
    ],
  },
  {
    name: "tables-another-heading-between-the-same-rules",
    about:
      "The heading's words again over another number of columns start another table, though the rules go on.",
    pages: [
      (pen) => {
        const sets = [
          [4, ["Site", "Cases", "95% CI", "Cases", "95% CI"]],
          [2, ["Site", "Cases", "95% CI"]],
        ] as const;
        let y = TOP;
        for (const [n, heading] of sets) {
          const step = 400 / (n + 1);
          pen.stroke(X, y - 12, X + 400, y - 12);
          [
            heading,
            ...FLOWS.map((row) => [row[0], ...FIGURES.slice(0, n)]),
          ].forEach((row, r) =>
            row.forEach((text, c) =>
              pen.text(X + 4 + c * step, y + r * ROW, text),
            ),
          );
          y += 5 * ROW;
          pen.stroke(X, y - 12, X + 400, y - 12);
          y += 3;
        }
      },
    ],
    blocks: [
      table([
        ["Site", "Cases", "95% CI", "Cases", "95% CI"],
        ...FLOWS.map((row) => [row[0], ...FIGURES]),
      ]),
      table([
        ["Site", "Cases", "95% CI"],
        ...FLOWS.map((row) => [row[0], ...FIGURES.slice(0, 2)]),
      ]),
    ],
  },
  {
    name: "tables-pairs-of-codes",
    about:
      "A line of codes under one like it is an entry of its own, though the label beside them is only on the first.",
    pages: [
      (pen) => {
        const rows = CODES.map(([label, ...codes]) => [label, ...codes]);
        rows.forEach((row, r) =>
          row.forEach((text, c) => {
            if (text) pen.text(X + 4 + c * 110, TOP + r * LEADING, text);
          }),
        );
        for (const at of [-12, 4, (rows.length - 1) * LEADING + 6])
          pen.stroke(X, TOP + at, X + 440, TOP + at);
      },
    ],
    blocks: [table(CODES)],
  },
  {
    name: "tables-codes-as-wide-as-their-column",
    about:
      "With lines only between the columns, codes are a row each, though the next would not have fit beside one.",
    pages: [
      (pen) => {
        const [label, code] = [X + 4, X + 204];
        pen.text(label, TOP, "Species");
        pen.text(code, TOP, "Docket");
        DOCKETS.forEach(([name, number], i) => {
          const y = TOP + 24 + i * LEADING;
          pen.text(label, y, name);
          pen.text(code, y, number);
        });
        const end = TOP + 18 + DOCKETS.length * LEADING;
        for (const at of [TOP - 12, TOP + 8, end])
          pen.stroke(X, at, X + 330, at);
        pen.stroke(X + 200, TOP - 12, X + 200, end);
      },
    ],
    blocks: [table([["Species", "Docket"], ...DOCKETS])],
  },
  {
    name: "tables-below-a-title-in-larger-type",
    about:
      "A line alone in larger type parts what is above it from the table below.",
    pages: [
      (pen) => {
        [
          ["Ada Moss", "Finn Hale"],
          ["010-88005379", "021-60933133"],
          ["ada@example.com", "finn@example.com"],
        ].forEach((row, r) =>
          row.forEach((text, c) => pen.text(X + c * 130, TOP + r * ROW, text)),
        );
        const y = TOP + 3 * ROW + 8;
        pen.text(X, y, "Basic data", { size: 14 });
        VALUES.forEach(([label, value], i) => {
          pen.text(X, y + (i + 1) * ROW, label);
          pen.text(X + 240 - widthOf(value), y + (i + 1) * ROW, value);
        });
      },
    ],
    blocks: [
      "p Ada Moss",
      "p Finn Hale",
      "p 010-88005379",
      "p 021-60933133",
      "p ada@example.com",
      "p finn@example.com",
      "h1 Basic data",
      table(VALUES),
    ],
  },
  {
    name: "tables-under-a-watermark",
    about: "A watermark over a grid is in none of its cells.",
    pages: [
      (pen) => {
        grid(pen, {
          widths: [100, 100, 100],
          rows: [["Site", "Flow", "Head"], ...FLOWS, ...FLOWS],
        });
        pen.text(X + 40, TOP + 4 * ROW, "DRAFT", { size: 48 });
      },
    ],
    blocks: [table([["Site", "Flow", "Head"], ...FLOWS, ...FLOWS]), "h1 DRAFT"],
  },
  {
    name: "tables-numbered-steps-between-lines",
    about:
      "Steps numbered from one, with lines drawn down between their columns, are a table and not a listing.",
    pages: [
      (pen) => {
        STEPS.forEach((row, r) =>
          row.forEach((text, c) => {
            if (text)
              pen.text(X + 4 + c * 100, TOP + r * ROW, text, { face: "mono" });
          }),
        );
        pen.stroke(X, above(1), X + 400, above(1));
        for (const c of [1, 2, 3])
          pen.stroke(X + c * 100, above(0), X + c * 100, above(STEPS.length));
      },
    ],
    blocks: [table(STEPS)],
  },
  {
    name: "tables-a-cell-beside-the-label",
    about:
      "A cell that wraps beside a group's label is over the group's lines too, and is written in each.",
    pages: [
      (pen) => {
        const rows = MARKS.slice(0, 4);
        for (const y of [above(0), above(8)]) pen.stroke(X, y, X + 480, y);
        [0, 4].forEach((from, k) => {
          pen.text(X + 4, TOP + (from + 1.5) * ROW, ["Pumps", "Gauges"][k]);
          pen.text(X + 74, TOP + (from + 1) * ROW, "Against the market");
          pen.text(X + 74, TOP + (from + 2) * ROW, "in the same time");
          rows.forEach((line, i) =>
            pen.text(X + 214, TOP + (from + i) * ROW, line),
          );
        });
      },
    ],
    blocks: [
      table(
        ["Pumps", "Gauges"].flatMap((label) =>
          MARKS.slice(0, 4).map((line) => [
            label,
            "Against the market in the same time",
            line,
          ]),
        ),
      ),
    ],
  },
  {
    name: "tables-title-over-every-column",
    about:
      "A title at the middle of the table, wider than the column it is over, is written in every column, as a merged cell is.",
    pages: [
      (pen) => {
        const cols = [100, 60, 60, 60, 60];
        words(pen, { widths: cols, rows: [YARDS[0]] });
        words(pen, { y: TOP + 2 * ROW, widths: cols, rows: YARDS.slice(1) });
        const title = "Flow through each yard, by quarter";
        pen.text(X + 157 - widthOf(title) / 2, TOP + ROW, title);
        for (const r of [0, 1, 5]) pen.stroke(X, above(r), X + 340, above(r));
      },
    ],
    blocks: [
      table([
        YARDS[0],
        YARDS[0].map(() => "Flow through each yard, by quarter"),
        ...YARDS.slice(1),
      ]),
    ],
  },
  {
    name: "tables-heading-amid-its-columns",
    about:
      "Headings set at the middle of the columns they are over, with no rule under them, are the headings of each.",
    pages: [
      (pen) => {
        const cols = [100, 60, 60, 60, 60];
        words(pen, { y: TOP + ROW, widths: cols, rows: YARDS });
        for (const [text, x] of [
          ["Uphill", 148],
          ["Downhill", 267],
        ] as const)
          pen.text(X + x - widthOf(text) / 2, TOP, text);
        for (const r of [0, 2, 5]) pen.stroke(X, above(r), X + 340, above(r));
      },
    ],
    blocks: [
      table([["", "Uphill", "Uphill", "Downhill", "Downhill"], ...YARDS]),
    ],
  },
  {
    name: "tables-heading-that-only-wraps",
    about:
      "The first line of a heading that wraps is its own column's, though that is the middle one, where another in its line is over a column of its own.",
    pages: [
      (pen) => {
        const cols = [100, 60, 60, 60, 60];
        const rows = [["", "", "", "Mean", "Total"], ...YARDS];
        words(pen, { widths: cols, rows });
        for (const r of [0, 2, 5]) pen.stroke(X, above(r), X + 340, above(r));
      },
    ],
    blocks: [
      table([
        ["Yard", "North", "South", "Mean East", "Total West"],
        ...YARDS.slice(1),
      ]),
    ],
  },
  {
    name: "tables-labels-that-hang",
    about:
      "A label's second line, set in from its first with nothing beside it, is the rest of it.",
    pages: [
      (pen) => {
        const rows = [
          ["Part", "Count", "Weight"],
          ["Impeller, bronze", "4", "12.5"],
          ["(with its key)", "", ""],
          ["Shaft", "2", "30.1"],
          ["Bearing, sealed", "8", "1.2"],
          ["(front and rear,", "", ""],
          ["both greased)", "", ""],
          ["Coupling", "2", "4.4"],
        ];
        rows.forEach((row, r) => {
          const y = TOP + r * LEADING;
          pen.text(X + (/^[(b]/.test(row[0]) ? 14 : 4), y, row[0]);
          if (row[1]) pen.text(X + 184, y, row[1]);
          if (row[2]) pen.text(X + 244, y, row[2]);
        });
        for (const y of [-12, 3, 7 * LEADING + 5])
          pen.stroke(X, TOP + y, X + 300, TOP + y);
      },
    ],
    blocks: [
      table([
        ["Part", "Count", "Weight"],
        ["Impeller, bronze (with its key)", "4", "12.5"],
        ["Shaft", "2", "30.1"],
        ["Bearing, sealed (front and rear, both greased)", "8", "1.2"],
        ["Coupling", "2", "4.4"],
      ]),
    ],
  },
  {
    name: "tables-side-by-side-with-a-rule-level",
    about:
      "Two tables side by side are two, though the rule under both is at one height.",
    pages: [
      (pen) => {
        const cols = [100, 60, 60];
        words(pen, { widths: cols, rows: FLOWS });
        const y = TOP + (FLOWS.length - 3) * ROW;
        words(pen, { x: X + 235, y, widths: cols, rows: PARTS.slice(1) });
        for (const r of [0, 1, FLOWS.length])
          pen.stroke(X, above(r), X + 220, above(r));
        for (const r of [0, 1, 3])
          pen.stroke(X + 235, above(r, y), X + 455, above(r, y));
      },
    ],
    blocks: [table(FLOWS), table(PARTS.slice(1))],
  },
  {
    name: "tables-in-a-frame",
    about: "A table drawn in a frame around the page's text is the table.",
    pages: [
      (pen) => {
        pen.lines(X, TOP, prose(3));
        grid(pen, { x: X + 60, y: TOP + 80, widths: FLOW_WIDTHS, rows: FLOWS });
        const low = TOP + 80 + FLOWS.length * ROW + 10;
        pen.text(X + 350, TOP, "Plan of the yard");
        pen.text(X, low + 12, "Sheet 4");
        for (const y of [TOP - 20, low, low + 20])
          pen.stroke(X - 10, y, X + 440, y);
        for (const x of [X - 10, X + 340, X + 440])
          pen.stroke(x, TOP - 20, x, low + 20);
      },
    ],
    blocks: [
      `p ${joined(prose(3))}`,
      "p Plan of the yard",
      table(FLOWS),
      "p Sheet 4",
    ],
  },
  {
    name: "tables-going-on-under-a-title",
    about:
      "Rows with no heading of their own, in the columns of the table above them, go on from it, and the line between is their title.",
    pages: [
      (pen) => {
        const cols = [100, 60, 60, 60, 60];
        grid(pen, { widths: cols, rows: YARDS });
        const y = TOP + YARDS.length * ROW;
        const later = [
          ["Spring", "13.1", "15.0", "10.2", "11.8"],
          ["Summer", "11.4", "12.2", "9.0", "10.9"],
        ];
        pen.text(X + 4, y, "After the repairs");
        grid(pen, { y: y + ROW, widths: cols, rows: later });
      },
    ],
    blocks: [
      table([
        ...YARDS,
        YARDS[0].map(() => "After the repairs"),
        ["Spring", "13.1", "15.0", "10.2", "11.8"],
        ["Summer", "11.4", "12.2", "9.0", "10.9"],
      ]),
    ],
  },
  {
    name: "tables-drawn-as-one-in-two-ways",
    about:
      "Rules in a piece for each cell above, lines around each cell below, level at both sides and touching: one table, though no row of it is figures.",
    pages: [
      (pen) => {
        const widths = [100, 170, 130];
        const rows = [
          ["Injury", "What is lost", "Outlook"],
          ["Pressed", "Feeling, for a while", "Good"],
          ["Stretched", "Feeling and strength", "Good with rest"],
          ["Torn in part", "Strength at the far end", "Slow"],
          ["Torn through", "All of it", "Poor"],
          ["Crushed", "All of it, and the sheath", "Poor"],
        ];
        words(pen, { widths, rows });
        for (const r of [0, 1, 2, 3]) pieces(pen, above(r), widths);
        for (const r of [3, 4, 5, 6])
          pen.stroke(X, above(r), X + 399.5, above(r));
        for (const x of [0, 100, 270, 399.5])
          pen.stroke(X + x, above(3), X + x, above(6));
      },
    ],
    blocks: [
      "table Injury | What is lost | Outlook / Pressed | Feeling, for a while | Good / Stretched | Feeling and strength | Good with rest / Torn in part | Strength at the far end | Slow / Torn through | All of it | Poor / Crushed | All of it, and the sheath | Poor",
    ],
  },
  {
    name: "tables-source-under-the-rows",
    about:
      "Where the figures are from is a note under the table, though the lines around it go on past it.",
    pages: [
      (pen) => {
        const cols = [100, 60, 60, 60, 60];
        grid(pen, { widths: cols, rows: YARDS });
        const y = TOP + YARDS.length * ROW;
        pen.text(X + 4, y, "Source: the yard's own books");
        for (const x of [0, 340])
          pen.stroke(X + x, above(0, y), X + x, above(1, y));
        pen.stroke(X, above(1, y), X + 340, above(1, y));
      },
    ],
    blocks: [table(YARDS), "p Source: the yard's own books"],
  },
  {
    name: "tables-not-a-listing",
    about:
      "Code with its lines numbered, in boxes, is no table: its words are in type of a fixed width.",
    pages: [
      (pen) => {
        for (const [y, code] of LISTINGS) {
          const h = code.length * LEADING + 4;
          box(pen, X, y - 12, 400, h);
          code.forEach((words, i) => {
            const at = y + i * LEADING;
            pen.text(X + 6, at, `${i + 1}`);
            // A run a word, as a typesetter that colors them sets it.
            let x = X + 24;
            for (const word of words.split(" ")) {
              pen.text(x, at, word, { face: "mono" });
              x += widthOf(`${word} `, undefined, "mono");
            }
          });
        }
      },
    ],
    blocks: [
      "p 1 2 3 4",
      "p 1",
      "p cd pumps/build make cd ./gauges bash compile.sh",
      "p pump check --all",
    ],
  },
  {
    name: "tables-numbered-in-fixed-type",
    about:
      "A parts list in type of a fixed width, its rows numbered, is a table: figures stand apart beside the numbers.",
    pages: [
      (pen) => {
        const rows = PARTS.slice(1).map((row, i) => [
          `${i + 1}`,
          row[1],
          row[2],
          row[0],
        ]);
        grid(pen, {
          widths: [50, 70, 70, 120],
          rows: [["Item", "Stock", "Price", "Part"], ...rows],
          style: () => ({ face: "mono" }),
        });
      },
    ],
    blocks: [
      "table Item | Stock | Price | Part / 1 | 12 | 4.50 | Gasket / 2 | 8 | 19.25 | Bearing / 3 | 140 | 102.00 | Coupling",
    ],
  },
  {
    name: "tables-not-scattered-words",
    about:
      "Words with wide spaces between them, that start on no common edge, are a loosely set page's and not a table's.",
    pages: [
      (pen) =>
        SCATTERED.forEach((row, r) =>
          row.forEach(([x, text]) => pen.text(X + x, TOP + r * ROW, text)),
        ),
    ],
    blocks: [
      "p Pump Play Keep Log Page",
      "p gasket dry",
      "p gauge",
      "p pressure",
      "p any",
      "p yearly",
      "p grease",
      "p parts",
      "p supply",
      "p group",
    ],
  },
  {
    name: "tables-not-two-columns",
    about: "Prose set in two columns is read down each, rules or none.",
    pages: [
      (pen) => {
        const left = Array.from(
          { length: 10 },
          () => "Pumps are inspected yearly by the group",
        );
        const right = Array.from(
          { length: 10 },
          () => "Spare gaskets are kept in supply rooms",
        );
        pen.lines(X, TOP, left);
        pen.lines(330, TOP, right);
        pen.stroke(X, TOP - 20, 520, TOP - 20);
        pen.stroke(X, TOP + 10 * LEADING, 520, TOP + 10 * LEADING);
      },
    ],
    blocks: [
      `p ${Array.from({ length: 10 }, () => "Pumps are inspected yearly by the group").join(" ")}`,
      `p ${Array.from({ length: 10 }, () => "Spare gaskets are kept in supply rooms").join(" ")}`,
    ],
  },
  {
    name: "tables-not-a-box",
    about: "A box drawn around a paragraph is not a table of one cell.",
    pages: [
      (pen) => {
        pen.lines(X + 6, TOP, prose(3));
        for (const y of [-14, 34]) pen.stroke(X, TOP + y, X + 400, TOP + y);
        for (const x of [0, 400]) pen.stroke(X + x, TOP - 14, X + x, TOP + 34);
      },
    ],
    blocks: [`p ${joined(prose(3))}`],
  },
  {
    name: "tables-not-a-clipped-pattern",
    about:
      "A pattern of boxes that runs on under the page, clipped to a picture above it, draws no lines around the words below.",
    pages: [
      (pen) => {
        pen.clipped(X, 40, 420, 40, (under) => {
          for (let r = 0; r < 5; r++)
            for (let c = 0; c < 4; c++)
              under.fill(X + c * 105, 40 + r * 42, 105, 42, (r + c) % 2);
        });
        pen.lines(X + 6, 100, prose(8));
      },
    ],
    blocks: [`p ${joined(prose(8))}`],
  },
  {
    name: "tables-not-a-diagram-beside-an-article",
    about:
      "The labels of a diagram in its frame are no table with the lines of the column beside it.",
    pages: [
      (pen) => {
        box(pen, X, TOP - 20, 220, 110);
        ["Pump", "Gauge", "Valve", "Drain", "Meter"].forEach((label, i) =>
          pen.text(X + 10, TOP + i * ROW, label),
        );
        pen.text(X + 130, TOP + ROW, "Supply");
        pen.text(X + 130, TOP + 3 * ROW, "Outlet");
        ["Parts", "Kept dry", "Yearly", "Gasket", "Grease"].forEach(
          (label, i) => pen.text(340, TOP + i * ROW, label),
        );
      },
    ],
    blocks: [
      "p Pump Gauge Valve",
      "p Drain",
      "p Meter",
      "p Supply",
      "p Outlet",
      "p Parts",
      "p Kept dry Yearly Gasket",
      "p Grease",
    ],
  },
  {
    name: "tables-not-the-points-of-a-drawing",
    about:
      "Single letters at some of the crossings of a drawing's lines name its points, and are in no cells.",
    pages: [
      (pen) => {
        for (const i of [0, 1, 2, 3]) {
          pen.stroke(X, TOP + i * 40, X + 120, TOP + i * 40);
          pen.stroke(X + i * 40, TOP, X + i * 40, TOP + 120);
        }
        for (const [text, c, r] of [
          ["b", 0, 0],
          ["f", 1, 0],
          ["c", 2, 0],
          ["e", 0, 1],
          ["a", 0, 2],
          ["d", 2, 2],
        ] as const)
          pen.text(X + c * 40 + 6, TOP + r * 40 + 14, text);
      },
    ],
    blocks: ["p b", "p e", "p a", "p f", "p c", "p d"],
  },
  {
    name: "tables-not-a-sheet-of-slides",
    about:
      "Two slides side by side on a sheet, a line drawn around each, are no table; the grid on one of them is, blank rows and all.",
    pages: [
      (pen) => {
        for (const x of [X, X + 210]) box(pen, x, TOP - 30, 210, 260);
        grid(pen, {
          x: X + 20,
          y: TOP + 10,
          widths: [60, 60, 50],
          rows: [
            ["Place", "Flow", "Cost"],
            ["", "", ""],
            ["", "", ""],
          ],
        });
        ["Drain the pump", "Read its gauge", "Cut a gasket"].forEach(
          (text, i) => pen.text(X + 20, TOP + 110 + i * 30, text),
        );
        [
          "Pack it in sand",
          "Mark it by size",
          "Send it north",
          "Sign for it",
        ].forEach((text, i) => pen.text(X + 230, TOP + 20 + i * 45, text));
      },
    ],
    blocks: [
      table([
        ["Place", "Flow", "Cost"],
        ["", "", ""],
        ["", "", ""],
      ]),
      "p Drain the pump",
      "p Read its gauge",
      "p Cut a gasket",
      "p Pack it in sand",
      "p Mark it by size",
      "p Send it north",
      "p Sign for it",
    ],
  },
  {
    name: "tables-not-between-two-charts",
    about:
      "The figures along a chart's axis, with its title under them, are no table, though the foot of its frame is over them and the top of the next chart's is under them.",
    pages: [
      (pen) => {
        box(pen, X, TOP - 20, 260, 90);
        box(pen, X, TOP + 104, 260, 90);
        ["0", "2", "4", "6", "8", "10"].forEach((tick, i) =>
          pen.text(X + i * 50, TOP + 82, tick),
        );
        pen.text(X + 127, TOP + 97, "k");
      },
    ],
    blocks: ["p 0", "p 2", "p 4", "p k", "p 6", "p 8", "p 10"],
  },
  {
    name: "tables-not-a-list-in-a-box",
    about:
      "Words listed in two columns in a drawn box are read down each: the box's top and bottom are no table's rules.",
    pages: [
      (pen) => {
        box(pen, X, TOP - 20, 400, 8 * ROW + 10);
        LISTED.forEach(([a, b], i) => {
          pen.text(X + 10, TOP + i * ROW, a);
          if (b) pen.text(X + 220, TOP + i * ROW, b);
        });
      },
    ],
    blocks: [
      "p Apples Beans",
      "p Bread (whole grain) Cabbage Cottage cheese (low fat) Cream",
      "p Cucumbers",
      "p Kale",
      "p Pickles",
      "p Pineapple Popcorn, unsalted Radishes",
      "p Salsa",
    ],
  },
  {
    name: "tables-not-columns-that-go-on",
    about:
      "Short lines in two columns of a page, which happen to be level, are no table: each column goes on above them and below at the same pitch.",
    pages: [
      (pen) => {
        NOTICES.forEach(([a, b], i) => {
          pen.text(X, TOP + i * LEADING, a);
          pen.text(X + 230, TOP + i * LEADING, b);
        });
      },
    ],
    blocks: [
      "p The clinic is open to all every day of the week but one, and no letter from home is needed. Doctor Reed Mondays, 9 to 12 Doctor Lane Tuesdays, 2 to 5 Eye tests Doctor Shaw Fridays, 9 to 11 Children are seen first on any day that the school is closed.",
      "p The pool is open to all every day of the week but one, and no towel is lent at the door. Swimming hall Quay Street 13 Phone 555 0133 Cinema Mill Street 8 Phone 555 0155 Shows at 8 Seats are sold at the door on any day that a film is shown.",
    ],
  },
  {
    name: "tables-not-a-map",
    about:
      "The names on a map are at heights of their own, though every one is level with some other: no two columns of a table drift so.",
    pages: [
      (pen) => {
        const names = [
          ["Alder", "Birch", "Cedar", "Dogwood", "Elm"],
          ["Fir", "Hazel 2", "Juniper", "Larch 4", "Maple"],
          ["Oak 1", "Pine", "Rowan 3", "Spruce", "Yew 5"],
        ];
        const pitch = [18, 25, 14];
        names.forEach((column, c) =>
          column.forEach((name, r) =>
            pen.text(X + c * 120, TOP + c * 3 + r * pitch[c], name),
          ),
        );
      },
    ],
    blocks: [
      "p Alder",
      "p Birch",
      "p Cedar",
      "p Dogwood Elm",
      "p Fir",
      "p Hazel 2",
      "p Juniper",
      "p Larch 4",
      "p Maple",
      "p Oak 1 Pine Rowan 3 Spruce Yew 5",
    ],
  },
  {
    name: "tables-not-the-names-under-bars",
    about:
      "The names under a chart's bars wrap side by side on the same lines, with no figure in them: they are no table's rows.",
    pages: [
      (pen) => {
        [
          ["Power", "made in", "spring"],
          ["Change", "in the", "wind"],
          ["Change", "in the", "sun"],
          ["Change", "in the", "rivers"],
          ["Power", "made in", "autumn"],
        ].forEach((lines, c) =>
          lines.forEach((line, r) =>
            pen.text(
              X + 40 + c * 85 - widthOf(line) / 2,
              TOP + r * LEADING,
              line,
            ),
          ),
        );
      },
    ],
    blocks: [
      "p Power made in spring",
      "p Change in the wind",
      "p Change in the sun",
      "p Change in the rivers",
      "p Power made in autumn",
    ],
  },
  {
    name: "tables-not-labels-between-a-charts-lines",
    about:
      "A chart's lines across are drawn in pieces, as Word's rules are, with a few labels somewhere between two of them: that is no row.",
    pages: [
      (pen) => {
        for (const y of [TOP, TOP + 200]) pieces(pen, y, [110, 110, 110]);
        ["Wind", "Sun", "Rivers"].forEach((name, c) => {
          pen.text(X + 10 + c * 110, TOP + 90, "Change in");
          pen.text(X + 10 + c * 110, TOP + 90 + LEADING, name);
        });
      },
    ],
    blocks: ["p Change in Wind", "p Change in Sun", "p Change in Rivers"],
  },
  {
    name: "tables-not-lines-of-text-each-shaded",
    about:
      "Color behind each line of a text ends where the line does, so there is an edge at every width: no column has anything in it.",
    pages: [
      (pen) => {
        SHADED.forEach((line, i) => {
          const y = TOP + i * LEADING;
          const w = 186 + ((i * 20) % 56);
          const [a, b] = line.split(" | ");
          pen.fill(X - 1, y - 11, b ? 101 : w, LEADING, 0.9);
          pen.text(X, y, a);
          if (b) {
            pen.fill(X + 109, y - 11, w - 110, LEADING, 0.9);
            pen.text(X + 110, y, b);
          }
          if (i % 5 === 1) pen.stroke(X, y + 2, X + widthOf(a), y + 2);
        });
      },
    ],
    blocks: [
      "p The society meets on the first Monday of the month in the hall by the quay, Lending:",
      "p the library",
      "p Members pay ten a year for the letter and the lessons, which begin in the autumn and go on until late in April, Letters:",
      "p the keeper",
      "p A stall is kept at the summer fair, and Lessons:",
      "p the long room",
      "p The hall is shut for all of August, as is the library, though its box by the gate is not: put books in it there. The keeper has the key and will open it for anyone who writes a day before.",
    ],
  },
  {
    name: "tables-not-in-a-picture-of-a-page",
    about:
      "A picture of another page has a table in it, in type a quarter the size of this page's: nobody can read it there.",
    pages: [
      (pen) => {
        const small = { size: 2.5 };
        [
          ["Part", "Stock", "Price"],
          ["Gasket", "12", "4.50"],
          ["Bearing", "8", "19.25"],
        ].forEach((row, r) =>
          row.forEach((text, c) =>
            pen.text(X + 2 + c * 30, TOP + 5 + r * 6, text, small),
          ),
        );
        for (let r = 0; r < 4; r++)
          pen.stroke(X, TOP + r * 6, X + 90, TOP + r * 6);
        for (let c = 0; c < 4; c++)
          pen.stroke(X + c * 30, TOP, X + c * 30, TOP + 18);
        pen.lines(X, TOP + 60, prose(5));
      },
    ],
    blocks: [
      "p Part",
      "p Stock",
      "p Price",
      "p Gasket",
      "p 12",
      "p 4.50",
      "p Bearing",
      "p 8",
      "p 19.25",
      "p Pumps are inspected yearly by the facility engineering group. Spare gaskets are kept in the supply room beside the loading dock. Any reading outside the posted range is reported the same day. Grease the pump bearings quarterly with the approved lithium type. Replace any coupling that shows play greater than a quarter turn.",
    ],
  },
];
