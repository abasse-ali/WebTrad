"""The mean of two moments of one lesson: python mean.py <a.pt> <b.pt> <out.pt> [share of b]"""
import sys, torch
a, b = [torch.load(f, map_location='cpu') for f in sys.argv[1:3]]; k = float(sys.argv[4]) if len(sys.argv) > 4 else .5
torch.save({**a, 'net': {n: (v.lerp(b['net'][n], k) if v.dtype.is_floating_point else v) for n, v in a['net'].items()}}, sys.argv[3])
