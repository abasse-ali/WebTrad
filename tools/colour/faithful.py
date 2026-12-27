"""Where the painter changed the drawing (someone added to an empty panel, a face drawn anew): nothing is learned there.

kept(g, c) → 0…1, at half the size of the page.   g: H×W 0…255, c: H×W×3 0…255
"""
import cv2, numpy as np

def kept(g, c):
    small = lambda x: cv2.resize(x, None, fx=.5, fy=.5, interpolation=cv2.INTER_AREA).astype(np.float32) / 255
    n, y = small(g), small(c); y = y @ np.array([.299, .587, .114], np.float32)
    edge = lambda x: cv2.magnitude(cv2.Sobel(x, cv2.CV_32F, 1, 0, scale=.25), cv2.Sobel(x, cv2.CV_32F, 0, 1, scale=.25))
    a, b = edge(n), edge(y); near = lambda x, r: cv2.dilate(x, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1)))
    added = ((b > .16) & (near(a, 3) < .1)).astype(np.float32)          # lines that were not there
    gone = ((a > .3) & (near(b, 3) < .1)).astype(np.float32)            # lines that are no more
    bad = (cv2.blur(added, (41, 41)) > .012) | (cv2.blur(gone, (41, 41)) > .03)
    bad = near(bad.astype(np.float32), 9)
    # Whites made black, blacks made light: the same.
    # (White paper takes no deep colour either: a night sky where nothing was drawn.)
    m = small(c).max(2); far = ((n > .93) & ((m < .3) | (y < .3))) | ((n < .08) & (y > .45)); bad = np.maximum(bad, near((cv2.blur(far.astype(np.float32), (25, 25)) > .3).astype(np.float32), 9))
    return 1 - bad

if __name__ == '__main__':
    import sys, glob, os
    from PIL import Image
    out, P, ks = sys.argv[1], sys.argv[2], sys.argv[3:]; t = []
    for k in ks:
        g = np.asarray(Image.open(f'{P}/{k}_n.png').convert('L')); c = np.asarray(Image.open(f'{P}/{k}_c.jpg').convert('RGB')); m = kept(g, c); print(k, 'kept', round(float(m.mean()), 2))
        s = cv2.resize(c, (320, 448), interpolation=cv2.INTER_AREA).astype(np.float32); s = s * m[..., None] + (1 - m[..., None]) * (s * .35 + np.array([255, 0, 120]) * .65); t.append(np.concatenate([np.repeat(cv2.resize(g, (320, 448), interpolation=cv2.INTER_AREA)[..., None], 3, 2), s.astype(np.uint8), np.full((448, 8, 3), 255, np.uint8)], 1))
    while len(t) % 5: t.append(np.full_like(t[0], 255))
    Image.fromarray(np.concatenate([np.concatenate(t[i:i + 5], 1) for i in range(0, len(t), 5)], 0)).save(out, quality=88)
