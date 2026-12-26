"""The small network that finds letters: 3×3 convolutions, ReLU, halvings, doublings (nothing the app could not run by itself, see src/lib/smallnets.ts)."""
import torch, torch.nn as nn, torch.nn.functional as F

class Conv(nn.Module):
    """A convolution and its normalisation (folded into it once trained)."""
    def __init__(s, a, b, k=3, stride=1, dil=1, relu=True, groups=1):
        super().__init__(); s.c = nn.Conv2d(a, b, k, stride, dil * (k // 2), dil, groups, bias=False); s.n = nn.BatchNorm2d(b); s.relu = relu
    def forward(s, x):
        x = s.n(s.c(x)); return F.relu(x, inplace=True) if s.relu else x

class Res(nn.Module):
    def __init__(s, c, dil=1):
        super().__init__(); s.a = Conv(c, c, dil=dil); s.b = Conv(c, c, relu=False)
    def forward(s, x): return F.relu(x + s.b(s.a(x)), inplace=True)

class LetterNet(nn.Module):
    """RGB → (letters, everything drawn with them), at the size of the picture."""
    def __init__(s, w=(16, 32, 56, 96, 128), out=2):
        super().__init__(); a, b, c, d, e = w
        s.stem = Conv(12, a)                                   # the picture in 2×2 squares: half its size
        s.e1 = Res(a); s.d1 = Conv(a, b, stride=2); s.e2 = Res(b); s.d2 = Conv(b, c, stride=2); s.e3 = nn.Sequential(Res(c), Res(c))
        s.d3 = Conv(c, d, stride=2); s.e4 = nn.Sequential(Res(d), Res(d, 2)); s.d4 = Conv(d, e, stride=2); s.e5 = nn.Sequential(Res(e), Res(e, 2))
        s.u4 = Conv(e, d, 1); s.f4 = Res(d); s.u3 = Conv(d, c, 1); s.f3 = Res(c); s.u2 = Conv(c, b, 1); s.f2 = Res(b); s.u1 = Conv(b, a, 1); s.f1 = Res(a)
        s.head = nn.Conv2d(a, out * 4, 3, 1, 1)
    def forward(s, x):
        up = lambda t, like: F.interpolate(t, size=like.shape[-2:], mode='nearest')
        x1 = s.e1(s.stem(F.pixel_unshuffle(x, 2))); x2 = s.e2(s.d1(x1)); x3 = s.e3(s.d2(x2)); x4 = s.e4(s.d3(x3)); x5 = s.e5(s.d4(x4))
        y = s.f4(x4 + up(s.u4(x5), x4)); y = s.f3(x3 + up(s.u3(y), x3)); y = s.f2(x2 + up(s.u2(y), x2)); y = s.f1(x1 + up(s.u1(y), x1))
        return F.pixel_shuffle(s.head(y), 2)
