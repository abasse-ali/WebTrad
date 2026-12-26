"""
The faces of the translations: cut down to the letters of the languages
written in Latin letters, and a small picture of each of their letters, by
which the app finds the one that looks the most like the original lettering.

    python tools/faces/build.py <folder of the .ttf files>

The files come from https://github.com/google/fonts (see SOURCES); a missing
one is downloaded. Writes src/assets/faces/*.woff2, src/lib/facesizes.ts and
src/lib/faceshapes.ts.
Needs fonttools, brotli, pillow and numpy.
"""
import base64
import io
import json
import os
import sys
import urllib.parse
import urllib.request

import numpy as np
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, '..', '..')
RAW = 'https://raw.githubusercontent.com/google/fonts/main/'

# id: (file, weights drawn, folder of google/fonts)
SOURCES = {
    'comic': [('ComicNeue-Regular.ttf', 400, 'ofl/comicneue'), ('ComicNeue-Bold.ttf', 700, 'ofl/comicneue')],
    'marker': [('ShantellSans[BNCE,INFM,SPAC,wght].ttf', (300, 800), 'ofl/shantellsans')],
    'chunky': [('Grandstander[wght].ttf', (400, 800), 'ofl/grandstander')],
    'round': [('Baloo2[wght].ttf', (400, 800), 'ofl/baloo2')],
    'sans': [('Roboto[wdth,wght].ttf', (400, 900), 'ofl/roboto')],
    'serif': [('Lora[wght].ttf', (400, 700), 'ofl/lora')],
    'roman': [('Cinzel[wght].ttf', (500, 800), 'ofl/cinzel')],
    'typed': [('CourierPrime-Bold.ttf', 700, 'ofl/courierprime')],
    'neat': [('PatrickHand-Regular.ttf', 400, 'ofl/patrickhand')],
    'pen': [('Caveat[wght].ttf', (400, 700), 'ofl/caveat')],
    'leaning': [('Kalam-Bold.ttf', 700, 'ofl/kalam')],
    'felt': [('PermanentMarker-Regular.ttf', 400, 'apache/permanentmarker')],
    'brush': [('Knewave-Regular.ttf', 400, 'ofl/knewave')],
    'shout': [('Bangers-Regular.ttf', 400, 'ofl/bangers')],
    'solid': [('LondrinaSolid-Black.ttf', 900, 'ofl/londrinasolid')],
    'heavy': [('PassionOne-Bold.ttf', 700, 'ofl/passionone')],
    'poster': [('Anton-Regular.ttf', 400, 'ofl/anton')],
}

TEXT = list(range(0x20, 0x7F)) + list(range(0xA0, 0x180)) + [
    0x192, 0x218, 0x219, 0x21A, 0x21B, 0x2018, 0x2019, 0x201A, 0x201C, 0x201D, 0x201E, 0x2013, 0x2014, 0x2026, 0x2022, 0x2039, 0x203A, 0x20AC, 0x2122, 0x202F, 0x2009, 0x1E9E,
]
# The letters compared with those of the page.
LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!?.,\'"-:[]()'
CAP = 16  # rows from the foot of a capital to its top
FINE = 8  # each of them drawn this many times bigger first
WORDS = 'THE YOU THAT WHAT HAVE THIS WITH NOT WILL YOUR FROM THEY WANT JUST KNOW BEEN MASTER SWORD NEVER BLACK AGAIN PLAYER VOUS POUR DANS TOUT CETTE JAMAIS QUOI FORCE MONDE ENCORE'.split()


def write(name, text):
    with open(os.path.join(ROOT, 'src', 'lib', name), 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)


def found(folder, name):
    path = os.path.join(folder, name)
    if not os.path.exists(path):
        sub = next(where for files in SOURCES.values() for n, _, where in files if n == name)
        with urllib.request.urlopen(RAW + sub + '/' + urllib.parse.quote(name)) as r, open(path, 'wb') as f:
            f.write(r.read())
    return path


def smaller(path, weights, out):
    """The font with its Latin letters only, and its weights only for axis."""
    font = TTFont(path)
    if 'fvar' in font:
        limits = {a.axisTag: a.defaultValue for a in font['fvar'].axes if a.axisTag != 'wght'}
        limits['wght'] = weights
        font = instancer.instantiateVariableFont(font, limits)
        kept = io.BytesIO()
        font.save(kept)
        kept.seek(0)
        font = TTFont(kept)
        variations = font['gvar'].variations
        for glyph in font.getGlyphOrder():
            if glyph not in variations:
                (variations.data if hasattr(variations, 'data') else variations)[glyph] = []
    o = subset.Options()
    o.layout_features = ['kern', 'mark', 'mkmk', 'ccmp', 'locl', 'liga']
    o.hinting = False
    o.name_IDs = [0, 1, 2, 13, 14]
    o.notdef_outline = True
    s = subset.Subsetter(o)
    s.populate(unicodes=TEXT)
    s.subset(font)
    font.flavor = 'woff2'
    font.save(out)
    return font.getBestCmap()


