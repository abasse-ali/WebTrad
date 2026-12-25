/**
 * Two ways of drawing what is behind letters that were taken off.
 *
 * With bits of the drawing around (`fillWithBits`): screen tones, hatching,
 * hair, bricks go on as they are, dot for dot. Along the lines
 * (`fillAlongLines`): the edge of a face, of a cape, a pen stroke goes on
 * straight and clean where nothing alike can be copied. `heal` tries both and
 * keeps the better one, place by place.
 */

/** A piece of drawing and the hole in it. */
export interface Piece {
  w: number;
  h: number;
  /** Colours, three per pixel. */
  rgb: Float32Array;
  /** 1 where the drawing is not known. */
  hole: Uint8Array;
}

/** How much lighter or darker a bit may be made to go on from what is next to it (a gradient). */
const SLACK = 14;

/** Pixels of the hole in the square of `r` pixels around each place, counted at once. */
function holesAround({ w, h, hole }: Piece, r: number): (x: number, y: number) => number {
  const sums = new Int32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += hole[y * w + x];
      sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1] + row;
    }
  }
  return (x, y) => {
    const x0 = Math.max(0, x - r);
    const y0 = Math.max(0, y - r);
    const x1 = Math.min(w, x + r + 1);
    const y1 = Math.min(h, y + r + 1);
    return sums[y1 * (w + 1) + x1] - sums[y0 * (w + 1) + x1] - sums[y1 * (w + 1) + x0] + sums[y0 * (w + 1) + x0];
  };
}

// --- with bits of the drawing around ---

/** The piece half as big: a pixel is known when half of those it stands for are. */
function halved(l: Piece): Piece {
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
          const q = Math.min(l.h - 1, y * 2 + dy) * l.w + Math.min(l.w - 1, x * 2 + dx);
          if (l.hole[q]) continue;
          r += l.rgb[q * 3];
          g += l.rgb[q * 3 + 1];
          b += l.rgb[q * 3 + 2];
          n++;
        }
      const p = y * w + x;
      if (n < 2) hole[p] = 1;
      if (n > 0) {
        rgb[p * 3] = r / n;
        rgb[p * 3 + 1] = g / n;
        rgb[p * 3 + 2] = b / n;
      }
    }
  return { w, h, rgb, hole };
}

/** Fills the hole from its sides inwards with the mean of what is next to it. */
function fillFlat(l: Piece): boolean {
  const { w, h, rgb } = l;
  const open = l.hole.slice();
  let left: number[] = [];
  for (let p = 0; p < open.length; p++) if (open[p]) left.push(p);
  if (left.length === open.length) return false;
  while (left.length > 0) {
    const done: number[] = [];
    const rest: number[] = [];
    for (const p of left) {
      const x = p % w;
      const y = (p - x) / w;
      let n = 0;
      let r = 0;
      let g = 0;
      let b = 0;
      for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++)
        for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) {
          const q = yy * w + xx;
          if (open[q]) continue;
          r += rgb[q * 3];
          g += rgb[q * 3 + 1];
          b += rgb[q * 3 + 2];
          n++;
        }
      if (n === 0) {
        rest.push(p);
        continue;
      }
      rgb[p * 3] = r / n;
      rgb[p * 3 + 1] = g / n;
      rgb[p * 3 + 2] = b / n;
      done.push(p);
    }
    for (const p of done) open[p] = 0;
    left = rest;
  }
  return true;
}

/** Evens out the colours inside the hole, its sides kept. */
function relax({ w, h, rgb, hole }: Piece, times: number): void {
  for (let t = 0; t < times; t++)
    for (let p = 0; p < hole.length; p++) {
      if (!hole[p]) continue;
      const x = p % w;
      const y = (p - x) / w;
      const a = x > 0 ? p - 1 : p;
      const b = x < w - 1 ? p + 1 : p;
      const c = y > 0 ? p - w : p;
      const d = y < h - 1 ? p + w : p;
      for (let k = 0; k < 3; k++) rgb[p * 3 + k] = (rgb[a * 3 + k] + rgb[b * 3 + k] + rgb[c * 3 + k] + rgb[d * 3 + k]) / 4;
    }
}

