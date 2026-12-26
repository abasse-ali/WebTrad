"""Examples for the network that finds letters: lettering drawn over real drawings, with the exact place of its letters.

python examples.py <dir> <files> <per file> <workers> <minutes> <seed>
    <dir>/s000.npy…: (N, 8, 256, 256) uint8: r g b · the letters · all that is drawn with them · r g b without them.
    The oldest files go on being replaced by new ones for so many minutes, for train.py to never see the same ones.
python examples.py <dir> show <out.jpg> <seed>
    A sheet of them to look at.

Beside this file: art/*.jpg (drawings without any text) and fonts/*.ttf (see README.md).
"""
import glob, io, math, os, random, sys, time
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

N = 256
HERE = os.path.dirname(os.path.abspath(__file__))
ART = sorted(glob.glob(HERE + '/art/*.jpg'))
OURS = sorted(glob.glob(HERE + '/fonts/*'))
WIN = ['comic.ttf', 'comicbd.ttf', 'comici.ttf', 'comicz.ttf', 'impact.ttf', 'ariblk.ttf', 'arialbd.ttf', 'arialbi.ttf', 'segoepr.ttf', 'segoeprb.ttf', 'segoesc.ttf', 'segoescb.ttf', 'Inkfree.ttf', 'Gabriola.ttf',
       'georgiab.ttf', 'georgiaz.ttf', 'timesbd.ttf', 'timesbi.ttf', 'trebucbd.ttf', 'trebucbi.ttf', 'verdanab.ttf', 'tahomabd.ttf', 'calibrib.ttf', 'calibriz.ttf', 'cambriab.ttf', 'constanb.ttf', 'candarab.ttf', 'corbelb.ttf',
       'segoeuib.ttf', 'seguibl.ttf', 'seguisb.ttf', 'framd.ttf', 'lucon.ttf', 'courbd.ttf', 'bahnschrift.ttf', 'SitkaVF.ttf']
WIN = [p for p in ('C:/Windows/Fonts/' + f for f in WIN) if os.path.exists(p)]
CJK = {'ko': ['malgunbd.ttf', 'malgun.ttf'], 'ja': ['YuGothB.ttc', 'msgothic.ttc'], 'zh': ['msyhbd.ttc', 'simsun.ttc', 'msyh.ttc']}
WORDS = '''the and you that was for are with his they this have from one had word but not what all were when your can said there use each which she how their will other about out many then them these some her would make like him into time has look two more write see number way could people than first water been call who oil its now find long down day did get come made may part
RUN STOP WHAT WAIT NO YES HELP DAMN HUH AH OH HEY LOOK KING SWORD POWER GATE HUNTER LEVEL QUEST DEMON LORD MASTER BLADE MONSTER DUNGEON SYSTEM SKILL MANA BLOOD NIGHT WORLD DEATH LIFE HERO KNIGHT DRAGON SHADOW LIGHT FIRE EMPIRE GUILD PLAYER ITEM ATTACK DEFENSE MOVE DIE KILL FIGHT BACK AWAY NEVER ALWAYS AGAIN
boom crash bang whoosh crack slam thud vroom kaboom zap grrr haaa tchak clang snap roar shhh thump swish rumble krak fwoosh
je vous que pour dans mais avec tout sans être fait bien même votre notre après pourquoi comment toujours jamais encore chose homme femme temps monde seigneur maître attends arrête attention épée château forêt été déjà là où ça
que como pero para todo esta siempre nunca señor corazón mundo noche tidak kamu aku dia akan sudah kenapa tuan pedang não você está muito então porque agora depois'''.split()
KO = '가나다라마바사아자차카타파하거너더러머버서어저고노도로모보소오조구누두루무부수우주그는을를이가에서와과도만까지부터한테에게의로으로하고지만그런데그래서왜무엇어디누구언제어떻게나너우리저희당신그녀죽어살려줘안돼뭐야설마젠장기다려멈춰도망쳐검왕국마법사냥꾼던전괴물힘빛어둠피밤쿵쾅콰앙파앗휘익스윽두근탁철컥으악크윽흐음하아'
JA = 'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをんアイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲンガギグゲゴザジズゼゾダデドバビブベボパピプペポッャュョー何私俺君誰剣王国魔法力光闇血夜死生人間世界戦逃待止殺愛心手目'
ZH = '你我他她是不的了在有这那什么谁怎为吗吧啊呢一人大天地王剑魔法力光暗血夜死生世界战逃等停杀爱心手目来去说看知道可能没有快住现在已经就是但还会要把被从到'

_fonts = {}
def font_at(path, size):
    k = (path, size)
    if k not in _fonts:
        if len(_fonts) > 60: _fonts.clear()
        f = ImageFont.truetype(path, size)
        try:
            axes = f.get_variation_axes()
            f.set_variation_by_axes([min(a['maximum'], max(a['minimum'], 700)) if a.get('name') in (b'Weight', 'Weight') else a['default'] for a in axes])
        except Exception: pass
        _fonts[k] = f
    return _fonts[k]

_covers = {}
def covers(path, ch):
    """Whether a face really draws this sign (a missing one is a box, or nothing)."""
    k = (path, ch)
    if k not in _covers:
        f = font_at(path, 24)
        m = f.getmask(ch); z = f.getmask('\uffff')
        _covers[k] = m.getbbox() is not None and not (m.size == z.size and bytes(m) == bytes(z))
    return _covers[k]

