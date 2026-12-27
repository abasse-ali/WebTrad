"""The shades as the app is given them: skins a little lighter and less orange than the big model paints them; deep colours lighter, so that the drawing is still read under them; loud ones quieter."""
import os
import numpy as np
DEEP, HALF, LOUD = float(os.environ.get('DEEP', .66)), float(os.environ.get('HALF', .5)), float(os.environ.get('LOUD', 0))     # under this lightness, what is left of the way to it; the brightest a colour may nearly be

def adjusted(shades):
    c = np.asarray(shades).astype(np.float64); L, a, b = c.T; much, way = np.hypot(a, b) / L, np.arctan2(b, a); near = lambda x, lo, hi, soft: np.clip((x - lo) / soft + .5, 0, 1) * np.clip((hi - x) / soft + .5, 0, 1)
    skin = near(L, .74, 9, .06) * near(much, .035, .135, .02) * near(way, .6, 1.25, .15); L, a, b = L + skin * (1 - L) * .35, a * (1 - .3 * skin), b * (1 - .25 * skin)
    k = 1 / np.sqrt(1 + (np.hypot(a, b) / LOUD) ** 2) if LOUD else 1; return np.stack([np.where(L < DEEP, DEEP - (DEEP - L) * HALF, L), a * k, b * k], 1).astype(np.float32)
