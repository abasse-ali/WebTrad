/**
 * The letters of a text drawn on the artwork, on a character or an object,
 * with no bubble around it.
 *
 * The AI only says roughly where such a text is. Its letters are looked for
 * around that place: marks of one colour, about as many as the text has
 * letters, all of one height, side by side on lines. What is done with the
 * text afterwards (erasing it, giving the translation its place, its size,
 * its colours and its tilt) relies on the letters found, not on the box.
 */
import { heal } from './heal';
import type { BubbleRegion, Pixels } from './imageproc';
import type { Box } from './text';

export type RGB = [number, number, number];

export interface Letters {
  /** Around the letters, their outline left out (pixels of the page given). */
  box: Box;
  lines: Box[];
  /** Height of the capitals. */
  height: number;
  color: RGB;
  /** The outline drawn around the letters, and how thick it is. */
  outline?: { color: RGB; width: number };
  /** Tilt of the lines, in degrees clockwise. */
  angle: number;
  /** 0 to 1: how many of the text's letters were found, how close to the box. */
  score: number;
  /** The place examined and, for each of its pixels, how far the nearest letter is (0 on a letter). */
  area: Box;
  far: Uint8Array;
  /** How far from the letters their outline and their glow go. */
  reach: number;
}

/** Scripts whose characters are several marks each, or joined: letters cannot be counted. */
const UNCOUNTED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Arabic}\p{Script=Devanagari}]/u;

const apart = (d: ArrayLike<number>, i: number, c: readonly number[]) => Math.abs(d[i] - c[0]) + Math.abs(d[i + 1] - c[1]) + Math.abs(d[i + 2] - c[2]);
const light = (r: number, g: number, b: number) => (r * 299 + g * 587 + b * 114) / 1000;

interface Mark extends Box {
  id: number;
  /** Its pixels. */
  n: number;
  /** Cut by the side of the window. */
  cut: boolean;
}

/** Connected marks of a mask, diagonals included. */
function marksOf(on: Uint8Array, w: number, h: number): { marks: Mark[]; ids: Int32Array } {
  const ids = new Int32Array(w * h);
  const stack = new Int32Array(w * h);
  const marks: Mark[] = [];
  for (let start = 0; start < on.length; start++) {
    if (!on[start] || ids[start]) continue;
    const id = marks.length + 1;
    let sp = 0;
    stack[sp++] = start;
    ids[start] = id;
    let x0 = w, y0 = h, x1 = 0, y1 = 0, n = 0;
    while (sp > 0) {
      const p = stack[--sp];
      const x = p % w;
      const y = (p - x) / w;
      n++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      const l = x > 0 ? -1 : 0;
      const r = x < w - 1 ? 1 : 0;
      for (let dy = y > 0 ? -1 : 0; dy <= (y < h - 1 ? 1 : 0); dy++)
        for (let dx = l; dx <= r; dx++) {
          const q = p + dy * w + dx;
          if (on[q] && !ids[q]) {
            ids[q] = id;
            stack[sp++] = q;
          }
        }
    }
    marks.push({ id, x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, n, cut: x0 === 0 || y0 === 0 || x1 === w - 1 || y1 === h - 1 });
  }
  return { marks, ids };
}

/** The colours most used in a box: that of the letters is one of them. */
function palette(px: Pixels, box: Box): RGB[] {
  const { data, width: W } = px;
  const count = new Int32Array(4096);
  const sums = new Float64Array(4096 * 3);
  let total = 0;
  const step = Math.max(1, Math.floor(Math.sqrt((box.w * box.h) / 40000)));
  for (let y = box.y; y < box.y + box.h; y += step)
    for (let x = box.x; x < box.x + box.w; x += step) {
      const i = (y * W + x) * 4;
      const k = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
      count[k]++;
      sums[k * 3] += data[i];
      sums[k * 3 + 1] += data[i + 1];
      sums[k * 3 + 2] += data[i + 2];
      total++;
    }
  const bins: number[] = [];
  for (let k = 0; k < 4096; k++) if (count[k] > 0) bins.push(k);
  bins.sort((a, b) => count[b] - count[a]);
  const out: RGB[] = [];
  const free = new Set(bins);
  for (const k of bins) {
    if (out.length >= 7) break;
    if (!free.has(k)) continue;
    const c: RGB = [sums[k * 3] / count[k], sums[k * 3 + 1] / count[k], sums[k * 3 + 2] / count[k]];
    let n = 0;
    for (const j of [...free]) {
      if (Math.abs(sums[j * 3] / count[j] - c[0]) + Math.abs(sums[j * 3 + 1] / count[j] - c[1]) + Math.abs(sums[j * 3 + 2] / count[j] - c[2]) > 60) continue;
      n += count[j];
      free.delete(j);
    }
    if (n >= total * 0.012) out.push(c);
  }
  return out;
}

