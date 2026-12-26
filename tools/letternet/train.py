"""Trains the network that finds letters, on one graphics card.

python train.py <examples dir> <control.npy[,control2.npy]> <out.pt> <minutes> [start.pt] [rate]

The examples are made meanwhile by examples.py; the control ones (480, made once with another seed) are never trained on.
"""
import copy, glob, math, queue, sys, threading, time
import numpy as np, torch, torch.nn.functional as F
from net import LetterNet

examples, control, out, minutes = sys.argv[1], sys.argv[2].split(','), sys.argv[3], float(sys.argv[4])
start_from = sys.argv[5] if len(sys.argv) > 5 else None
rate = float(sys.argv[6]) if len(sys.argv) > 6 else 1.7e-3
torch.backends.cudnn.benchmark = True; dev = 'cuda'; B = 48

class Pool:
    """Examples kept on the graphics card, a few renewed all the time from the files: little of the computer's own memory is taken."""
    def __init__(s, size=4000, part=200):
        s.rng = np.random.default_rng(); s.part = part; s.all = torch.empty((size, 5, 256, 256), dtype=torch.uint8, device=dev); s.n = s.at = 0; s.next = queue.Queue(3)
        threading.Thread(target=s.feed, daemon=True).start()
        while s.n < 1500: s.renew(True)
    def feed(s):
        while True:
            try:
                f = s.rng.choice([f for f in glob.glob(examples + '/s*.npy') if 'tmp' not in f]); a = np.load(f, mmap_mode='r'); o = int(s.rng.integers(0, len(a) - s.part + 1)); b = np.array(a[o:o + s.part, :5]); del a; s.next.put(b)
            except Exception: time.sleep(.5)   # (none yet, or one being replaced)
    def renew(s, wait=False):
        try: b = torch.from_numpy(s.next.get(timeout=600) if wait else s.next.get_nowait()).to(dev)
        except queue.Empty: return
        k = min(len(b), len(s.all) - s.at); s.all[s.at:s.at + k] = b[:k]; s.at += k; s.n = max(s.n, s.at); s.at %= len(s.all)
    def batch(s): return s.all[torch.randint(0, s.n, (B,), device=dev)]

def loss_of(y, t):
    """y: what the network says; t: the truth, 0…1 (letters, everything drawn). The edges of the marks weigh more."""
    e = F.max_pool2d(t, 5, 1, 2) + F.max_pool2d(-t, 5, 1, 2)
    bce = (F.binary_cross_entropy_with_logits(y, t, reduction='none') * (1 + 2 * e)).mean((0, 2, 3))
    p = torch.sigmoid(y); dice = 1 - (2 * (p * t).sum((2, 3)) + 60) / (p.sum((2, 3)) + t.sum((2, 3)) + 60)
    return (bce * torch.tensor([1., 1.4], device=y.device)).sum() + dice.mean() * .6

def dress(x):
    """Other colours for the same letters."""
    b = x.shape[0]; r = lambda *s: torch.rand(*s, device=x.device)
    neg = (r(b, 1, 1, 1) < .15).float(); x = x * (1 - neg) + (1 - x) * neg
    perm = r(b) < .3
    if perm.any(): x[perm] = x[perm][:, torch.randperm(3, device=x.device)]
    x = x.clamp(0, 1) ** (2 ** (r(b, 1, 1, 1) * 1.4 - .7)); x = x * (.8 + .4 * r(b, 3, 1, 1)) + (r(b, 1, 1, 1) - .5) * .16
    m = x.mean(1, keepdim=True); x = m + (x - m) * (.5 + r(b, 1, 1, 1)); x = x + torch.randn_like(x) * .02 * r(b, 1, 1, 1)
    return x.clamp(0, 1)

@torch.no_grad()
def check():
    """How well the control examples are found: what is shared of what is said and what is true, for the letters and for all that is drawn."""
    said, total = [], 0
    for f in control:
        a = np.load(f, mmap_mode='r'); s = np.zeros((2, 3))
        for i in range(0, 480, 48):
            z = torch.from_numpy(np.array(a[i:i + 48, :5])).to(dev).float() / 255; y = torch.sigmoid(mean(z[:, :3])) > .5; t = z[:, 3:] > .5
            for k in range(2): s[k] += [(y[:, k] & t[:, k]).sum().item(), y[:, k].sum().item(), t[:, k].sum().item()]
        share = [s[k, 0] / (s[k, 1] + s[k, 2] - s[k, 0]) for k in range(2)]; total += sum(share); said.append('letters %.3f all %.3f' % tuple(share))
    return ' · '.join(said), total

net = LetterNet().to(dev).to(memory_format=torch.channels_last)
if start_from: net.load_state_dict(torch.load(start_from)['net'])
mean = LetterNet().to(dev).eval(); mean.load_state_dict(net.state_dict())   # its numbers, averaged over the last steps
opt = torch.optim.AdamW(net.parameters(), lr=rate, weight_decay=1e-4)
pool = Pool(); begun = time.time(); end = minutes * 60; step = 0; shown = 0; best = 0; good = None
while time.time() - begun < end:
    if step % 3 == 0: pool.renew()
    k = min(1, (time.time() - begun) / end)
    for g in opt.param_groups: g['lr'] = rate * min(1, step / 300) * (.5 + .5 * math.cos(math.pi * k)) + 1e-6
    z = pool.batch().float() / 255
    if torch.rand(1) < .12: z = torch.rot90(z, 1 if torch.rand(1) < .5 else 3, (2, 3))   # turned on its side at times: letters stay letters
    x = dress(z[:, :3]).to(memory_format=torch.channels_last)
    with torch.amp.autocast('cuda', dtype=torch.bfloat16): y = net(x)
    l = loss_of(y.float(), z[:, 3:]); opt.zero_grad(set_to_none=True); l.backward(); torch.nn.utils.clip_grad_norm_(net.parameters(), 1); opt.step(); step += 1
    q = min(.998, step / (step + 9))
    with torch.no_grad():
        for a, b in zip(mean.state_dict().values(), net.state_dict().values()): a.lerp_(b, 1 - q) if a.dtype.is_floating_point else a.copy_(b)
    if time.time() - shown < 45: continue
    shown = time.time(); said, v = check(); print(f'{(time.time() - begun) / 60:.1f} min · step {step} · {said}', flush=True)
    if good and (v < good[0] - .06 or not math.isfinite(l.item())):   # (it happens: back to where it was fine, slower)
        net.load_state_dict(good[1]); mean.load_state_dict(good[2]); opt.load_state_dict(copy.deepcopy(good[3])); rate *= .6; continue
    good = (v, copy.deepcopy(net.state_dict()), copy.deepcopy(mean.state_dict()), copy.deepcopy(opt.state_dict()))
    if v > best: best = v; torch.save({'net': mean.state_dict()}, out)
said, v = check(); print(f'end · step {step} · {said}')
if v > best: torch.save({'net': mean.state_dict()}, out)