def drawn(path, weight, size):
    f = ImageFont.truetype(path, size)
    if weight is not None:
        f.set_variation_by_axes([weight if a['name'] in (b'Weight', 'Weight') else a['default'] for a in f.get_variation_axes()])
    return f


def picture(font, text):
    """Its ink from the place it is written at: the picture, and where its left and top are."""
    b = font.getbbox(text, anchor='ls')
    w, h = max(1, b[2] - b[0]), max(1, b[3] - b[1])
    im = Image.new('L', (w, h), 0)
    ImageDraw.Draw(im).text((-b[0], -b[1]), text, fill=255, font=font, anchor='ls')
    a = np.asarray(im, np.float32) / 255
    xs, ys = np.nonzero(a.max(0) > 0.02)[0], np.nonzero(a.max(1) > 0.02)[0]
    if not len(xs):
        return a, b[0], b[1]
    return a[ys[0]:ys[-1] + 1, xs[0]:xs[-1] + 1], b[0] + int(xs[0]), b[1] + int(ys[0])


def upright(a, top, lean):
    """A letter that leans, stood up: each row moved back, the foot of the line staying where it is."""
    if not lean:
        return a, 0
    move = [int(round((y + top) * lean)) for y in range(a.shape[0])]
    least = min(move)
    out = np.zeros((a.shape[0], a.shape[1] + max(move) - least), np.float32)
    for y, m in enumerate(move):
        out[y, m - least:m - least + a.shape[1]] = a[y]
    return out, least


def around(a):
    """Length of the edge of a drawing."""
    p = np.pad(a, 1)
    dx = p[1:, :-1] - p[:-1, :-1]
    dy = p[:-1, 1:] - p[:-1, :-1]
    return float(np.hypot(dx, dy).sum())


def gap_of(font, unit):
    """Between the ink of two words, in heights of a capital."""
    each = []
    for a, b in zip(WORDS, WORDS[1:]):
        drawing, left, _ = picture(font, a)
        each.append(font.getlength(a + ' ') + picture(font, b)[1] - left - drawing.shape[1])
    return round(float(np.median(each)) / unit, 2)


def lean_of(font):
    """How far its upright strokes lean right, per unit of height."""
    each = []
    for ch in 'HNILETDFPRBKMhlnmkbd':
        a, _, top = picture(font, ch)
        ys, xs = np.nonzero(np.diff(np.pad(a > 0.5, ((0, 0), (1, 1))).astype(np.int8), axis=1))
        sharp = []
        for s in np.arange(-0.15, 0.51, 0.01):
            at = xs + (ys + top) * s + 400
            cols = np.bincount(np.floor(at / 3).astype(int)) + np.bincount(np.floor(at / 3 + 0.5).astype(int), minlength=0)[: len(np.bincount(np.floor(at / 3).astype(int)))]
            sharp.append(float((cols.astype(np.float64) ** 2).sum()))
        good = np.nonzero(np.array(sharp) > max(sharp) * 0.97)[0]
        each.append(-0.15 + 0.01 * (good[0] + good[-1]) / 2)
    lean = float(np.median(each))
    return round(lean, 2) if abs(lean) > 0.03 else 0