interface Line {
  marks: Mark[];
  box: Box;
  /** Letters it holds (letters drawn joined are counted by their width). */
  count: number;
  /** Slope of the line, pixels down per pixel across. */
  slope: number;
}

interface Wanted {
  /** Letters of the text. */
  n: number;
  /** Their height, as the box suggests it. */
  size: number;
  /** A text in capitals. */
  caps: boolean;
  /** Has words of one letter ("I"), that may be alone on their line. */
  alone: boolean;
  box: Box;
  taken: Box[];
}

interface Reading {
  lines: Line[];
  height: number;
  score: number;
  marks: Mark[];
  ids: Int32Array;
}

const around = (boxes: readonly Box[]): Box => {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
};

/** Letters a mark stands for: several when they are drawn touching. */
const lettersIn = (m: Box) => Math.max(1, Math.round(m.w / (m.h * 0.82)));

/**
 * Slope of a line of letters: the median of the slopes between their tops
 * in capitals (the foot of a "?" or a "!" is its dot, a mark of its own),
 * else between their feet (small and tall letters stand on the same line).
 * 0 when they do not line up (handwriting that dances).
 */
function slopeOf(marks: Mark[], height: number, caps: boolean): number {
  const pts = marks.filter((m) => m.h >= height * 0.7 && m.h <= height * 1.3).map((m) => [m.x + m.w / 2, caps ? m.y : m.y + m.h]);
  const slopes: number[] = [];
  for (let i = 0; i < pts.length; i++)
    for (let j = i + 1; j < pts.length; j++) {
      const dx = pts[j][0] - pts[i][0];
      if (dx >= height * 1.6) slopes.push((pts[j][1] - pts[i][1]) / dx);
    }
  if (slopes.length < 3) return 0;
  const middle = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];
  const slope = middle(slopes);
  const foot = middle(pts.map(([x, y]) => y - slope * x));
  const off = middle(pts.map(([x, y]) => Math.abs(y - slope * x - foot)));
  return off <= Math.max(1, height * 0.07) ? slope : 0;
}

/**
 * The text read in a mask: the lines of letter-like marks that best match
 * what is looked for (`n` letters about `size` tall, around `box`).
 */
