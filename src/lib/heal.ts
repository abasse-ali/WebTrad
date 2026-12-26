/**
 * Drawing put back where letters were taken off.
 *
 * There are two ways of doing it (see fill.ts), each good where the other is
 * not. Both are first tried right above and right below the letters, on
 * pieces of the drawing as big as the hole where the right answer is known:
 * the one that did better there is trusted here, place by place.
 */
import { fillAlongLines, fillPlain, fillWithBits, joinStrokes, type Piece } from './fill';
import type { Pixels } from './imageproc';
import type { Box } from './text';

/** The piece half as big, its hole as it was filled, with all it touches. */
function half(l: Piece): Piece {
  const w = Math.max(1, l.w >> 1);
  const h = Math.max(1, l.h >> 1);
  const rgb = new Float32Array(w * h * 3);
  const hole = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const a = y * 2 * l.w + x * 2;
      for (const q of [a, a + 1, a + l.w, a + l.w + 1]) {
        if (l.hole[q]) hole[p] = 1;
        for (let k = 0; k < 3; k++) rgb[p * 3 + k] += l.rgb[q * 3 + k] / 4;
      }
    }
  return { w, h, rgb, hole };
}

/** The bits of a tone, of hatching, put back this right (see `betterWay`): nothing is joined by hand there. */
const REGULAR = 4.5;

/** How many pixels the hole has to be eaten from its sides to be gone. */
function depthOf({ w, h, hole }: Piece): number {
  let now = hole;
  for (let deep = 0; ; deep++) {
    let left = false;
    const next = now.slice();
    for (let p = 0; p < now.length; p++) {
      if (!now[p]) continue;
      left = true;
      const x = p % w;
      const y = (p - x) / w;
      if ((x > 0 && !now[p - 1]) || (x < w - 1 && !now[p + 1]) || (y > 0 && !now[p - w]) || (y < h - 1 && !now[p + w])) next[p] = 0;
    }
    if (!left || deep >= 60) return deep;
    now = next;
  }
}

/** The mean of what is around each place, `r` pixels away at most. */
function around(v: Float32Array, w: number, h: number, r: number): Float32Array {
  const sums = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += v[y * w + x];
      sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1] + row;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r);
      const y0 = Math.max(0, y - r);
      const x1 = Math.min(w, x + r + 1);
      const y1 = Math.min(h, y + r + 1);
      out[y * w + x] = (sums[y1 * (w + 1) + x1] - sums[y0 * (w + 1) + x1] - sums[y1 * (w + 1) + x0] + sums[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
    }
  return out;
}

/** How much each pixel differs from its neighbours, on the right and below. */
function stepsOf({ w, h, rgb }: Piece): Float32Array {
  const v = new Float32Array(w * h);
  for (let y = 0; y < h - 1; y++)
    for (let x = 0; x < w - 1; x++) {
      const i = (y * w + x) * 3;
      let d = 0;
      for (let k = i; k < i + 3; k++) d += Math.abs(rgb[k] - rgb[k + 3]) + Math.abs(rgb[k] - rgb[k + w * 3]);
      v[y * w + x] = d / 6;
    }
  return v;
}

/** Whether there is nothing around the hole but a plain or softly shaded colour. */
function isPlain(l: Piece): boolean {
  const { w, h, hole } = l;
  const steps = stepsOf(l);
  const near = around(Float32Array.from(hole), w, h, 12);
  let n = 0;
  let sharp = 0;
  for (let y = 0; y < h - 1; y++)
    for (let x = 0; x < w - 1; x++) {
      const p = y * w + x;
      if (near[p] === 0 || hole[p] || hole[p + 1] || hole[p + w]) continue;
      n++;
      if (steps[p] > 7) sharp++;
    }
  return n > 0 && sharp < n * 0.004;
}

/**
 * The parts of the hole (a letter, a word whose outlines touch) with nothing
 * right around them but one plain or softly shaded colour, that goes on under
 * them whatever is drawn further away: 1 where they are, null without any.
 */
