"""The small network that colours black-and-white pages: 3×3 and 1×1 convolutions, ReLU, halvings, doublings (nothing the app could not run by itself, see src/lib/smallnets.ts)."""
import torch, torch.nn as nn, torch.nn.functional as F

SHADES = 48                                   # the colours it chooses from
BLOCKS = 8                                    # of the fourteen of RepVGG-A0 at a sixteenth of the size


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
    """A grey page (0…1) → for each square of two pixels, how likely each shade is."""
    def __init__(s, shades=SHADES, blocks=BLOCKS):
        super().__init__()
        s.stem = Rep(1, 48, 2)
        s.s0 = nn.Sequential(Rep(48, 48, 2), Rep(48, 48))
        s.s1 = nn.Sequential(Rep(48, 96, 2), *[Rep(96, 96) for _ in range(3)])
        s.s2 = nn.Sequential(Rep(96, 192, 2), *[Rep(192, 192) for _ in range(blocks - 1)])
        s.d5 = Conv(192, 192, stride=2); s.f5 = nn.Sequential(Res(192), Res(192, 2))
        s.u4 = Conv(192, 128, 1); s.p4 = Conv(192, 128, 1); s.f4 = Res(128)
        s.u3 = Conv(128, 96, 1); s.f3 = Res(96); s.u2 = Conv(96, 48, 1); s.f2 = Res(48)
        s.u1 = Conv(48, 24, 1); s.p1 = Conv(48, 24, 1); s.f1 = Res(24)
        s.head = nn.Conv2d(24, shades, 3, 1, 1)
        s.drop = 0.
    def forward(s, x):
        up = lambda t: F.interpolate(t, scale_factor=2, mode='nearest')
        x1 = s.stem(x); x2 = s.s0(x1); x3 = s.s1(x2); x4 = s.s2(x3); x5 = s.f5(s.d5(x4))
        if s.training and s.drop: x5 = F.dropout2d(x5, s.drop); x4 = F.dropout2d(x4, s.drop)
        y = s.f4(s.p4(x4) + up(s.u4(x5))); y = s.f3(x3 + up(s.u3(y))); y = s.f2(x2 + up(s.u2(y))); y = s.f1(s.p1(x1) + up(s.u1(y)))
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


def small(n): return sum(p.numel() for p in n.parameters())

if __name__ == '__main__':
    n = ColourNet(); n.start_from('E:/tmp_couleur_webtrad/repvgg_a0.pt'); n.eval(); print(small(n) / 1e6, 'M'); x = torch.rand(1, 1, 256, 256)
    with torch.no_grad():
        print(n(x).shape)
        import timm; t = timm.create_model('repvgg_a0', pretrained=False); t.load_state_dict(torch.load('E:/tmp_couleur_webtrad/repvgg_a0.pt')); t.eval()
        m = torch.tensor([.485, .456, .406])[None, :, None, None]; v = torch.tensor([.229, .224, .225])[None, :, None, None]
        a = t.stem((x.expand(-1, 3, -1, -1) - m) / v); b = n.stem(x); print('same start', (a - b)[..., 1:-1, 1:-1].abs().max().item(), a.abs().max().item())
        a = t.stages[1](t.stages[0](a)); b = n.s1(n.s0(b)); print((a - b)[..., 12:-12, 12:-12].abs().max().item(), a.abs().max().item())
        w, c = n.s1[1].folded(); z = torch.rand(1, 96, 16, 16); print('folded', (F.relu(F.conv2d(z, w, c, 1, 1)) - n.s1[1](z)).abs().max().item())