def lum(c): return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]
def hsv(h, s, v):
    i = int(h * 6) % 6; f = h * 6 - int(h * 6); p, q, t = v * (1 - s), v * (1 - f * s), v * (1 - (1 - f) * s)
    return tuple(int(255 * x) for x in [(v, t, p), (q, v, p), (p, v, t), (p, q, v), (t, p, v), (v, p, q)][i])

# ───────────── what is behind ─────────────
_art = {}
def drawing(r):
    """A piece of a drawing, its colours changed, flattened into a cartoon at times."""
    p = r.choice(ART)
    if p not in _art:
        if len(_art) >= 6: _art.pop(next(iter(_art)))
        im = Image.open(p).convert('RGB'); _art[p] = im
    im = _art[p]
    k = math.exp(r.uniform(math.log(0.45), math.log(1.35)))
    s = min(int(N / k), im.width, im.height)
    x, y = r.randint(0, im.width - s), r.randint(0, im.height - s)
    c = im.crop((x, y, x + s, y + s)).resize((N, N), Image.BICUBIC if s < N else Image.LANCZOS)
    if r.random() < 0.5: c = c.transpose(Image.FLIP_LEFT_RIGHT)
    u = r.random()
    if u < 0.3:   # flat colours, as in a cartoon
        c = c.filter(ImageFilter.MedianFilter(r.choice([5, 7, 9])))
        if r.random() < 0.6: c = c.quantize(r.choice([6, 8, 12, 20]), dither=0).convert('RGB')
        if r.random() < 0.6: c = c.filter(ImageFilter.GaussianBlur(0.6))
    a = np.asarray(c, np.float32)
    if r.random() < 0.09:   # black and white
        g = a @ np.array([.299, .587, .114], np.float32)
        if r.random() < 0.5: g = np.clip((g - 128) * r.uniform(1.2, 2.2) + 140, 0, 255)
        if r.random() < 0.4:   # screentone
            yy, xx = np.mgrid[0:N, 0:N]; q = r.uniform(3, 7); dot = (np.sin((xx + yy) * math.pi / q) * np.sin((xx - yy) * math.pi / q) * 0.5 + 0.5) * 255
            g = np.where((g > 60) & (g < 215), np.where(dot < g, 255, 0), g)
        a = np.repeat(g[..., None], 3, 2)
    if r.random() < 0.7:
        a = 255 * np.clip(a / 255, 0, 1) ** r.uniform(0.6, 1.6)
        a = a * np.array([r.uniform(.75, 1.2) for _ in range(3)], np.float32) + r.uniform(-20, 25)
        m = a.mean(2, keepdims=True); a = m + (a - m) * r.uniform(0.5, 1.6)
    return np.clip(a, 0, 255)

def colour(r, vivid=0.5):
    if r.random() < vivid: return hsv(r.random(), r.uniform(.45, 1), r.uniform(.5, 1))
    if r.random() < 0.5: return hsv(r.random(), r.uniform(.05, .4), r.uniform(.6, 1))
    v = r.randint(0, 255); return (v, v, v)

def smooth_noise(r, cells, amp=1.0):
    g = np.random.default_rng(r.getrandbits(32)).random((cells + 1, cells + 1)).astype(np.float32)
    return np.asarray(Image.fromarray((g * 255).astype(np.uint8)).resize((N, N), Image.BICUBIC), np.float32) / 255 * amp

def painted(r):
    """Grounds as manhwa have them: plain, graded, speed lines, light, smoke, the windows of a game…"""
    yy, xx = np.mgrid[0:N, 0:N].astype(np.float32)
    a, b = np.array(colour(r), np.float32), np.array(colour(r), np.float32)
    kind = r.random()
    if kind < 0.2: im = np.ones((N, N, 3), np.float32) * a
    elif kind < 0.5:
        t = r.uniform(0, 2 * math.pi); g = (xx * math.cos(t) + yy * math.sin(t)); g = (g - g.min()) / (g.max() - g.min())
        im = a + (b - a) * (g[..., None] ** r.uniform(.6, 1.8))
    elif kind < 0.65:
        cx, cy = r.uniform(-.2, 1.2) * N, r.uniform(-.2, 1.2) * N; g = np.clip(np.hypot(xx - cx, yy - cy) / (r.uniform(.4, 1.4) * N), 0, 1)
        im = a + (b - a) * (g[..., None] ** r.uniform(.5, 2))
    else:
        g = smooth_noise(r, r.choice([3, 5, 9])); 
        if r.random() < .5: g = np.clip((g - .5) * r.uniform(1, 4) + .5, 0, 1)
        im = a + (b - a) * g[..., None]
        if r.random() < .5: im = im + (smooth_noise(r, 32) - .5)[..., None] * r.uniform(10, 70)
    im = Image.fromarray(np.clip(im, 0, 255).astype(np.uint8)); d = ImageDraw.Draw(im, 'RGBA')
    u = r.random()
    if u < 0.2:   # rays or speed lines
        c = colour(r, .3); cx, cy = r.uniform(-.3, 1.3) * N, r.uniform(-.3, 1.3) * N
        for _ in range(r.randint(20, 110)):
            t = r.uniform(0, 2 * math.pi); q = r.uniform(.1, .7) * N; w = r.uniform(.002, .02)
            d.polygon([(cx + q * math.cos(t), cy + q * math.sin(t)), (cx + 3 * N * math.cos(t - w), cy + 3 * N * math.sin(t - w)), (cx + 3 * N * math.cos(t + w), cy + 3 * N * math.sin(t + w))], fill=c + (r.randint(50, 255),))
    elif u < 0.3:
        c = colour(r, .3); t = r.uniform(-.3, .3)
        for _ in range(r.randint(10, 60)):
            y = r.uniform(-20, N + 20); x = r.uniform(-N, N); l = r.uniform(30, 2 * N)
            d.line([(x, y), (x + l, y + l * t)], fill=c + (r.randint(50, 255),), width=r.randint(1, 4))
    elif u < 0.42:   # windows
        c = colour(r, .6); x, y = r.randint(-60, 80), r.randint(-60, 80)
        d.rounded_rectangle((x, y, x + r.randint(120, 330), y + r.randint(80, 330)), r.choice([0, 0, 6, 16]), fill=c + (r.randint(90, 255),), outline=colour(r, .5) + (255,), width=r.randint(1, 5))
    elif u < 0.52:
        for _ in range(r.randint(4, 40)):
            x, y, q = r.uniform(0, N), r.uniform(0, N), r.uniform(1, 26); d.ellipse((x - q, y - q, x + q, y + q), fill=colour(r, .4) + (r.randint(20, 220),))
        if r.random() < .5: im = im.filter(ImageFilter.GaussianBlur(r.uniform(.5, 5)))
    elif u < 0.62:
        s = r.randint(10, 40); c = colour(r, .2)
        for i in range(-N, 2 * N, s): d.line([(i, 0), (i + r.choice([0, N]), N)], fill=c + (r.randint(40, 200),), width=r.randint(1, 5))
        for i in range(0, N, s): d.line([(0, i), (N, i)], fill=c + (r.randint(40, 200),), width=r.randint(1, 5))
    return np.asarray(im.convert('RGB'), np.float32)