function plainParts({ w, h, rgb, hole }: Piece): Uint8Array | null {
  const ids = new Int32Array(w * h);
  const parts: number[][] = [];
  for (let start = 0; start < hole.length; start++) {
    if (!hole[start] || ids[start]) continue;
    const id = parts.length + 1;
    const own = [start];
    ids[start] = id;
    for (let k = 0; k < own.length; k++) {
      const x = own[k] % w;
      const y = (own[k] - x) / w;
      for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++)
        for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) {
          const q = yy * w + xx;
          if (!hole[q] || ids[q]) continue;
          ids[q] = id;
          own.push(q);
        }
    }
    parts.push(own);
  }
  const out = new Uint8Array(w * h);
  let some = false;
  const seen = new Int32Array(w * h);
  for (const [k, own] of parts.entries()) {
    // Three pixels around it.
    const ring: number[] = [];
    let edge = own;
    for (let far = 0; far < 3; far++) {
      const next: number[] = [];
      for (const p of edge) {
        const x = p % w;
        const y = (p - x) / w;
        for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++)
          for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) {
            const q = yy * w + xx;
            if (hole[q] || seen[q] === k + 1) continue;
            seen[q] = k + 1;
            next.push(q);
          }
      }
      ring.push(...next);
      edge = next;
    }
    if (ring.length < 24) continue;
    // Its colour there, as it changes across and down.
    let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
    const s = [0, 0, 0], tx = [0, 0, 0], ty = [0, 0, 0];
    const x0 = ring[0] % w;
    const y0 = (ring[0] - x0) / w;
    for (const p of ring) {
      const x = (p % w) - x0;
      const y = (p - (p % w)) / w - y0;
      n++;
      sx += x;
      sy += y;
      sxx += x * x;
      syy += y * y;
      sxy += x * y;
      for (let c = 0; c < 3; c++) {
        const v = rgb[p * 3 + c];
        s[c] += v;
        tx[c] += v * x;
        ty[c] += v * y;
      }
    }
    const a = sxx - (sx * sx) / n;
    const b = sxy - (sx * sy) / n;
    const d = syy - (sy * sy) / n;
    const det = a * d - b * b;
    if (det < 1) continue;
    const fit = [0, 1, 2].map((c) => {
      const u = tx[c] - (sx * s[c]) / n;
      const v = ty[c] - (sy * s[c]) / n;
      const kx = (u * d - v * b) / det;
      const ky = (v * a - u * b) / det;
      return [(s[c] - kx * sx - ky * sy) / n, kx, ky];
    });
    let sum = 0;
    let off = 0;
    for (const p of ring) {
      const x = (p % w) - x0;
      const y = (p - (p % w)) / w - y0;
      let e = 0;
      for (let c = 0; c < 3; c++) e += Math.abs(rgb[p * 3 + c] - fit[c][0] - fit[c][1] * x - fit[c][2] * y) / 3;
      sum += e;
      if (e > 24) off++;
    }
    // (The page's compression leaves a little noise beside a tone or a line.)
    if (sum > n * 4.5 || off > n * 0.01) continue;
    for (const p of own) out[p] = 1;
    some = true;
  }
  return some ? out : null;
}

/**
 * For each place of the piece half as big: whether carrying the lines did
 * better than copying bits (1) or not (0), and how wrong the bits were.
 */
function betterWay(bits: Piece, lines: Piece): { way: Float32Array; wrong: Float32Array } {
  const { w, h, hole } = bits;
  const shift = Math.max(4, depthOf(bits) * 2 + 2);
  const wrong = [new Float32Array(w * h), new Float32Array(w * h)];
  const tried = new Float32Array(w * h);
  for (const d of [-shift, shift]) {
    const test = new Uint8Array(w * h);
    let n = 0;
    for (let p = 0; p < test.length; p++) {
      const from = p - d * w;
      if (from < 0 || from >= test.length || hole[p] || !hole[from]) continue;
      test[p] = 1;
      tried[p]++;
      n++;
    }
    if (n < 30) {
      for (let p = 0; p < test.length; p++) tried[p] -= test[p];
      continue;
    }
    for (const [way, real] of [bits, lines].entries()) {
      const t: Piece = { w, h, rgb: real.rgb.slice(), hole: test };
      if (way === 0) fillWithBits(t);
      else fillAlongLines(t, 0.65);
      // What is wrong: the colours, and a drawing gone blurred or made busier.
      const now = around(stepsOf(t), w, h, 2);
      const was = around(stepsOf(real), w, h, 2);
      for (let p = 0; p < test.length; p++) {
        if (!test[p]) continue;
        let off = 0;
        for (let k = p * 3; k < p * 3 + 3; k++) off += Math.abs(t.rgb[k] - real.rgb[k]);
        wrong[way][p] += Math.min(80, off / 3) ** 2 / 20 + Math.abs(now[p] - was[p]);
      }
    }
  }
  const NEAR = 20;
  const [a, b] = wrong.map((v) => around(v, w, h, NEAR));
  const n = around(tried, w, h, NEAR);
  const all = wrong.map((v) => v.reduce((s, x) => s + x, 0));
  const count = tried.reduce((s, x) => s + x, 0);
  return {
    way: a.map((v, p) => ((n[p] > 0.02 ? b[p] < v : all[1] < all[0]) ? 1 : 0)),
    wrong: a.map((v, p) => (n[p] > 0.02 ? v / n[p] : count > 0 ? all[0] / count : 99)),
  };
}