/** In the hole, what was found on the piece half as big, between its pixels. */
function fromSmaller(l: Piece, c: Piece): void {
  for (let p = 0; p < l.hole.length; p++) {
    if (!l.hole[p]) continue;
    const x = p % l.w;
    const fx = Math.max(0, Math.min(c.w - 1, (x - 0.5) / 2));
    const fy = Math.max(0, Math.min(c.h - 1, ((p - x) / l.w - 0.5) / 2));
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const x1 = Math.min(c.w - 1, x0 + 1);
    const y1 = Math.min(c.h - 1, y0 + 1);
    const u = fx - x0;
    const v = fy - y0;
    for (let k = 0; k < 3; k++)
      l.rgb[p * 3 + k] =
        (c.rgb[(y0 * c.w + x0) * 3 + k] * (1 - u) + c.rgb[(y0 * c.w + x1) * 3 + k] * u) * (1 - v) +
        (c.rgb[(y1 * c.w + x0) * 3 + k] * (1 - u) + c.rgb[(y1 * c.w + x1) * 3 + k] * u) * v;
  }
}

/** For the pixels in and around the hole, where the bit of the drawing that fits best is. */
type Match = Int32Array;

/** The place in a piece twice as big of one found in the smaller one, for the pixel `x`, `y` of the bigger. */
function doubled(match: Match, cw: number, x: number, y: number, w: number): number {
  const s = match[Math.min(match.length - 1, (y >> 1) * cw + Math.min(cw - 1, x >> 1))];
  if (s < 0) return -1;
  const cx = s % cw;
  return (((s - cx) / cw) * 2 + (y & 1)) * w + cx * 2 + (x & 1);
}

/**
 * On a small picture: every place takes what the best fitting bits of the
 * drawing say together, again and again, until it all agrees. Gives the big
 * shapes, a little soft.
 */
