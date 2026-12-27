"""The small network helped by a big one that knows what things are (DINOv2 base, Apache 2.0): too heavy for a phone, but it teaches the small one what could be there."""
import torch, torch.nn as nn, torch.nn.functional as F
from net import ColourNet, Conv, Res

TAKEN = (4, 7, 10, 12)                        # after which of its twelve layers what it sees is taken
STILL = 8                                     # the first ones stay as they are


class Helped(nn.Module):
    def __init__(s, eye, small=None):
        from transformers import Dinov2Model
        super().__init__(); s.net = small or ColourNet(); s.eye = Dinov2Model.from_pretrained(eye); d = s.eye.config.hidden_size
        s.eye.embeddings.requires_grad_(False)
        for b in s.eye.encoder.layer[:STILL]: b.requires_grad_(False)
        s.eye.layernorm.requires_grad_(False); s.norms = nn.ModuleList([nn.LayerNorm(d) for _ in TAKEN]); s.join = Conv(d * len(TAKEN), 256, 1); s.four = Conv(256, 128, 1); s.five = nn.Sequential(Conv(256, 192, 3, 2), Res(192)); s.wide = Res(128)
        s.register_buffer('mean', torch.tensor((.485, .456, .406))[:, None, None]); s.register_buffer('std', torch.tensor((.229, .224, .225))[:, None, None]); s.drop = 0.; s.mid = None
    def forward(s, x):
        n = s.net; up = lambda t: F.interpolate(t, scale_factor=2, mode='nearest'); h, w = x.shape[2] // 16, x.shape[3] // 16
        seen = s.eye((F.interpolate(x, size=(h * 14, w * 14), mode='bilinear', antialias=True, align_corners=False).expand(-1, 3, -1, -1) - s.mean) / s.std, output_hidden_states=True).hidden_states
        z = s.join(torch.cat([m(seen[k][:, 1:]) for m, k in zip(s.norms, TAKEN)], 2).transpose(1, 2).reshape(len(x), -1, h, w))
        if s.training and s.drop: z = F.dropout2d(z, s.drop)
        x1 = n.stem(x); x2 = n.s0(x1); x3 = n.s1(x2); x4 = n.s2(x3); x5 = n.f5(n.d5(x4) + s.five(z))
        y = s.wide(n.f4(n.p4(x4) + up(n.u4(x5)) + s.four(z))); s.mid = y; y = n.f3(x3 + up(n.u3(y))); y = n.f2(x2 + up(n.u2(y))); y = n.f1(n.p1(x1) + up(n.u1(y)))
        return n.head(y)
    def start_from(s, file): s.net.start_from(file)
