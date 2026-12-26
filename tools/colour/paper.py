"""Pages with nothing to colour: empty ones, titles, credits, notes, balloons alone. Shown them, the network leaves the paper white;
without them it had never seen a page with no drawing, and made it a grey green."""
import glob, random
import numpy as np
from PIL import Image, ImageDraw, ImageFont

FONTS = ['arial', 'arialbd', 'comic', 'georgia', 'times', 'impact', 'consola', 'segoeui', 'YuGothM', 'YuGothB', 'msgothic', 'meiryo', 'malgun', 'DejaVuSans', 'DejaVuSans-Bold', 'NotoSansCJK-Regular']
LATIN = 'the of a hero sword night city chapter story and by when light never again you I it was one day thanks for reading next time volume le la un une et dans pour fin suite merci lire auteur dessin nuit ville épée'.split()
KANA = 'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをんアイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモ私君人日月火水木金土山川空海剣王国夜明心力手目'

def fonts():
    """Those this computer has, and whether they write Japanese."""
    found = []
    for name in FONTS:
        for end in ('.ttf', '.ttc', '.otf'):
            try: ImageFont.truetype(name + end, 20); found.append((name + end, name in ('YuGothM', 'YuGothB', 'msgothic', 'meiryo', 'NotoSansCJK-Regular'))); break
            except OSError: pass
    return found

def papers(n, w=640, h=896, seed=11):
    """n pages (uint8, n × h × w)."""
    r = random.Random(seed); faces = fonts(); out = []
    def font(size, japanese=False):
        some = [f for f, j in faces if j == japanese] or [f for f, _ in faces]
        return ImageFont.truetype(r.choice(some), size) if some else ImageFont.load_default(size)
    def line(k): return ' '.join(r.choice(LATIN) for _ in range(k))
    def block(d, x, y, wide, tall, size, ink):
        """A text that fills a place, along rows, or down columns as Japanese is."""
        if r.random() < .5:
            f = font(size)
            for t in range(int(y), int(y + tall - size), int(size * r.choice([1.25, 1.5, 1.9]))): 
                s = line(12)
                while s and d.textlength(s, font=f) > wide * r.uniform(.6, 1): s = s[:-1]
                d.text((x, t), s, fill=ink, font=f)
        else:
            f = font(size, True)
            for u in range(int(x + wide - size), int(x), -int(size * 1.5)):
                for t in range(int(y), int(y + tall * r.uniform(.4, 1) - size), int(size * 1.08)): d.text((u, t), r.choice(KANA), fill=ink, font=f)
    def title(d, y, ink, paper):
        size = r.choice([44, 60, 80, 110, 150]); f = font(size, r.random() < .4); s = ''.join(r.choice(KANA) for _ in range(r.randint(2, 5))) if r.random() < .4 else line(r.randint(1, 2)).upper()
        x = max(10, (w - d.textlength(s, font=f)) / 2) if r.random() < .7 else r.randint(10, w // 3)
        if r.random() < .4: d.text((x, y), s, fill=paper, font=f, stroke_width=max(2, size // 22), stroke_fill=ink)
        else: d.text((x, y), s, fill=ink, font=f)
    for i in range(n):
        dark = r.random() < .14; paper, ink = (r.choice([0, 0, 18]), 255) if dark else (r.choice([255, 255, 255, 250, 242]), r.choice([0, 0, 0, 40, 90])); im = Image.new('L', (w, h), paper); d = ImageDraw.Draw(im); kind = i % 8
        if kind == 1: title(d, r.randint(60, h - 260), ink, paper)
        if kind == 2:
            title(d, r.randint(40, 200), ink, paper); block(d, r.randint(40, 120), r.randint(360, 480), r.randint(300, 460), r.randint(120, 380), r.choice([16, 20, 26]), ink)
        if kind == 3: block(d, 50, 50, w - 100, h - 110, r.choice([13, 16, 20, 26, 34]), ink)
        if kind == 4:
            for _ in range(r.randint(1, 4)): block(d, r.randint(30, 380), r.randint(30, 700), r.randint(90, 230), r.randint(50, 180), r.choice([14, 18, 24]), ink)
        if kind in (5, 6):   # panels with nothing in them, or balloons alone
            y = 30
            while y < h - 120:
                tall = r.randint(110, 420); x = 28; tall = min(tall, h - 30 - y)
                while x < w - 90:
                    wide = r.choice([w - 28 - x, r.randint(120, 380)]); wide = min(wide, w - 28 - x); d.rectangle((x, y, x + wide, y + tall), outline=ink, width=r.choice([2, 3, 4]))
                    if kind == 6 and wide > 110 and r.random() < .8:
                        a, b = r.randint(80, min(wide - 20, 190)), r.randint(70, max(71, min(tall - 20, 200))); u, v = x + r.randint(8, wide - a - 4), y + r.randint(6, max(7, tall - b - 4)); d.ellipse((u, v, u + a, v + b), outline=ink, width=r.choice([2, 3])); block(d, u + a * .24, v + b * .2, a * .52, b * .62, r.choice([12, 15, 18]), ink)
                    x += wide + 12
                y += tall + r.choice([10, 14, 20])
        if kind == 7:        # a box, a rule, a logo
            for _ in range(r.randint(1, 5)):
                x, y = r.randint(20, 420), r.randint(20, 760); g = r.choice([ink, ink, 120, 190]); a, b = r.randint(40, 200), r.randint(6, 110); d.rounded_rectangle((x, y, x + a, y + b), r.choice([0, 0, 12]), fill=g if r.random() < .5 else None, outline=ink, width=2)
            block(d, 60, r.randint(200, 600), 420, 160, 18, ink)
        if r.random() < .5: d.text((r.choice([30, w - 60]), h - 34), str(r.randint(1, 220)), fill=ink, font=font(16))
        out.append(np.asarray(im))
    return np.stack(out)

if __name__ == '__main__':
    import sys
    p = papers(24); W = 200; o = Image.new('L', (12 * (W + 6), 2 * 286), 128)
    for i, x in enumerate(p): o.paste(Image.fromarray(x).resize((W, 280), Image.LANCZOS), ((i % 12) * (W + 6), i // 12 * 286))
    o.save(sys.argv[1], quality=85); print(p.shape, [f for f, _ in fonts()])
