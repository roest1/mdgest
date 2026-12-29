"""How well are the tables read, where a merged cell is written out?

Markdown has no merged cells: mdgest writes the text of one in every row and
column it spans. OmniDocBench's answers are HTML with the merged cells in
them, and TEDS counts each cell that is not merged alike as a wrong one, so
its own answers written as Markdown score 92.9% (measured 2026-12-29, all 322
tables of the pages with a text layer). This scores the same tables, with the
evaluator's own TEDS, against the answers with their merged cells written out.

    padded.py <the evaluator's table_result.json>

prints the mean as JSON. A table no tool's markdown was matched to scores 0,
as it does in the official score.
"""

import copy
import json
import re
import sys
from concurrent.futures import ProcessPoolExecutor

from lxml import html
from src.metrics.table_metric import TEDS

# As many as the evaluator is given in adapter.ts.
WORKERS = 13


def span(cell, name):
    """How many rows or columns `cell` is over. 1 where it says nothing
    that can be read."""
    said = re.search(r"\d+", cell.get(name, ""))
    return max(int(said[0]), 1) if said else 1


def padded(answer):
    """`answer`, a page with one table, with each merged cell written in
    every place it spans, and each row as wide as the widest."""
    page = html.fromstring(answer, parser=html.HTMLParser(encoding="utf-8"))
    rows = list(page.iter("tr"))
    held = {}
    for r, row in enumerate(rows):
        c = 0
        for cell in [cell for cell in row if cell.tag in ("td", "th")]:
            while (r, c) in held:
                c += 1
            # One said to go on past the last row stops there.
            for down in range(min(span(cell, "rowspan"), len(rows) - r)):
                for over in range(span(cell, "colspan")):
                    held.setdefault((r + down, c + over), cell)
    wide = max((c for _, c in held), default=-1) + 1
    for r, row in enumerate(rows):
        cells = []
        for c in range(wide):
            source = held.get((r, c))
            cell = html.Element("td") if source is None else copy.deepcopy(source)
            for name in ("rowspan", "colspan"):
                cell.attrib.pop(name, None)
            cells.append(cell)
        row[:] = cells
    return html.tostring(page, encoding="unicode")


def score(table):
    if not table["norm_pred"]:
        return 0.0
    return TEDS().evaluate(table["norm_pred"], padded(table["norm_gt"]))


if __name__ == "__main__":
    with open(sys.argv[1], encoding="utf-8") as file:
        tables = json.load(file)
    with ProcessPoolExecutor(WORKERS) as pool:
        scores = list(pool.map(score, tables, chunksize=4))
    print(json.dumps({"tables": len(scores), "TEDS": sum(scores) / max(len(scores), 1)}))
