"""Trains the network that colours pages, on one graphics card.

python train.py <pairs dir> <repvgg_a0.pt> <out.pt> <minutes> [start.pt] [rate]

Pairs: 00001_n.png (the page in black and white), 00001_c.jpg (the same coloured). One in sixteen is never trained on.
What is learned is the layer of colour that, multiplied by the grey page, gives the coloured one: black stays black, paper is white.
"""
import copy, glob, math, os, sys, time
from concurrent.futures import ThreadPoolExecutor
import numpy as np, torch, torch.nn.functional as F
from PIL import Image
from net import ColourNet, SHADES
from hair import fixed
from paper import papers

pairs, first, out, minutes = sys.argv[1], sys.argv[2], sys.argv[3], float(sys.argv[4])
start = sys.argv[5] if len(sys.argv) > 5 and sys.argv[5] != '-' else None
rate = float(sys.argv[6]) if len(sys.argv) > 6 else 1.5e-3
dev = os.environ.get('DEV', 'cuda'); torch.backends.cudnn.benchmark = True; B = int(os.environ.get('B', 20)); SIDE = 384
W, H = 640, 896

# ---- the pairs, all of them on the graphics card
names = sorted(f[:-6] for f in glob.glob(pairs + '/*_c.jpg') if os.path.exists(f[:-6] + '_n.png'))
def read(n):
    g = Image.open(n + '_n.png').convert('L').resize((W, H), Image.LANCZOS); c = Image.open(n + '_c.jpg').convert('RGB').resize((W, H), Image.LANCZOS)
    g = np.asarray(g); c, _ = fixed(g.astype(np.float32) / 255, np.asarray(c).astype(np.float32) / 255)
    return np.concatenate([g[..., None], (c * 255).round().clip(0, 255).astype(np.uint8)], 2)