YY, XX = np.mgrid[0:N, 0:N].astype(np.float32)

# ───────────── the grounds of printed pages: tones of dots, hatching, speed lines, hair, bricks, line art ─────────────
def shade(r, im=None):
    """How dark each place is to be, 0…1."""
    u = r.random()
    if u < .4: return np.full((N, N), r.uniform(.06, .92), np.float32)
    a, b = r.uniform(0, 1), r.uniform(0, 1)
    if u < .65: t = r.uniform(0, 6.3); g = XX * math.cos(t) + YY * math.sin(t); g = (g - g.min()) / (g.max() - g.min()); return a + (b - a) * g
    if u < .75: g = np.clip(np.hypot(XX - r.uniform(-.2, 1.2) * N, YY - r.uniform(-.2, 1.2) * N) / (r.uniform(.4, 1.3) * N), 0, 1); return a + (b - a) * g
    if u < .88 or im is None: return np.clip((smooth_noise(r, r.choice([3, 5, 9])) - .5) * r.uniform(1, 3) + r.uniform(.3, .7), 0, 1)
    g = 1 - im.mean(2) / 255; return np.clip(np.round(g * 4) / 4 if r.random() < .6 else g, 0, 1)

def inked(r, c):
    """Where the ink of a tone goes (0…1) for how dark it is to be."""
    p = math.exp(r.uniform(math.log(2.6), math.log(15))); t = math.pi / 4 + r.uniform(-.06, .06) if r.random() < .55 else r.uniform(0, math.pi)
    x, y = XX + r.uniform(0, 50), YY + r.uniform(0, 50); u, v = (x * math.cos(t) + y * math.sin(t)) / p, (y * math.cos(t) - x * math.sin(t)) / p; k = r.random(); w = 2 * math.pi
    if k < .5: f = (np.cos(w * u) + np.cos(w * v)) / 4 + .5                       # dots
    else:
        if r.random() < .5: f0 = r.uniform(.3, 2.5); u = u + (smooth_noise(r, r.choice([2, 3, 5])) - .5) * r.uniform(2, 34) / p * f0      # lines that bend: hair, wood, water
        f = np.cos(w * u) / 2 + .5
        if k > .85: f = np.maximum(f, np.cos(w * v) / 2 + .5)                       # crossed
        if k > .7 and r.random() < .4: f = f + (smooth_noise(r, 40) - .5) * r.uniform(.2, .8)   # drawn by hand
    return np.clip((f - 1 + c) * p / r.uniform(1.1, 2.2) + .5, 0, 1)

def inks(r, base=None):
    """The colours of a tone: its ink and its paper."""
    u = r.random()
    if u < .62: v = r.randint(0, 45); q = r.randint(222, 255); a, b = (v,) * 3, (q,) * 3
    elif u < .75: v = r.randint(0, 120); q = r.randint(130, 235); a, b = (v,) * 3, (q,) * 3
    else:
        b = colour(r, .7); m = r.uniform(.25, .85); a = tuple(int(x * m) for x in b) if r.random() < .5 else tuple(int(255 - (255 - x) * m) for x in b)
    if r.random() < .25: a, b = b, a
    return np.array(a, np.float32), np.array(b, np.float32)