function agree(l: Piece, coarse: Match | null, cw: number, rounds: number, random: () => number): Match | null {
  const { w, h, rgb, hole } = l;
  const R = 3;
  const SEARCHES = 5;
  const size = w * h;
  const holes = holesAround(l, R);
  const whole = new Uint8Array(size);
  const sources: number[] = [];
  const targets: number[] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (holes(x, y) > 0) targets.push(p);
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
    if (coarse) {
      const s = doubled(coarse, cw, x, (t - x) / w, w);
      if (s >= 0 && s < size && whole[s]) match[t] = s;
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
      const back = pass === 1;
      const d = back ? 1 : -1;
      for (let n = 0; n < targets.length; n++) {
        const t = targets[back ? targets.length - 1 - n : n];
        const x = t % w;
        const y = (t - x) / w;
        // What fits next to the neighbour's bit often fits here.
        if (x + d >= 0 && x + d < w && match[t + d] >= 0) consider(t, x, y, match[t + d] - d);
        if (y + d >= 0 && y + d < h && match[t + d * w] >= 0) consider(t, x, y, match[t + d * w] - d * w);
        let rx = reachX;
        let ry = reachY;
        for (let k = 0; k < SEARCHES; k++) {
          const at = match[t];
          const mx = at % w;
          const sx = Math.round(mx + (random() * 2 - 1) * rx);
          const sy = Math.round((at - mx) / w + (random() * 2 - 1) * ry);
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
          const q = (match[t] + dy * w + dx) * 3;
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
 * On the picture as big as it is: bit after bit from the sides of the hole,
 * lines and edges first, each one copied from where the drawing looks the
 * most like what is already there. Dots fall in step with the dots next to
 * them; what was found on the small picture (`l` as it is given, `coarse`)
 * says where to look. Returns where each pixel of the hole was taken.
 */
function copyBits(l: Piece, coarse: Match | null, cw: number): Match | null {
  const { w, h, rgb, hole } = l;
  const R = 4;
  const SIDE = 2 * R + 1;
  /** What was found on the small picture counts this much, next to what is known around. */
  const GUIDE = 0.25;
  const size = w * h;
  const taken: Match = new Int32Array(size).fill(-1);
  const holes = holesAround(l, R);
  const whole = new Uint8Array(size);
  const sources: number[] = [];
  for (let y = R; y < h - R; y++)
    for (let x = R; x < w - R; x++)
      if (holes(x, y) === 0) {
        whole[y * w + x] = 1;
        sources.push(y * w + x);
      }
  if (sources.length < 30) return null;
  const guide = rgb.slice();
  const known = new Uint8Array(size);
  /** How sure each pixel is: those of the drawing, then less and less inwards. */
  const sure = new Float32Array(size);
  const lum = new Float32Array(size);
  let left = 0;
  for (let p = 0; p < size; p++) {
    known[p] = hole[p] ? 0 : 1;
    sure[p] = known[p];
    left += hole[p];
    lum[p] = rgb[p * 3] * 0.299 + rgb[p * 3 + 1] * 0.587 + rgb[p * 3 + 2] * 0.114;
  }

  // The side of the hole: its pixels, those to fill first ranked highest.
  const front: number[] = [];
  const spot = new Int32Array(size).fill(-1);
  const rank = new Float32Array(size);
  const rankOf = (p: number): number => {
    const x = p % w;
    const y = (p - x) / w;
    let c = 0;
    let n = 0;
    for (let yy = Math.max(0, y - R); yy <= Math.min(h - 1, y + R); yy++)
      for (let xx = Math.max(0, x - R); xx <= Math.min(w - 1, x + R); xx++) {
        c += sure[yy * w + xx];
        n++;
      }
    // The direction the hole lies in, and the strongest edge that runs into it.
    let nx = 0;
    let ny = 0;
    for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++)
      for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) {
        if (!known[yy * w + xx]) continue;
        nx += xx - x;
        ny += yy - y;
      }
    const far = Math.hypot(nx, ny) || 1;
    let edge = 0;
    for (let yy = Math.max(0, y - 2); yy <= Math.min(h - 2, y + 2); yy++)
      for (let xx = Math.max(0, x - 2); xx <= Math.min(w - 2, x + 2); xx++) {
        const q = yy * w + xx;
        if (!known[q] || !known[q + 1] || !known[q + w]) continue;
        const s = Math.abs(((lum[q + 1] - lum[q]) * ny - (lum[q + w] - lum[q]) * nx) / far);
        if (s > edge) edge = s;
      }
    return (c / n) * (0.08 + Math.min(1, edge / 90));
  };
  const put = (p: number) => {
    if (spot[p] < 0) {
      spot[p] = front.length;
      front.push(p);
    }
    rank[p] = rankOf(p);
  };
  const drop = (p: number) => {
    const at = spot[p];
    if (at < 0) return;
    const last = front.pop()!;
    if (last !== p) {
      front[at] = last;
      spot[last] = at;
    }
    spot[p] = -1;
  };
  const onSide = (p: number) => {
    const x = p % w;
    return (x > 0 && known[p - 1]) || (x < w - 1 && known[p + 1]) || (p >= w && known[p - w]) || (p + w < size && known[p + w]);
  };
  for (let p = 0; p < size; p++) if (!known[p] && onSide(p)) put(p);

  const here = new Int32Array(SIDE * SIDE);
  const hereRgb = new Float32Array(SIDE * SIDE * 3);
  const open = new Int32Array(SIDE * SIDE);
  const openRgb = new Float32Array(SIDE * SIDE * 3);
  const seen = new Int32Array(size);
  const sample = Math.max(1, Math.floor(sources.length / 900));
  let turn = 0;
  while (left > 0 && front.length > 0) {
    let t = front[0];
    let top = -1;
    for (const p of front)
      if (rank[p] > top) {
        top = rank[p];
        t = p;
      }
    const tx = t % w;
    const ty = (t - tx) / w;
    let kn = 0;
    let un = 0;
    let c = 0;
    for (let yy = Math.max(0, ty - R); yy <= Math.min(h - 1, ty + R); yy++)
      for (let xx = Math.max(0, tx - R); xx <= Math.min(w - 1, tx + R); xx++) {
        const q = yy * w + xx;
        c += sure[q];
        if (known[q]) {
          here[kn] = q - t;
          for (let k = 0; k < 3; k++) hereRgb[kn * 3 + k] = rgb[q * 3 + k];
          kn++;
        } else {
          open[un] = q - t;
          for (let k = 0; k < 3; k++) openRgb[un * 3 + k] = guide[q * 3 + k];
          un++;
        }
      }
    c /= kn + un;
    turn++;
    let best = -1;
    let bestCost = Infinity;
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    const room = kn * SLACK * SLACK * 3;
    const guided = (GUIDE * kn) / Math.max(1, un);
    const cut = (m: number) => Math.max(-SLACK, Math.min(SLACK, m / kn));
    const consider = (s: number) => {
      if (s < 0 || s >= size || !whole[s] || seen[s] === turn) return;
      seen[s] = turn;
      let sum = 0;
      let m0 = 0;
      let m1 = 0;
      let m2 = 0;
      const stop = bestCost + room;
      for (let k = 0, i = 0; k < kn; k++, i += 3) {
        const j = (s + here[k]) * 3;
        const r = hereRgb[i] - rgb[j];
        const g = hereRgb[i + 1] - rgb[j + 1];
        const v = hereRgb[i + 2] - rgb[j + 2];
        sum += r * r + g * g + v * v;
        m0 += r;
        m1 += g;
        m2 += v;
        if (sum > stop) return;
      }
      // The same bit, a little lighter or darker (not for nothing).
      const o0 = cut(m0);
      const o1 = cut(m1);
      const o2 = cut(m2);
      sum += kn * (o0 * o0 + o1 * o1 + o2 * o2) * 1.15 - 2 * (o0 * m0 + o1 * m1 + o2 * m2);
      if (sum >= bestCost) return;
      let far = 0;
      for (let k = 0, i = 0; k < un; k++, i += 3) {
        const j = (s + open[k]) * 3;
        const r = openRgb[i] - rgb[j] - o0;
        const g = openRgb[i + 1] - rgb[j + 1] - o1;
        const v = openRgb[i + 2] - rgb[j + 2] - o2;
        far += r * r + g * g + v * v;
      }
      const sx = s % w;
      sum = (sum + far * guided) * (1 + (Math.abs(sx - tx) + Math.abs((s - sx) / w - ty)) * 0.0005);
      if (sum < bestCost) {
        bestCost = sum;
        best = s;
        b0 = o0;
        b1 = o1;
        b2 = o2;
      }
    };
    const around = (s: number, reach: number) => {
      const sx = s % w;
      const sy = (s - sx) / w;
      for (let yy = Math.max(R, sy - reach); yy <= Math.min(h - R - 1, sy + reach); yy++)
        for (let xx = Math.max(R, sx - reach); xx <= Math.min(w - R - 1, sx + reach); xx++) consider(yy * w + xx);
    };
    // What goes on from the bits put next to it, then what the small picture says.
    for (let k = 0; k < kn; k++) {
      const s = taken[t + here[k]];
      if (s >= 0) consider(s - here[k]);
    }
    if (coarse) {
      const looked: number[] = [];
      for (const [dx, dy] of [[0, 0], [R, 0], [-R, 0], [0, R], [0, -R]]) {
        const xx = tx + dx;
        const yy = ty + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const s = doubled(coarse, cw, xx, yy, w);
        if (s < 0) continue;
        const at = s - dy * w - dx;
        if (looked.some((o) => Math.abs((o % w) - (at % w)) <= 1 && Math.abs(Math.floor(o / w) - Math.floor(at / w)) <= 1)) continue;
        looked.push(at);
        around(at, looked.length === 1 ? 4 : 2);
      }
    }
    if (best < 0) for (let k = 0; k < sources.length; k += sample) consider(sources[k]);
    if (best < 0) return null;
    around(best, 2);
    for (let k = 0; k < un; k++) {
      const q = t + open[k];
      const j = (best + open[k]) * 3;
      rgb[q * 3] = rgb[j] + b0;
      rgb[q * 3 + 1] = rgb[j + 1] + b1;
      rgb[q * 3 + 2] = rgb[j + 2] + b2;
      lum[q] = rgb[q * 3] * 0.299 + rgb[q * 3 + 1] * 0.587 + rgb[q * 3 + 2] * 0.114;
      known[q] = 1;
      sure[q] = c;
      taken[q] = best + open[k];
      drop(q);
      left--;
    }
    for (let yy = Math.max(0, ty - R - 2); yy <= Math.min(h - 1, ty + R + 2); yy++)
      for (let xx = Math.max(0, tx - R - 2); xx <= Math.min(w - 1, tx + R + 2); xx++) {
        const q = yy * w + xx;
        if (!known[q] && onSide(q)) put(q);
      }
  }
  return taken;
}

/** The joins between the bits copied: each pixel takes what those over it say, the best fitting ones most. */
function joinBits(l: Piece, taken: Match): void {
  const { w, h, rgb, hole } = l;
  const R = 3;
  const size = w * h;
  const holes = holesAround(l, R);
  const whole = new Uint8Array(size);
  const targets: number[] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (holes(x, y) > 0) targets.push(y * w + x);
      else if (x >= R && y >= R && x < w - R && y < h - R) whole[y * w + x] = 1;
    }
  const match = new Int32Array(size).fill(-1);
  const cost = new Float32Array(size).fill(Infinity);
  const off = new Float32Array(size * 3);
  const consider = (t: number, x: number, y: number, s: number) => {
    let sum = 0;
    let m0 = 0;
    let m1 = 0;
    let m2 = 0;
    let n = 0;
    for (let dy = -R; dy <= R; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= h) continue;
      for (let dx = -R; dx <= R; dx++) {
        const xx = x + dx;
        if (xx < 0 || xx >= w) continue;
        const a = (yy * w + xx) * 3;
        const b = (s + dy * w + dx) * 3;
        const r = rgb[a] - rgb[b];
        const g = rgb[a + 1] - rgb[b + 1];
        const v = rgb[a + 2] - rgb[b + 2];
        sum += r * r + g * g + v * v;
        m0 += r;
        m1 += g;
        m2 += v;
        n++;
      }
      if (sum - n * SLACK * SLACK * 3 > cost[t]) return;
    }
    const cut = (m: number) => Math.max(-SLACK, Math.min(SLACK, m / n));
    const o0 = cut(m0);
    const o1 = cut(m1);
    const o2 = cut(m2);
    sum += n * (o0 * o0 + o1 * o1 + o2 * o2) - 2 * (o0 * m0 + o1 * m1 + o2 * m2);
    if (sum >= cost[t]) return;
    cost[t] = sum;
    match[t] = s;
    off[t * 3] = o0;
    off[t * 3 + 1] = o1;
    off[t * 3 + 2] = o2;
  };
  for (const t of targets) {
    const x = t % w;
    if (taken[t] >= 0 && whole[taken[t]]) consider(t, x, (t - x) / w, taken[t]);
  }
  for (const d of [-1, 1])
    for (let n = 0; n < targets.length; n++) {
      const t = targets[d === 1 ? targets.length - 1 - n : n];
      const x = t % w;
      const y = (t - x) / w;
      for (const [step, inside] of [[d, x + d >= 0 && x + d < w], [d * w, y + d >= 0 && y + d < h]] as const) {
        if (!inside) continue;
        const s = match[t + step] - step;
        if (match[t + step] >= 0 && whole[s] && s !== match[t]) consider(t, x, y, s);
      }
    }
  const costs = targets.map((t) => cost[t]).filter((v) => v < Infinity).sort((a, b) => a - b);
  if (costs.length === 0) return;
  const typical = Math.max(60, costs[costs.length >> 1]);
  const total = new Float32Array(size * 3);
  const weight = new Float32Array(size);
  for (const t of targets) {
    if (match[t] < 0) continue;
    const x = t % w;
    const y = (t - x) / w;
    const f = Math.exp(-cost[t] / typical) + 1e-5;
    for (let dy = -R; dy <= R; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= h) continue;
      for (let dx = -R; dx <= R; dx++) {
        const xx = x + dx;
        if (xx < 0 || xx >= w) continue;
        const p = yy * w + xx;
        if (!hole[p]) continue;
        const q = (match[t] + dy * w + dx) * 3;
        const g = f / (1 + (dx * dx + dy * dy) * 0.5);
        for (let k = 0; k < 3; k++) total[p * 3 + k] += (rgb[q + k] + off[t * 3 + k]) * g;
        weight[p] += g;
      }
    }
  }
  for (const t of targets) {
    if (!hole[t]) continue;
    if (weight[t] > 0) for (let k = 0; k < 3; k++) rgb[t * 3 + k] = total[t * 3 + k] / weight[t];
    if (match[t] >= 0) taken[t] = match[t];
  }
}

