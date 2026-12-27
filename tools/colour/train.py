"""Trains the network that colours pages, on one graphics card.

python train.py <pairs dir[::first story]>[,<another>…] <repvgg_a0.pt> <out.pt> <minutes> [start.pt] [rate]

Pairs: 00001_n.png (the page in black and white), 00001_c.jpg (the same coloured). One in twenty is never trained on.
What is learned is the layer of colour that, multiplied by the grey page, gives the coloured one: black stays black, paper is white.
And what makes two places alike: a garment is told apart from the others, and known again in the next panel, on another page (00001_m.png, 00001_d.jpg), on a cover (00001_v.jpg), by its traits.
And whether two places near each other are of one thing, whatever is drawn on it (LINKS): it is then filled with one colour.
SHARP: a folder where the same greys are larger, for the real pages; the app looks at a page 832 pixels wide.
"""
import copy, glob, math, os, sys, time
from concurrent.futures import ThreadPoolExecutor
import numpy as np, torch, torch.nn.functional as F
from PIL import Image
from net import ColourNet, SHADES, TRAITS, LINKS, widened
from paper import papers
from faithful import kept as faithful
from teacher import Helped

pairs, first, out, minutes = sys.argv[1], sys.argv[2], sys.argv[3], float(sys.argv[4])
start = sys.argv[5] if len(sys.argv) > 5 and sys.argv[5] != '-' else None
rate = float(sys.argv[6]) if len(sys.argv) > 6 else 1.5e-3
dev = os.environ.get('DEV', 'cuda'); torch.backends.cudnn.benchmark = True; B = int(os.environ.get('B', 12)); SIDE = int(os.environ.get('SIDE', 512)); MOST = int(os.environ.get('MOST', 99999)); EVERY = float(os.environ.get('EVERY', 60)); ALIKE = float(os.environ.get('ALIKE', .3)); SEE = float(os.environ.get('SEE', 1)); CROSS = int(os.environ.get('CROSS', 1)); EVEN = float(os.environ.get('EVEN', .4)); EYE = os.environ.get('EYE', 'dinov2-small')
HELP = os.environ.get('HELP', ''); TEACH = os.environ.get('TEACH', ''); HEED = float(os.environ.get('HEED', .6))     # the folder of the big network when it is the one that learns; what it learned when it teaches the small one, how much that one heeds it
TIED = float(os.environ.get('TIED', 1)); KNOWS = int(os.environ.get('KNOWS', 0)); ALL = SHADES + TRAITS     # how much the links count; whether the teacher knows them
W, H = 640, 896; W2, H2 = W * 11 // 8, H * 11 // 8     # the colours' pages; their greys, seen from nearer
SHARP = os.environ.get('SHARP', ''); LOOK = (1152, 832)     # the same greys as sharp as they were scanned; how large the app looks at a page

# ---- the pages, all of them in memory (that of the graphics card when they are few): the greys as they are, the colours at half their size
# A story is a page (n, c), maybe another one with the same people (m, d), maybe a cover that shows them in colour (v).
def files(k):
    """What there is of a story: the grey pages and their colours; a cover is its own."""
    all = [(f'{k}_n.png', f'{k}_c.jpg'), (f'{k}_m.png', f'{k}_d.jpg'), (f'{k}_v.jpg', f'{k}_v.jpg')]; return [(a, b) for a, b in all if a in there and b in there]
there, stories = set(), []; NOT = tuple(os.environ.get('NOT', '-').split(','))     # pages whose names begin so are for looking at only
for one in pairs.split(','):
    d, _, low = one.partition('::'); mine = [f'{d}/{f}' for f in os.listdir(d) if (not low or f[:5] >= low) and not f.startswith(NOT)]; there.update(mine); stories += sorted({f[:-6] for f in mine if f.endswith('_c.jpg')})