with ThreadPoolExecutor(8) as p: data = np.stack(list(p.map(read, names)))
data = torch.from_numpy(data).permute(0, 3, 1, 2).contiguous().to(dev)
held = torch.arange(len(names)) % 16 == 5; train, check = data[~held.to(dev)], data[held.to(dev)]; del data
# One more in ten has nothing to colour: its paper stays white.
train = torch.cat([train, torch.from_numpy(papers(len(train) // 10, W, H))[:, None].expand(-1, 4, -1, -1).to(dev)])
print(len(train), 'pages to learn from,', len(check), 'to check', flush=True)

# ---- colours
M1 = torch.tensor([[.4122214708, .5363325363, .0514459929], [.2119034982, .6806995451, .1073969566], [.0883024619, .2817188376, .6299787005]], device=dev)
M2 = torch.tensor([[.2104542553, .7936177850, -.0040720468], [1.9779984951, -2.4285922050, .4505937099], [.0259040371, .7827717662, -.8086757660]], device=dev)
def lab(x):
    """RGB 0…1, colours last → OKLab: equal steps look equal."""
    x = torch.where(x <= .04045, x / 12.92, ((x.clamp_min(.04045) + .055) / 1.055) ** 2.4)
    return torch.einsum('ij,...j->...i', M2, torch.einsum('ij,...j->...i', M1, x).clamp_min(1e-6) ** (1 / 3))
I1, I2 = torch.linalg.inv(M1), torch.linalg.inv(M2)
def rgb(x):
    x = torch.einsum('ij,...j->...i', I1, torch.einsum('ij,...j->...i', I2, x) ** 3).clamp(0, 1)
    return torch.where(x <= .0031308, x * 12.92, 1.055 * x.clamp_min(.0031308) ** (1 / 2.4) - .055)
def layer(g, c):
    """What the grey page is multiplied by to give the coloured one, and how much each place tells."""
    l = c / g.clamp_min(.1); l = l / l.amax(1, keepdim=True).clamp_min(1)
    return l, ((g - .15) / .4).clamp(0, 1)

def shades():
    """The colours to choose from: white, and the most useful ones of the layers."""
    x = []
    for i in range(0, len(train), max(1, len(train) // 240)):
        z = train[i:i + 1].float() / 255; z = F.avg_pool2d(z, 4); l, w = layer(z[:, :1], z[:, 1:]); l = l.permute(0, 2, 3, 1)[w[:, 0] > .8]
        x.append(l[torch.randperm(len(l), device=dev)[:1500]])
    x = lab(torch.cat(x)); far = (x - lab(torch.ones(1, 3, device=dev))).norm(dim=1) > .045; x = x[far]
    g = torch.Generator('cpu').manual_seed(3); c = x[torch.randperm(len(x), generator=g)[:1].to(dev)]
    # (Those far from the others first: a rare colour is not lost among skins.)
    for _ in range(SHADES - 2):
        d = torch.cdist(x, c).amin(1); d = d ** 1.4; c = torch.cat([c, x[torch.multinomial(d.cpu(), 1, generator=g).to(dev)]])
    for _ in range(25):
        a = torch.cdist(x, c).argmin(1)
        for k in range(len(c)):
            if (a == k).sum() > 4: c[k] = x[a == k].mean(0)
    return torch.cat([lab(torch.ones(1, 3, device=dev)), c])

if start: s = torch.load(start, map_location=dev); C = s['shades'].to(dev)
else: C = shades()
def soft(l):
    """How much of each shade a colour is: its nearest ones."""
    d = torch.cdist(lab(l.permute(0, 2, 3, 1)).flatten(0, 2), C); v, i = d.topk(4, largest=False); p = torch.softmax(-(v / .045) ** 2, 1)
    return i, p
with torch.no_grad():
    many = torch.zeros(SHADES, device=dev); err = []
    for i in range(0, len(train), max(1, len(train) // 60)):
        z = F.avg_pool2d(train[i:i + 1].float() / 255, 4); l, w = layer(z[:, :1], z[:, 1:]); j, p = soft(l); w = w.flatten()
        many.index_add_(0, j.flatten(), (p * w[:, None]).flatten()); err.append(((p[..., None] * C[j]).sum(1) - lab(l.permute(0, 2, 3, 1)).flatten(0, 2)).norm(dim=1).mean().item())
    share = many / many.sum(); weigh = (share * SHADES + .02) ** -.4; weigh[0] = max(weigh[0], .75); weigh = weigh.clamp(.5, 3); weigh /= (weigh * share).sum()
    print('white', round(share[0].item(), 3), '· mean distance to the shades', round(np.mean(err), 4), '· weights', [round(v, 2) for v in weigh.tolist()][:12], flush=True)

def told(y, sharp=2.6):
    """The colour told: the likely shades, the likeliest ones above all."""
    p = torch.softmax(y.float() * sharp, 1); return rgb(torch.einsum('bkhw,kc->bhwc', p, C)).permute(0, 3, 1, 2)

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
    if torch.rand(1) < .45: g = torch.where(r() < .6, dots(g), g)
    if torch.rand(1) < .25: g = F.avg_pool2d(F.pad(g, (1, 1, 1, 1), mode='replicate'), 3, 1)
    if torch.rand(1) < .2: g = torch.where(r() < .5, (g * (3 + 3 * r())).round() / (3 + 3 * r()), g)     # few greys
    g = g.clamp(0, 1) ** (2 ** (r() * 1.3 - .65)); lo, hi = .13 * r() * (r() < .5), 1 - .1 * r() * (r() < .4); g = lo + g * (hi - lo)
    return (g + torch.randn_like(g) * .035 * r()).clamp(0, 1)

SCALES = [.46, .52, .58, .65, .72, .8, .9, 1., 1.12, 1.3]
def batch():
    k = SCALES[int(torch.randint(len(SCALES), (1,)))]; side = int(round(SIDE / k / 2)) * 2; i = torch.randint(len(train), (B,), device=dev); z = []
    for n in i.tolist():
        y, x = [int(torch.randint(-24, max(1, s - side + 25), (1,))) if s > side else -int(torch.randint(0, side - s + 1, (1,))) for s in (H, W)]
        t = train[n, :, max(0, y):y + side, max(0, x):x + side]; pad = (max(0, -x), 0, max(0, -y), 0); pad = (pad[0], side - t.shape[2] - pad[0], pad[2], side - t.shape[1] - pad[2])
        if any(pad): t = F.pad(t, pad, value=255)
        z.append(t.flip(2) if torch.rand(1) < .5 else t)
    z = F.interpolate(torch.stack(z).float() / 255, size=(SIDE, SIDE), mode='bilinear', antialias=k < 1, align_corners=False).clamp(0, 1)
    return z[:, :1], z[:, 1:]

def loss_of(y, g, c):
    h = F.avg_pool2d(torch.cat([g, c], 1), 2); l, w = layer(h[:, :1], h[:, 1:]); j, p = soft(l); w = w.flatten()
    q = torch.log_softmax(y.float(), 1).permute(0, 2, 3, 1).flatten(0, 2); cw = weigh[j]
    ce = -(q.gather(1, j) * p * cw).sum(1); return (ce * w).sum() / w.sum()

@torch.no_grad()
def checked(n):
    """On the pages kept aside: how far the coloured page is from the true one, how colourful, how white the paper stays."""
    n.eval(); a = np.zeros(5)
    for i in range(0, len(check), 4):
        z = check[i:i + 4].float() / 255; g, c = z[:, :1], z[:, 1:]
        with torch.amp.autocast(dev, dtype=torch.bfloat16, enabled=dev == 'cuda'): y = n(g)
        h = F.avg_pool2d(z, 2); l, w = layer(h[:, :1], h[:, 1:]); t = told(y); ours, true = lab((h[:, :1] * t).permute(0, 2, 3, 1)), lab(h[:, 1:].permute(0, 2, 3, 1)); w = w[:, 0]
        white = (l.amin(1) > .97) & (w > .9); a += [((ours - true).norm(dim=-1) * w).sum().item(), w.sum().item(), (ours[..., 1:].norm(dim=-1) * w).sum().item(), (true[..., 1:].norm(dim=-1) * w).sum().item(), 0]
        a[4] += ((t.amin(1) > .94) & white).sum().item() / max(1, white.sum().item()) * len(z)
    return a[0] / a[1], a[2] / a[3], a[4] / len(check)

def main():
    net = ColourNet(); net.drop = .1
    if start: net.load_state_dict(s['net'])
    else: net.start_from(first)
    net = net.to(dev).to(memory_format=torch.channels_last); mean = ColourNet().to(dev).eval(); mean.load_state_dict(net.state_dict())
    old = {id(p) for m in (net.stem, net.s0, net.s1, net.s2) for p in m.parameters()}
    opt = torch.optim.AdamW([{'params': [p for p in net.parameters() if id(p) in old], 'k': .3}, {'params': [p for p in net.parameters() if id(p) not in old], 'k': 1.}], lr=rate, weight_decay=2e-2)
    begun = time.time(); end = minutes * 60; step = 0; shown = begun - 20; best = 9; total = 0
    while time.time() - begun < end:
        net.train(); k = min(1, (time.time() - begun) / end)
        for o in opt.param_groups: o['lr'] = o['k'] * (rate * min(1, (step + 1) / 200) * (.5 + .5 * math.cos(math.pi * k)) + 1e-6)
        with torch.no_grad(): g, c = batch(); x = worn(g).to(memory_format=torch.channels_last)
        with torch.amp.autocast(dev, dtype=torch.bfloat16, enabled=dev == 'cuda'): y = net(x)
        l = loss_of(y, g, c); opt.zero_grad(set_to_none=True); l.backward(); torch.nn.utils.clip_grad_norm_(net.parameters(), 1.); opt.step(); step += 1; q = min(.998, step / (step + 9)); total = total * .98 + l.item() * .02 if step > 1 else l.item()
        with torch.no_grad():
            for a, b in zip(mean.state_dict().values(), net.state_dict().values()): a.lerp_(b, 1 - q) if a.dtype.is_floating_point else a.copy_(b)
        if time.time() - shown < 45: continue
        shown = time.time(); far, vivid, white = checked(mean); print(f'{(shown - begun) / 60:.1f} min · step {step} · loss {total:.3f} · distance {far:.4f} · colour {vivid:.2f} · paper kept {white:.3f}', flush=True)
        torch.save({'net': mean.state_dict(), 'shades': C.cpu()}, out)
        if far < best: best = far; torch.save({'net': mean.state_dict(), 'shades': C.cpu()}, out.replace('.pt', '_best.pt'))
    far, vivid, white = checked(mean); print(f'end · step {step} · loss {total:.3f} · distance {far:.4f} · colour {vivid:.2f} · paper kept {white:.3f}'); torch.save({'net': mean.state_dict(), 'shades': C.cpu()}, out)

if __name__ == '__main__': main()