def rushing(r, im):
    """Lines rushing to a point or side by side, black on white or the other way."""
    k = 2; p = Image.new('L', (N * k, N * k)); d = ImageDraw.Draw(p); n = r.randint(25, 170)
    if r.random() < .7:
        cx, cy = r.uniform(-.2, 1.2) * N, r.uniform(-.2, 1.2) * N; q = r.uniform(.12, .6) * N; e = r.uniform(.5, 1.2); wmax = r.uniform(.004, .03)
        for _ in range(n):
            t = r.uniform(0, 6.283); s = q * r.uniform(.8, 1.7); w = wmax * r.uniform(.2, 1); far = 3 * N
            d.polygon([((cx + s * math.cos(t)) * k, (cy + s * e * math.sin(t)) * k), ((cx + far * math.cos(t - w)) * k, (cy + far * e * math.sin(t - w)) * k), ((cx + far * math.cos(t + w)) * k, (cy + far * e * math.sin(t + w)) * k)], fill=255)
    else:
        t = r.choice([0, 0, math.pi / 2, r.uniform(0, 3.1)]); c, s = math.cos(t), math.sin(t)
        for _ in range(n):
            y = r.uniform(-1, 1) * N; x = r.uniform(-1.2, .6) * N; l = r.uniform(.2, 1.8) * N; w = r.uniform(.4, 4)
            q = [(x, y - w / 2), (x + l, y), (x, y + w / 2)] if r.random() < .6 else [(x, y - w / 2), (x + l, y - w / 2), (x + l, y + w / 2), (x, y + w / 2)]
            d.polygon([((N / 2 + a * c - b * s) * k, (N / 2 + a * s + b * c) * k) for a, b in q], fill=255)
    a = np.asarray(p.resize((N, N), Image.BOX), np.float32)[..., None] / 255; ink = np.array((r.randint(0, 40),) * 3 if r.random() < .65 else (255,) * 3 if r.random() < .6 else colour(r), np.float32)
    return im * (1 - a) + ink * a

def walls(r):
    """Bricks, tiles, planks, windows: straight lines side by side."""
    w, h = r.uniform(14, 90), r.uniform(8, 44); off = r.choice([0, .5, .5]); q = r.uniform(.8, 5); row = np.floor((YY + r.uniform(0, 50)) / h); x = (XX + r.uniform(0, 50)) / w + row * off; y = (YY + 0.) / h; y = y - np.floor(y); x = x - np.floor(x)
    line = np.maximum(np.clip((q / 2 - np.minimum(x, 1 - x) * w) + .5, 0, 1), np.clip((q / 2 - np.minimum(y, 1 - y) * h) + .5, 0, 1))[..., None]; a, b = inks(r)
    tint = np.random.default_rng(r.getrandbits(32)).random((64, 64)).astype(np.float32)[(row.astype(int)) % 64, (np.floor((XX) / w + row * off).astype(int)) % 64][..., None]
    return (b + (tint - .5) * r.choice([0, 0, 40, 70])) * (1 - line) + a * line

def line_art(r):
    """A drawing in ink: its lines, and flat blacks."""
    g = Image.fromarray(drawing(r).astype(np.uint8)).convert('L'); s = r.uniform(.6, 1.6); a = np.asarray(g.filter(ImageFilter.GaussianBlur(s)), np.float32) / 255; b = np.asarray(g.filter(ImageFilter.GaussianBlur(s * 1.7)), np.float32) / 255
    e = a - b * r.uniform(.96, .995); f = np.where(e > 0, 1, 1 + np.tanh(e * r.uniform(30, 140))); black = a < r.uniform(0, .3); f = np.where(black, r.choice([0, 0, 1]), f)
    return np.repeat((np.clip(f, 0, 1) * 250 + 4)[..., None], 3, 2).astype(np.float32)

def part(r):
    """The part of the picture a tone covers."""
    u = r.random()
    if u < .4: return np.ones((N, N, 1), np.float32)
    if u < .65: t = r.uniform(0, 6.3); return ((XX - N / 2) * math.cos(t) + (YY - N / 2) * math.sin(t) > r.uniform(-.3, .3) * N).astype(np.float32)[..., None]
    if u < .8:
        p = Image.new('L', (N, N)); ImageDraw.Draw(p).polygon([(r.uniform(-60, N + 60), r.uniform(-60, N + 60)) for _ in range(r.randint(3, 7))], fill=255); return (np.asarray(p, np.float32) / 255)[..., None]
    return (smooth_noise(r, r.choice([2, 3, 4])) > r.uniform(.35, .6)).astype(np.float32)[..., None]

def printed(r):
    """A ground as printed pages have them."""
    u = r.random(); im = line_art(r) if u < .3 else drawing(r) if u < .5 else np.ones((N, N, 3), np.float32) * (r.choice([255., 250., 235., 20., 128.]) if r.random() < .7 else np.array(colour(r), np.float32))
    if .3 <= u < .5 and r.random() < .7: im = np.repeat(im.mean(2, keepdims=True), 3, 2)
    v = r.random()
    if v < .1: im = walls(r)
    if v < .72:
        for _ in range(r.choice([1, 1, 1, 2, 3])):
            c = shade(r, im); f = inked(r, c)[..., None]; m = part(r); a, b = inks(r)
            if r.random() < .25: im = im * (1 - f * m) + a * f * m     # the ink alone, over what is drawn
            else: im = im * (1 - m) + (a * f + b * (1 - f)) * m
    if v > .6: im = rushing(r, im)
    if r.random() < .25:   # the frame of a panel
        p = Image.fromarray(np.clip(im, 0, 255).astype(np.uint8)); d = ImageDraw.Draw(p); x, y = r.randint(-200, 200), r.randint(-200, 200); d.rectangle((x, y, x + r.randint(150, 420), y + r.randint(150, 420)), outline=(12, 12, 14), width=r.randint(2, 6)); im = np.asarray(p, np.float32)
    return np.clip(im, 0, 255)

