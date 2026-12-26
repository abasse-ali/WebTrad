/**
 * The colours of a page in black and white, from what the network says of it
 * (smallnets.ts, TintNet). It tells how likely each shade is, place by place,
 * twice as coarsely as the page it is given, and hesitates here and there. A
 * colourist fills what the lines close: the likelihoods are spread as far as
 * the lines let them go, the likeliest shade of each place is taken, then the
 * colours are carried up to the very lines.
 *
 * What comes out is a layer to multiply the page by: the black lines stay
 * black, the paper of the bubbles stays white, and the drawing is untouched.
 */
import { SHADES, type Told } from './smallnets';

/** How far the likelihoods go where no line stops them (places, squared). */
const FAR = 700;
/** How much a line stops them. */
const STOPS = 16;
/** Greys that differ by less than this do not. */
const TONE = 0.05;
/** The likeliest shades above all: the mean of all of them would be a grey brown. */
const SHARP = 3;

/** Each map of `n` numbers a place smoothed along the rows then the columns; `across`, `down`: how free the way is to the next place. */
export function spreadOut(u: Float32Array, n: number, w: number, h: number, across: Float32Array, down: Float32Array, far: number, times = 3): void {
  // (Fast global smoothing: each row, each column, solved exactly; less and less far each time.)
  const all = 4 ** times - 1;
  const c = new Float32Array(Math.max(w, h * w));
  for (let t = 1; t <= times; t++) {
    const l = (1.5 * 4 ** (times - t) * far) / all;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let before = 0;
      for (let x = 0, i = row * n; x < w; x++, i += n) {
        const a = x > 0 ? l * across[row + x - 1] : 0;
        const b = x < w - 1 ? l * across[row + x] : 0;
        const k = 1 / (1 + a + b - a * before);
        c[x] = before = b * k;
        if (x === 0) for (let m = 0; m < n; m++) u[i + m] *= k;
        else for (let m = 0; m < n; m++) u[i + m] = (u[i + m] + a * u[i + m - n]) * k;
      }
      for (let x = w - 2, i = (row + x) * n; x >= 0; x--, i -= n) {
        const k = c[x];
        for (let m = 0; m < n; m++) u[i + m] += k * u[i + m + n];
      }
    }
    const r = w * n;
    for (let y = 0; y < h; y++)
      for (let x = 0, p = y * w, i = p * n; x < w; x++, p++, i += n) {
        const a = y > 0 ? l * down[p - w] : 0;
        const b = y < h - 1 ? l * down[p] : 0;
        const k = 1 / (1 + a + b - (y > 0 ? a * c[p - w] : 0));
        c[p] = b * k;
        if (y === 0) for (let m = 0; m < n; m++) u[i + m] *= k;
        else for (let m = 0; m < n; m++) u[i + m] = (u[i + m] + a * u[i + m - r]) * k;
      }
    for (let y = h - 2; y >= 0; y--)
      for (let x = 0, p = y * w, i = p * n; x < w; x++, p++, i += n) {
        const k = c[p];
        for (let m = 0; m < n; m++) u[i + m] += k * u[i + m + r];
      }
  }
}

/** The lightest grey within `r` places, then the darkest of those: the page without its lines. */
function withoutLines(g: Float32Array, w: number, h: number, r: number): Float32Array {
  const pass = (from: Float32Array, across: boolean, most: boolean) => {
    const to = new Float32Array(w * h);
    const [n, step, lines, next] = across ? [w, 1, h, w] : [h, w, w, 1];
    for (let l = 0; l < lines; l++)
      for (let i = 0, p = l * next; i < n; i++, p += step) {
        let v = from[p];
        for (let k = Math.max(-r, -i); k <= Math.min(r, n - 1 - i); k++) {
          const o = from[p + k * step];
          if (most ? o > v : o < v) v = o;
        }
        to[p] = v;
      }
    return to;
  };
  return pass(pass(pass(pass(g, true, true), false, true), true, false), false, false);
}