/**
 * Fills the hole with the bits of the drawing around that fit best: first on
 * the picture made small, for its big shapes, then as big as it is, dot for
 * dot. False when nothing around is known.
 */
export function fillWithBits(piece: Piece): boolean {
  const levels: Piece[] = [piece];
  // Down to where the hole is a pixel or two wide.
  while (levels.length < 6) {
    const l = levels[levels.length - 1];
    if (!l.hole.includes(1) || Math.min(l.w, l.h) < 12) break;
    levels.push(halved(l));
  }
  const smallest = levels[levels.length - 1];
  if (!fillFlat(smallest)) return false;
  relax(smallest, 24);
  let seed = 20261225;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  let match: Match | null = null;
  let mw = 0;
  for (let k = levels.length - 1; k >= 0; k--) {
    const l = levels[k];
    if (k < levels.length - 1) fromSmaller(l, levels[k + 1]);
    const copied: Match | null = k < 2 ? copyBits(l, match, mw) : null;
    if (copied) {
      joinBits(l, copied);
      match = copied;
    } else {
      relax(l, 2);
      match = agree(l, match, mw, k === 0 ? 1 : 4, random);
    }
    mw = l.w;
  }
  return true;
}

// --- along the lines ---

/** How far each pixel of the hole is from its sides. */
function depths({ w, h, hole }: Piece): Float32Array {
  const D = Math.SQRT2;
  const far = new Float32Array(w * h);
  for (let p = 0; p < far.length; p++) far[p] = hole[p] ? 1e6 : 0;
  for (const d of [-1, 1])
    for (let n = 0; n < far.length; n++) {
      const p = d === 1 ? far.length - 1 - n : n;
      if (!far[p]) continue;
      const x = p % w;
      const y = (p - x) / w;
      const row = y + d >= 0 && y + d < h;
      let v = far[p];
      if (x + d >= 0 && x + d < w) v = Math.min(v, far[p + d] + 1);
      if (row) {
        v = Math.min(v, far[p + d * w] + 1);
        if (x > 0) v = Math.min(v, far[p + d * w - 1] + D);
        if (x < w - 1) v = Math.min(v, far[p + d * w + 1] + D);
      }
      far[p] = v;
    }
  return far;
}

