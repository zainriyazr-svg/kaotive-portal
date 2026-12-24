"""Rebuilds src/finance/fonts.ts from the site font. Only needed if the font changes.
   pip install fonttools brotli && python3 scripts/build-pdf-fonts.py"""
import base64, io, json, zlib
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

CODES = [b for b in range(32, 256) if b not in (0x7F, 0x81, 0x8D, 0x8F, 0x90, 0x9D)]
CHARS = {b: ord(bytes([b]).decode("cp1252")) for b in CODES}
out = ["// Made by scripts/build-pdf-fonts.py from public/fonts/cal-sans-ui.woff2 (SIL OFL, see public/fonts/OFL.txt).",
       "// Latin letters only, compressed ahead of time so making a PDF costs almost no server time.",
       "export type PdfFont = { name: string; size: number; widths: number[]; data: string }"]
for key, weight in (("regular", 400), ("bold", 650)):
    f = TTFont("public/fonts/cal-sans-ui.woff2")
    f = instantiateVariableFont(f, {"wght": weight, "GEOM": 0})
    o = subset.Options(); o.layout_features = []; o.hinting = False; o.notdef_outline = True; o.name_IDs = [0, 1, 2, 13, 14]
    s = subset.Subsetter(o); s.populate(unicodes=CHARS.values()); s.subset(f)
    f.flavor = None
    cmap, hmtx, upm = f.getBestCmap(), f["hmtx"], f["head"].unitsPerEm
    widths = [round(hmtx[cmap[CHARS[b]]][0] * 1000 / upm) if b in CHARS else 0 for b in range(32, 256)]
    buf = io.BytesIO(); f.save(buf); raw = buf.getvalue()
    out.append(f"export const {key}: PdfFont = {{ name: 'CalSansUI-{key}', size: {len(raw)}, widths: {json.dumps(widths, separators=(',', ':'))}, data: '{base64.b64encode(zlib.compress(raw, 9)).decode()}' }}")
open("src/finance/fonts.ts", "w").write("\n".join(out) + "\n")