function read(on: Uint8Array, w: number, h: number, want: Wanted): Reading | null {
  const { marks, ids } = marksOf(on, w, h);
  const { n, size, caps, alone, box, taken } = want;
  const like = marks.filter((m) => !m.cut && m.h >= size * 0.42 && m.h <= size * 2.3 && m.n >= 6 && m.w <= m.h * 9 && m.n >= m.w * m.h * 0.1);
  if (like.length === 0) return null;
  // The height most of them share, the closer to the size expected the better.
  let height = 0;
  let most = 0;
  for (const h0 of new Set(like.map((m) => m.h))) {
    let sum = 0;
    for (const m of like) if (m.h >= h0 * 0.8 && m.h <= h0 * 1.22) sum += lettersIn(m);
    const off = Math.log(h0 / size);
    const weight = Math.min(sum, n * 1.3) * Math.exp(-(off * off) / 0.7);
    if (weight > most) {
      most = weight;
      height = h0;
    }
  }
  if (!height) return null;
  // (Not the letters of another text: those of two bubbles drawn joined, face
  // to face, were linked into one line.)
  const others = (m: Mark) => taken.some((t) => m.x + m.w / 2 >= t.x && m.x + m.w / 2 <= t.x + t.w && m.y + m.h / 2 >= t.y && m.y + m.h / 2 <= t.y + t.h);
  const same = like.filter((m) => m.h >= height * 0.6 && m.h <= height * 1.5 && !others(m)).sort((a, b) => a.x - b.x);
  // Each letter linked to the next one on its right: the lines, level or tilted.
  const next = new Map<Mark, Mark>();
  const hasPrev = new Set<Mark>();
  for (const [i, a] of same.entries()) {
    let best: Mark | undefined;
    let bestD = Infinity;
    for (let j = i + 1; j < same.length; j++) {
      const b = same[j];
      const gap = b.x - (a.x + a.w);
      if (gap > height * 1.9) break;
      if (gap < -height * 0.35 || hasPrev.has(b)) continue;
      const dy = Math.abs(b.y + b.h / 2 - (a.y + a.h / 2));
      if (dy > height * 0.45) continue;
      const d = Math.max(0, gap) + dy * 1.5;
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    if (best) {
      next.set(a, best);
      hasPrev.add(best);
    }
  }
  const lines: Line[] = [];
  for (const m of same) {
    if (hasPrev.has(m)) continue;
    const members: Mark[] = [];
    for (let k: Mark | undefined = m; k; k = next.get(k)) members.push(k);
    const b = around(members);
    const count = members.reduce((a, k) => a + lettersIn(k), 0);
    if (count < (alone ? 1 : Math.min(2, n))) continue;
    // Lettering another text already has.
    if (taken.some((t) => Math.min(t.x + t.w, b.x + b.w) - Math.max(t.x, b.x) > b.w * 0.5 && Math.min(t.y + t.h, b.y + b.h) - Math.max(t.y, b.y) > b.h * 0.5)) continue;
    lines.push({ marks: members, box: b, count, slope: slopeOf(members, height, caps) });
  }
  if (lines.length === 0) return null;
  const midY = (l: Line, x: number) => l.box.y + l.box.h / 2 + l.slope * (x - (l.box.x + l.box.w / 2));
  // Pieces of one line (a wide space): put back together.
  lines.sort((a, b) => a.box.x - b.box.x);
  for (let i = 0; i < lines.length; i++)
    for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i];
      const b = lines[j];
      const gap = b.box.x - (a.box.x + a.box.w);
      if (gap < 0 || gap > height * 2.6) continue;
      const x = b.box.x;
      if (Math.abs(midY(a, x) - midY(b, x)) > height * 0.4) continue;
      const members = [...a.marks, ...b.marks];
      lines[i] = { marks: members, box: around(members), count: a.count + b.count, slope: slopeOf(members, height, caps) };
      lines.splice(j, 1);
      j = i;
    }
  // Lines stacked under one another, then the run of them that fits the text.
  const blocks: Line[][] = [];
  for (const l of lines.sort((a, b) => a.box.y + a.box.h / 2 - (b.box.y + b.box.h / 2))) {
    const block = blocks.find((k) =>
      k.some((o) => {
        const overlap = Math.min(o.box.x + o.box.w, l.box.x + l.box.w) - Math.max(o.box.x, l.box.x);
        if (overlap < Math.min(o.box.w, l.box.w) * 0.25) return false;
        const x = Math.max(o.box.x, l.box.x) + overlap / 2;
        const d = Math.abs(midY(l, x) - midY(o, x));
        return d <= height * 2.7 && d >= height * 0.7;
      }),
    );
    if (block) block.push(l);
    else blocks.push([l]);
  }
  let best: Reading | null = null;
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  for (const block of blocks) {
    for (let i = 0; i < block.length; i++) {
      let count = 0;
      for (let j = i; j < block.length; j++) {
        count += block[j].count;
        const run = block.slice(i, j + 1);
        const b = around(run.map((l) => l.box));
        const dx = Math.abs(b.x + b.w / 2 - cx) / Math.max(b.w, box.w, height * 3);
        const dy = Math.abs(b.y + b.h / 2 - cy) / Math.max(b.h, box.h, height * 3);
        const near = 1 - Math.min(1, dx * 1.6) * 0.45 - Math.min(1, dy * 1.3) * 0.55;
        // Letters of their own weigh more than a blob as wide as a word.
        const own = run.reduce((a, l) => a + l.marks.filter((m) => lettersIn(m) === 1).length, 0);
        const single = 0.75 + (0.25 * Math.min(own, count)) / count;
        const score = (Math.min(count, n) / Math.max(count, n)) * single * (0.4 + 0.6 * near);
        if (!best || score > best.score) best = { lines: run, height, score, marks, ids };
      }
    }
  }
  return best;
}

/** How far each pixel is from the marks of a mask, in pixels (255: farther than that). */
function distances(mask: Uint8Array, w: number, h: number): Uint8Array {
  const d = new Uint16Array(w * h);
  for (let p = 0; p < d.length; p++) d[p] = mask[p] ? 0 : 1020;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      let v = d[p];
      if (!v) continue;
      if (x > 0) v = Math.min(v, d[p - 1] + 3);
      if (y > 0) {
        v = Math.min(v, d[p - w] + 3);
        if (x > 0) v = Math.min(v, d[p - w - 1] + 4);
        if (x < w - 1) v = Math.min(v, d[p - w + 1] + 4);
      }
      d[p] = v;
    }
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--) {
      const p = y * w + x;
      let v = d[p];
      if (!v) continue;
      if (x < w - 1) v = Math.min(v, d[p + 1] + 3);
      if (y < h - 1) {
        v = Math.min(v, d[p + w] + 3);
        if (x < w - 1) v = Math.min(v, d[p + w + 1] + 4);
        if (x > 0) v = Math.min(v, d[p + w - 1] + 4);
      }
      d[p] = v;
    }
  const out = new Uint8Array(w * h);
  for (let p = 0; p < out.length; p++) out[p] = Math.min(255, Math.round(d[p] / 3));
  return out;
}

