"""The numbers of the network in the order the app reads them, one byte each: python export.py <net.pt> <out.bin>"""
import sys
import numpy as np, torch
from net import Conv, LetterNet

net = LetterNet().eval(); net.load_state_dict(torch.load(sys.argv[1], map_location='cpu')['net'])
layers = []

def add(m):
    if not isinstance(m, Conv): return layers.append((m.weight, m.bias))
    # its normalisation folded into the convolution
    s = m.n.weight / torch.sqrt(m.n.running_var + m.n.eps)
    layers.append((m.c.weight * s[:, None, None, None], m.n.bias - m.n.running_mean * s))

def walk(*parts):
    for m in parts:
        if isinstance(m, (Conv, torch.nn.Conv2d)): add(m)
        elif isinstance(m, torch.nn.Sequential): walk(*m)
        else: walk(m.a, m.b)

n = net
walk(n.stem, n.e1, n.d1, n.e2, n.d2, n.e3, n.d3, n.e4, n.d4, n.e5, n.u4, n.f4, n.u3, n.f3, n.u2, n.f2, n.u1, n.f1, n.head)
out = bytearray()
for w, b in layers:
    w = w.detach().numpy().astype(np.float32); b = b.detach().numpy().astype(np.float32); oc, ic, k, _ = w.shape
    # [eight channels out][tap][channel in][channel out], and for each channel out its bias and its step
    q = w.reshape(oc // 8, 8, ic, k * k).transpose(0, 3, 2, 1)
    s = np.abs(w).reshape(oc, -1).max(1) / 127; s[s == 0] = 1
    out += b.tobytes() + s.astype(np.float32).tobytes() + np.round(q / s.reshape(oc // 8, 1, 1, 8)).astype(np.int8).tobytes()
    out += b'\0' * (-len(out) % 4)
open(sys.argv[2], 'wb').write(out); print(len(layers), 'layers', len(out) // 1024, 'KB')
