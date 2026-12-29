"""EdgeParse over a job's PDFs: its defaults, with OCR off.

OCR is off because the comparison is between readers of the text layer;
left on, it would read the tables that are pictures.
"""

import importlib.metadata
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent.parent))

import edgeparse  # noqa: E402
from peer import run  # noqa: E402
from pypdf import PdfReader  # noqa: E402


def convert(pdf: pathlib.Path) -> tuple[str, int]:
    try:
        markdown = edgeparse.convert(str(pdf), raster_table_ocr=False)
    except (KeyboardInterrupt, SystemExit):
        raise
    except BaseException as cause:  # a panic in its Rust is no Exception
        raise RuntimeError(repr(cause)) from cause
    try:
        return markdown, len(PdfReader(pdf).pages)
    except Exception:  # what pypdf cannot open, EdgeParse still converted
        return markdown, 0


if __name__ == "__main__":
    run(importlib.metadata.version("edgeparse"), convert)