/** The colours of the pixels at each distance from the letters: what surrounds them. */
class Rings {
  private bins: Int32Array;
  private total: Int32Array;
  constructor(
    private px: Pixels,
    private area: Box,
    private far: Uint8Array,
    readonly depth: number,
  ) {
    this.bins = new Int32Array((depth + 1) * 768);
    this.total = new Int32Array(depth + 1);
    this.each((d, i) => {
      this.total[d]++;
      this.bins[d * 768 + px.data[i]]++;
      this.bins[d * 768 + 256 + px.data[i + 1]]++;
      this.bins[d * 768 + 512 + px.data[i + 2]]++;
    });
  }
  private each(use: (d: number, i: number) => void): void {
    const { x, y, w, h } = this.area;
    for (let r = 0; r < h; r++)
      for (let c = 0; c < w; c++) {
        const d = this.far[r * w + c];
        if (d <= this.depth) use(d, ((y + r) * this.px.width + x + c) * 4);
      }
  }
  /** Median colour of the pixels from `from` to `to` away. */
  median(from: number, to = from): RGB {
    let total = 0;
    for (let d = from; d <= to; d++) total += this.total[d];
    return [0, 256, 512].map((o) => {
      let n = 0;
      for (let v = 0; v < 256; v++) {
        for (let d = from; d <= to; d++) n += this.bins[d * 768 + o + v];
        if (n * 2 >= total) return v;
      }
      return 0;
    }) as RGB;
  }
  /** Share of the pixels at each distance that are about of a colour. */
  shares(c: RGB, within: number): number[] {
    const n = new Int32Array(this.depth + 1);
    this.each((d, i) => {
      if (apart(this.px.data, i, c) < within) n[d]++;
    });
    return [...n].map((v, d) => v / Math.max(1, this.total[d]));
  }
}

const gapOf = (a: RGB, b: RGB) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);

/**
 * Finds the letters of `text` around `box` (both in the pixels of `px`).
 * Null when nothing there looks enough like them. `taken` holds the lines
 * already given to other texts.
 */