def main(folder):
    out = os.path.join(ROOT, 'src', 'assets', 'faces')
    os.makedirs(out, exist_ok=True)
    faces, packed, at = [], bytearray(), 0
    reference = None
    for fid, files in SOURCES.items():
        masters = []
        for name, weights, _ in files:
            path = found(folder, name)
            alone = len(files) == 1
            letters = smaller(path, weights, os.path.join(out, fid + ('' if alone else f'-{weights}') + '.woff2'))
            for w in weights if isinstance(weights, tuple) else (weights,):
                big = drawn(path, w if isinstance(weights, tuple) else None, 1000)
                cap = -big.getbbox('H', anchor='ls')[1] / 1000
                masters.append((path, w, isinstance(weights, tuple), cap, letters))
        entry = dict(id=fid, masters=[])
        for path, w, var, cap, letters in masters:
            font = drawn(path, w if var else None, round(CAP * FINE / cap))
            unit = CAP * FINE  # a capital
            rows = []
            lean = lean_of(font)
            for ch in LETTERS:
                a, left, top = picture(font, ch)
                a, moved = upright(a, top, lean)
                left += moved
                # On the grid of the small picture, from the foot of the line up.
                x0 = int(np.floor(left / FINE)); y0 = int(np.floor(top / FINE))
                x1 = int(np.ceil((left + a.shape[1]) / FINE)); y1 = int(np.ceil((top + a.shape[0]) / FINE))
                grid = np.zeros(((y1 - y0) * FINE, (x1 - x0) * FINE), np.float32)
                grid[top - y0 * FINE:top - y0 * FINE + a.shape[0], left - x0 * FINE:left - x0 * FINE + a.shape[1]] = a
                small = grid.reshape(y1 - y0, FINE, x1 - x0, FINE).mean((1, 3))
                v = np.round(small * 15).astype(np.uint8).ravel()
                if len(v) % 2:
                    v = np.append(v, np.uint8(0))
                data = (v[::2] << 4 | v[1::2]).tobytes()
                rows += [round(font.getlength(ch) / unit * 100), x0, y0, x1 - x0, y1 - y0]
                packed += data
            words = [(picture(font, t)[0]) for t in WORDS]
            m = dict(
                weight=w, cap=round(cap, 3), at=at, glyphs=rows,
                widths=[p.shape[1] / unit for p in words], inks=[float(p.sum()) / unit**2 for p in words],
                thick=round(2 * sum(float(p.sum()) for p in words) / sum(around(p) for p in words) / unit, 3),
                lean=lean, gap=gap_of(font, unit), top=round(-font.getbbox('É', anchor='ls')[1] / unit, 2), foot=round(font.getbbox('Ç', anchor='ls')[3] / unit, 2),
            )
            at = len(packed)
            if fid == 'comic' and w == 700:
                reference = m
            entry['masters'].append(m)
        faces.append(entry)
    print('letters', len(packed), 'bytes')
    sizes, shapes = [], []
    for e in faces:
        own, drawings = [], []
        for m in e['masters']:
            wide = float(np.median([a / b for a, b in zip(m['widths'], reference['widths'])]))
            ink = float(np.median([a / b for a, b in zip(m['inks'], reference['inks'])]))
            own.append(f"{{ weight: {m['weight']}, cap: {m['cap']}, wide: {wide:.3f}, ink: {ink:.3f}, thick: {m['thick']}, lean: {m['lean']}, gap: {m['gap']}, top: {m['top']}, foot: {m['foot']} }}")
            drawings.append(f"{{ at: {m['at']}, glyphs: {m['glyphs']} }}")
            print(f"{e['id']:9} {m['weight']} cap {m['cap']} wide {wide:.2f} ink {ink:.2f} thick {m['thick']} lean {m['lean']} gap {m['gap']} top {m['top']} foot {m['foot']}")
        sizes.append(f"  {e['id']}: [\n    " + ',\n    '.join(own) + ',\n  ],')
        shapes.append(f"  {e['id']}: [\n    " + ',\n    '.join(drawings) + ',\n  ],')
    write('facesizes.ts', f"""/** How big the letters of each face are (made by tools/faces/build.py, not by hand). */
export interface FaceSize {{
  weight: number;
  /** Height of its capitals, as a share of the size of the font. */
  cap: number;
  /** Width and ink of its words against those of Comic Neue in bold, with capitals of the same height. */
  wide: number;
  ink: number;
  /** Thickness of its strokes, how far they lean right, what is left between two words, how high "É" goes and how low "Ç" goes: in heights of its capitals. */
  thick: number;
  lean: number;
  gap: number;
  top: number;
  foot: number;
}}
/** The lightest letters of each face, and the heaviest when it has several weights. */
export const SIZES = {{
{chr(10).join(sizes)}
}} satisfies Record<string, FaceSize[]>;
""")
    write('faceshapes.ts', f"""/** Small pictures of the letters of each face (made by tools/faces/build.py, not by hand). */
export const LETTERS = {json.dumps(LETTERS)};
/** Rows of a capital on them. */
export const CAP = {CAP};
export interface Shapes {{
  /** Where its pictures start. */
  at: number;
  /** For each letter: how far it moves the pen (hundredths of a capital), the left and the top of its picture from there, and its size. */
  glyphs: number[];
}}
export const SHAPES: Record<string, Shapes[]> = {{
{chr(10).join(shapes)}
}};
/** Sixteen greys, two pixels a byte. */
export const PICTURES =
  '{base64.b64encode(bytes(packed)).decode()}';
""")
    print('fonts', sum(os.path.getsize(os.path.join(out, n)) for n in os.listdir(out)) // 1024, 'kB')


if __name__ == '__main__':
    main(sys.argv[1])
