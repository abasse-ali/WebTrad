"""The numbers of the network in the order the app reads them (smallnets.ts), then its shades: python export.py <net.pt> <out.bin>"""
import sys
import numpy as np, torch
from net import ColourNet, Conv, Rep
from shades import adjusted

saved = torch.load(sys.argv[1], map_location='cpu'); net = ColourNet().eval(); net.load_state_dict(saved['net'])
layers = []

def add(m):
    if isinstance(m, Rep): return layers.append(m.folded())
    if not isinstance(m, Conv): return layers.append((m.weight, m.bias))
    # its normalisation folded into the convolution
    s = m.n.weight / torch.sqrt(m.n.running_var + m.n.eps)
    layers.append((m.c.weight * s[:, None, None, None], m.n.bias - m.n.running_mean * s))

def walk(*parts):
    for m in parts:
        if isinstance(m, (Conv, Rep, torch.nn.Conv2d)): add(m)
        elif isinstance(m, torch.nn.Sequential): walk(*m)
        else: walk(m.a, m.b)

n = net
walk(n.stem, n.s0, n.s1, n.s2, n.d5, n.f5, n.u4, n.p4, n.f4, n.u3, n.f3, n.u2, n.f2, n.u1, n.p1, n.f1, n.head)
out = bytearray()
for w, b in layers:
    w = w.detach().numpy().astype(np.float32); b = b.detach().numpy().astype(np.float32); oc, ic, k, _ = w.shape
    # [eight channels out][tap][channel in][channel out]. For each channel out its bias; its step, for each tap.
    q = w.reshape(oc // 8, 8, ic, k * k).transpose(0, 3, 2, 1); s = np.abs(w).reshape(oc, ic, k * k).max(1)
    if k == 1: s = s / 127
    else: s = s / np.where(np.arange(9) == 4, 32767, 127)     # the middle tap: two bytes
    s[s == 0] = 1; q = np.round(q / s.reshape(oc // 8, 8, k * k).transpose(0, 2, 1)[:, :, None]); s = s.T.astype(np.float32)
    out += b.tobytes() + s.tobytes() + (q if k == 1 else np.delete(q, 4, 1)).astype(np.int8).tobytes(); out += b'\0' * (-len(out) % 4)
    if k == 3: out += q[:, 4].astype(np.int16).tobytes()
out += adjusted(saved['shades'].numpy()).tobytes()
open(sys.argv[2], 'wb').write(out); print(len(layers), 'layers', len(out) // 1024, 'KB')
