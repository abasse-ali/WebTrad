"""Pages of the volumes being downloaded, made ready to be painted: python -I pages.py <satou dir> <pairs dir> <volumes> [sharp dir]   Goes on until every zip is whole.
A page gives itself (0) and a piece of it seen from nearer (1): <variant><volume 2><page 3>_n.png; the same ones larger, as sharp as they were scanned, in the last folder."""
import io, os, random, re, struct, sys, time, zlib
import numpy as np
from PIL import Image
src, out = sys.argv[1], sys.argv[2]; sharp = sys.argv[4] if len(sys.argv) > 4 else ''; W, H = 640, 896; W2, H2 = 880, 1232; [os.makedirs(d, exist_ok=True) for d in (out, sharp) if d]; IMAGE = re.compile(rb'<<((?:(?!endobj).){0,1500}?/Subtype\s*/Image(?:(?!endobj).){0,1500}?)>>\s*stream\r?\n', re.S)
def pages(f):
    raw = open(f, 'rb').read(); at = 0; whole = raw.find(b'PK\5\6', max(0, len(raw) - 70000)) >= 0
    while raw[at:at + 4] == b'PK\3\4':
        how = struct.unpack('<H', raw[at + 8:at + 10])[0]; small = struct.unpack('<I', raw[at + 18:at + 22])[0]; ln, le = struct.unpack('<HH', raw[at + 26:at + 30]); body = at + 30 + ln + le
        if how == 8: z = zlib.decompressobj(-15); pdf = z.decompress(raw[body:]); at = len(raw) - len(z.unused_data) if z.eof else len(raw)
        else: pdf = raw[body:body + small] if small else raw[body:]; at = body + (small or len(pdf))
        n = 0
        for m in IMAGE.finditer(pdf):
            end = pdf.find(b'endstream', m.end()); n += 1
            if end > 0 and b'DCTDecode' in m.group(1): yield n - 1, pdf[m.end():end], whole
    if whole: yield -1, b'', True
def ready(vol, page, data):
    if page < 3 or os.path.exists(f'{out}/0{vol:02d}{page:03d}_n.png') or os.path.exists(f'{out}/0{vol:02d}{page:03d}.non'): return 0
    im = Image.open(io.BytesIO(data)).convert('RGB'); a = np.asarray(im.resize((160, 224), Image.BOX)).astype(int); g = np.asarray(im.resize((320, 448), Image.BOX).convert('L')) / 255.
    # (Not its colour pages, nor those that are nearly empty, or all black.)
    if (a.max(2) - a.min(2) > 30).mean() > .02 or ((g > .06) & (g < .94)).mean() < .12 or g.mean() < .15: open(f'{out}/0{vol:02d}{page:03d}.non', 'w').close(); return 0
    r = random.Random(vol * 1000 + page); g = im.convert('L'); s = r.uniform(.55, .8); w = min(g.width, round(g.width * s)); h = min(g.height, round(w * H / W)); x, y = r.randint(0, g.width - w), r.randint(0, g.height - h)
    for n, one in ((1, g.crop((x, y, x + w, y + h))), (0, g)):
        for d, size in ((sharp, (W2, H2)), (out, (W, H))):
            if d: one.resize(size, Image.LANCZOS).save(f'{d}/{n}{vol:02d}{page:03d}_n.png')
    return 2
done = set(); vols = sys.argv[3].split(','); last = 0
while len(done) < len(vols):
    new = 0
    for v in vols:
        f = f'{src}/{v}/{v}.zip'
        if v in done or not os.path.exists(f): continue
        for page, data, whole in pages(f):
            if page >= 0: new += ready(int(v), page, data)
            elif whole: done.add(v)
    print(time.strftime('%T'), new, 'new,', len([f for f in os.listdir(out) if f.endswith('_n.png')]), 'ready, volumes done', sorted(done), flush=True)
    if len(done) < len(vols): time.sleep(100)