def ground(r):
    """What a text is drawn over: a drawing or a painted ground, one time in two that of a manga."""
    if r.random() < .5: return printed(r)
    return drawing(r) if r.random() < .72 else painted(r)

def strokes(r, im):
    """Things drawn that are no letters: hair, sparks, cuts, stars, notes, leaves…"""
    p = Image.fromarray(np.clip(im, 0, 255).astype(np.uint8)); d = ImageDraw.Draw(p, 'RGBA')
    for _ in range(r.randint(1, 5)):
        c, k = colour(r, .4), r.random(); x, y = r.uniform(0, N), r.uniform(0, N)
        if k < .45:   # a curve, with an outline at times
            q = [(x, y)]; t = r.uniform(0, 6.3); w = r.randint(1, 7)
            for _ in range(r.randint(3, 16)): t += r.uniform(-.7, .7); l = r.uniform(4, 26); q.append((q[-1][0] + l * math.cos(t), q[-1][1] + l * math.sin(t)))
            if r.random() < .35: d.line(q, fill=colour(r, .2) + (255,), width=w + r.randint(2, 6), joint='curve')
            d.line(q, fill=c + (r.randint(120, 255),), width=w, joint='curve')
        elif k < .7:   # a star, a spark
            n, q = r.choice([4, 4, 5, 8]), r.uniform(4, 34); t = r.uniform(0, 3); pts = []
            for i in range(n * 2): u = q if i % 2 == 0 else q * r.uniform(.12, .5); pts.append((x + u * math.cos(t + i * math.pi / n), y + u * math.sin(t + i * math.pi / n)))
            d.polygon(pts, fill=c + (255,), outline=colour(r, .2) + (255,))
        elif k < .85: q = r.uniform(3, 30); d.ellipse((x - q, y - q * r.uniform(.4, 1), x + q, y + q), fill=c + (r.randint(90, 255),) if r.random() < .6 else None, outline=colour(r, .2) + (255,), width=r.randint(1, 4))
        else:
            for i in range(r.randint(3, 9)): l = r.uniform(15, 70); d.line([(x + i * 7, y), (x + i * 7 + r.uniform(-6, 6), y + l)], fill=c + (220,), width=r.randint(1, 3))
    return np.asarray(p.convert('RGB'), np.float32)

def bubble(r, im):
    """A bubble or a box; what it is filled with, and its middle."""
    k = 2; p = Image.new('L', (N * k, N * k)); d = ImageDraw.Draw(p); e = Image.new('L', (N * k, N * k)); de = ImageDraw.Draw(e)
    w, h = r.uniform(90, 330), r.uniform(50, 230); cx, cy = r.uniform(20, N - 20), r.uniform(20, N - 20); lw = r.choice([0, 2, 3, 4, 6, 8])
    box = [(cx - w / 2) * k, (cy - h / 2) * k, (cx + w / 2) * k, (cy + h / 2) * k]; u = r.random()
    if u < .5: d.ellipse(box, fill=255); de.ellipse(box, outline=255, width=lw)
    elif u < .8: q = r.choice([0, 10, 30, 60]); d.rounded_rectangle(box, q, fill=255); de.rounded_rectangle(box, q, outline=255, width=lw)
    else:
        n = r.randint(12, 30); pts = []
        for i in range(2 * n): t = math.pi * i / n; m = 1 if i % 2 else 1 + r.uniform(.08, .45); pts.append(((cx + w / 2 * m * math.cos(t)) * k, (cy + h / 2 * m * math.sin(t)) * k))
        d.polygon(pts, fill=255); de.line(pts + pts[:1], fill=255, width=max(1, lw), joint='curve')
    a = np.asarray(p.resize((N, N), Image.BOX), np.float32) / 255; o = np.asarray(e.resize((N, N), Image.BOX), np.float32) / 255 * (lw > 0)
    v = r.random()
    if v < .55: c = np.array((255, 255, 255), np.float32)
    elif v < .7: c = np.array((8, 8, 10), np.float32)
    else: c = np.array(colour(r, .6), np.float32)
    fill = np.ones_like(im) * c
    if v > .55 and r.random() < .5: yy = np.mgrid[0:N, 0:N][0][..., None] / N; fill = fill + (np.array(colour(r, .5), np.float32) - fill) * yy * r.uniform(.3, 1)
    al = 1 if r.random() < .75 else r.uniform(.55, .95)
    im = im * (1 - a[..., None] * al) + fill * a[..., None] * al
    rim = np.array((12, 12, 14) if lum(c) > 60 else (235, 235, 235), np.float32) if r.random() < .8 else np.array(colour(r), np.float32)
    im = im * (1 - o[..., None]) + rim * o[..., None]
    return im, (cx, cy, w, h), c, np.maximum(a * al, o)

# ───────────── the letters ─────────────
def words(r, script, n):
    if script == 'la':
        q = [r.choice(WORDS) for _ in range(n)]
        if r.random() < .08: q = [''.join(r.choice('abcdefghijklmnopqrstuvwxyzéèàç') for _ in range(r.randint(2, 8))) for _ in range(n)]
        t = ' '.join(q); u = r.random()
        t = t.upper() if u < .62 else t.capitalize() if u < .9 else t.lower()
        if r.random() < .5: t += r.choice(['!', '!!', '?', '...', '…', '?!', '.', ',', ' -', '~'])
        if r.random() < .07: t = r.choice(['[%s]', '(%s)', '“%s”', '<%s>']) % t
        if r.random() < .06: t += ' ' + str(r.randint(1, 9999))
        return t
    pool = {'ko': KO, 'ja': JA, 'zh': ZH}[script]; out = []
    for _ in range(n): out.append(''.join(r.choice(pool) for _ in range(r.randint(1, 4))))
    t = (' ' if script == 'ko' else '').join(out)
    return t + (r.choice(['!', '!!', '?', '...', '~']) if r.random() < .5 else '')

