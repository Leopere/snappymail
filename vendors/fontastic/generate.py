"""Run with FontTools + Brotli and the path to node_modules containing
@tabler/icons-webfont 3.59.0 and material-icons 1.13.14.
"""
import re
import sys
from pathlib import Path

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

root = Path(sys.argv[1])
here = Path(__file__).parent
tabler = root / '@tabler/icons-webfont/dist'


def outlines(font, names):
    glyphs = font.getGlyphSet()
    scale = 1000 / font['head'].unitsPerEm
    offset = 850 - font['hhea'].ascent * scale
    result = {}
    for name, glyph in names.items():
        pen = TTGlyphPen(None)
        glyphs[glyph].draw(TransformPen(pen, (scale, 0, 0, scale, 0, offset)))
        result[name] = pen.glyph()
    return result


def apple(filled=''):
    font = TTFont(tabler / f'fonts/tabler-icons{filled}.ttf')
    css = (tabler / f'tabler-icons{filled}.css').read_text()
    cmap = font.getBestCmap()
    return outlines(font, {name + filled: cmap[int(code, 16)]
                           for name, code in re.findall(r'\.ti-([\w-]+):before\s*{\s*content: "\\(\w+)"', css)
                           if name + filled in requested})


def android():
    font = TTFont(root / 'material-icons/iconfont/material-icons.woff2')
    chars = {glyph: chr(code) for code, glyph in font.getBestCmap().items()}
    names = {}
    for lookup in font['GSUB'].table.LookupList.Lookup:
        for table in lookup.SubTable:
            for first, items in table.ligatures.items():
                for item in items:
                    name = ''.join(chars[g] for g in [first] + item.Component)
                    if name in requested:
                        names[name] = item.LigGlyph
    return outlines(font, names)


for column, platform in enumerate(['apple', 'android'], 1):
    mapping = {ord(row[0]) if len(row[0]) == 1 else int(row[0], 16): row[column]
               for row in map(str.split, (here / 'icons.txt').read_text().splitlines())}
    requested = set(mapping.values())
    paths = (apple() | apple('-filled')) if platform == 'apple' else android()
    assert requested == paths.keys(), requested - paths.keys()
    paths['.notdef'] = TTGlyphPen(None).glyph()
    builder = FontBuilder(1000, isTTF=True)
    builder.setupGlyphOrder(['.notdef'] + sorted(requested))
    builder.setupCharacterMap(mapping)
    builder.setupGlyf(paths)
    builder.setupHorizontalMetrics({k: (1000, getattr(v, 'xMin', 0)) for k, v in paths.items()})
    builder.setupHorizontalHeader(ascent=850, descent=-150)
    builder.setupNameTable({'familyName': 'SnappyMail ' + platform, 'styleName': 'Regular'})
    builder.setupOS2(sTypoAscender=850, sTypoDescender=-150, usWinAscent=850, usWinDescent=150)
    builder.setupPost()
    builder.font.flavor = 'woff2'
    builder.font.recalcTimestamp = False
    builder.font['head'].created = builder.font['head'].modified = 3800000000
    builder.save(here / f'fonts/snappymail.{platform}.woff2')