number = lambda k: int(k.rsplit('/', 1)[1]); stories = stories[:MOST]; pages = [(s, a, b) for s, k in enumerate(stories) for a, b in files(k)]
# (Pages no one painted: the teacher tells what they could be.)
plain = sorted(f for d in os.environ['PLAIN'].split(',') for f in glob.glob(d + '/*.png') + glob.glob(d + '/*.jpg')) if TEACH and os.environ.get('PLAIN') else []
G = np.empty((len(pages) + len(plain), H, W), np.uint8); C4 = np.empty((len(pages) + len(plain), 4, H // 2, W // 2), np.uint8)
S2 = {}
def sharp(i, f):
    """Its greys as they were scanned."""
    f = f'{SHARP}/{os.path.basename(f)}'
    if SHARP and os.path.exists(f): S2[i] = torch.from_numpy(np.asarray(Image.open(f)).copy())
def read(i):
    """Its greys; at half their size its colours, and where the painter kept the drawing as it was."""
    _, a, b = pages[i]; g = np.asarray(Image.open(a).convert('L').resize((W, H), Image.LANCZOS)); c = Image.open(b).convert('RGB').resize((W, H), Image.LANCZOS); m = faithful(g, np.asarray(c)) if a != b else np.ones((H // 2, W // 2))
    if '/vraies/' in a: sharp(i, a)
    G[i] = g; C4[i, :3] = np.asarray(c.resize((W // 2, H // 2), Image.BOX)).transpose(2, 0, 1); C4[i, 3] = m * 255; return float(m.mean())
with ThreadPoolExecutor(8) as p: same = list(p.map(read, range(len(pages))))
ok = [i for i, x in enumerate(same) if x > .35]; print(len(stories), 'stories,', len(pages), 'pages,', len(same) - len(ok), 'left out,', round(float(np.mean([same[i] for i in ok])), 2), 'of the others kept', flush=True)
aside = lambda i: number(stories[pages[i][0]]) % 20 == 7
held = [i for i in ok if aside(i) and pages[i][1].endswith('_n.png')]; held = held[::max(1, math.ceil(len(held) / 48))]; train = [i for i in ok if not aside(i)]; story = [pages[i][0] for i in train]; others = {}
for n, s in enumerate(story): others.setdefault(s, []).append(n)
if plain:
    def read_plain(i): sharp(len(pages) + i, plain[i]); G[len(pages) + i] = np.asarray(Image.open(plain[i]).convert('L').resize((W, H), Image.LANCZOS))
    with ThreadPoolExecutor(8) as p: list(p.map(read_plain, range(len(plain))))
    C4[len(pages):, :3] = 255; C4[len(pages):, 3] = 0; print(len(plain), 'pages no one painted', flush=True)
    for n in range(len(plain)): others[len(stories) + n] = [len(train)]; train.append(len(pages) + n); story.append(len(stories) + n)
G, C4 = torch.from_numpy(G), torch.from_numpy(C4); seen = lambda i: F.interpolate(S2.get(i, G[i])[None, None].float(), size=LOOK, mode='bilinear', antialias=True, align_corners=False)[0, 0].round().clamp(0, 255).byte().to(dev); hues = lambda i: F.interpolate(C4[i][None].float(), size=(LOOK[0] // 2, LOOK[1] // 2), mode='bilinear', align_corners=False)[0].round().byte().to(dev)
HG, HC = torch.stack([seen(i) for i in held]), torch.stack([hues(i) for i in held]); more = {pages[i][0]: i for i in ok if aside(i) and pages[i][1].endswith(('_m.png', '_v.jpg'))}; MH = [more.get(pages[i][0]) for i in held]
if len(G) < int(os.environ.get("ONCARD", 0)): G, C4 = G.to(dev), C4.to(dev)
# One more in twelve has nothing to colour: its paper stays white.
PG = torch.from_numpy(papers(max(1, len(train) // 12), W, H)).to(dev); PC = F.avg_pool2d(PG[:, None].float(), 2).round().byte(); PC = torch.cat([PC, PC, PC, torch.full_like(PC, 255)], 1); N = len(train) + len(PG)
def pair(i):
    """The i-th page to learn from: its greys, its colours."""
    if i >= len(train): return nearer(PG[i - len(train)]), PC[i - len(train)]
    return nearer(S2.get(train[i], G[train[i]]).to(dev)), C4[train[i]].to(dev)
def nearer(g):
    """Greys as large as those of the sharpest pages."""
    return g if g.shape[0] == H2 else F.interpolate(g[None, None].float(), size=(H2, W2), mode='bicubic', align_corners=False)[0, 0].round().clamp(0, 255).byte()
def toned(g, c):
    """The greys of the page once coloured: what a cover, or a page printed in colour, looks like without them."""
    g, c = g.float() / 255, c.float() / 255; f = F.interpolate(g[None, None], size=c.shape[1:], mode='area')[0]; l = c / f.clamp_min(.1); l = l / l.amax(0, keepdim=True).clamp_min(1); v = (l * torch.tensor([.299, .587, .114], device=l.device)[:, None, None]).sum(0)
    return (g * F.interpolate(v[None, None], size=g.shape, mode='bilinear', align_corners=False)[0, 0] * 255).round().byte()
# (Those of people drawn more than once are looked at more often: that is how they are known again.)
MEET = float(os.environ.get('MEET', .25)); met = [n for n in range(len(train)) if len(others[story[n]]) > 1]
print(N, 'pages to learn from,', len(met), 'of them of people seen elsewhere,', len(HG), 'to check,', sum(m is not None for m in MH), 'of them with another picture of the same people', flush=True)

# ---- colours
M1 = torch.tensor([[.4122214708, .5363325363, .0514459929], [.2119034982, .6806995451, .1073969566], [.0883024619, .2817188376, .6299787005]], device=dev)
M2 = torch.tensor([[.2104542553, .7936177850, -.0040720468], [1.9779984951, -2.4285922050, .4505937099], [.0259040371, .7827717662, -.8086757660]], device=dev)
def lab(x):
    """RGB 0…1, colours last → OKLab: equal steps look equal."""
    x = torch.where(x <= .04045, x / 12.92, ((x.clamp_min(.04045) + .055) / 1.055) ** 2.4)
    return torch.einsum('ij,...j->...i', M2, torch.einsum('ij,...j->...i', M1, x).clamp_min(1e-6) ** (1 / 3))
def layer(g, c):
    """What the grey page is multiplied by to give the coloured one, and how much each place tells."""
    l = c / g.clamp_min(.1); l = l / l.amax(1, keepdim=True).clamp_min(1)
    return l, ((g - .15) / .4).clamp(0, 1)
half = lambda g: F.avg_pool2d(g, 2)
WHITE = lab(torch.ones(1, 3, device=dev))[0]

def shades():
    """The colours to choose from: white, and the most useful ones of the layers."""
    x = []
    for i in range(0, N, max(1, N // 400)):
        g, c = pair(i); l, w = layer(F.avg_pool2d(g[None, None].float() / 255, 4), F.avg_pool2d(c[None, :3].float() / 255, 2)); l = l.permute(0, 2, 3, 1)[(w[:, 0] > .8) & (F.avg_pool2d(c[None, 3].float(), 2) > 250)]
        x.append(l[torch.randperm(len(l), device=dev)[:900]])
    x = lab(torch.cat(x)); far = (x - lab(torch.ones(1, 3, device=dev))).norm(dim=1) > .03; x = x[far]
    g = torch.Generator('cpu').manual_seed(3); c = x[torch.randperm(len(x), generator=g)[:1].to(dev)]
    # (Those far from the others first: a rare colour is not lost among skins.)
    for _ in range(SHADES - 2):
        d = torch.cdist(x, c).amin(1); d = d ** 1.3; c = torch.cat([c, x[torch.multinomial(d.cpu()[:2 ** 24], 1, generator=g).to(dev)]])
    for _ in range(25):
        a = torch.cdist(x, c).argmin(1)
        for k in range(len(c)):
            if (a == k).sum() > 4: c[k] = x[a == k].mean(0)
    return torch.cat([lab(torch.ones(1, 3, device=dev)), c])

if start or TEACH: s = torch.load(TEACH or start, map_location='cpu'); C = s['shades'].to(dev)
else: C = shades()
def soft(x):
    """How much of each shade a colour (OKLab) is: its nearest ones."""
    v, i = torch.cdist(x, C).topk(4, largest=False); return i, torch.softmax(-(v / .035) ** 2, 1)
# Shades that are those of a skin, to see how well skins are told.
SKIN = (C[:, 0] > .72) & (C[:, 1] > .012) & (C[:, 1] < .075) & (C[:, 2] > .02) & (C[:, 2] < .1); print(int(SKIN.sum()), 'shades of skin of', SHADES, flush=True)

# ---- a batch: pieces of pages at one size, some turned over, and the grey page as scans show it
def dots(g):
    """Greys told by dots, as printed pages do."""
    b, _, h, w = g.shape; r = lambda: torch.rand(b, 1, 1, 1, device=dev)
    y, x = torch.meshgrid(torch.arange(h, device=dev).float(), torch.arange(w, device=dev).float(), indexing='ij'); t = r() * 1.57; p = 2.1 + 3 * r()
    u, v = (x * torch.cos(t) + y * torch.sin(t)) / p, (y * torch.cos(t) - x * torch.sin(t)) / p
    m = .5 + .25 * (torch.cos(6.283 * u) + torch.cos(6.283 * v)); k = 3 + 6 * r()
    d = torch.sigmoid((g - (.12 + .76 * m)) * k); flat = ((g > .2) & (g < .93)).float()
    return g * (1 - flat) + flat * (.35 * g + .65 * d)

def worn(g):
    b = g.shape[0]; r = lambda: torch.rand(b, 1, 1, 1, device=dev)
    # (Thicker or thinner lines: another pen, another scan.)
    if torch.rand(1) < .3: k = r() * .8; g = torch.where(r() < .5, g * (1 - k) - F.max_pool2d(-g, 3, 1, 1) * k, g * (1 - k * .6) + F.max_pool2d(g, 3, 1, 1) * k * .6)
    if torch.rand(1) < .45: g = torch.where(r() < .6, dots(g), g)
    if torch.rand(1) < .25: g = F.avg_pool2d(F.pad(g, (1, 1, 1, 1), mode='replicate'), 3, 1)
    if torch.rand(1) < .2: k = 3 + (3 * r()).round(); g = torch.where(r() < .5, (g * k).round() / k, g)     # few greys
    g = g.clamp(0, 1) ** (2 ** (r() * 1.3 - .65)); lo, hi = .13 * r() * (r() < .5), 1 - .1 * r() * (r() < .4); g = lo + g * (hi - lo)
    return (g + torch.randn_like(g) * .035 * r()).clamp(0, 1)

TONED = float(os.environ.get('TONED', .4))
def retoned(g, c):
    """The same drawing with other greys: each colour of it has its own, so that a grey face is still a face, and a grey wall not always wood."""
    b = len(g); r = lambda *k: torch.rand(b, *k, device=dev); h = half(g); most = lambda t, p: F.max_pool2d(t, 2 * p + 1, 1, p)
    flat = -most(-most(h, 3), 3); x = lab((c / h.clamp_min(.1) / (c / h.clamp_min(.1)).amax(1, keepdim=True).clamp_min(1)).permute(0, 2, 3, 1)); u = ((h - .15) / .4).clamp(0, 1) + 1e-3; x = x.permute(0, 3, 1, 2); x = (x * u + (1 - u) * F.avg_pool2d(x * u, 7, 1, 3) / F.avg_pool2d(u, 7, 1, 3)).permute(0, 2, 3, 1); far = 1 - torch.exp(-((x - WHITE).norm(dim=-1) / .05) ** 2)
    way = F.normalize(torch.randn(b, 3, device=dev), dim=1); z = torch.einsum('bhwc,bc->bhw', x, way) / .06 + 6.283 * r(1, 1); low = .3 + .4 * r(1, 1); t = low + (1 - low) * (.5 + .5 * torch.cos(z)); t = 1 - far * (1 - t)
    # (What was black stays black; other greys go from what they were towards the new ones.)
    was = flat[:, 0].clamp_min(.12); keep = ((was - .2) / .15).clamp(0, 1) * (.5 + .5 * r(1, 1)); new = torch.minimum((t / was) ** keep, 1 / was)
    return torch.where(r(1, 1, 1) < TONED, (g * F.interpolate(new[:, None], scale_factor=2, mode='bilinear', align_corners=False)).clamp(0, 1), g)

SCALES = [.5, .58, .66, .76, .86, .96, 1.08, 1.2, 1.3, 1.45, 1.6]
def batch():
    """Greys, colours at half their size, and which story each place comes from (small pages are laid side by side). The second half shows the same stories as the first one: another page, a cover, or the page itself as it looks coloured then turned to greys."""
    k = SCALES[int(torch.randint(len(SCALES), (1,)))]; side = int(round(SIDE / k / 8)) * 8; q = lambda v: v * 11 // 8; gs, cs, ps, told = [], [], [], []
    for b in range(B):
        g = torch.full((q(side), q(side)), 255, dtype=torch.uint8, device=dev); c = torch.full((4, side // 2, side // 2), 255, dtype=torch.uint8, device=dev); p = torch.zeros((side // 2, side // 2), device=dev); n = 0; first = b < B - B // 2; mine = []
        x0 = -8 * int(torch.randint(0, W // 8, (1,))) if side > W * .9 else -8 * int(torch.randint(0, max(1, (W - side) // 8 + 1), (1,)))
        x = x0
        while x < side:
            y = -8 * int(torch.randint(0, H // 8, (1,))) if side > H * .8 else -8 * int(torch.randint(0, max(1, (H - side) // 8 + 1), (1,)))
            while y < side:
                if first: i, grey = met[int(torch.randint(len(met), (1,)))] if met and torch.rand(1) < MEET else int(torch.randint(N, (1,))), torch.rand(1) < .1; tag = n + 1
                else:
                    was = told[b - (B - B // 2)]; tag, i, grey = was[n % len(was)]; o = [q for q in others.get(story[i], []) if q != i] if i < len(train) else []
                    if o and torch.rand(1) < .75: i = o[int(torch.randint(len(o), (1,)))]; grey = torch.rand(1) < .25
                    else: grey = not grey
                n += 1; mine.append((tag, i, grey)); flip = torch.rand(1) < .5
                a, d, e, f = max(0, x), max(0, y), min(side, x + W), min(side, y + H)
                pg, pc = pair(i); pg = toned(pg, pc[:3]) if grey and i < len(train) else pg; pg, pc = (pg.flip(1), pc.flip(2)) if flip else (pg, pc)
                g[q(d):q(f), q(a):q(e)] = pg[q(d - y):q(f - y), q(a - x):q(e - x)]; c[:, d // 2:f // 2, a // 2:e // 2] = pc[:, (d - y) // 2:(f - y) // 2, (a - x) // 2:(e - x) // 2]; p[d // 2:f // 2, a // 2:e // 2] = tag; y += H
            x += W
        gs.append(g); cs.append(c); ps.append(p); told.append(mine)
    g = F.interpolate(torch.stack(gs)[:, None].float() / 255, size=(SIDE, SIDE), mode='bilinear', antialias=k < 11 / 8, align_corners=False).clamp(0, 1)
    c = F.interpolate(torch.stack(cs).float() / 255, size=(SIDE // 2, SIDE // 2), mode='bilinear', antialias=k < 1, align_corners=False).clamp(0, 1)
    # (Its colours stay what they were: a darker grey asks for a lighter layer.)
    if TONED: g = retoned(g, c[:, :3])
    return g, c[:, :3], (c[:, 3] > .98).float(), F.interpolate(torch.stack(ps)[:, None], size=(SIDE // 2, SIDE // 2), mode='nearest')[:, 0]

def told_loss(y, x, w):
    """How unlikely it finds the true shades."""
    j, p = soft(x.flatten(0, 2)); q = torch.log_softmax(y.float(), 1).permute(0, 2, 3, 1).flatten(0, 2); w = w.flatten()
    return (-(q.gather(1, j) * p).sum(1) * w).sum() / w.sum().clamp_min(1)

def even(x):
    """Each colour of a piece counts for more than its size when it has little of it: a hand is worth learning as much as a wall."""
    j = torch.cdist(x.flatten(1, 2), C).argmin(2); share = torch.zeros(len(x), SHADES, device=dev).scatter_add_(1, j, torch.ones_like(j, dtype=torch.float)) / j.shape[1]
    w = (share.gather(1, j) + .01) ** -EVEN; return (w / w.mean(1, keepdim=True)).view(x.shape[:3])

def alike(t, x, w, page, many=224):
    """Places of one colour in a story are given the same traits, those of other colours others: on a page, and from a page to the other picture of the same people."""
    b = len(t); m = F.avg_pool2d(x.permute(0, 3, 1, 2), 5, 1, 2).permute(0, 2, 3, 1); flat = (w > .8) & ((x - m).norm(dim=-1) < .03); far = (x - WHITE).norm(dim=-1)
    d = torch.cdist(x[:, ::4, ::4].flatten(1, 2), C); j = d.argmin(2); one = F.one_hot(j, SHADES).float(); share = one.mean(1)
    # (Each colour of the piece as often as the others, however small what has it.)
    k = torch.cdist(x.flatten(1, 2), C).argmin(2); s = (flat & (far > .05)).flatten(1).float() / (share.gather(1, k) + .004); s = s + 1e-9
    i = torch.multinomial(s, many); g = lambda z: z.gather(1, i[..., None].expand(-1, -1, z.shape[-1]))
    e = F.normalize(g(t.permute(0, 2, 3, 1).flatten(1, 2).float()), dim=-1); v = g(x.flatten(1, 2)); good = s.gather(1, i) > 1e-6; pg = page.flatten(1).gather(1, i)
    if CROSS: h = b // 2; two = lambda z: torch.cat([z[:h], z[b - h:]], 1); e, v, good, pg, many = two(e), two(v), two(good), two(pg), many * 2
    d = v[:, :, None] - v[:, None]; d = torch.sqrt((d[..., 1:] ** 2).sum(-1) + (.4 * d[..., 0]) ** 2 + 1e-9)
    both = good[:, :, None] & good[:, None] & (pg[:, :, None] == pg[:, None]) & ~torch.eye(many, dtype=torch.bool, device=dev)[None]
    same = both & (d < .04); other = both & (d > .1); z = (e @ e.transpose(1, 2)) / .12
    z = z.masked_fill(~(same | other), -1e4); q = z - torch.logsumexp(z, 2, keepdim=True); n = same.sum(2); a = (n > 0) & (other.sum(2) > 0)
    return -((q * same).sum(2) / n.clamp_min(1))[a].mean() if a.any() else t.sum() * 0

def reached(x, v, d, back):
    """For each place the colour of the nearest one that has one, itself or up to five farther along `d` (a line is crossed), and whether there is one."""
    for _ in range(5):
        y, u = torch.roll(x, 1 if back else -1, d), torch.roll(v, 1 if back else -1, d); e = 0 if back else x.shape[d] - 1
        u = u.index_fill(d, torch.tensor([e], device=u.device), False); x = torch.where(v[..., None], x, y); v = v | u
    return x, v

def moved(z, dy, dx):
    """The map as seen from the place `dy`, `dx` away; and where that place is on the page."""
    b, h, w = z.shape[:3]; o = torch.roll(z, (-dy, -dx), (1, 2)); ok = torch.zeros((b, h, w), dtype=torch.bool, device=z.device); ok[:, :h - dy, max(0, -dx):w - max(0, dx)] = True; return o, ok

def far_apart(a, b): d = a - b; return torch.sqrt((d[..., 1:] ** 2).sum(-1) + (.4 * d[..., 0]) ** 2 + 1e-9)

def tied(x, v, page=None):
    """For each link, 1: one colour, 0: two, and where it is told (neither too near nor too far to say, both on one page)."""
    out = []
    for dy, dx in LINKS:
        if dy + abs(dx) == 1: d = 1 if dy else 2; (a, va), (c, vc) = reached(x, v, d, True), reached(x, v, d, False)
        else: a = c = x; va = vc = v
        b, ok = moved(c, dy, dx); vb, _ = moved(vc, dy, dx); f = far_apart(a, b); told = va & vb & ok & ((f < .045) | (f > .1))
        if page is not None: told &= moved(page, dy, dx)[0] == page
        out.append((f < .07, told))
    return torch.stack([o[0] for o in out], 1), torch.stack([o[1] for o in out], 1)

def tied_loss(y, same, told):
    """Lines that part two things are few: they count as much as all the rest."""
    e = F.binary_cross_entropy_with_logits(y.float(), same.float(), reduction='none'); a, b = same & told, ~same & told; s = lambda m: (e * m).sum((0, 2, 3)) / m.sum((0, 2, 3)).clamp_min(1)
    return ((s(a) + s(b)) / 2).mean()

class Eye:
    """A big network that knows what things are (DINOv2 small, Apache 2.0) looks at the coloured page: ours learns to see the same in the grey one."""
    def __init__(s, many):
        from transformers import Dinov2Model
        s.net = Dinov2Model.from_pretrained(EYE).to(dev).eval().requires_grad_(False); s.to = torch.nn.Conv2d(many, s.net.config.hidden_size, 1).to(dev)
        s.mean, s.std = (torch.tensor(v, device=dev)[:, None, None] for v in ((.485, .456, .406), (.229, .224, .225)))
    def __call__(s, mid, page):
        n = SIDE // 16
        with torch.no_grad(), torch.amp.autocast(dev, dtype=torch.bfloat16, enabled=dev == 'cuda'): f = s.net((F.interpolate(page, size=(n * 14, n * 14), mode='bilinear', antialias=True, align_corners=False) - s.mean) / s.std).last_hidden_state[:, 1:]
        f = f.float(); f = f - f.mean((0, 1)); return 1 - F.cosine_similarity(s.to(mid.float()).flatten(2).transpose(1, 2), f, dim=-1).mean()

class Hint:
    """What the teacher makes of the page at a sixteenth of its size: the small one learns to make the same of it."""
    def __init__(s, many): s.to = torch.nn.Conv2d(many, many, 1).to(dev)
    def __call__(s, mid, theirs): t = theirs.float(); t = t - t.mean((0, 2, 3), keepdim=True); return 1 - F.cosine_similarity(s.to(mid.float()), t, 1).mean()

@torch.no_grad()
def checked(n):
    """On the pages kept aside: how unlikely the true colours seem to it; how sure it is of skins; how white the paper stays; how well traits tell a colour from another."""
    torch.cuda.empty_cache(); n.eval(); a = np.zeros(4); m = 0; auc, far_ = [], []; good, many = np.zeros((2, len(LINKS))), np.zeros((2, len(LINKS)))
    for i in range(0, len(HG), AT):
        g = HG[i:i + AT][:, None].float() / 255; c = HC[i:i + AT, :3].float() / 255; ours = (HC[i:i + AT, 3] > 250).float()
        with torch.amp.autocast(dev, dtype=torch.bfloat16, enabled=dev == 'cuda'): y = n(g)
        l, w = layer(half(g), c); x = lab(l.permute(0, 2, 3, 1)); w = w[:, 0] * ours; a[0] += told_loss(y[:, :SHADES], x, w).item() * len(g); m += len(g)
        p = torch.softmax(y[:, :SHADES].float(), 1); near = torch.cdist(x.flatten(0, 2), C).argmin(1).view(w.shape); q = SKIN[near] & (w > .9); a[1] += (p[:, SKIN].sum(1)[q].mean().item() if q.any() else 1) * len(g)
        white = (l.amin(1) > .97) & (w > .9); a[2] += (p[:, 0][white] > .5).float().mean().item() * len(g)
        t = F.normalize(y[:, SHADES:ALL].float(), dim=1); same, told = tied(x, w > .5); yes = y[:, ALL:] > 0
        for k, q in enumerate((same & told, ~same & told)): good[k] += ((yes == (k == 0)) & q).sum((0, 2, 3)).cpu().numpy(); many[k] += q.sum((0, 2, 3)).cpu().numpy()
        # (The other picture of the same people, or the page itself coloured then turned to greys.)
        O = [(seen(MH[i + b]), hues(MH[i + b])) if MH[i + b] is not None else (toned(HG[i + b], HC[i + b, :3]), HC[i + b]) for b in range(len(g))]; g2 = torch.stack([o[0] for o in O])[:, None].float() / 255; c2 = torch.stack([o[1] for o in O]).float() / 255
        with torch.amp.autocast(dev, dtype=torch.bfloat16, enabled=dev == 'cuda'): y2 = n(g2)
        l2, w2 = layer(half(g2), c2[:, :3]); x2 = lab(l2.permute(0, 2, 3, 1)); w2 = w2[:, 0] * (c2[:, 3] > .98); t2 = F.normalize(y2[:, SHADES:ALL].float(), dim=1)
        for b in range(len(g)):
            s = torch.nonzero((w[b] > .9) & ((x[b] - WHITE).norm(dim=-1) > .06)); s = s[torch.randperm(len(s), device=dev)[:700]]
            if len(s) < 200: continue
            s2 = torch.nonzero((w2[b] > .9) & ((x2[b] - WHITE).norm(dim=-1) > .06)); s2 = s2[torch.randperm(len(s2), device=dev)[:700]]
            if len(s2) > 200:
                d = torch.cdist(x[b][s[:, 0], s[:, 1]], x2[b][s2[:, 0], s2[:, 1]]); z = t[b][:, s[:, 0], s[:, 1]].T @ t2[b][:, s2[:, 0], s2[:, 1]]; u, o = z[d < .035], z[d > .12]
                if len(u) > 50 and len(o) > 50: u, o = u[torch.randperm(len(u), device=dev)[:1500]], o[torch.randperm(len(o), device=dev)[:1500]]; far_.append((u[:, None] > o[None]).float().mean().item())
            v, e = x[b][s[:, 0], s[:, 1]], t[b][:, s[:, 0], s[:, 1]].T; d = torch.cdist(v, v); z = e @ e.T; far = torch.cdist(s.float(), s.float()) > 70     # (not the same piece of cloth)
            u, o = z[(d < .035) & far], z[(d > .12) & far]
            if len(u) > 50 and len(o) > 50: u, o = u[torch.randperm(len(u), device=dev)[:1500]], o[torch.randperm(len(o), device=dev)[:1500]]; auc.append((u[:, None] > o[None]).float().mean().item())
    if dev == 'cuda': torch.cuda.empty_cache()
    return a[0] / m, a[1] / m, a[2] / m, float(np.mean(auc)) if auc else 0, float(np.mean(far_)) if far_ else 0, good / many

AT = int(os.environ.get('AT', 1 if HELP else 2))     # pages checked at once
if dev == 'cuda': torch.cuda.set_per_process_memory_fraction(float(os.environ.get('PART', .84)))     # (past the card's own memory, all of it goes ten times slower)

def main():
    make = (lambda: Helped(HELP)) if HELP else ColourNet
    net = make(); net.drop = .1
    if start: net.load_state_dict(widened(torch.load(start, map_location='cpu')['net']))
    else: net.start_from(first)
    net = net.to(dev).to(memory_format=torch.channels_last); mean = make().to(dev).eval(); mean.load_state_dict(net.state_dict())
    small = net.net if HELP else net; teacher = None
    if TEACH: teacher = Helped(os.environ.get('HELPED', 'dinov2-base')).to(dev).eval().requires_grad_(False); teacher.load_state_dict(widened(s['net']))
    eye = Hint(128) if TEACH and SEE else Eye(128) if SEE else None
    old = {id(p) for m in (small.stem, small.s0, small.s1, small.s2) for p in m.parameters()}; big = {id(p) for p in net.eye.parameters()} if HELP else set(); learn = [p for p in net.parameters() if p.requires_grad]
    opt = torch.optim.AdamW([{'params': [p for p in learn if id(p) in old], 'k': .3}, {'params': [p for p in learn if id(p) not in old and id(p) not in big], 'k': 1.}] + ([{'params': [p for p in learn if id(p) in big], 'k': .03}] if big else []) + ([{'params': list(eye.to.parameters()), 'k': 1.}] if eye else []), lr=rate, weight_decay=2e-2)
    begun = time.time(); end = minutes * 60; step = 0; shown = begun - EVERY * .5; best = 99; total = [0, 0, 0, 0]
    while time.time() - begun < end:
        net.train(); k = min(1, (time.time() - begun) / end)
        for o in opt.param_groups: o['lr'] = o['k'] * (rate * min(1, (step + 1) / 200) * (.5 + .5 * math.cos(math.pi * k)) + 1e-6)
        with torch.no_grad(): g, c, ours, page = batch(); l, w = layer(half(g), c); x = lab(l.permute(0, 2, 3, 1)); w = w[:, 0] * ours; z = worn(g).to(memory_format=torch.channels_last)
        with torch.amp.autocast(dev, dtype=torch.bfloat16, enabled=dev == 'cuda'): y = net(z)
        a = told_loss(y[:, :SHADES], x, w * even(x) if EVEN else w)
        if teacher:
            with torch.no_grad(), torch.amp.autocast(dev, dtype=torch.bfloat16, enabled=dev == 'cuda'): m = teacher(g)
            # (What could be there, whatever its painter chose; and the traits of each thing.)
            v = ((half(g)[:, 0] - .15) / .4).clamp(0, 1); a = (1 - HEED) * a + HEED * (F.kl_div(torch.log_softmax(y[:, :SHADES].float(), 1), torch.log_softmax(m[:, :SHADES].float(), 1), reduction='none', log_target=True).sum(1) * v).sum() / v.sum() + ((1 - F.cosine_similarity(y[:, SHADES:ALL].float(), m[:, SHADES:ALL].float(), 1)) * v).sum() / v.sum()
        same, link = tied(x, w > .5, page); e = tied_loss(y[:, ALL:], same, link); e = e + (F.binary_cross_entropy_with_logits(y[:, ALL:].float(), torch.sigmoid(m[:, ALL:].float()), reduction='none') * v[:, None]).sum() / v.sum() / len(LINKS) if KNOWS and teacher else e; b = alike(y[:, SHADES:ALL], x, w, page); d = eye(net.mid, teacher.mid if teacher else (g * F.interpolate(l, scale_factor=2, mode='bilinear', align_corners=False)).clamp(0, 1)) if eye else a * 0; opt.zero_grad(set_to_none=True); loss = a + ALIKE * b + SEE * d + TIED * e; step += 1
        if not torch.isfinite(loss): print('a step left out', a.item(), b.item(), d.item(), flush=True); continue
        loss.backward(); torch.nn.utils.clip_grad_norm_(net.parameters(), 1.); opt.step(); q = min(.999, step / (step + 9))
        total = [u * .98 + v.item() * .02 if step > 1 else v.item() for u, v in zip(total, (a, b, d, e))]
        with torch.no_grad():
            for u, v in zip(mean.state_dict().values(), net.state_dict().values()): u.lerp_(v, 1 - q) if u.dtype.is_floating_point else u.copy_(v)
        if time.time() - shown < EVERY: continue
        shown = time.time(); ce, skin, white, auc, cross, tie = checked(mean); print(f'{(shown - begun) / 60:.1f} min · step {step} · learned {total[0]:.3f} {total[1]:.3f} {total[2]:.3f} {total[3]:.3f} · new pages {ce:.4f} · skin {skin:.3f} · paper {white:.3f} · alike {auc:.3f} {cross:.3f} · one thing {' '.join(f'{v:.2f}' for v in tie[0])} two {' '.join(f'{v:.2f}' for v in tie[1])} · {torch.cuda.max_memory_allocated() / 1e9 if dev == "cuda" else 0:.1f} GB', flush=True)
        torch.save({'net': mean.state_dict(), 'shades': C.cpu()}, out)
        if ce < best: best = ce; torch.save({'net': mean.state_dict(), 'shades': C.cpu()}, out.replace('.pt', '_best.pt'))
    ce, skin, white, auc, cross, tie = checked(mean); print(f'end · step {step} · learned {total[0]:.3f} {total[1]:.3f} {total[2]:.3f} {total[3]:.3f} · new pages {ce:.4f} · skin {skin:.3f} · paper {white:.3f} · alike {auc:.3f} {cross:.3f} · one thing {' '.join(f'{v:.2f}' for v in tie[0])} two {' '.join(f'{v:.2f}' for v in tie[1])}'); torch.save({'net': mean.state_dict(), 'shades': C.cpu()}, out)

if __name__ == '__main__': main()
