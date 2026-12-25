/**
 * Drawing put back where letters were taken off.
 *
 * The hole is first filled smoothly from its sides, on the picture made very
 * small (where it is a pixel or two wide), then, size after size, with the
 * bits of the drawing around that fit best: a gradient goes on as a gradient,
 * hair as hair, an edge crosses the text straight. Filling from the nearest
 * pixels alone left smudges, and carrying edges through pixel by pixel left
 * streaks over faces and skies.
 */
import type { Pixels } from './imageproc';
import type { Box } from './text';

/** Half the side of the bits compared (7 × 7 pixels). */
const R = 3;

interface Level {
  w: number;
  h: number;
  /** Colours, three per pixel. */
  rgb: Float32Array;
  hole: Uint8Array;
}

/** The picture half as big: a pixel is known when any of the four it stands for is. */
function halved(l: Level): Level {
  const w = Math.max(1, l.w >> 1);
  const h = Math.max(1, l.h >> 1);
  const rgb = new Float32Array(w * h * 3);
  const hole = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let n = 0;
      let r = 0;
      let g = 0;
      let b = 0;
      for (let dy = 0; dy < 2; dy++)
        for (let dx = 0; dx < 2; dx++) {
          const xx = Math.min(l.w - 1, x * 2 + dx);
          const yy = Math.min(l.h - 1, y * 2 + dy);
          const q = yy * l.w + xx;
          if (l.hole[q]) continue;
          r += l.rgb[q * 3];
          g += l.rgb[q * 3 + 1];
          b += l.rgb[q * 3 + 2];
          n++;
        }
      const p = y * w + x;
      if (n === 0) hole[p] = 1;
      else {
        rgb[p * 3] = r / n;
        rgb[p * 3 + 1] = g / n;
        rgb[p * 3 + 2] = b / n;
      }
    }
  return { w, h, rgb, hole };
}

/** Fills the hole of the smallest picture from its sides inwards, then evens it out. */
function smooth(l: Level): boolean {
  const { w, h, rgb } = l;
  const open = l.hole.slice();
  let left = 0;
  for (const v of open) left += v;
  if (left === open.length) return false;
  while (left > 0) {
    const done: number[] = [];
    for (let p = 0; p < open.length; p++) {
      if (!open[p]) continue;
      const x = p % w;
      const y = (p - x) / w;
      let n = 0;
      const c = [0, 0, 0];
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const q = yy * w + xx;
          if (open[q]) continue;
          for (let k = 0; k < 3; k++) c[k] += rgb[q * 3 + k];
          n++;
        }
      if (n === 0) continue;
      for (let k = 0; k < 3; k++) rgb[p * 3 + k] = c[k] / n;
      done.push(p);
    }
    for (const p of done) open[p] = 0;
    left -= done.length;
  }
  relax(l, 24);
  return true;
}

/** Evens out the colours inside the hole, its sides kept. */
function relax(l: Level, times: number): void {
  const { w, h, rgb, hole } = l;
  for (let t = 0; t < times; t++)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (!hole[p]) continue;
        const a = x > 0 ? p - 1 : p;
        const b = x < w - 1 ? p + 1 : p;
        const c = y > 0 ? p - w : p;
        const d = y < h - 1 ? p + w : p;
        for (let k = 0; k < 3; k++) rgb[p * 3 + k] = (rgb[a * 3 + k] + rgb[b * 3 + k] + rgb[c * 3 + k] + rgb[d * 3 + k]) / 4;
      }
}

/** For the pixels around and in the hole, where the bit of the drawing that fits best is. */
type Match = Int32Array;

/**
 * Fills the hole of `l` with the best fitting bits of the drawing around it,
 * starting from the places found on the picture half as big.
 */