export function findLetters(px: Pixels, box: Box, text: string, taken: Box[] = []): Letters | null {
  if (UNCOUNTED.test(text)) return null;
  const n = [...text.replace(/[^\p{L}\p{N}?!&%$#@+]/gu, '')].length;
  if (n < 2 || box.w < 6 || box.h < 5) return null;
  const chars = Math.max(n, text.replace(/\s+/g, ' ').trim().length);
  const cased = text.replace(/[^\p{L}]/gu, '');
  const caps = [...cased].filter((c) => c === c.toLocaleUpperCase()).length >= cased.length * 0.85;
  const alone = n >= 5 && text.split(/\s+/).some((w) => [...w.replace(/[^\p{L}\p{N}]/gu, '')].length === 1);
  // A capital is about 0.7 of the size of the letters, a line 1.2 of it, a letter 0.62 wide.
  const size = Math.max(5, Math.min(box.h * 1.1, Math.sqrt((box.w * box.h) / (1.52 * chars))));
  let found: { reading: Reading; area: Box } | null = null;
  for (const wide of [1, 2.2]) {
    const mx = Math.max(size * 2.6, box.w * 0.14) * wide;
    const my = Math.max(size * 2, box.h * 0.35) * wide;
    const x = Math.max(0, Math.floor(box.x - mx));
    const y = Math.max(0, Math.floor(box.y - my));
    const area = { x, y, w: Math.min(px.width, Math.ceil(box.x + box.w + mx)) - x, h: Math.min(px.height, Math.ceil(box.y + box.h + my)) - y };
    if (area.w < 8 || area.h < 8) return null;
    const reading = bestReading(px, area, { n, size, caps, alone, box, taken });
    if (reading && (!found || reading.score > found.reading.score)) found = { reading, area };
    if (!found || found.area !== area) continue;
    // Lines going on past the window, or letters missing: looked at in a wider one.
    const b = around(found.reading.lines.map((l) => l.box));
    const side = found.reading.height * 1.3;
    const cut = (b.x < side && area.x > 0) || (b.x + b.w > area.w - side && area.x + area.w < px.width) || (b.y < side * 0.7 && area.y > 0) || (b.y + b.h > area.h - side * 0.7 && area.y + area.h < px.height);
    if (found.reading.score >= 0.75 && !cut) break;
  }
  // Below that, as many marks of the drawing as a word has letters are often
  // taken for it: a short word above all.
  if (!found || found.reading.score < (n <= 10 ? 0.68 : 0.62)) return null;
  return describe(px, found.area, found.reading, { n, size, caps, alone, box, taken });
}

function bestReading(px: Pixels, area: Box, asked: Wanted): Reading | null {
  const { data, width: W } = px;
  const { x, y, w, h } = area;
  const { box } = asked;
  const inner = {
    x: Math.max(0, Math.floor(box.x)),
    y: Math.max(0, Math.floor(box.y)),
    w: 0,
    h: 0,
  };
  inner.w = Math.max(1, Math.min(px.width, Math.ceil(box.x + box.w)) - inner.x);
  inner.h = Math.max(1, Math.min(px.height, Math.ceil(box.y + box.h)) - inner.y);
  const here = (b: Box): Box => ({ x: b.x - x, y: b.y - y, w: b.w, h: b.h });
  const want: Wanted = { ...asked, box: here(box), taken: asked.taken.map(here) };
  let best: Reading | null = null;
  const on = new Uint8Array(w * h);
  const attempt = (is: (i: number) => boolean) => {
    for (let r = 0, p = 0; r < h; r++) for (let c = 0, i = ((y + r) * W + x) * 4; c < w; c++, p++, i += 4) on[p] = is(i) ? 1 : 0;
    const reading = read(on, w, h, want);
    if (!reading) return;
    reading.score *= standsOut(px, area, reading);
    if (!best || reading.score > best.score) best = reading;
  };
  const lum = (i: number) => light(data[i], data[i + 1], data[i + 2]);
  const colors = palette(px, inner);
  for (const within of [100, 180]) {
    for (const c of colors) attempt((i) => apart(data, i, c) < within);
    if (best && (best as Reading).score > 0.9) return best;
  }
  // Letters in several shades (a gradient, small blurred letters): all that is light, all that is dark.
  for (const t of [205, 160]) attempt((i) => lum(i) >= t);
  for (const t of [60, 105]) attempt((i) => lum(i) <= t);
  return best;
}

/**
 * How cleanly the letters stand out: lettering has sharp edges and the same
 * thing all around it (its outline, the paper); marks of the drawing blend
 * into what is next to them. 0.4 to 1.
 */
function standsOut(px: Pixels, area: Box, reading: Reading): number {
  const { w, h } = area;
  const wanted = new Set(reading.lines.flatMap((l) => l.marks.map((m) => m.id)));
  const inside: number[][] = [[], [], []];
  // Pixels in the middle of a stroke: the grey edges of the letters make marks
  // of their own, as many and as tall, but only a pixel thick.
  let core = 0;
  const ring: number[] = [];
  const b = around(reading.lines.map((l) => l.box));
  const y0 = Math.max(2, b.y - 3);
  const y1 = Math.min(h - 3, b.y + b.h + 3);
  const x0 = Math.max(2, b.x - 3);
  const x1 = Math.min(w - 3, b.x + b.w + 3);
  const { ids } = reading;
  const at = (p: number) => ((area.y + Math.floor(p / w)) * px.width + area.x + (p % w)) * 4;
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const p = y * w + x;
      if (wanted.has(ids[p])) {
        const i = at(p);
        for (let k = 0; k < 3; k++) inside[k].push(px.data[i + k]);
        if (ids[p - 1] && ids[p + 1] && ids[p - w] && ids[p + w]) core++;
      } else if (!ids[p] && (wanted.has(ids[p - 2]) || wanted.has(ids[p + 2]) || wanted.has(ids[p - w * 2]) || wanted.has(ids[p + w * 2]))) ring.push(at(p));
    }
  if (inside[0].length < 12 || ring.length < 12) return 0.4;
  const median = (v: number[]) => v.sort((a, c) => a - c)[v.length >> 1];
  const c: RGB = [median(inside[0]), median(inside[1]), median(inside[2])];
  const sharp = ring.filter((i) => apart(px.data, i, c) > 130).length / ring.length;
  const m: RGB = [0, 1, 2].map((k) => median(ring.map((i) => px.data[i + k]))) as RGB;
  const even = ring.filter((i) => apart(px.data, i, m) < 120).length / ring.length;
  const full = 0.9 + 0.1 * Math.min(1, core / inside[0].length / 0.35);
  return (0.4 + 0.42 * Math.min(1, sharp / 0.85) + 0.18 * even) * full;
}

/**
 * What surrounds the letters, ring after ring: the outline drawn around them
 * (one colour all along, that the drawing further out is not) and how far it
 * goes, with its glow or its soft edge.
 */
function surroundings(px: Pixels, area: Box, far: Uint8Array, height: number, color: RGB): { outline?: Letters['outline']; reach: number } {
  const depth = Math.max(8, Math.min(60, Math.round(height)));
  const rings = new Rings(px, area, far, depth);
  const outside = [Math.max(6, Math.round(depth * 0.6)), depth] as const;
  const back = rings.median(...outside);
  const limit = Math.max(4, Math.round(height * 0.6));
  const isLight = light(...color) > 128;
  // Where the colour around the letters is furthest from them: a thin outline shows on one ring only.
  let at = 1;
  let gap = 0;
  for (let d = 1; d <= 3; d++) {
    const g = gapOf(rings.median(d), color);
    if (g > gap * 1.04) {
      gap = g;
      at = d;
    }
  }
  const rim = rings.median(at);
  // A black outline over dark hair is close to it: told apart more finely.
  const shares = rings.shares(rim, Math.max(45, Math.min(110, gapOf(rim, back) * 0.6)));
  let backShare = 0;
  for (let d = outside[0]; d <= outside[1]; d++) backShare += shares[d] / (outside[1] - outside[0] + 1);
  let outline: Letters['outline'];
  let reach = 1;
  // On the other side of the background than the letters (black around white
  // ones on a grey wall), or clearly not the colour of the background.
  const beyond = isLight ? light(...rim) < light(...back) - 25 : light(...rim) > light(...back) + 25;
  if (gap >= 140 && shares[at] >= 0.55 && backShare <= 0.78 && (beyond || gapOf(rim, back) > 120 || shares[at] - backShare > 0.4)) {
    const mid = (shares[at] + backShare) / 2;
    let width = at;
    while (width < limit && shares[width + 1] >= mid) width++;
    outline = { color: rim, width };
    reach = width;
  }
  // A glow, a soft edge: up to where the colour around settles on the background's.
  const settled = (d: number) => gapOf(rings.median(d), back) <= 40;
  let soft = reach;
  while (soft < limit && !(settled(soft + 1) && settled(Math.min(depth, soft + 2)))) soft++;
  if (soft < limit) reach = Math.max(reach, soft);
  return { outline, reach: reach + Math.max(1, Math.round(height * 0.06)) };
}

/** The letters chosen, with their punctuation, their colours, their outline and their tilt. */
function describe(px: Pixels, area: Box, reading: Reading, asked: Wanted): Letters {
  const { w, h } = area;
  const { height, lines, marks, ids } = reading;
  const chosen = new Set(lines.flatMap((l) => l.marks.map((m) => m.id)));
  const mask = new Uint8Array(w * h);
  const take = (from: Int32Array, wanted: Set<number>) => {
    for (let p = 0; p < mask.length; p++) if (from[p] && wanted.has(from[p])) mask[p] = 1;
  };
  take(ids, chosen);
  // The colour of the letters: that of the middle of their strokes.
  const parts: number[][] = [[], [], []];
  const all: number[][] = [[], [], []];
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      if (!mask[p]) continue;
      const i = ((area.y + y) * px.width + area.x + x) * 4;
      const core = mask[p - 1] && mask[p + 1] && mask[p - w] && mask[p + w];
      for (let k = 0; k < 3; k++) {
        all[k].push(px.data[i + k]);
        if (core) parts[k].push(px.data[i + k]);
      }
    }
  const used = parts[0].length >= Math.max(12, all[0].length * 0.15) ? parts : all;
  const median = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1] ?? 0;
  const color: RGB = [median(used[0]), median(used[1]), median(used[2])];

  const { outline, reach } = surroundings(px, area, distances(mask, w, h), height, color);
  const boxes = lines.map((l) => l.box);
  const middleOf = (l: Line, x: number) => l.box.y + l.box.h / 2 + l.slope * (x - (l.box.x + l.box.w / 2));
  let missing = asked.n - lines.reduce((a, l) => a + l.count, 0);
  if (missing > 0 && !outline) {
    // Letters missing at the ends of the lines or among them: where the drawing
    // is nearly of their colour they were taken together with it. Told apart
    // with a finer eye, or a coarser one.
    const box = { x: asked.box.x - area.x, y: asked.box.y - area.y, w: asked.box.w, h: asked.box.h };
    for (const within of [36, 60, 100, 150, 210]) {
      if (missing <= 0) break;
      const on = new Uint8Array(w * h);
      for (let y = 0, p = 0; y < h; y++) for (let x = 0, i = ((area.y + y) * px.width + area.x) * 4; x < w; x++, p++, i += 4) on[p] = !mask[p] && apart(px.data, i, color) < within ? 1 : 0;
      const more = marksOf(on, w, h);
      const fits = new Set<number>();
      for (const m of more.marks) {
        if (m.cut || m.h < height * 0.8 || m.h > height * 1.25 || m.w > height * 4 || m.n < m.w * m.h * 0.12) continue;
        const mx = m.x + m.w / 2;
        const line = lines.find(
          (l) => Math.abs(m.y + m.h / 2 - middleOf(l, mx)) < height * 0.2 && mx > Math.min(l.box.x, box.x) - height && mx < Math.max(l.box.x + l.box.w, box.x + box.w) + height,
        );
        if (!line || boxes.some((b) => b !== line.box && Math.min(b.x + b.w, m.x + m.w) - Math.max(b.x, m.x) > m.w * 0.4 && Math.min(b.y + b.h, m.y + m.h) - Math.max(b.y, m.y) > m.h * 0.4)) continue;
        fits.add(m.id);
        boxes.push(m);
        missing -= lettersIn(m);
      }
      take(more.ids, fits);
    }
  }

  // Dots, commas, accents, quotes, hyphens: the small marks on the lines, right
  // above them and after them, that have around them what the letters have
  // (their outline, or a clear edge), and are not specks of the drawing.
  const edged = (m: Mark, off: number) => {
    let n = 0;
    let good = 0;
    const own = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && ids[y * w + x] === m.id;
    for (let y = Math.max(0, m.y - off); y < Math.min(h, m.y + m.h + off); y++)
      for (let x = Math.max(0, m.x - off); x < Math.min(w, m.x + m.w + off); x++) {
        if (own(x, y) || !(own(x - off, y) || own(x + off, y) || own(x, y - off) || own(x, y + off))) continue;
        const i = ((area.y + y) * px.width + area.x + x) * 4;
        n++;
        if (outline ? apart(px.data, i, outline.color) < 170 : apart(px.data, i, color) > 130) good++;
      }
    return n > 0 && good / n >= (outline ? 0.7 : 0.8);
  };
  // A dot of three pixels is mostly soft edge: its outline is a pixel further.
  const like = (m: Mark) => edged(m, 2) || (outline !== undefined && outline.width >= 2 && edged(m, 3));
  const small = marks.filter((m) => !chosen.has(m.id) && !m.cut && m.n >= 2 && m.w <= height * 1.4 && m.h <= height * 1.5).sort((a, b) => a.x - b.x);
  const added = new Set<number>();
  for (const l of lines) {
    const end = l.box.x + l.box.w;
    let right = end;
    let after = 0;
    for (const m of small) {
      if (added.has(m.id)) continue;
      const y = middleOf(l, m.x + m.w / 2);
      // Past the end of the line: its last dots, one after the other.
      const past = m.x > end - 1;
      if (past && (after >= 5 || m.x > right + height * 0.75 || m.w > height * 0.8)) continue;
      if (m.x < l.box.x - height * 0.7 || m.y < y - height * (past ? 0.7 : 0.95) || m.y + m.h > y + height * 0.85 || !like(m)) continue;
      added.add(m.id);
      boxes.push(m);
      if (past) {
        after++;
        right = Math.max(right, m.x + m.w);
      }
    }
  }
  take(ids, added);
  const far = distances(mask, w, h);
  const onPage = (b: Box): Box => ({ x: b.x + area.x, y: b.y + area.y, w: b.w, h: b.h });
  // The tilt all the lines agree on.
  const long = lines.filter((l) => l.count >= 4 && l.box.w >= height * 3);
  const weights = long.map((l) => ({ a: (Math.atan(l.slope) * 180) / Math.PI, n: l.count })).sort((a, b) => a.a - b.a);
  let angle = 0;
  let sum = 0;
  const half = weights.reduce((a, l) => a + l.n, 0) / 2;
  for (const l of weights) {
    sum += l.n;
    if (sum >= half) {
      angle = l.a;
      break;
    }
  }
  if (Math.abs(angle) < 2.5) angle = 0;
  // The capitals, as they stand: the upright box of a tilted letter is taller;
  // among small letters, the tallest are those of a capital's height.
  const lean = Math.sin((Math.abs(angle) * Math.PI) / 180) * 0.6;
  const heights = lines.flatMap((l) => l.marks.filter((m) => lettersIn(m) === 1 || lean === 0).map((m) => m.h - m.w * lean)).sort((a, b) => a - b);
  const tall = heights.length > 0 ? heights[Math.floor((heights.length - 1) * (asked.caps ? 0.5 : 0.85))] : height;
  return {
    box: onPage(around(boxes)),
    lines: lines.map((l) => onPage(l.box)),
    height: Math.max(4, tall),
    color,
    outline,
    angle: Math.round(angle * 10) / 10,
    score: reading.score,
    area,
    far,
    reach,
  };
}