/**
 * The pixels of `box` with those of `hole` (1, in the pixels of the box)
 * filled from the drawing around them. Null when nothing around is known.
 */
export function heal(px: Pixels, box: Box, hole: Uint8Array): Pixels | null {
  const { x, y, w, h } = box;
  if (w < 4 || h < 4 || hole.length !== w * h) return null;
  const rgb = new Float32Array(w * h * 3);
  let holes = 0;
  for (let r = 0, p = 0; r < h; r++)
    for (let c = 0, i = ((y + r) * px.width + x) * 4; c < w; c++, p++, i += 4) {
      rgb[p * 3] = px.data[i];
      rgb[p * 3 + 1] = px.data[i + 1];
      rgb[p * 3 + 2] = px.data[i + 2];
      holes += hole[p];
    }
  if (holes === 0 || holes === hole.length) return null;
  const bits: Piece = { w, h, rgb, hole };
  let rest = !isPlain(bits);
  if (!rest) fillPlain(bits);
  else {
    // Letters on a plain part of the drawing first: nothing of what is
    // drawn further away is put in their place.
    const plain = plainParts(bits);
    if (plain) {
      const flat: Piece = { w, h, rgb: rgb.slice(), hole };
      fillPlain(flat);
      rest = false;
      bits.hole = hole.map((v, p) => {
        if (v && !plain[p]) rest = true;
        return plain[p] ? 0 : v;
      });
      for (let p = 0; p < hole.length; p++) if (plain[p]) for (let k = p * 3; k < p * 3 + 3; k++) rgb[k] = flat.rgb[k];
      hole = bits.hole;
    }
  }
  if (rest) {
    // Both ways tried on the piece half as big.
    const small = half(bits);
    const smallLines: Piece = { ...small, rgb: small.rgb.slice() };
    if (!fillWithBits(small) || !fillAlongLines(smallLines, 0.65)) return null;
    const { way, wrong } = betterWay(small, smallLines);
    const at = (p: number) => Math.min(small.h - 1, Math.floor(p / w) >> 1) * small.w + Math.min(small.w - 1, (p % w) >> 1);
    // The strokes that come out on both sides of the letters first, where
    // the drawing is not one that bits of it put back dot for dot.
    const was = rgb.slice();
    const drawn = joinStrokes(bits);
    if (drawn) {
      hole = hole.map((v, p) => {
        if (!v || !drawn[p]) return v;
        if (wrong[at(p)] > REGULAR) return 0;
        for (let k = p * 3; k < p * 3 + 3; k++) rgb[k] = was[k];
        return 1;
      });
      bits.hole = hole;
      rest = hole.includes(1);
    }
    if (rest) {
      const lines: Piece = { w, h, rgb: rgb.slice(), hole };
      if (!fillWithBits(bits) || !fillAlongLines(lines)) return null;
      const share = around(way, small.w, small.h, 2);
      for (let p = 0; p < hole.length; p++) {
        if (!hole[p]) continue;
        const f = share[at(p)];
        for (let k = p * 3; k < p * 3 + 3; k++) rgb[k] += (lines.rgb[k] - rgb[k]) * f;
      }
    }
  }
  const out = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p++) {
    out[p * 4] = rgb[p * 3];
    out[p * 4 + 1] = rgb[p * 3 + 1];
    out[p * 4 + 2] = rgb[p * 3 + 2];
    out[p * 4 + 3] = 255;
  }
  return { data: out, width: w, height: h };
}
