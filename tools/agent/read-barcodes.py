"""Prints the barcodes in photos and PDFs as JSON lines.

A number may be stored as a barcode only when a decoder read it from the bars:
digits read by eye are wrong often enough to point at another product.

    pip install zxing-cpp pymupdf pillow
    python3 tools/agent/read-barcodes.py /tmp/ft/*.pdf /tmp/ft/*.jpg
"""

import json
import sys

import pymupdf
import zxingcpp
from PIL import Image, ImageOps

RENDER_DPI = 300


def pages(path):
    if not path.lower().endswith(".pdf"):
        yield 1, ImageOps.exif_transpose(Image.open(path)).convert("L")
        return
    with pymupdf.open(path) as document:
        for number, page in enumerate(document, start=1):
            pixmap = page.get_pixmap(dpi=RENDER_DPI, colorspace=pymupdf.csGRAY)
            yield number, Image.frombytes("L", (pixmap.width, pixmap.height), pixmap.samples)


def main(paths):
    for path in paths:
        found = False
        for number, image in pages(path):
            for barcode in zxingcpp.read_barcodes(image):
                found = True
                kind = getattr(barcode.format, "name", str(barcode.format))
                print(json.dumps({"file": path, "page": number, "format": kind, "text": barcode.text}))
        if not found:
            print(json.dumps({"file": path, "text": None}))


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main(sys.argv[1:])