/** How free the way is from a place to the next ones: a line, or a black area, closes it. */
function ways(g: Float32Array, w: number, h: number, r: number): { ink: Float32Array; across: Float32Array; down: Float32Array } {
  const tone = withoutLines(g, w, h, r);
  const ink = new Float32Array(w * h);
  for (let p = 0; p < ink.length; p++) ink[p] = Math.min(1, Math.max(0, tone[p] - g[p] - TONE) + Math.max(0, 0.3 - g[p]) * 2);
  const across = new Float32Array(w * h);
  const down = new Float32Array(w * h);
  for (let y = 0, p = 0; y < h; y++)
    for (let x = 0; x < w; x++, p++) {
      if (x < w - 1) across[p] = Math.exp(-STOPS * (Math.max(ink[p], ink[p + 1]) + Math.max(0, Math.abs(tone[p] - tone[p + 1]) - TONE)));
      if (y < h - 1) down[p] = Math.exp(-STOPS * (Math.max(ink[p], ink[p + w]) + Math.max(0, Math.abs(tone[p] - tone[p + w]) - TONE)));
    }
  return { ink, across, down };
}

const inverse = (m: number[]): number[] => {
  const [a, b, c, d, e, f, g, h, i] = m;
  const [A, B, C] = [e * i - f * h, f * g - d * i, d * h - e * g];
  const k = 1 / (a * A + b * B + c * C);
  return [A * k, (c * h - b * i) * k, (b * f - c * e) * k, B * k, (a * i - c * g) * k, (c * d - a * f) * k, C * k, (b * g - a * h) * k, (a * e - b * d) * k];
};
/** OKLab → cone responses (their cube roots) → linear light. */
const TO_CONES = inverse([0.2104542553, 0.793617785, -0.0040720468, 1.9779984951, -2.428592205, 0.4505937099, 0.0259040371, 0.7827717662, -0.808675766]);
const TO_LIGHT = inverse([0.4122214708, 0.5363325363, 0.0514459929, 0.2119034982, 0.6806995451, 0.1073969566, 0.0883024619, 0.2817188376, 0.6299787005]);
/** Linear light → 0…255. */
const SRGB = Uint8ClampedArray.from({ length: 4097 }, (_, i) => 255 * (i / 4096 <= 0.0031308 ? (i / 4096) * 12.92 : 1.055 * (i / 4096) ** (1 / 2.4) - 0.055));

export function toRgb(L: number, a: number, b: number, out: Uint8ClampedArray, at: number): void {
  const l = (TO_CONES[0] * L + TO_CONES[1] * a + TO_CONES[2] * b) ** 3;
  const m = (TO_CONES[3] * L + TO_CONES[4] * a + TO_CONES[5] * b) ** 3;
  const s = (TO_CONES[6] * L + TO_CONES[7] * a + TO_CONES[8] * b) ** 3;
  for (let c = 0; c < 3; c++) {
    const v = TO_LIGHT[c * 3] * l + TO_LIGHT[c * 3 + 1] * m + TO_LIGHT[c * 3 + 2] * s;
    out[at + c] = SRGB[v <= 0 ? 0 : v >= 1 ? 4096 : (v * 4096 + 0.5) | 0];
  }
}

/** Strands nearer to each other than this are of one head (places). */
const HEAD = 7;
/** How black a head of black hair is, at least; one drawn with lines alone is half as black at most. */
const BLACK = 0.08;
/** The shines of black hair (OKLab). */
const SHINE = [0.89, -0.005, -0.022];

/**
 * Black hair is drawn with white shines, wide ones at times, that the network
 * takes for blond hair. Where what it says is blond holds much black, it is
 * given the cool shade of such shines.
 */
function blackHair(lab: Float32Array, g: Float32Array, w: number, h: number): void {
  const blond = new Float32Array(w * h);
  for (let p = 0; p < blond.length; p++) {
    const a = lab[p * 3 + 1];
    const b = lab[p * 3 + 2];
    if (g[p] > 0.3 && b > 0.034 && a < b * 0.34 && a > b * -0.4) blond[p] = 1;
  }
  // Whole heads, their black strands with them.
  const heads = withoutLines(blond, w, h, HEAD);
  const head: number[] = [];
  const add = (p: number) => {
    if (!heads[p]) return;
    heads[p] = 0;
    head.push(p);
  };
  for (let start = 0; start < heads.length; start++) {
    head.length = 0;
    add(start);
    let black = 0;
    for (let i = 0; i < head.length; i++) {
      const p = head[i];
      const x = p % w;
      if (g[p] < 0.2) black++;
      if (x > 0) add(p - 1);
      if (x < w - 1) add(p + 1);
      if (p >= w) add(p - w);
      if (p < heads.length - w) add(p + w);
    }
    if (black > head.length * BLACK) for (const p of head) if (blond[p]) lab.set(SHINE, p * 3);
  }
}

