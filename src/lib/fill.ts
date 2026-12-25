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

// --- strokes joined again ---

/** The end of a stroke, or of the edge of a shape, that goes under the letters. */
interface End {
  x: number;
  y: number;
  /** Where it goes, into the hole. */
  dx: number;
  dy: number;
  /** Across it, towards its lighter side. */
  nx: number;
  ny: number;
  /** Its colours across it, from the darker side to the lighter one, `STEP` pixels apart. */
  across: Float32Array;
  /** How strong it is: the lighter side against the darker one. */
  strong: number;
}

/** How far on both sides of a stroke its colours are kept, and how closely. */
const WIDE = 4;
const STEP = 0.5;
const SIDES = (2 * WIDE) / STEP + 1;

/** How many pixels of a stroke are seen before it goes under the letters, at least. */
const SEEN = 4;

/** How far each pixel of the drawing is from the hole, up to `most`. */
function fromHole({ w, h, hole }: Piece, most: number): Float32Array {
  const far = depths({ w, h, rgb: new Float32Array(0), hole: hole.map((v) => 1 - v) });
  for (let p = 0; p < far.length; p++) if (far[p] > most) far[p] = most;
  return far;
}

/** The ends of the strokes and of the edges around the hole. */
function endsAround(l: Piece, lum: Float32Array): End[] {
  const { w, h, rgb, hole } = l;
  const far = fromHole(l, 12);
  const R = 6;
  const near = Float32Array.from({ length: (2 * R + 1) ** 2 }, (_, k) => Math.exp(-(((k % (2 * R + 1)) - R) ** 2 + (Math.floor(k / (2 * R + 1)) - R) ** 2) / (2 * 3 * 3)));
  /** The slope of the light at a pixel whose neighbours are all known. */
  const slope = (x: number, y: number): [number, number] | null => {
    if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) return null;
    const p = y * w + x;
    if (hole[p] || hole[p - 1] || hole[p + 1] || hole[p - w] || hole[p + w]) return null;
    return [(lum[p + 1] - lum[p - 1]) / 2, (lum[p + w] - lum[p - w]) / 2];
  };
  const sx = new Float32Array(w * h);
  const sy = new Float32Array(w * h);
  const ok = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      if (far[y * w + x] > 10) continue;
      const s = slope(x, y);
      if (!s) continue;
      const p = y * w + x;
      sx[p] = s[0];
      sy[p] = s[1];
      ok[p] = 1;
    }
  const at = (v: Float32Array, x: number, y: number, k = 0, n = 1): number => {
    const x0 = Math.max(0, Math.min(w - 2, Math.floor(x)));
    const y0 = Math.max(0, Math.min(h - 2, Math.floor(y)));
    const fx = Math.max(0, Math.min(1, x - x0));
    const fy = Math.max(0, Math.min(1, y - y0));
    const p = y0 * w + x0;
    return (v[p * n + k] * (1 - fx) + v[(p + 1) * n + k] * fx) * (1 - fy) + (v[(p + w) * n + k] * (1 - fx) + v[(p + w + 1) * n + k] * fx) * fy;
  };
  const known = (x: number, y: number): boolean => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    if (x0 < 0 || y0 < 0 || x0 >= w - 1 || y0 >= h - 1) return false;
    const p = y0 * w + x0;
    return !hole[p] && !hole[p + 1] && !hole[p + w] && !hole[p + w + 1];
  };
  const inHole = (x: number, y: number): boolean => {
    const xx = Math.round(x);
    const yy = Math.round(y);
    return xx >= 0 && yy >= 0 && xx < w && yy < h && hole[yy * w + xx] === 1;
  };
  const out: End[] = [];
  for (let y = 2; y < h - 2; y++)
    for (let x = 2; x < w - 2; x++) {
      const p = y * w + x;
      if (far[p] <= 1.2 || far[p] > 2.6 || !ok[p]) continue;
      const here = Math.hypot(sx[p], sy[p]);
      if (here < 3) continue;
      // The way the light changes the most around, and how much that is the same everywhere.
      let a = 0;
      let b = 0;
      let c = 0;
      for (let yy = Math.max(0, y - R); yy <= Math.min(h - 1, y + R); yy++)
        for (let xx = Math.max(0, x - R); xx <= Math.min(w - 1, x + R); xx++) {
          const q = yy * w + xx;
          if (!ok[q]) continue;
          const f = near[(yy - y + R) * (2 * R + 1) + xx - x + R];
          a += f * sx[q] * sx[q];
          b += f * sx[q] * sy[q];
          c += f * sy[q] * sy[q];
        }
      const turn = 0.5 * Math.atan2(2 * b, a - c);
      const spread = Math.sqrt((a - c) ** 2 + 4 * b * b);
      if (spread < (a + c) * 0.6) continue;
      let nx = Math.cos(turn);
      let ny = Math.sin(turn);
      const rise = sx[p] * nx + sy[p] * ny;
      if (rise < 0) {
        nx = -nx;
        ny = -ny;
      }
      const steep = Math.abs(rise);
      if (steep < here * 0.8) continue;
      // The steepest place across the stroke, and nothing steeper beside it on the same slope.
      // (Seen a little further back along it, where all of it is known.)
      const beside = (d: number) => {
        let sum = 0;
        let n = 0;
        for (const way of [1, -1])
          for (let back = 0; back <= 3; back++) {
            const xx = x + nx * d - ny * way * back;
            const yy = y + ny * d + nx * way * back;
            const q = Math.floor(yy) * w + Math.floor(xx);
            if (xx < 1 || yy < 1 || xx >= w - 2 || yy >= h - 2 || !ok[q] || !ok[q + 1] || !ok[q + w] || !ok[q + w + 1]) continue;
            sum += at(sx, xx, yy) * nx + at(sy, xx, yy) * ny;
            n++;
          }
        return n > 1 ? sum / n : null;
      };
      const [l1, m1, r1] = [beside(-1), beside(0), beside(1)];
      if (l1 === null || m1 === null || r1 === null || l1 > m1 || r1 >= m1) continue;
      const bend = l1 - 2 * m1 + r1;
      const off = bend < 0 ? Math.max(-0.7, Math.min(0.7, (0.5 * (l1 - r1)) / bend)) : 0;
      const ex = x + nx * off;
      const ey = y + ny * off;
      for (const way of [1, -1]) {
        const dx = -ny * way;
        const dy = nx * way;
        // (Aslant, it goes on a little before it gets there.)
        let to = 1;
        while (to < 8 && !inHole(ex + dx * to, ey + dy * to)) to += 0.5;
        if (to >= 8 || !inHole(ex + dx * (to + 1.5), ey + dy * (to + 1.5))) continue;
        // Its colours across it, on what is known behind the end.
        const across = new Float32Array(SIDES * 3);
        const have = new Uint8Array(SIDES);
        for (let k = 0; k < SIDES; k++) {
          const m = k * STEP - WIDE;
          let n = 0;
          for (let back = -0.5; back <= 6; back += 1) {
            const xx = ex + nx * m - dx * back;
            const yy = ey + ny * m - dy * back;
            if (!known(xx, yy)) {
              if (n > 0) break;
              continue;
            }
            for (let i = 0; i < 3; i++) across[k * 3 + i] += at(rgb, xx, yy, i, 3);
            n++;
          }
          if (n < 2) continue;
          for (let i = 0; i < 3; i++) across[k * 3 + i] /= n;
          have[k] = n;
        }
        const mid = (SIDES - 1) / 2;
        const close = Math.round(1.5 / STEP);
        // (Between two letters too little of it is seen to say where it goes.)
        let whole = true;
        for (let k = mid - close; k <= mid + close; k++) if (have[k] < SEEN) whole = false;
        if (!whole) continue;
        for (const s of [-1, 1])
          for (let k = mid; k >= 0 && k < SIDES; k += s) if (!have[k]) for (let i = 0; i < 3; i++) across[k * 3 + i] = across[(k - s) * 3 + i];
        const light = (k: number) => across[k * 3] * 0.299 + across[k * 3 + 1] * 0.587 + across[k * 3 + 2] * 0.114;
        const strong = light(mid + close) - light(mid - close);
        if (strong < 9) continue;
        out.push({ x: ex, y: ey, dx, dy, nx, ny, across, strong });
      }
    }
  return out;
}