/**
 * Fills the hole from its sides inwards, the colours carried along the lines
 * and the edges that run into it (Bornemann and März, "Fast image inpainting
 * based on coherence transport"). `scale`: 1, less for a picture made small.
 */
export function fillAlongLines(l: Piece, scale = 1): boolean {
  const { w, h, rgb, hole } = l;
  const size = w * h;
  /** Where colours are taken, how soft the picture is made to see its edges, and how widely their direction is measured. */
  const reach = Math.max(3, 5 * scale);
  const soft = 1.4 * scale;
  const wide = 4 * scale;
  const SHARP = 25;
  const far = depths(l);
  const order: number[] = [];
  for (let p = 0; p < size; p++) if (hole[p]) order.push(p);
  if (order.length === size) return false;
  order.sort((a, b) => far[a] - far[b]);
  const known = new Uint8Array(size);
  for (let p = 0; p < size; p++) known[p] = hole[p] ? 0 : 1;

  // The edges of the picture made softer, from its known pixels only.
  const sr = Math.ceil(soft * 2);
  const softly = Float32Array.from({ length: 2 * sr + 1 }, (_, d) => Math.exp(-((d - sr) ** 2) / (2 * soft * soft)));
  const calm = new Float32Array(size * 3);
  const across = new Float32Array(size * 3);
  const down = new Float32Array(size * 3);
  const soften = (p: number) => {
    const x = p % w;
    const y = (p - x) / w;
    let m = 0;
    let r = 0;
    let g = 0;
    let b = 0;
    for (let yy = Math.max(0, y - sr); yy <= Math.min(h - 1, y + sr); yy++)
      for (let xx = Math.max(0, x - sr); xx <= Math.min(w - 1, x + sr); xx++) {
        const q = yy * w + xx;
        if (!known[q]) continue;
        const f = softly[yy - y + sr] * softly[xx - x + sr];
        m += f;
        r += rgb[q * 3] * f;
        g += rgb[q * 3 + 1] * f;
        b += rgb[q * 3 + 2] * f;
      }
    if (m <= 0) return;
    calm[p * 3] = r / m;
    calm[p * 3 + 1] = g / m;
    calm[p * 3 + 2] = b / m;
  };
  const slope = (p: number) => {
    const x = p % w;
    const a = x > 0 && known[p - 1] ? p - 1 : p;
    const b = x < w - 1 && known[p + 1] ? p + 1 : p;
    const c = p >= w && known[p - w] ? p - w : p;
    const d = p + w < size && known[p + w] ? p + w : p;
    const fx = b === a ? 0 : 1 / (b - a);
    const fy = d === c ? 0 : w / (d - c);
    for (let k = 0; k < 3; k++) {
      across[p * 3 + k] = (calm[b * 3 + k] - calm[a * 3 + k]) * fx;
      down[p * 3 + k] = (calm[d * 3 + k] - calm[c * 3 + k]) * fy;
    }
  };
  const rr = Math.ceil(wide * 2);
  const side = 2 * rr + 1;
  const near: number[] = [];
  const marked = new Uint8Array(size);
  for (const p of order) {
    if (far[p] > 1.5) break;
    const x = p % w;
    const y = (p - x) / w;
    for (let yy = Math.max(0, y - rr - 2); yy <= Math.min(h - 1, y + rr + 2); yy++)
      for (let xx = Math.max(0, x - rr - 2); xx <= Math.min(w - 1, x + rr + 2); xx++) {
        const q = yy * w + xx;
        if (marked[q] || !known[q]) continue;
        marked[q] = 1;
        near.push(q);
      }
  }
  for (const p of near) soften(p);
  for (const p of near) slope(p);
  const widely = new Float32Array(side * side);
  for (let dy = -rr; dy <= rr; dy++) for (let dx = -rr; dx <= rr; dx++) widely[(dy + rr) * side + dx + rr] = Math.exp(-(dx * dx + dy * dy) / (2 * wide * wide));

  const e = Math.ceil(reach);
  for (let i = 0; i < order.length; ) {
    // Layer after layer: all the pixels of one from those before it.
    let j = i;
    const limit = far[order[i]] + 0.5;
    while (j < order.length && far[order[j]] <= limit) j++;
    for (let n = i; n < j; n++) {
      const p = order[n];
      const x = p % w;
      const y = (p - x) / w;
      // The direction the colours around change the least in, and how clear it is.
      let xx2 = 0;
      let xy2 = 0;
      let yy2 = 0;
      let m = 0;
      for (let yy = Math.max(0, y - rr); yy <= Math.min(h - 1, y + rr); yy++)
        for (let xx = Math.max(0, x - rr); xx <= Math.min(w - 1, x + rr); xx++) {
          const q = yy * w + xx;
          if (!known[q]) continue;
          const f = widely[(yy - y + rr) * side + xx - x + rr];
          m += f;
          for (let c = q * 3; c < q * 3 + 3; c++) {
            xx2 += f * across[c] * across[c];
            xy2 += f * across[c] * down[c];
            yy2 += f * down[c] * down[c];
          }
        }
      let cx = 0;
      let cy = 0;
      let clear = 1;
      const spread = m > 0 ? Math.sqrt((xx2 - yy2) ** 2 + 4 * xy2 * xy2) / m : 0;
      if (spread > 1e-6) {
        const least = ((xx2 + yy2) / m - spread) / 2;
        let vx = xy2 / m;
        let vy = least - xx2 / m;
        if (Math.abs(vx) + Math.abs(vy) < 1e-9) {
          vx = xx2 <= yy2 ? 1 : 0;
          vy = 1 - vx;
        }
        const n2 = Math.hypot(vx, vy);
        cx = vx / n2;
        cy = vy / n2;
        clear = 1 + SHARP * Math.exp(-81 / (spread * spread));
      }
      const thin = (clear * clear) / (2 * reach * reach);
      let sum = 0;
      let r = 0;
      let g = 0;
      let b = 0;
      for (let dy = -e; dy <= e; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -e; dx <= e; dx++) {
          const xx = x + dx;
          const d2 = dx * dx + dy * dy;
          if (xx < 0 || xx >= w || d2 === 0 || d2 > reach * reach) continue;
          const q = yy * w + xx;
          if (!known[q]) continue;
          const beside = cx * dy - cy * dx;
          const f = Math.exp(-thin * beside * beside) / Math.sqrt(d2);
          sum += f;
          r += rgb[q * 3] * f;
          g += rgb[q * 3 + 1] * f;
          b += rgb[q * 3 + 2] * f;
        }
      }
      if (sum <= 0) continue;
      rgb[p * 3] = r / sum;
      rgb[p * 3 + 1] = g / sum;
      rgb[p * 3 + 2] = b / sum;
    }
    for (let n = i; n < j; n++) known[order[n]] = 1;
    for (let n = i; n < j; n++) soften(order[n]);
    for (let n = i; n < j; n++) slope(order[n]);
    i = j;
  }
  evenOut(l);
  return true;
}

