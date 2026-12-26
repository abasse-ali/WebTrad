"""The teacher makes black hair blond. The layer cannot (black stays black), but its shines would be yellow: they are given the cool shine of black hair.

fixed(g, c) → c, how much of each place was changed.   g: H×W 0…1, c: H×W×3 0…1
"""
import cv2, numpy as np
M1 = np.array([[.4122214708, .5363325363, .0514459929], [.2119034982, .6806995451, .1073969566], [.0883024619, .2817188376, .6299787005]], np.float32)
M2 = np.array([[.2104542553, .7936177850, -.0040720468], [1.9779984951, -2.4285922050, .4505937099], [.0259040371, .7827717662, -.8086757660]], np.float32)
def lab(x):
    x = np.where(x <= .04045, x / 12.92, ((np.maximum(x, .04045) + .055) / 1.055) ** 2.4).astype(np.float32)
    return np.cbrt(np.maximum(x @ M1.T, 1e-6)) @ M2.T
COOL = np.array([.80, .85, .95], np.float32)

def fixed(g, c):
    y = c @ np.array([.299, .587, .114], np.float32)
    # Black made light: not a line, an area.
    black = (g < .32).astype(np.float32); light = black * (y - g > .22); o = lab(c)
    warm = light * (o[..., 2] > .025) * (o[..., 1] > -.03) * (o[..., 1] < .09)
    area = cv2.morphologyEx(warm, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    near = lambda m, r: cv2.GaussianBlur(m, (0, 0), r)
    d = near(area, 7) + 1e-5
    # What is of the same colour as it, around: its shines. (A face beside it is not.)
    hair = np.stack([near(area * o[..., k], 7) for k in range(3)], -1) / d[..., None]
    far = np.sqrt(((o - hair)[..., 1:] ** 2).sum(-1)) + .25 * np.abs(o[..., 0] - hair[..., 0])
    k = np.clip((d - .12) / .15, 0, 1) * np.clip((.075 - far) / .03, 0, 1)
    k = np.maximum(k, area)
    k = near(k.astype(np.float32), 1.2)[..., None]
    return c * (1 - k) + (g[..., None] * COOL) * k, k[..., 0]