/** The curve from one end to the other, going out of each the way it goes in: its place at `t`, from 0 to 1. */
function between(a: End, b: End, long: number, t: number): [number, number] {
  const t2 = t * t;
  const t3 = t2 * t;
  const h0 = 2 * t3 - 3 * t2 + 1;
  const h1 = (t3 - 2 * t2 + t) * long;
  const h2 = 3 * t2 - 2 * t3;
  const h3 = (t2 - t3) * long;
  return [h0 * a.x + h1 * a.dx + h2 * b.x + h3 * b.dx, h0 * a.y + h1 * a.dy + h2 * b.y + h3 * b.dy];
}

/** Whether the way from `a` to `b` cuts the one from `c` to `d` though they go nearly the same way. */
function crossing(a: End, b: End, c: End, d: End): boolean {
  const [x1, y1, x2, y2] = [b.x - a.x, b.y - a.y, d.x - c.x, d.y - c.y];
  const turn = x1 * y2 - y1 * x2;
  if (Math.abs(turn) > 0.34 * Math.hypot(x1, y1) * Math.hypot(x2, y2) || Math.abs(turn) < 1e-6) return false;
  const s = ((c.x - a.x) * y2 - (c.y - a.y) * x2) / turn;
  const t = ((c.x - a.x) * y1 - (c.y - a.y) * x1) / turn;
  return s > 0 && s < 1 && t > 0 && t < 1;
}