/**
 * Evens out the inside of the hole between its strong edges: where the two
 * sides of a gradient met in the middle, one goes on smoothly into the other.
 */
export function evenOut(l: Piece, times = 60): void {
  const { w, h, rgb, hole } = l;
  const STRONG = 40;
  const at: number[] = [];
  for (let p = 0; p < hole.length; p++) if (hole[p]) at.push(p);
  // How freely the colours go to the pixel on the right, and to the one below.
  const right = new Float32Array(w * h);
  const below = new Float32Array(w * h);
  const freely = (a: number, b: number) => {
    const d = Math.abs(rgb[a * 3] - rgb[b * 3]) + Math.abs(rgb[a * 3 + 1] - rgb[b * 3 + 1]) + Math.abs(rgb[a * 3 + 2] - rgb[b * 3 + 2]);
    return d < STRONG ? 1 : (STRONG / d) ** 4 * 0.2;
  };
  for (let p = 0; p < hole.length; p++) {
    if (p % w < w - 1 && (hole[p] || hole[p + 1])) right[p] = freely(p, p + 1);
    if (p + w < hole.length && (hole[p] || hole[p + w])) below[p] = freely(p, p + w);
  }
  for (let t = 0; t < times; t++)
    for (let n = 0; n < at.length; n++) {
      const p = at[t % 2 === 1 ? at.length - 1 - n : n];
      const x = p % w;
      const a = x > 0 ? right[p - 1] : 0;
      const b = right[p];
      const c = p >= w ? below[p - w] : 0;
      const d = below[p];
      const sum = a + b + c + d;
      if (sum < 1e-6) continue;
      const i = p * 3;
      for (let k = i; k < i + 3; k++) {
        let v = 0;
        if (a) v += a * rgb[k - 3];
        if (b) v += b * rgb[k + 3];
        if (c) v += c * rgb[k - w * 3];
        if (d) v += d * rgb[k + w * 3];
        // (A step further than the mean: it settles far sooner.)
        rgb[k] += 1.7 * (v / sum - rgb[k]);
      }
    }
  for (const p of at) for (let k = p * 3; k < p * 3 + 3; k++) rgb[k] = Math.max(0, Math.min(255, rgb[k]));
}

/**
 * Fills the hole of a plain or softly shaded drawing: its sides, evened out,
 * on the picture made small first (a gradient goes all the way through).
 */
export function fillPlain(l: Piece): boolean {
  const smaller = Math.min(l.w, l.h) >= 32 ? halved(l) : null;
  if (smaller && fillPlain(smaller)) {
    fromSmaller(l, smaller);
    evenOut(l, 16);
    return true;
  }
  if (!fillFlat(l)) return false;
  evenOut(l);
  return true;
}
