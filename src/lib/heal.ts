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

/** The same all over the letters, on a drawing this busy: a tone, or hatching. */
const TONE = 7;
const BUSY = 12;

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
 * `rim`: what may be left of an outline there, that is no drawing to judge by.
 */
function betterWay(bits: Piece, lines: Piece, rim?: Uint8Array): { way: Float32Array; wrong: Float32Array } {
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
      if (rim?.[p]) continue;
      tried[p]++;
      n++;
    }
    if (n < 30) {
      for (let p = 0; p < test.length; p++) if (!rim?.[p]) tried[p] -= test[p];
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
        if (!test[p] || rim?.[p]) continue;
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

/** Whether the hole is in a tone or in hatching: a busy drawing, that bits of it put back right (`wrong`: how wrong they are at a place). */
function isTone(l: Piece, wrong: (p: number) => number): boolean {
  const { w, h, hole } = l;
  let n = 0;
  let sum = 0;
  for (let p = 0; p < hole.length; p++) {
    if (!hole[p]) continue;
    n++;
    sum += wrong(p);
  }
  if (sum > n * TONE) return false;
  const steps = stepsOf(l);
  let free = 0;
  let busy = 0;
  for (let y = 0; y < h - 1; y++)
    for (let x = 0; x < w - 1; x++) {
      const p = y * w + x;
      if (hole[p] || hole[p + 1] || hole[p + w]) continue;
      free++;
      busy += steps[p];
    }
  return busy > free * BUSY;
}

function asPixels({ w, h, rgb }: Piece): Pixels {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p++) {
    data[p * 4] = rgb[p * 3];
    data[p * 4 + 1] = rgb[p * 3 + 1];
    data[p * 4 + 2] = rgb[p * 3 + 2];
    data[p * 4 + 3] = 255;
  }
  return { data, width: w, height: h };
}

/** How even the plain side of a border is, and how much the other side differs from it (sums over the three colours). */
const EVEN = 36;
const APART = 90;

/** The border of a panel, straight across a piece. */
interface Border {
  /** Up and down, or from side to side. */
  upright: boolean;
  /** The first pixel, across or down, of what is beyond it. */
  at: number;
  /** The plain colour on one side of it, and which side that is. */
  plain: number[];
  before: boolean;
}

/** The sides of a piece cut along a border, with its plain colour: another one may stop there. */
interface Ends {
  left?: number[];
  right?: number[];
  top?: number[];
  bottom?: number[];
}

/**
 * The border of a panel that goes under the letters. On one side of it a plain
 * colour (the paper between two panels, their black frame), on the other the
 * drawing, all along what is known of it. Null without any. (`wide`: where
 * what is left of an outline may hide it.)
 */
function borderUnder({ w, h, rgb, hole }: Piece, wide: Uint8Array | undefined, ends: Ends): Border | null {
  let best: Border | null = null;
  let most = 0;
  for (const upright of [false, true]) {
    // Along the border, and across it.
    const [long, deep] = upright ? [h, w] : [w, h];
    const index = (along: number, across: number) => (upright ? along * w + across : across * w + along);
    const off = (p: number, c: number[]) => Math.abs(rgb[p * 3] - c[0]) + Math.abs(rgb[p * 3 + 1] - c[1]) + Math.abs(rgb[p * 3 + 2] - c[2]);
    for (let at = 3; at <= deep - 3; at++) {
      const known: number[] = [];
      let first = long;
      let last = -1;
      for (let a = 0; a < long; a++) {
        let free = true;
        for (let d = -3; d < 3; d++) if (hole[index(a, at + d)] || wide?.[index(a, at + d)]) free = false;
        if (free) known.push(a);
        if (hole[index(a, at - 1)] && hole[index(a, at)]) {
          first = Math.min(first, a);
          last = a;
        }
      }
      // It goes under them, and comes out on both sides (or stops at the
      // border of another panel).
      if (last - first < 6) continue;
      const before = known.filter((a) => a < first).length;
      const after = known.filter((a) => a > last).length;
      const stops = [first < 3 && before < 8 && (upright ? ends.top : ends.left), last > long - 4 && after < 8 && (upright ? ends.bottom : ends.right)].filter((c) => !!c);
      if (!stops.length && (before < 8 || after < 8)) continue;
      if (Math.max(before, after) < 8 || known.length < (stops.length ? 12 : 24)) continue;
      for (const side of [-1, 1]) {
        // The plain side: two pixels of it, a pixel away from the border.
        const [near, far, beyond] = side < 0 ? [at - 2, at - 3, at + 1] : [at + 1, at + 2, at - 2];
        const plain = [0, 1, 2].map((k) => known.map((a) => rgb[index(a, near) * 3 + k]).sort((p, q) => p - q)[known.length >> 1]);
        // (It runs into paper of its own colour.)
        if (stops.some((c) => c.reduce((s, v, k) => s + Math.abs(v - plain[k]), 0) > EVEN)) continue;
        let even = 0;
        let differ = 0;
        let sum = 0;
        for (const a of known) {
          if (off(index(a, near), plain) < EVEN && off(index(a, far), plain) < EVEN) even++;
          const d = off(index(a, beyond), plain);
          if (d > APART) differ++;
          sum += Math.min(200, off(index(a, side < 0 ? at : at - 1), plain)) - Math.min(200, off(index(a, side < 0 ? at - 1 : at), plain));
        }
        if (even < known.length * 0.94 || differ < known.length * 0.86) continue;
        // (Where the change is the sharpest: the exact place of the border.)
        const score = sum / known.length;
        if (score > most) {
          most = score;
          best = { upright, at, plain, before: side < 0 };
        }
      }
    }
  }
  return best;
}