/**
 * Draws again the strokes and the edges that go under the letters and come out
 * on the other side: a speed line, a hair, a sword, the rim of a cape. Each
 * end around the hole is joined with the one it goes to, when it is one of
 * the same stroke. Gives the pixels drawn (1), null without any.
 */
export function joinStrokes(l: Piece): Uint8Array | null {
  const { w, h, rgb, hole } = l;
  const size = w * h;
  const lum = new Float32Array(size);
  for (let p = 0; p < size; p++) lum[p] = rgb[p * 3] * 0.299 + rgb[p * 3 + 1] * 0.587 + rgb[p * 3 + 2] * 0.114;
  const ends = endsAround(l, lum);
  const pairs: { a: number; b: number; cost: number; long: number }[] = [];
  for (let i = 0; i < ends.length; i++) {
    const a = ends[i];
    for (let j = i + 1; j < ends.length; j++) {
      const b = ends[j];
      // Going one towards the other, the same side lighter.
      const facing = -(a.dx * b.dx + a.dy * b.dy);
      if (facing < 0.86 || a.nx * b.nx + a.ny * b.ny < 0.86) continue;
      const x = b.x - a.x;
      const y = b.y - a.y;
      const long = x * a.dx + y * a.dy;
      if (long < 3 || long > 260) continue;
      const off1 = Math.abs(x * a.nx + y * a.ny);
      const off2 = Math.abs(x * b.nx + y * b.ny);
      const room = 1.2 + long * 0.13;
      if (off1 > room || off2 > room) continue;
      const ratio = Math.min(a.strong, b.strong) / Math.max(a.strong, b.strong);
      if (ratio < 0.45) continue;
      // The same colours across.
      let ma = 0;
      let mb = 0;
      for (let k = 0; k < a.across.length; k++) {
        ma += a.across[k];
        mb += b.across[k];
      }
      ma /= a.across.length;
      mb /= b.across.length;
      let both = 0;
      let one = 0;
      let two = 0;
      for (let k = 0; k < SIDES; k++) {
        const f = Math.exp(-((k * STEP - WIDE) ** 2) / 8);
        for (let c = k * 3; c < k * 3 + 3; c++) {
          const p = a.across[c] - ma;
          const q = b.across[c] - mb;
          both += f * p * q;
          one += f * p * p;
          two += f * q * q;
        }
      }
      const alike = both / Math.sqrt(one * two + 1e-6);
      if (alike < 0.7) continue;
      const bent = (off1 + off2) / (1 + long * 0.04);
      pairs.push({ a: i, b: j, long, cost: bent * bent * 0.5 + (1 - facing) * 12 + (1 - alike) * 8 + (1 - ratio) * 2 + long * 0.01 });
    }
  }
  pairs.sort((p, q) => p.cost - q.cost);
  const used = new Uint8Array(ends.length);
  const done: [End, End][] = [];
  const best = new Float32Array(size).fill(WIDE);
  const drawn = new Uint8Array(size);
  let some = false;
  for (const { a: i, b: j, long } of pairs) {
    if (used[i] || used[j]) continue;
    const [a, b] = [ends[i], ends[j]];
    const reach = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.ceil(reach * 2);
    // On the way: hardly anything but the hole; where the drawing is known, it goes on there too.
    let open = 0;
    let wrong = 0;
    const mid = (SIDES - 1) / 2;
    for (let n = 1; n < steps; n++) {
      const [x, y] = between(a, b, long, n / steps);
      const p = Math.round(y) * w + Math.round(x);
      if (x < 0 || y < 0 || x > w - 1 || y > h - 1) wrong += steps;
      else if (!hole[p]) {
        open++;
        let v = 0;
        for (let c = 0; c < 3; c++) v += Math.abs(rgb[p * 3 + c] - (a.across[mid * 3 + c] * (1 - n / steps) + b.across[mid * 3 + c] * (n / steps)));
        if (v / 3 > Math.max(18, Math.min(a.strong, b.strong) * 0.5)) wrong++;
      }
    }
    if (open > steps * 0.6 || wrong > Math.max(2, open * 0.3)) continue;
    // Strokes going the same way do not cross: one of the two would be joined with its neighbour.
    if (done.some(([c, d]) => crossing(a, b, c, d))) continue;
    done.push([a, b]);
    used[i] = used[j] = 1;
    // The ends right beside these are of the same edge.
    for (let k = 0; k < ends.length; k++) {
      const e = ends[k];
      for (const o of [a, b]) if (Math.abs(e.x - o.x) + Math.abs(e.y - o.y) < 1.8 && e.nx * o.nx + e.ny * o.ny > 0.8 && e.dx * o.dx + e.dy * o.dy > 0.8) used[k] = 1;
    }
    let [px, py] = between(a, b, long, 0);
    for (let n = 1; n <= steps; n++) {
      const t = n / steps;
      const [x, y] = between(a, b, long, t);
      const go = Math.hypot(x - px, y - py) || 1;
      let nx = -(y - py) / go;
      let ny = (x - px) / go;
      if (nx * a.nx + ny * a.ny < 0) {
        nx = -nx;
        ny = -ny;
      }
      [px, py] = [x, y];
      for (let m = -WIDE + 1; m <= WIDE - 1; m += STEP) {
        const xx = Math.round(x + nx * m);
        const yy = Math.round(y + ny * m);
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const p = yy * w + xx;
        if (!hole[p]) continue;
        const off = (xx - x) * nx + (yy - y) * ny;
        if (Math.abs(off) >= best[p] || Math.abs(off) > WIDE - 1) continue;
        best[p] = Math.abs(off);
        drawn[p] = 1;
        some = true;
        const k = (off + WIDE) / STEP;
        const k0 = Math.min(SIDES - 2, Math.floor(k));
        const f = k - k0;
        for (let c = 0; c < 3; c++) {
          const u = a.across[k0 * 3 + c] * (1 - f) + a.across[(k0 + 1) * 3 + c] * f;
          const v = b.across[k0 * 3 + c] * (1 - f) + b.across[(k0 + 1) * 3 + c] * f;
          rgb[p * 3 + c] = u * (1 - t) + v * t;
        }
      }
    }
  }
  return some ? drawn : null;
}