def face(r, script):
    for _ in range(40):
        p = r.choice(OURS if r.random() < .72 else WIN) if script == 'la' else (r.choice(OURS) if r.random() < .8 else 'C:/Windows/Fonts/' + r.choice(CJK[script]))
        s = {'la': 'Ra', 'ko': '가쾅', 'ja': 'あ何', 'zh': '你魔'}[script]
        try:
            if all(covers(p, c) for c in s): return p
        except Exception: continue
    return 'C:/Windows/Fonts/comicbd.ttf' if script == 'la' else 'C:/Windows/Fonts/' + CJK[script][0]

def contrast_with(r, other, vivid=.4, least=70):
    for _ in range(30):
        u = r.random(); c = (255, 255, 255) if u < .3 else (10, 10, 12) if u < .6 else colour(r, .8) if r.random() < vivid else tuple(int(v * r.uniform(.1, .35)) for v in colour(r, 1))
        if abs(lum(c) - lum(other)) > least: return c
    return (255, 255, 255) if lum(other) < 128 else (0, 0, 0)

K = 1.5   # the letters are drawn this much bigger, then warped in place
def lettering(r, im, F, A, ground=None, spot=None):
    """One text drawn over `im`; F and A are updated."""
    H = int(N * 1.5 * K); script = r.choices(['la', 'ko', 'ja', 'zh'], [76, 11, 8, 5])[0]
    shout = r.random() < (.42 if spot is None else .12)
    size = math.exp(r.uniform(math.log(30), math.log(115))) if shout else math.exp(r.uniform(math.log(11), math.log(38)))
    path = face(r, script); f = font_at(path, max(9, int(size * K)))
    nl = 1 if shout and r.random() < .75 else r.choices([1, 2, 3, 4, 5], [28, 30, 22, 13, 7])[0]
    lines = [words(r, script, r.randint(1, 2) if shout else r.randint(1, 4)) for _ in range(nl)]
    # fill, outlines, shadow, glow
    if ground is None:
        x0, y0 = r.randint(0, N - 60), r.randint(0, N - 60); ground = tuple(im[y0:y0 + 60, x0:x0 + 60].reshape(-1, 3).mean(0))
    rims = r.choices([0, 1, 2, 3], [70, 24, 5, 1] if spot else [22, 50, 23, 5])[0]
    u = r.random()
    if rims == 0: col = contrast_with(r, ground, .35, 75)
    else: col = (255, 255, 255) if u < .4 else (8, 8, 10) if u < .62 else colour(r, .85)
    layers = []; em = size * K; last = col; rad = 0
    for _ in range(rims):
        w = em * r.choice([r.uniform(.03, .07), r.uniform(.06, .12), r.uniform(.1, .2)]); rad += max(1, w); last = contrast_with(r, last, .35, 60); layers.append((rad, last))
    if rims == 0 and r.random() < .12: layers.append((max(1, em * .02), contrast_with(r, col, .2)))
    drop = None
    if r.random() < (.05 if spot else .24):
        t = r.uniform(.2, 1.4); q = em * r.uniform(.05, .17); drop = (q * math.cos(t) * r.choice([1, 1, 1, -1]), q * math.sin(t), 0 if r.random() < .55 else em * r.uniform(.02, .12), tuple(int(v * r.uniform(0, .3)) for v in colour(r)) if r.random() < .8 else colour(r), r.uniform(.45, 1))
    glow = None
    if r.random() < (.04 if spot else .2): glow = (em * r.uniform(.07, .28), (0, 0, 0) if r.random() < .4 else (255, 255, 255) if r.random() < .3 else colour(r, 1), r.uniform(1.2, 4))
    if rims == 0 and not glow and not spot and abs(lum(col) - lum(ground)) < 90 and r.random() < .5: glow = (em * r.uniform(.08, .2), contrast_with(r, col, 0), 3)
    # each letter on its own at times
    M = Image.new('L', (H, H)); outs = [Image.new('L', (H, H)) for _ in layers]; d = ImageDraw.Draw(M); do = [ImageDraw.Draw(o) for o in outs]
    lh = r.uniform(1.0, 1.45); jig = (shout and r.random() < .4) or r.random() < .05; space = r.uniform(-.06, .16) * em if r.random() < .35 else 0
    align = r.choice(['c', 'c', 'c', 'l', 'r']); widths = []
    for l in lines: widths.append(sum(f.getlength(c) + space for c in l) if jig or space else f.getlength(l))
    ty = H / 2 - len(lines) * em * lh / 2
    grow = r.uniform(-.5, .8) if jig and r.random() < .4 else 0
    for l, w in zip(lines, widths):
        x = H / 2 - w / 2 if align == 'c' else H / 2 - max(widths) / 2 if align == 'l' else H / 2 + max(widths) / 2 - w
        if jig:
            for i, c in enumerate(l):
                if c != ' ':
                    z = max(.5, 1 + r.uniform(-.14, .2) + grow * (i / max(1, len(l) - 1) - .5)); fc = font_at(path, max(9, int(em * z))); pad = int(em * .9 + rad); cw = int(fc.getlength(c)) + 2 * pad; ch = int(em * z * 1.5) + 2 * pad
                    rot = r.uniform(-16, 16); at = (int(x - pad), int(ty - pad - (z - 1) * em * .6 + r.uniform(-.1, .1) * em))
                    for j, tgt in [(-1, M)] + list(enumerate(outs)):
                        g = Image.new('L', (cw, ch)); sw = 0 if j < 0 else int(round(layers[j][0])); ImageDraw.Draw(g).text((pad, pad), c, font=fc, fill=255, stroke_width=sw); g = g.rotate(rot, Image.BICUBIC); 
                        box = (at[0], at[1], at[0] + cw, at[1] + ch); old = tgt.crop(box); tgt.paste(Image.fromarray(np.maximum(np.asarray(old), np.asarray(g))), box[:2])
                x += f.getlength(c) + space
        elif space:
            for c in l:
                d.text((x, ty), c, font=f, fill=255)
                for (q, _), o in zip(layers, do): o.text((x, ty), c, font=f, fill=255, stroke_width=int(round(q)))
                x += f.getlength(c) + space
        else:
            d.text((x, ty), l, font=f, fill=255)
            for (q, _), o in zip(layers, do): o.text((x, ty), l, font=f, fill=255, stroke_width=int(round(q)))
        ty += em * lh
    if M.getbbox() is None: return im, F, A
    if r.random() < .1:   # a dry brush, a rough edge
        n = Image.fromarray((np.random.default_rng(r.getrandbits(32)).random((H // 3, H // 3)) * 255).astype(np.uint8)).resize((H, H), Image.BILINEAR); n = np.asarray(n, np.float32) / 255 - .5; amp = r.uniform(.5, 1.7)
        for i, o in enumerate([M] + outs):
            v = np.asarray(o.filter(ImageFilter.GaussianBlur(em * .035)), np.float32) / 255; v = np.where(v > .04, np.clip((v + n * amp * .55 - .5) * 6 + .5, 0, 1), 0); v = Image.fromarray((v * 255).astype(np.uint8))
            if i == 0: M = v
            else: outs[i - 1] = v
    # where each point of the picture comes from
    ang = math.radians(r.uniform(-38, 38) if shout and r.random() < .75 else r.uniform(-9, 9) if r.random() < .2 else 0); shear = r.uniform(-.4, .12) if r.random() < .28 else 0
    b = M.getbbox(); tw, th = (b[2] - b[0]) / K, (b[3] - b[1]) / K
    if spot: cx, cy = spot[0] + r.uniform(-.1, .1) * spot[2], spot[1] + r.uniform(-.1, .1) * spot[3]
    else: cx, cy = r.uniform(.08, .92) * N if tw > N * .6 else r.uniform(tw * .4, N - tw * .4), r.uniform(.1, .9) * N
    yy, xx = np.mgrid[0:N, 0:N].astype(np.float32); X, Y = xx - cx, yy - cy
    u = X * math.cos(ang) + Y * math.sin(ang); v = -X * math.sin(ang) + Y * math.cos(ang); u = u - shear * v
    if r.random() < (.3 if shout else .03):
        k = r.random(); s = max(40, tw / 2)
        if k < .4: v = v - r.uniform(-.35, .35) * s * ((u / s) ** 2 - .4)          # an arc
        elif k < .7: v = v - r.uniform(.03, .12) * s * np.sin(u / s * r.uniform(1.5, 5) + r.uniform(0, 6))
        else: p = 1 + np.clip(u / s, -1.6, 1.6) * r.uniform(-.35, .35); v = v / p     # away from us
    sx = u * K + (b[0] + b[2]) / 2; sy = v * K + (b[1] + b[3]) / 2
    x0 = np.floor(sx).astype(np.int32); y0 = np.floor(sy).astype(np.int32); fx, fy = sx - x0, sy - y0
    ok = (x0 >= 0) & (y0 >= 0) & (x0 < H - 1) & (y0 < H - 1); x0 = np.where(ok, x0, 0); y0 = np.where(ok, y0, 0)
    def warp(m, dx=0., dy=0.):
        a = np.asarray(m, np.float32) / 255
        if dx or dy: a = np.roll(a, (int(round(dy)), int(round(dx))), (0, 1))
        q = a[y0, x0] * (1 - fx) * (1 - fy) + a[y0, x0 + 1] * fx * (1 - fy) + a[y0 + 1, x0] * (1 - fx) * fy + a[y0 + 1, x0 + 1] * fx * fy
        return q * ok
    widest = outs[-1] if outs else M; op = r.uniform(.5, .92) if r.random() < .08 else 1
    before = im.copy(); total = np.zeros((N, N), np.float32); fill = warp(M)
    def lay(al, c):
        nonlocal im, total
        al = np.clip(al, 0, 1) * op; im = im * (1 - al[..., None]) + (c if isinstance(c, np.ndarray) else np.array(c, np.float32)) * al[..., None]; total = 1 - (1 - total) * (1 - al)
    if glow:
        q = np.asarray(widest.filter(ImageFilter.GaussianBlur(glow[0])), np.float32); lay(warp(Image.fromarray(np.clip(q * glow[2], 0, 255).astype(np.uint8))), glow[1])
    if drop:
        s = widest if drop[2] == 0 else widest.filter(ImageFilter.GaussianBlur(drop[2])); lay(warp(s, drop[0], drop[1]) * drop[4], drop[3])
    for (q, c), o in reversed(list(zip(layers, outs))): lay(warp(o), c)
    paint = np.array(col, np.float32)
    if r.random() < .16:
        c2 = np.array(colour(r, .9) if r.random() < .8 else (255, 255, 255), np.float32); g = np.clip(v / max(8, th) + .5, 0, 1) if r.random() < .8 else np.clip(u / max(8, tw) + .5, 0, 1); paint = paint + (c2 - paint) * g[..., None]
    if r.random() < .05: paint = paint + (smooth_noise(r, r.choice([12, 40])) - .5)[..., None] * 130
    lay(fill, paint)
    F = np.maximum(F * (1 - total), fill); changed = np.abs(im - before).max(2)
    A = np.maximum(A, np.maximum(total > .3, np.clip((changed - 5) / 9, 0, 1)))
    return im, F, A

def sample(seed):
    """r g b, letters, everything drawn with them, and the same picture without them (r g b)."""
    r = random.Random(seed)
    im = ground(r)
    if r.random() < .12:   # the gutter between two panels
        c = r.choice([255., 255., 0., 25.]); w = r.randint(6, 46); q = r.randint(0, N)
        if r.random() < .5: im[max(0, q - w // 2):q + w // 2] = c
        else: im[:, max(0, q - w // 2):q + w // 2] = c
    if r.random() < .35: im = strokes(r, im)
    F = np.zeros((N, N), np.float32); A = np.zeros((N, N), np.float32); clean = im.copy(); none = r.random() < .13
    if r.random() < .3:
        for _ in range(r.randint(1, 2)):
            st = r.getstate(); clean = bubble(r, clean)[0]; r.setstate(st)
            im, spot, c, over = bubble(r, im); F = F * (1 - over); A = A * (1 - over)
            if r.random() < .8 and not none: im, F, A = lettering(r, im, F, A, c, spot)
    n = 0 if none else r.choices([0, 1, 2, 3], [8, 55, 28, 9])[0]
    for _ in range(n): im, F, A = lettering(r, im, F, A)
    k = r.uniform(.55, .95) if r.random() < .22 else 0; soft = r.uniform(.4, 1) if r.random() < .06 else 0; jpeg = (r.randint(52, 95), r.choice([0, 2, 2])) if r.random() < .85 else None
    def shown(x):   # made smaller or bigger by a site, compressed
        p = Image.fromarray(np.clip(x, 0, 255).astype(np.uint8))
        if k: p = p.resize((int(N * k), int(N * k)), Image.BICUBIC).resize((N, N), Image.BICUBIC)
        if soft: p = p.filter(ImageFilter.GaussianBlur(soft))
        if jpeg: b = io.BytesIO(); p.save(b, 'JPEG', quality=jpeg[0], subsampling=jpeg[1]); p = Image.open(b)
        return np.asarray(p.convert('RGB'), np.uint8).transpose(2, 0, 1)
    return np.concatenate([shown(im), (F[None] * 255).astype(np.uint8), (A[None] * 255).astype(np.uint8), shown(clean)])

def _flow(p, jobs, w):
    """As imap_unordered, but the next job is only asked for when a worker is free."""
    run = []
    for j in jobs:
        run.append(p.apply_async(shard, (j,)))
        while len(run) >= w:
            done = [r for r in run if r.ready()]
            for r in done: run.remove(r); yield r.get()
            if not done: time.sleep(.2)
    for r in run: yield r.get()

def low():
    try: import ctypes; ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), 0x4000)   # gives way to everything else
    except Exception: pass

def shard(job):
    d, slot, n, seed = job; t = time.time(); low(); bad = 0; err = ''
    a = np.lib.format.open_memmap(f'{d}/s{slot:03d}.tmp.npy', 'w+', np.uint8, (n, 8, N, N))
    for k in range(n):
        for tries in range(5):
            try: a[k] = sample(seed * 1000003 + k * 17 + tries * 7); break
            except Exception as e: bad += 1; err = repr(e)
    a.flush(); del a
    for _ in range(60):   # (it may be being read)
        try: os.replace(f'{d}/s{slot:03d}.tmp.npy', f'{d}/s{slot:03d}.npy'); break
        except PermissionError: time.sleep(.5)
    return slot, time.time() - t, bad, err

if __name__ == '__main__':
    if sys.argv[2] == 'show':
        s = Image.new('RGB', (N * 7, N * 9))
        for i in range(21):
            x = sample(int(sys.argv[4]) * 1000 + i * 31)
            for j, c in enumerate([x[:3].transpose(1, 2, 0), np.stack([x[3], x[4], x[4] // 3], -1), x[5:].transpose(1, 2, 0)]): s.paste(Image.fromarray(c), ((i % 7) * N, (i // 7) * 3 * N + j * N))
        s.save(sys.argv[3], quality=88); print('ok')
    else:
        from multiprocessing import Pool
        d, n, per, w, minutes, seed = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4]), float(sys.argv[5]), int(sys.argv[6]); os.makedirs(d, exist_ok=True); t = time.time(); made = 0
        def jobs():
            i = 0
            while i < n or time.time() - t < minutes * 60: yield (d, i % n, per, seed + i); i += 1
        with Pool(w) as p:
            for i, s, bad, err in p.imap_unordered(shard, jobs()) if minutes <= 0 else (r for r in _flow(p, jobs(), w)):
                made += per
                if made % (per * 10) == 0 or bad: print(f'{made} examples · {time.time() - t:.0f} s · {bad} failed {err[:160]}', flush=True)