/** A piece cut in two along the border of a panel, each side put back on its own: null when one of them cannot be. */
function healBothSides(px: Pixels, box: Box, hole: Uint8Array, wide: Uint8Array | undefined, border: Border, ends: Ends): Pixels | null {
  const { upright, at, plain, before } = border;
  const data = new Uint8ClampedArray(box.w * box.h * 4);
  const sides: Box[] = upright ? [{ x: 0, y: 0, w: at, h: box.h }, { x: at, y: 0, w: box.w - at, h: box.h }] : [{ x: 0, y: 0, w: box.w, h: at }, { x: 0, y: at, w: box.w, h: box.h - at }];
  for (const [n, s] of sides.entries()) {
    const cut = (mask: Uint8Array) => {
      const out = new Uint8Array(s.w * s.h);
      for (let y = 0; y < s.h; y++) out.set(mask.subarray((s.y + y) * box.w + s.x, (s.y + y) * box.w + s.x + s.w), y * s.w);
      return out;
    };
    const own = cut(hole);
    // Past its border the paper is no paper any more, but what is left there
    // of a white outline.
    if (wide && (n === 0) !== before) {
      const near = cut(wide);
      for (let p = 0; p < own.length; p++) {
        if (own[p] || !near[p]) continue;
        const i = ((box.y + s.y + Math.floor(p / s.w)) * px.width + box.x + s.x + (p % s.w)) * 4;
        if (Math.abs(px.data[i] - plain[0]) + Math.abs(px.data[i + 1] - plain[1]) + Math.abs(px.data[i + 2] - plain[2]) < APART) own[p] = 1;
      }
    }
    const place = { x: box.x + s.x, y: box.y + s.y, w: s.w, h: s.h };
    const done = own.includes(1) ? heal(px, place, own, wide && cut(wide), { ...ends, [upright ? (n ? 'left' : 'right') : n ? 'top' : 'bottom']: plain }) : null;
    if (!done && own.includes(1)) return null;
    for (let y = 0; y < s.h; y++) {
      const from = done ? y * s.w * 4 : ((place.y + y) * px.width + place.x) * 4;
      data.set((done ?? px).data.subarray(from, from + s.w * 4), ((s.y + y) * box.w + s.x) * 4);
    }
  }
  return { data, width: box.w, height: box.h };
}

/**
 * The pixels of `box` with those of `hole` (1, in the pixels of the box)
 * filled from the drawing around them. Null when nothing around is known.
 * `wide`: what goes away too on a tone or on hatching. That comes back dot
 * for dot: better take off too much there than leave some of an outline.
 */
export function heal(px: Pixels, box: Box, hole: Uint8Array, wide?: Uint8Array, ends: Ends = {}): Pixels | null {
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
  const border = borderUnder(bits, wide, ends);
  const both = border && healBothSides(px, box, hole, wide, border, ends);
  if (both) return both;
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
    const { way, wrong } = betterWay(small, smallLines, wide && half({ ...bits, hole: wide }).hole);
    const at = (p: number) => Math.min(small.h - 1, Math.floor(p / w) >> 1) * small.w + Math.min(small.w - 1, (p % w) >> 1);
    if (wide && isTone(bits, (p) => wrong[at(p)])) {
      bits.hole = hole.map((v, p) => (v || wide[p] ? 1 : 0));
      if (!fillWithBits(bits)) return null;
      return asPixels(bits);
    }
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
  return asPixels(bits);
}
