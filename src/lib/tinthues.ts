/**
 * The shades the network chooses from, put together in hues: a red in the
 * light and the same red in the shade are one hue, that of one garment.
 */

const inverse = (m: number[]): number[] => {
  const [a, b, c, d, e, f, g, h, i] = m;
  const [A, B, C] = [e * i - f * h, f * g - d * i, d * h - e * g];
  const k = 1 / (a * A + b * B + c * C);
  return [A * k, (c * h - b * i) * k, (b * f - c * e) * k, B * k, (a * i - c * g) * k, (c * d - a * f) * k, C * k, (b * g - a * h) * k, (a * e - b * d) * k];
};
/** Linear light → cone responses → (from their cube roots) OKLab, where equal steps look equal; and back. */
const CONES = [0.4122214708, 0.5363325363, 0.0514459929, 0.2119034982, 0.6806995451, 0.1073969566, 0.0883024619, 0.2817188376, 0.6299787005];
const LAB = [0.2104542553, 0.793617785, -0.0040720468, 1.9779984951, -2.428592205, 0.4505937099, 0.0259040371, 0.7827717662, -0.808675766];
const TO_CONES = inverse(LAB);
const TO_LIGHT = inverse(CONES);
/** Linear light → 0…255. */
const SRGB = Uint8ClampedArray.from({ length: 4097 }, (_, i) => 255 * (i / 4096 <= 0.0031308 ? (i / 4096) * 12.92 : 1.055 * (i / 4096) ** (1 / 2.4) - 0.055));

/** What OKLab becomes a colour by (tools/colour/loops.ts, toRgb): the two of them, then those bytes. */
export const RGB_TABLES = new Uint8Array(72 + SRGB.length);
RGB_TABLES.set(new Uint8Array(Float32Array.from([...TO_CONES, ...TO_LIGHT]).buffer));
RGB_TABLES.set(SRGB, 72);

/** A colour, 0…1 → OKLab. */
export function toLab(r: number, g: number, b: number, out: Float32Array, at: number): void {
  const [x, y, z] = [r, g, b].map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const [l, m, s] = [0, 3, 6].map((i) => Math.cbrt(CONES[i] * x + CONES[i + 1] * y + CONES[i + 2] * z));
  for (let c = 0; c < 3; c++) out[at + c] = LAB[c * 3] * l + LAB[c * 3 + 1] * m + LAB[c * 3 + 2] * s;
}

/** The shades are put together by the way they lean, whatever the light on them: how far apart two such hues are, how wide each is, how many at most. */
const APART = 0.045;
export const WIDE = 0.03;
export const HUES = 28;

/** Where a shade stands among the hues: light or dark, a red stays near the same place. */
export function lean(shades: Float32Array, k: number): [number, number, number] {
  const L = Math.max(0.05, shades[k * 3]);
  const [a, b] = [shades[k * 3 + 1] / L, shades[k * 3 + 2] / L];
  const c = Math.hypot(a, b);
  // (Two pale colours look farther apart than two bright ones.)
  const s = c > 1e-6 ? Math.log1p(6 * c) / (6 * c) : 1;
  return [a * s, b * s, 0.12 * Math.log(L)];
}

export interface Hues {
  count: number;
  /** For each shade, the two hues it is most of, and how much. */
  of: Uint8Array;
  much: Float32Array;
  /** For each hue, how near it is to having none: white, greys. */
  pale: Float32Array;
  /** How much each is that of a skin. */
  skin: Float32Array;
  /** The mean shade of each. */
  mean: Float32Array;
  /** Where each hue stands (see `lean`). */
  at: [number, number, number][];
}

export const apart = (p: ArrayLike<number>, q: ArrayLike<number>) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

/** The hues of the shades: the first one is that of white, each next one the farthest from all those before. */
export function huesOf(shades: Float32Array): Hues {
  const n = shades.length / 3;
  const at = Array.from({ length: n }, (_, k) => lean(shades, k));
  const chosen = [0];
  const near = at.map((p) => apart(p, at[0]));
  while (chosen.length < HUES) {
    let far = 0;
    for (let k = 1; k < n; k++) if (near[k] > near[far]) far = k;
    if (near[far] < APART) break;
    chosen.push(far);
    for (let k = 0; k < n; k++) near[k] = Math.min(near[k], apart(at[k], at[far]));
  }
  const of = new Uint8Array(n * 2);
  const much = new Float32Array(n * 2);
  for (let k = 0; k < n; k++) {
    const [[a, i], [b, j]] = chosen.map((c, i) => [apart(at[k], at[c]), i]).sort((p, q) => p[0] - q[0]);
    of.set([i, j], k * 2);
    const one = 1 / (1 + Math.exp((a * a - b * b) / (2 * WIDE * WIDE)));
    much.set([one, 1 - one], k * 2);
  }
  const pale = Float32Array.from(chosen, (c) => Math.exp(-(((at[c][0] ** 2 + at[c][1] ** 2) / 0.03 ** 2) / 2)));
  const mean = new Float32Array(chosen.length * 3);
  for (let f = 0; f < chosen.length; f++) {
    let all = 0;
    for (let k = 0; k < n; k++) {
      const v = of[k * 2] === f ? much[k * 2] : of[k * 2 + 1] === f ? much[k * 2 + 1] : 0;
      all += v;
      for (let c = 0; c < 3; c++) mean[f * 3 + c] += v * shades[k * 3 + c];
    }
    for (let c = 0; c < 3; c++) mean[f * 3 + c] /= all;
  }
  const within = (v: number, low: number, high: number, soft: number) => Math.min(1, Math.max(0, (v - low) / soft + 0.5)) * Math.min(1, Math.max(0, (high - v) / soft + 0.5));
  const skin = Float32Array.from(chosen, (_, f) => {
    const [L, a, b] = mean.subarray(f * 3, f * 3 + 3);
    return within(L, 0.72, 9, 0.06) * within(Math.hypot(a, b) / L, 0.025, 0.14, 0.02) * within(Math.atan2(b, a), 0.5, 1.3, 0.2);
  });
  return { count: chosen.length, of, much, pale, skin, mean, at: chosen.map((c) => at[c]) };
}