/** The layer of colour of a page `w`×`h` (RGBA), from what the network said of it. */
export function paint(grey: Uint8Array, w: number, h: number, { w: cw, h: ch, likely }: Told, shades: Float32Array): Uint8ClampedArray<ArrayBuffer> {
  const cells = cw * ch;
  // The page as coarse as what was said of it.
  const g = new Float32Array(cells);
  for (let y = 0, p = 0; y < ch; y++) for (let x = 0; x < cw; x++, p++) {
    const i = y * 2 * w + x * 2;
    g[p] = (grey[i] + grey[i + 1] + grey[i + w] + grey[i + w + 1]) / 1020;
  }
  // Chances, and the shades that count on this page.
  const chance = new Float32Array(cells * SHADES);
  const share = new Float64Array(SHADES);
  for (let p = 0, i = 0; p < cells; p++, i += SHADES) {
    let top = -Infinity;
    for (let k = 0; k < SHADES; k++) if (likely[i + k] > top) top = likely[i + k];
    let sum = 0;
    for (let k = 0; k < SHADES; k++) {
      const d = likely[i + k] - top;
      if (d > -9) sum += chance[i + k] = Math.exp(d);
    }
    for (let k = 0; k < SHADES; k++) share[k] += chance[i + k] /= sum;
  }
  const kept = [...share.keys()].filter((k) => share[k] > cells * 0.0015);
  const n = kept.length;
  const { ink, across, down } = ways(g, cw, ch, 3);
  const u = new Float32Array(cells * n);
  for (let p = 0, o = 0; p < cells; p++) {
    // What is black, or on a line, says nothing of the colours around.
    const sure = Math.min(1, Math.max(0.02, (g[p] - 0.2) * 1.6)) * Math.exp(-6 * ink[p]);
    for (let m = 0; m < n; m++, o++) u[o] = chance[p * SHADES + kept[m]] * sure;
  }
  spreadOut(u, n, cw, ch, across, down, FAR);
  // One colour for each place.
  const lab = new Float32Array(cells * 3);
  for (let p = 0, i = 0; p < cells; p++, i += n) {
    let top = 1e-30;
    for (let m = 0; m < n; m++) if (u[i + m] > top) top = u[i + m];
    let L = 0, a = 0, b = 0, sum = 0;
    for (let m = 0; m < n; m++) {
      const r = u[i + m] / top;
      if (r < 0.05) continue;
      const v = r ** SHARP;
      sum += v;
      L += v * shades[kept[m] * 3];
      a += v * shades[kept[m] * 3 + 1];
      b += v * shades[kept[m] * 3 + 2];
    }
    lab[p * 3] = L / sum;
    lab[p * 3 + 1] = a / sum;
    lab[p * 3 + 2] = b / sum;
  }
  blackHair(lab, g, cw, ch);
  // At the size of the page: up to the lines, on each side of them.
  const fine = new Float32Array(w * h);
  for (let i = 0; i < fine.length; i++) fine[i] = grey[i] / 255;
  const near = ways(fine, w, h, 4);
  const v = new Float32Array(w * h * 4);
  for (let y = 0, p = 0; y < h; y++)
    for (let x = 0; x < w; x++, p++) {
      const c = Math.min(ch - 1, y >> 1) * cw + Math.min(cw - 1, x >> 1);
      const sure = Math.max(1e-4, Math.exp(-9 * (near.ink[p] + ink[c])));
      v[p * 4] = lab[c * 3] * sure;
      v[p * 4 + 1] = lab[c * 3 + 1] * sure;
      v[p * 4 + 2] = lab[c * 3 + 2] * sure;
      v[p * 4 + 3] = sure;
    }
  spreadOut(v, 4, w, h, near.across, near.down, 6, 2);
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < out.length; i += 4) {
    const s = 1 / v[i + 3];
    toRgb(v[i] * s, v[i + 1] * s, v[i + 2] * s, out, i);
    out[i + 3] = 255;
  }
  return out;
}
