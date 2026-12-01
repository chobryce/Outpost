"""Build the glyph outlines for the 3D glass wordmark on the homepage.

Takes the site's own Archivo variable font (SIL OFL, see public/fonts/ARCHIVO-OFL.txt) at the
wordmark's weight and width (CSS: font-weight 870, font-stretch 125%) and writes printable ASCII
as three.js "typeface" JSON, so the 3D letters match the HTML wordmark exactly.

    pip install fonttools brotli
    python3 scripts/build-wordmark-font.py
"""
import json
import pathlib

from fontTools.pens.basePen import BasePen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / 'public/fonts/archivo-latin-wdth-normal.woff2'
OUT = ROOT / 'public/js/three/wordmark-font.json'
AXES = {'wght': 870, 'wdth': 125}


class TypefacePen(BasePen):
    """Records outlines in three.js typeface order: 'q' and 'b' list the end point first."""

    def __init__(self, glyphset):
        super().__init__(glyphset)
        self.cmds = []

    def _moveTo(self, p):
        self.cmds += ['m', *p]

    def _lineTo(self, p):
        self.cmds += ['l', *p]

    def _qCurveToOne(self, p1, p2):
        self.cmds += ['q', *p2, *p1]

    def _curveToOne(self, p1, p2, p3):
        self.cmds += ['b', *p3, *p1, *p2]

    def _closePath(self):
        pass


def num(v):
    r = round(v)
    return str(int(r))


def main():
    font = instantiateVariableFont(TTFont(SRC), AXES)
    cmap = font.getBestCmap()
    glyphset = font.getGlyphSet()
    hmtx = font['hmtx']
    glyphs = {}
    for code in range(32, 127):
        ch = chr(code)
        name = cmap.get(code)
        if not name:
            continue
        pen = TypefacePen(glyphset)
        glyphset[name].draw(pen)
        bounds = font['glyf'][name]
        glyphs[ch] = {
            'ha': hmtx[name][0],
            'x_min': getattr(bounds, 'xMin', 0),
            'x_max': getattr(bounds, 'xMax', 0),
            'o': ' '.join(c if isinstance(c, str) else num(c) for c in pen.cmds),
        }
    head = font['head']
    data = {
        'glyphs': glyphs,
        'familyName': 'Archivo (Outpost wordmark cut)',
        'ascender': font['hhea'].ascent,
        'descender': font['hhea'].descent,
        'underlinePosition': font['post'].underlinePosition,
        'underlineThickness': font['post'].underlineThickness,
        'boundingBox': {'xMin': head.xMin, 'yMin': head.yMin, 'xMax': head.xMax, 'yMax': head.yMax},
        'resolution': head.unitsPerEm,
        'original_font_information': {'copyright': 'Copyright 2020 The Archivo Project Authors (https://github.com/Omnibus-Type/Archivo). SIL Open Font License 1.1.'},
    }
    OUT.write_text(json.dumps(data, separators=(',', ':')))
    print(f'{OUT.relative_to(ROOT)}: {len(glyphs)} glyphs, {OUT.stat().st_size // 1024} KB')


if __name__ == '__main__':
    main()