/**
 * The drawing without the letters found: they are taken off with their
 * outline and their glow, `more` pixels further if asked, and the drawing
 * right around them goes on in their place. The rest stays as drawn.
 *
 * `others`: the letters of the texts close by, taken off too (the piece of
 * drawing given back may cover some of them), and `bubbles`, whose white and
 * whose lettering are no part of the drawing: neither is copied in the place
 * of the letters.
 */
export function eraseLetters(
  px: Pixels,
  l: Letters,
  { more = 0, others = [], bubbles = [] }: { more?: number; others?: Letters[]; bubbles?: BubbleRegion[] } = {},
): { pixels: Pixels; x: number; y: number } | null {
  const { area, far } = l;
  const reach = l.reach + more;
  let x0 = area.w, y0 = area.h, x1 = -1, y1 = -1;
  for (let y = 0; y < area.h; y++)
    for (let x = 0; x < area.w; x++) {
      if (far[y * area.w + x] > reach) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  if (x1 < 0) return null;
  // What is given back: the letters, and a pixel or two around.
  const own = { x0: Math.max(0, x0 - 2), y0: Math.max(0, y0 - 2), x1: Math.min(area.w - 1, x1 + 2), y1: Math.min(area.h - 1, y1 + 2) };
  // Enough of the drawing around to take the missing bits from.
  const pad = Math.max(16, Math.round(l.height * 1.2));
  x0 = Math.max(0, x0 - pad);
  y0 = Math.max(0, y0 - pad);
  x1 = Math.min(area.w - 1, x1 + pad);
  y1 = Math.min(area.h - 1, y1 + pad);
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const hole = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (far[(y0 + y) * area.w + x0 + x] <= reach) hole[y * w + x] = 1;
  const box = { x: area.x + x0, y: area.y + y0, w, h };
  const all = hole.slice();
  let more1 = 0;
  for (const o of others) {
    if (o === l) continue;
    for (let y = Math.max(box.y, o.area.y); y < Math.min(box.y + h, o.area.y + o.area.h); y++)
      for (let x = Math.max(box.x, o.area.x); x < Math.min(box.x + w, o.area.x + o.area.w); x++) {
        if (o.far[(y - o.area.y) * o.area.w + x - o.area.x] > o.reach) continue;
        all[(y - box.y) * w + x - box.x] = 1;
        more1++;
      }
  }
  const kept = new Uint8Array(w * h);
  for (const r of bubbles)
    for (let y = Math.max(box.y, r.y); y < Math.min(box.y + h, r.y + r.h); y++) {
      const a = r.spans[(y - r.y) * 2];
      if (a < 0) continue;
      for (let x = Math.max(box.x, a - 2); x <= Math.min(box.x + w - 1, r.spans[(y - r.y) * 2 + 1] + 2); x++) {
        const p = (y - box.y) * w + x - box.x;
        if (!hole[p]) kept[p] = 1;
        all[p] = 1;
        more1++;
      }
    }
  const pixels = (more1 > 0 ? heal(px, box, all) : null) ?? heal(px, box, hole);
  if (!pixels) return null;
  // Its own part of it, the bubbles as they are.
  const out = { w: own.x1 - own.x0 + 1, h: own.y1 - own.y0 + 1 };
  const data = new Uint8ClampedArray(out.w * out.h * 4);
  for (let y = 0; y < out.h; y++)
    for (let x = 0; x < out.w; x++) {
      const p = (own.y0 - y0 + y) * w + own.x0 - x0 + x;
      const from = kept[p] ? px.data : pixels.data;
      const i = kept[p] ? ((area.y + own.y0 + y) * px.width + area.x + own.x0 + x) * 4 : p * 4;
      for (let k = 0; k < 3; k++) data[(y * out.w + x) * 4 + k] = from[i + k];
      data[(y * out.w + x) * 4 + 3] = 255;
    }
  return { pixels: { data, width: out.w, height: out.h }, x: area.x + own.x0, y: area.y + own.y0 };
}
