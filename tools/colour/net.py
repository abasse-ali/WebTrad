"""The small network that colours black-and-white pages: 3×3 and 1×1 convolutions, ReLU, halvings, doublings (nothing the app could not run by itself, see src/lib/smallnets.ts)."""
import torch, torch.nn as nn, torch.nn.functional as F

SHADES = 96                                   # the colours it chooses from
TRAITS = 8                                    # what a place is like: the same garment, in two panels, is given the same numbers
DEEP = (2, 4, 14)                             # blocks at a quarter, an eighth, a sixteenth of the size: all those of RepVGG-A0
LINKS = ((0, 1), (1, 0), (0, 4), (4, 0), (0, 12), (12, 0), (8, 8), (8, -8))      # whether this place and the one that many rows and columns away are of one thing
FAR = (1, 2, 4, 1)                            # at a thirty-second, how far each pair of convolutions looks


class Conv(nn.Module):
    """A convolution and its normalisation (folded into it once trained)."""
    def __init__(s, a, b, k=3, stride=1, dil=1, relu=True):
        super().__init__(); s.c = nn.Conv2d(a, b, k, stride, dil * (k // 2), dil, bias=False); s.n = nn.BatchNorm2d(b); s.relu = relu
    def forward(s, x):
        x = s.n(s.c(x)); return F.relu(x, inplace=True) if s.relu else x


class Res(nn.Module):
    def __init__(s, c, dil=1):
        super().__init__(); s.a = Conv(c, c, dil=dil); s.b = Conv(c, c, relu=False)
    def forward(s, x): return F.relu(x + s.b(s.a(x)), inplace=True)


class Rep(nn.Module):
    """A block of RepVGG: three ways side by side, one 3×3 convolution once trained."""
    def __init__(s, a, b, stride=1):
        super().__init__()
        s.c3 = nn.Conv2d(a, b, 3, stride, 1, bias=False); s.n3 = nn.BatchNorm2d(b)
        s.c1 = nn.Conv2d(a, b, 1, stride, 0, bias=False); s.n1 = nn.BatchNorm2d(b)
        s.n0 = nn.BatchNorm2d(b) if a == b and stride == 1 else None
    def forward(s, x):
        y = s.n3(s.c3(x)) + s.n1(s.c1(x))
        if s.n0 is not None: y = y + s.n0(x)
        return F.relu(y, inplace=True)
    def folded(s):
        """The one convolution it comes to: weights, bias."""
        def one(w, n):
            k = n.weight / torch.sqrt(n.running_var + n.eps); return w * k[:, None, None, None], n.bias - n.running_mean * k
        w, b = one(s.c3.weight, s.n3); w1, b1 = one(F.pad(s.c1.weight, (1, 1, 1, 1)), s.n1); w, b = w + w1, b + b1
        if s.n0 is not None:
            c = s.c3.weight.shape[0]; i = torch.zeros_like(s.c3.weight); i[range(c), range(c), 1, 1] = 1; w0, b0 = one(i, s.n0); w, b = w + w0, b + b0
        return w, b


class ColourNet(nn.Module):
    """A grey page (0…1) → for each square of two pixels, how likely each shade is, then its traits."""
    def __init__(s, shades=SHADES, traits=TRAITS, deep=DEEP, far=FAR):
        super().__init__(); s.shades = shades
        s.stem = Rep(1, 48, 2)
        s.s0 = nn.Sequential(Rep(48, 48, 2), *[Rep(48, 48) for _ in range(deep[0] - 1)])
        s.s1 = nn.Sequential(Rep(48, 96, 2), *[Rep(96, 96) for _ in range(deep[1] - 1)])
        s.s2 = nn.Sequential(Rep(96, 192, 2), *[Rep(192, 192) for _ in range(deep[2] - 1)])
        s.d5 = Conv(192, 192, stride=2); s.f5 = nn.Sequential(*[Res(192, d) for d in far])
        s.u4 = Conv(192, 128, 1); s.p4 = Conv(192, 128, 1); s.f4 = Res(128)
        s.u3 = Conv(128, 96, 1); s.f3 = Res(96); s.u2 = Conv(96, 48, 1); s.f2 = Res(48)
        s.u1 = Conv(48, 32, 1); s.p1 = Conv(48, 32, 1); s.f1 = Res(32)
        s.head = nn.Conv2d(32, shades + traits + len(LINKS), 1)
        s.drop = 0.; s.mid = None              # (what it makes of the page at a sixteenth of its size, kept while it learns)
    def forward(s, x):
        up = lambda t: F.interpolate(t, scale_factor=2, mode='nearest')
        x1 = s.stem(x); x2 = s.s0(x1); x3 = s.s1(x2); x4 = s.s2(x3); x5 = s.f5(s.d5(x4))
        if s.training and s.drop: x5 = F.dropout2d(x5, s.drop); x4 = F.dropout2d(x4, s.drop)
        y = s.f4(s.p4(x4) + up(s.u4(x5))); s.mid = y if s.training else None; y = s.f3(x3 + up(s.u3(y))); y = s.f2(x2 + up(s.u2(y))); y = s.f1(s.p1(x1) + up(s.u1(y)))
        return s.head(y)
    def start_from(s, file):
        """The numbers RepVGG-A0 learned on photographs (timm, MIT licence)."""
        w = torch.load(file, map_location='cpu'); mean = torch.tensor([.485, .456, .406]); std = torch.tensor([.229, .224, .225])
        def fill(m, name, first=False):
            for ours, theirs in (('3', 'conv_kxk'), ('1', 'conv_1x1')):
                k = w[f'{name}.{theirs}.conv.weight']
                if first: k = (k / std[None, :, None, None]).sum(1, keepdim=True)      # three equal channels
                getattr(m, 'c' + ours).weight.data.copy_(k); n = getattr(m, 'n' + ours)
                for p in ('weight', 'bias', 'running_mean', 'running_var'): getattr(n, p).data.copy_(w[f'{name}.{theirs}.bn.{p}'])
                # (Its pictures had their mean taken off: here the normalisation does it.)
                if first: n.running_mean.data += (w[f'{name}.{theirs}.conv.weight'] * (mean / std)[None, :, None, None]).sum((1, 2, 3))
            if m.n0 is not None:
                for p in ('weight', 'bias', 'running_mean', 'running_var'): getattr(m.n0, p).data.copy_(w[f'{name}.identity.{p}'])
        fill(s.stem, 'stem', True)
        for i, part in enumerate((s.s0, s.s1, s.s2)):
            for j, m in enumerate(part): fill(m, f'stages.{i}.{j}')


def widened(state, name='head'):
    """The numbers of a network that knew nothing of links, with room for them."""
    out = dict(state)
    for k in [k for k in state if k.endswith('head.weight') or k.endswith('head.bias')]:
        v = state[k]; n = SHADES + TRAITS + len(LINKS)
        if len(v) < n: more = torch.zeros((n - len(v), *v.shape[1:]), dtype=v.dtype, device=v.device); out[k] = torch.cat([v, more if k.endswith('bias') else more + .01 * torch.randn_like(more)])
    return out


def small(n): return sum(p.numel() for p in n.parameters())

if __name__ == '__main__':
    import time
    n = ColourNet(); n.start_from('repvgg_a0.pt'); n.eval(); print(round(small(n) / 1e6, 2), 'M')
    with torch.no_grad(): t = time.time(); print(n(torch.rand(1, 1, 896, 640)).shape, round(time.time() - t, 2), 's')