function patch(l: Level, coarse: Match | null, cw: number, rounds: number, searches: number, random: () => number): Match | null {
  const { w, h, rgb, hole } = l;
  const size = w * h;
  // Bits that can be copied: whole ones, no pixel of the hole in them.
  const sums = new Int32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += hole[y * w + x];
      sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1] + row;
    }
  }
  const holesIn = (x: number, y: number) => {
    const x0 = Math.max(0, x - R);
    const y0 = Math.max(0, y - R);
    const x1 = Math.min(w, x + R + 1);
    const y1 = Math.min(h, y + R + 1);
    return sums[y1 * (w + 1) + x1] - sums[y0 * (w + 1) + x1] - sums[y1 * (w + 1) + x0] + sums[y0 * (w + 1) + x0];
  };
  const whole = new Uint8Array(size);
  const sources: number[] = [];
  const targets: number[] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (holesIn(x, y) > 0) targets.push(p);
      else if (x >= R && y >= R && x < w - R && y < h - R) {
        whole[p] = 1;
        sources.push(p);
      }
    }
  if (sources.length < 40) return null;
  const match: Match = new Int32Array(size).fill(-1);
  const cost = new Float32Array(size).fill(Infinity);
  const reachX = Math.max(24, Math.min(w, 150));
  const reachY = Math.max(24, Math.min(h, 150));
  /** How badly the bit around `s` fits around `t`; stops once worse than `best`. */
  const misfit = (tx: number, ty: number, s: number, best: number): number => {
    let sum = 0;
    for (let dy = -R; dy <= R; dy++) {
      const yy = ty + dy;
      if (yy < 0 || yy >= h) continue;
      let a = (yy * w + Math.max(0, tx - R)) * 3;
      const from = tx - R < 0 ? R - tx : 0;
      const to = tx + R >= w ? w - 1 - tx + R : 2 * R;
      let b = (s + dy * w - R + from) * 3;
      for (let k = from; k <= to; k++, a += 3, b += 3) {
        const r = rgb[a] - rgb[b];
        const g = rgb[a + 1] - rgb[b + 1];
        const v = rgb[a + 2] - rgb[b + 2];
        sum += r * r + g * g + v * v;
      }
      if (sum >= best) return Infinity;
    }
    // Between bits that fit alike, the closer one.
    const sx = s % w;
    const sy = (s - sx) / w;
    return sum * (1 + (Math.abs(sx - tx) + Math.abs(sy - ty)) * 0.002);
  };
  const consider = (t: number, tx: number, ty: number, s: number) => {
    if (s < 0 || s >= size || !whole[s] || s === match[t]) return;
    const c = misfit(tx, ty, s, cost[t]);
    if (c < cost[t]) {
      cost[t] = c;
      match[t] = s;
    }
  };
  for (const t of targets) {
    const x = t % w;
    const y = (t - x) / w;
    if (coarse) {
      const c = coarse[Math.min(coarse.length - 1, (y >> 1) * cw + Math.min(cw - 1, x >> 1))];
      if (c >= 0) {
        const cx = c % cw;
        const s = (((c - cx) / cw) * 2 + (y & 1)) * w + cx * 2 + (x & 1);
        if (s < size && whole[s]) match[t] = s;
      }
    }
    if (match[t] < 0) match[t] = sources[Math.floor(random() * sources.length)];
  }
  const total = new Float32Array(size * 3);
  const weight = new Float32Array(size);
  for (let round = 0; round < rounds; round++) {
    // The hole changed: what each match is worth now.
    for (const t of targets) {
      const x = t % w;
      cost[t] = misfit(x, (t - x) / w, match[t], Infinity);
    }
    for (let pass = 0; pass < 2; pass++) {
      const back = pass % 2 === 1;
      for (let n = 0; n < targets.length; n++) {
        const t = targets[back ? targets.length - 1 - n : n];
        const x = t % w;
        const y = (t - x) / w;
        const d = back ? 1 : -1;
        // What fits next to the neighbour's bit often fits here.
        if (x + d >= 0 && x + d < w && match[t + d] >= 0) consider(t, x, y, match[t + d] - d);
        if (y + d >= 0 && y + d < h && match[t + d * w] >= 0) consider(t, x, y, match[t + d * w] - d * w);
        let rx = reachX;
        let ry = reachY;
        for (let k = 0; k < searches; k++) {
          const at = match[t];
          const mx = at % w;
          const my = (at - mx) / w;
          const sx = Math.round(mx + (random() * 2 - 1) * rx);
          const sy = Math.round(my + (random() * 2 - 1) * ry);
          if (sx >= R && sy >= R && sx < w - R && sy < h - R) consider(t, x, y, sy * w + sx);
          rx = Math.max(1.5, rx * 0.4);
          ry = Math.max(1.5, ry * 0.4);
        }
      }
    }
    // Each pixel of the hole takes what the bits over it say, the best fitting ones most.
    const sorted = targets.map((t) => cost[t]).sort((a, b) => a - b);
    const typical = Math.max(60, sorted[Math.floor(sorted.length * 0.5)]);
    total.fill(0);
    weight.fill(0);
    for (const t of targets) {
      const s = match[t];
      const x = t % w;
      const y = (t - x) / w;
      const f = Math.exp(-cost[t] / typical) + 1e-4;
      for (let dy = -R; dy <= R; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -R; dx <= R; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const p = yy * w + xx;
          if (!hole[p]) continue;
          const q = (s + dy * w + dx) * 3;
          // The middle of a bit counts more than its corners.
          const g = f / (1 + (dx * dx + dy * dy) * 0.35);
          total[p * 3] += rgb[q] * g;
          total[p * 3 + 1] += rgb[q + 1] * g;
          total[p * 3 + 2] += rgb[q + 2] * g;
          weight[p] += g;
        }
      }
    }
    for (const t of targets) {
      if (!hole[t] || weight[t] <= 0) continue;
      for (let k = 0; k < 3; k++) rgb[t * 3 + k] = total[t * 3 + k] / weight[t];
    }
  }
  return match;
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
  const levels: Level[] = [{ w, h, rgb, hole }];
  // Down to where the hole is a pixel or two wide.
  while (levels.length < 6) {
    const l = levels[levels.length - 1];
    let n = 0;
    for (const v of l.hole) n += v;
    if (n === 0 || Math.min(l.w, l.h) < 12) break;
    levels.push(halved(l));
  }
  if (!smooth(levels[levels.length - 1])) return null;
  let seed = 20261225;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  let match: Match | null = null;
  let mw = 0;
  for (let k = levels.length - 1; k >= 0; k--) {
    const l = levels[k];
    if (k < levels.length - 1) {
      // From the smaller picture: what was found there, between its pixels.
      const c = levels[k + 1];
      for (let p = 0; p < l.hole.length; p++) {
        if (!l.hole[p]) continue;
        const px0 = p % l.w;
        const fx = Math.max(0, Math.min(c.w - 1, (px0 - 0.5) / 2));
        const fy = Math.max(0, Math.min(c.h - 1, ((p - px0) / l.w - 0.5) / 2));
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const x1 = Math.min(c.w - 1, x0 + 1);
        const y1 = Math.min(c.h - 1, y0 + 1);
        const u = fx - x0;
        const v = fy - y0;
        for (let q = 0; q < 3; q++)
          l.rgb[p * 3 + q] =
            (c.rgb[(y0 * c.w + x0) * 3 + q] * (1 - u) + c.rgb[(y0 * c.w + x1) * 3 + q] * u) * (1 - v) +
            (c.rgb[(y1 * c.w + x0) * 3 + q] * (1 - u) + c.rgb[(y1 * c.w + x1) * 3 + q] * u) * v;
      }
      relax(l, 2);
    }
    const found = patch(l, match, mw, k === 0 ? 1 : k === 1 ? 2 : 4, k === 0 ? 2 : 5, random);
    match = found;
    mw = l.w;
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
