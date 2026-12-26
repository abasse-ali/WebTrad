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
import type { LetterMap } from './nets';
import type { Box } from './text';

export type RGB = [number, number, number];

export interface Letters {
  /** Around the letters, their outline left out (pixels of the page given). */
  box: Box;
  lines: Box[];
  /** Height of the capitals. */
  height: number;
  color: RGB;
  /** The outline drawn around the letters, how thick it is and, when it is a glow, how far it fades. */
  outline?: { color: RGB; width: number; glow?: number };
  /** A second outline around the first: how far from the letters it goes. */
  rim?: { color: RGB; width: number };
  /** The shadow the letters cast, moved this far. */
  shade?: { dx: number; dy: number; color: RGB };
  /** Tilt of the lines, in degrees clockwise. */
  angle: number;
  /** How far the letters lean right per unit of height (italic lettering), 0 when they stand upright. */
  slant: number;
  /** The same as measured, however little: it means something once many letters agree on it. */
  lean: number;
  /** 0 to 1: how many of the text's letters were found, how close to the box. */
  score: number;
  /** No letter of the text is missing. */
  whole: boolean;
  /** The place examined and, for each of its pixels, how far the nearest letter is (0 on a letter). */
  area: Box;
  far: Uint8Array;
  /** How far from the letters their outline and their glow go. */
  reach: number;
  /** For each of these pixels, how far it is from what goes away with the letters: themselves, their outline, their shadow, their glow (0 on it). */
  cover: Uint8Array;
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

/** The colours most used in a box (or in what is `ours` in it, by the place of its pixels in the data): that of the letters is one of them. */
function palette(px: Pixels, box: Box, ours?: (i: number) => boolean): RGB[] {
  const { data, width: W } = px;
  const count = new Int32Array(4096);
  const sums = new Float64Array(4096 * 3);
  let total = 0;
  const step = Math.max(1, Math.floor(Math.sqrt((box.w * box.h) / 40000)));
  for (let y = box.y; y < box.y + box.h; y += step)
    for (let x = box.x; x < box.x + box.w; x += step) {
      const i = (y * W + x) * 4;
      if (ours && !ours(i)) continue;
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
  /** Its brackets, marks as tall as letters. */
  tall: number;
  /** Its small marks: dots, commas, quotes, the dots of its "!" and "?"… and how many follow one another at most. */
  signs: number;
  run: number;
  box: Box;
  taken: Box[];
  /** The bubble they are in: what is outside it is not looked at. */
  inside?: BubbleRegion;
}

/** Takes off a mask of `area` what is outside a bubble. */
function onlyInside(on: Uint8Array, area: Box, r: BubbleRegion): void {
  for (let y = 0; y < area.h; y++) {
    const row = area.y + y - r.y;
    const from = row >= 0 && row < r.h ? r.spans[row * 2] : -1;
    const x0 = from < 0 ? area.w : Math.max(0, Math.min(area.w, from - area.x));
    const x1 = from < 0 ? area.w : Math.max(x0, Math.min(area.w, r.spans[row * 2 + 1] + 1 - area.x));
    on.fill(0, y * area.w, y * area.w + x0);
    on.fill(0, y * area.w + x1, (y + 1) * area.w);
  }
}

interface Reading {
  lines: Line[];
  height: number;
  score: number;
  /** The same, less when lines of the box are left out: what two readings are compared by. */
  rank: number;
  marks: Mark[];
  ids: Int32Array;
}

const around = (boxes: readonly Box[]): Box => {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
};

/** Small marks a text has besides the body of its letters. */
function signsIn(text: string): number {
  let n = 0;
  for (const c of text) {
    if (c === '…') n += 3;
    else if (/["“”„«»:;%=ij]/u.test(c)) n += /[ij]/.test(c) ? 1 : 2;
    else if (/[\p{P}\p{S}]/u.test(c) || c.normalize('NFD').length > 1) n++;
  }
  return n;
}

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
  const { n, size, caps, alone, tall, box, taken } = want;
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
  // Pieces of one line (a wide space, or its small letters linked on one side
  // and its tall ones on the other): put back together.
  lines.sort((a, b) => a.box.x - b.box.x);
  // (Side by side, not one over the other: letters and their shadow.)
  const beside = (a: Mark[], b: Mark[]) => !b.some((m) => a.some((o) => Math.min(m.x + m.w, o.x + o.w) - Math.max(m.x, o.x) > Math.min(m.w, o.w) * 0.6));
  for (let i = 0; i < lines.length; i++)
    for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i];
      const b = lines[j];
      const gap = b.box.x - (a.box.x + a.box.w);
      if (gap > height * 2.6 || (gap < 0 && !beside(a.marks, b.marks))) continue;
      const x = gap < 0 ? (b.box.x + Math.min(a.box.x + a.box.w, b.box.x + b.box.w)) / 2 : b.box.x;
      if (Math.abs(midY(a, x) - midY(b, x)) > height * (gap < 0 ? 0.5 : 0.4)) continue;
      const members = [...a.marks, ...b.marks].sort((p, q) => p.x - q.x);
      lines[i] = { marks: members, box: around(members), count: a.count + b.count, slope: slopeOf(members, height, caps) };
      lines.splice(j, 1);
      j = i;
    }
  // Lines stacked under one another, then the run of them that fits the text.
  // (Among small letters the height most of them share is theirs, not a capital's.)
  const below = height * (caps ? 2.7 : 3.5);
  const blocks: Line[][] = [];
  for (const l of lines.sort((a, b) => a.box.y + a.box.h / 2 - (b.box.y + b.box.h / 2))) {
    const block = blocks.find((k) =>
      k.some((o) => {
        const overlap = Math.min(o.box.x + o.box.w, l.box.x + l.box.w) - Math.max(o.box.x, l.box.x);
        if (overlap < Math.min(o.box.w, l.box.w) * 0.25) return false;
        const x = Math.max(o.box.x, l.box.x) + overlap / 2;
        const d = Math.abs(midY(l, x) - midY(o, x));
        return d <= below && d >= height * 0.7;
      }),
    );
    if (block) block.push(l);
    else blocks.push([l]);
  }
  let best: Reading | null = null;
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  // How well a number of letters fits: as many marks as letters, or a few
  // less (some are drawn touching); wide ones ("W", "M") count for two by
  // their width, and an "I" alone on its line was then one too many. Its
  // brackets are marks as well, or not (two of them made nine letters eleven,
  // and pieces of the drawing were a better match).
  const fits = (few: number, count: number) => {
    const m = Math.max(n, Math.min(n + tall, few));
    return m < few ? m / few : m > count ? count / m : 1 - (0.12 * (m - few)) / m;
  };
  // Letters stand on one line; pieces of the drawing do so by chance.
  const standing = (l: Line) => {
    const feet = l.marks.map((k) => ({ y: k.y + k.h - l.slope * (k.x + k.w / 2), n: lettersIn(k) })).sort((a, b) => a.y - b.y);
    const foot = feet[feet.length >> 1].y;
    return feet.reduce((a, k) => a + (Math.abs(k.y - foot) <= Math.max(1.5, height * 0.14) ? k.n : 0), 0);
  };
  for (const block of blocks) {
    for (let i = 0; i < block.length; i++) {
      let count = 0;
      let few = 0;
      for (let j = i; j < block.length; j++) {
        count += block[j].count;
        few += block[j].marks.reduce((a, m) => a + Math.max(1, lettersIn(m) - 1), 0);
        const run = block.slice(i, j + 1);
        const b = around(run.map((l) => l.box));
        const dx = Math.abs(b.x + b.w / 2 - cx) / Math.max(b.w, box.w, height * 3);
        const dy = Math.abs(b.y + b.h / 2 - cy) / Math.max(b.h, box.h, height * 3);
        const near = 1 - Math.min(1, dx * 1.6) * 0.45 - Math.min(1, dy * 1.3) * 0.55;
        // Letters of their own weigh more than a blob as wide as a word.
        const own = run.reduce((a, l) => a + l.marks.filter((m) => lettersIn(m) === 1).length, 0);
        const single = 0.75 + (0.25 * Math.min(own, count)) / count;
        const level = 0.85 + (0.15 * run.reduce((a, l) => a + standing(l), 0)) / count;
        const score = fits(few, count) * single * level * (0.4 + 0.6 * near);
        // Between two readings, the one that leaves out no line of the box (the
        // first line of a letter, short and on the left, stayed in English).
        const rank = score * (0.75 + 0.25 * Math.min(1, (b.h + height * 0.9) / box.h));
        if (!best || rank > best.rank) best = { lines: run, height, score, rank, marks, ids };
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
 * already given to other texts, `inside` is the bubble they are in when it is
 * known: the drawing around it is not looked at.
 */
export function findLetters(px: Pixels, box: Box, text: string, taken: Box[] = [], inside?: BubbleRegion): Letters | null {
  if (UNCOUNTED.test(text)) return null;
  const n = [...text.replace(/[^\p{L}\p{N}?!&%$#@+]/gu, '')].length;
  if (n < 2 || box.w < 6 || box.h < 5) return null;
  const chars = Math.max(n, text.replace(/\s+/g, ' ').trim().length);
  const cased = text.replace(/[^\p{L}]/gu, '');
  const caps = [...cased].filter((c) => c === c.toLocaleUpperCase()).length >= cased.length * 0.85;
  const signs = signsIn(text);
  const run = Math.max(0, ...(text.match(/[^\p{L}\p{N}\s]+/gu) ?? []).map((r) => signsIn(r)));
  const tall = text.match(/[()[\]{}|/]/g)?.length ?? 0;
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
    const reading = bestReading(px, area, { n, size, caps, alone, tall, signs, run, box, taken, inside });
    if (reading && (!found || reading.rank > found.reading.rank)) found = { reading, area };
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
  return describe(px, found.area, found.reading, { n, size, caps, alone, tall, signs, run, box, taken, inside });
}

/**
 * How much each pixel stands out as part of a thin stroke, lighter (or
 * darker) than what is on both sides of it up to `r` pixels away, whatever
 * the drawing under it: small blurred letters across a bright sky and a dark
 * cape are found alike.
 */
function strokesOf(px: Pixels, area: Box, r: number, bright: boolean): Uint8Array {
  const { x, y, w, h } = area;
  const from = new Uint8Array(w * h);
  for (let j = 0, p = 0; j < h; j++)
    for (let i = 0, o = ((y + j) * px.width + x) * 4; i < w; i++, p++, o += 4) {
      const v = Math.round(light(px.data[o], px.data[o + 1], px.data[o + 2]));
      from[p] = bright ? v : 255 - v;
    }
  // The darkest around each pixel, then the lightest of these.
  const slide = (v: Uint8Array, low: boolean): Uint8Array => {
    let a = v;
    for (const across of [true, false]) {
      const out = new Uint8Array(w * h);
      const long = across ? w : h;
      const step = across ? 1 : w;
      for (let line = 0; line < (across ? h : w); line++) {
        const start = across ? line * w : line;
        for (let k = 0; k < long; k++) {
          let best = a[start + k * step];
          for (let d = Math.max(0, k - r); d <= Math.min(long - 1, k + r); d++) {
            const q = a[start + d * step];
            if (low ? q < best : q > best) best = q;
          }
          out[start + k * step] = best;
        }
      }
      a = out;
    }
    return a;
  };
  const under = slide(slide(from, true), false);
  for (let p = 0; p < under.length; p++) under[p] = from[p] - under[p];
  return under;
}

/** How much the letters of a box (of the place examined, `w` wide) stand out, as strokes: what the clearest tenth of what stands out there does. */
function strengthOf(strokes: Uint8Array, w: number, box: Box): number {
  const bins = new Int32Array(256);
  let n = 0;
  for (let y = box.y; y < box.y + box.h; y++)
    for (let x = box.x; x < box.x + box.w; x++) {
      const v = strokes[y * w + x];
      if (v < 25) continue;
      bins[v]++;
      n++;
    }
  if (n < 20) return 0;
  let over = 0;
  for (let v = 255; v > 0; v--) if ((over += bins[v]) >= n * 0.1) return v;
  return 0;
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
  const attempt = (is: (i: number, p: number) => boolean) => {
    for (let r = 0, p = 0; r < h; r++) for (let c = 0, i = ((y + r) * W + x) * 4; c < w; c++, p++, i += 4) on[p] = is(i, p) ? 1 : 0;
    if (asked.inside) onlyInside(on, area, asked.inside);
    const reading = read(on, w, h, want);
    if (!reading) return;
    const clear = standsOut(px, area, reading);
    reading.score *= clear;
    reading.rank *= clear;
    if (!best || reading.rank > best.rank) best = reading;
  };
  const lum = (i: number) => light(data[i], data[i + 1], data[i + 2]);
  if (px.marks) {
    // Among what the network takes for lettering only: nothing of the drawing
    // is left to be taken for letters, whatever its colour.
    const { letters, all } = px.marks;
    const ours = (i: number) => all[i >> 2] > FAINT;
    let n = 0;
    for (let r = inner.y; r < inner.y + inner.h; r++) for (let c = inner.x; c < inner.x + inner.w; c++) if (all[r * W + c] > LETTERING) n++;
    if (n > inner.w * inner.h * 0.03) {
      for (const t of [128, 70]) attempt((i) => letters[i >> 2] > t);
      const colors = palette(px, inner, ours);
      for (const within of [100, 180]) {
        for (const c of colors) attempt((i) => ours(i) && apart(data, i, c) < within);
        if (best && (best as Reading).score > 0.9) return best;
      }
      for (const t of [205, 160]) attempt((i) => ours(i) && lum(i) >= t);
      for (const t of [60, 105]) attempt((i) => ours(i) && lum(i) <= t);
      if (best && (best as Reading).score > 0.8) return best;
    }
  }
  const colors = palette(px, inner);
  for (const within of [100, 180]) {
    for (const c of colors) attempt((i) => apart(data, i, c) < within);
    if (best && (best as Reading).score > 0.9) return best;
  }
  // Letters in several shades (a gradient, small blurred letters): all that is light, all that is dark.
  for (const t of [205, 160]) attempt((i) => lum(i) >= t);
  for (const t of [60, 105]) attempt((i) => lum(i) <= t);
  if (best && (best as Reading).score > 0.8) return best;
  // Small and blurred, or over a drawing now lighter and now darker: as strokes.
  for (const bright of [true, false]) {
    const strokes = strokesOf(px, area, Math.max(2, Math.round(asked.size * 0.22)), bright);
    const strength = strengthOf(strokes, w, here(inner));
    if (strength < 40) continue;
    for (const share of [0.65, 0.48]) attempt((_, p) => strokes[p] >= strength * share);
  }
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
  const beside: number[] = [];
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
      } else if (!ids[p]) {
        if (wanted.has(ids[p - 2]) || wanted.has(ids[p + 2]) || wanted.has(ids[p - w * 2]) || wanted.has(ids[p + w * 2])) ring.push(at(p));
        if (wanted.has(ids[p - 1]) || wanted.has(ids[p + 1]) || wanted.has(ids[p - w]) || wanted.has(ids[p + w])) beside.push(at(p));
      }
    }
  if (inside[0].length < 12 || ring.length < 12) return 0.4;
  const median = (v: number[]) => v.sort((a, c) => a - c)[v.length >> 1];
  const c: RGB = [median(inside[0]), median(inside[1]), median(inside[2])];
  const sharp = ring.filter((i) => apart(px.data, i, c) > 130).length / ring.length;
  const m: RGB = [0, 1, 2].map((k) => median(ring.map((i) => px.data[i + k]))) as RGB;
  const even = ring.filter((i) => apart(px.data, i, m) < 120).length / ring.length;
  const full = 0.9 + 0.1 * Math.min(1, core / inside[0].length / 0.35);
  // Right beside a letter nothing is as much of its colour as itself: it is
  // where these marks are the soft edge of the letters, or the paper left
  // between them.
  const v = [0, 1, 2].map((k) => c[k] - m[k]);
  const long = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
  const more = beside.filter((i) => v[0] * (px.data[i] - m[0]) + v[1] * (px.data[i + 1] - m[1]) + v[2] * (px.data[i + 2] - m[2]) > long * 0.85).length / Math.max(1, beside.length);
  const own = 1 - 0.6 * Math.min(1, Math.max(0, more - 0.04) / 0.2);
  return (0.4 + 0.42 * Math.min(1, sharp / 0.85) + 0.18 * even) * full * own;
}

/**
 * What is met going straight out from the side of the letters, from each of
 * its points: the colours a pixel away, two pixels away… up to the next
 * letter, or `deep` pixels.
 */
export class Rays {
  /** Colours, `deep + 1` steps per ray (the first one is on the letter). */
  private readonly rgb: Uint8Array;
  /** How far each ray goes, and the eighth of a turn it goes to (0: left, 2: up, 4: right, 6: down). */
  private readonly length: Uint8Array;
  private readonly to: Uint8Array;
  private readonly count: number;
  constructor(px: Pixels, area: Box, far: Uint8Array, readonly deep: number) {
    const { w, h } = area;
    const side: number[] = [];
    for (let y = 2; y < h - 2; y++)
      for (let x = 2; x < w - 2; x++) {
        const p = y * w + x;
        if (!far[p] && (far[p - 1] || far[p + 1] || far[p - w] || far[p + w])) side.push(p);
      }
    const every = Math.ceil(side.length / 5000);
    const most = Math.ceil(side.length / Math.max(1, every));
    const rgb = new Uint8Array(most * (deep + 1) * 3);
    const length = new Uint8Array(most);
    const to = new Uint8Array(most);
    let count = 0;
    for (let s = 0; s < side.length; s += every) {
      const x = side[s] % w;
      const y = (side[s] - x) / w;
      // Away from the letter: where there is less of it around.
      let nx = 0;
      let ny = 0;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const out = far[side[s] + dy * w + dx] ? 1 : -1;
          nx += dx * out;
          ny += dy * out;
        }
      const n = Math.hypot(nx, ny);
      if (n < 4) continue;
      nx /= n;
      ny /= n;
      let d = 0;
      for (; d <= deep; d++) {
        const xx = Math.round(x + nx * d);
        const yy = Math.round(y + ny * d);
        if (xx < 0 || yy < 0 || xx >= w || yy >= h || far[yy * w + xx] < d * 0.8 - 1) break;
        const i = ((area.y + yy) * px.width + area.x + xx) * 4;
        const o = (count * (deep + 1) + d) * 3;
        for (let k = 0; k < 3; k++) rgb[o + k] = px.data[i + k];
      }
      length[count] = d - 1;
      to[count++] = Math.floor(((Math.atan2(ny, nx) / Math.PI + 1) * 4 + 0.5) % 8);
    }
    this.rgb = rgb;
    this.length = length;
    this.to = to;
    this.count = count;
  }

  /**
   * How wide a band of `color` goes all along the letters: none of the rays
   * leaves it before its end, many do right after. Undefined when they leave
   * it anywhere (dots, hatching, hair) or never do (nothing but that colour
   * around). `many`: the share of them that leave it there at least.
   */
  band(color: RGB, most: number, many = 0.09): number | undefined {
    // Rays whose last pixel of that colour is the d-th one, rays that get there.
    const left = new Int32Array(this.deep + 2);
    const past = new Int32Array(this.deep + 2);
    let on = 0;
    for (let r = 0; r < this.count; r++) {
      const at = r * (this.deep + 1) * 3;
      const is = (d: number) => apart(this.rgb, at + d * 3, color) < 100;
      // Past the soft edge of the letter.
      let d = 1;
      while (d <= 3 && d <= this.length[r] && !is(d)) d++;
      if (d > this.length[r] || !is(d)) continue;
      on++;
      while (d < this.length[r] && is(d + 1)) d++;
      for (let k = 1; k <= d; k++) past[k]++;
      if (d < this.length[r]) left[d]++;
    }
    if (on < Math.max(30, this.count * 0.55)) return undefined;
    let best: number | undefined;
    let most1 = 0;
    let before = 0;
    let crossed = 0;
    for (let d = 1; d <= Math.min(most, this.deep - 3); d++) {
      // As many would have left it before as after, with no outline there.
      const ahead = left[d] + left[d + 1] + left[d + 2];
      const expected = (ahead / Math.max(1, past[d]) / 3) * crossed;
      if (ahead >= Math.max(12, past[d] * many) && expected >= 10 && before <= expected * 0.25 && expected > most1) {
        most1 = expected;
        best = d;
      }
      before += left[d];
      crossed += past[d];
    }
    return best;
  }

  /**
   * Up to where the colours change together: all around the letters (the end
   * of their outline, of a second one, of a glow), and further to one side
   * only (`shade`: the way their shadow falls).
   */
  settles(most: number): { all: number; shade?: { dx: number; dy: number } } {
    const { deep, count, rgb, length, to } = this;
    const last = Math.min(deep - 2, most);
    const bins = new Int32Array(511);
    // The change from each distance to two pixels further, on each side: that most of the rays share.
    const steps: (RGB | null)[][] = [];
    for (let side = 0; side < 8; side++) {
      const own: number[] = [];
      for (let r = 0; r < count; r++) if (to[r] === side) own.push(r);
      const row: (RGB | null)[] = [null];
      for (let d = 1; d <= last; d++) {
        const seen = own.filter((r) => length[r] >= d + 2);
        if (seen.length < 16) {
          row.push(null);
          continue;
        }
        const step: RGB = [0, 0, 0];
        for (let k = 0; k < 3; k++) {
          bins.fill(0);
          for (const r of seen) {
            const i = (r * (deep + 1) + d) * 3 + k;
            bins[rgb[i + 6] - rgb[i] + 255]++;
          }
          // The one that 60% of them reach at least, one way or the other.
          const need = seen.length * 0.6;
          let up = 510;
          for (let n = bins[up]; n < need && up > 255; ) n += bins[--up];
          let down = 0;
          for (let n = bins[down]; n < need && down < 255; ) n += bins[++down];
          step[k] = up > 255 ? up - 255 : down - 255;
        }
        row.push(step);
      }
      steps.push(row);
    }
    const size = (c: RGB | null) => (c ? Math.abs(c[0]) + Math.abs(c[1]) + Math.abs(c[2]) : 0);
    const middle = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];
    let all = 1;
    let little = 0;
    let glow = 0;
    const turns = new Float64Array(last + 2);
    for (let d = 1; d <= last; d++) {
      const have = steps.flatMap((row) => (row[d] ? [row[d]!] : []));
      if (have.length < 5) break;
      const change = [0, 1, 2].reduce((a, k) => a + Math.abs(middle(have.map((c) => c[k]))), 0);
      // Past a stretch of one colour: the end of an outer outline, a clear step.
      turns[d] = change;
      little = change > 8 && change < 80 ? little + 1 : 0;
      if (change <= (d - all <= 2 ? 8 : 60)) continue;
      all = d;
      glow = little;
    }
    // A glow, that fades little by little: to its very end.
    if (glow >= 5) while (all < last && turns[all + 1] > 3) all++;
    // A shadow: on two to four sides next to each other the same step further on.
    const further = steps.map((row) => {
      let end = 0;
      for (let d = all + 1; d <= Math.min(last, all + most * 0.6) && d <= Math.max(end, all) + 4; d++) if (size(row[d]) > 60) end = d;
      return end;
    });
    const sides = further.flatMap((end, side) => (end > 0 ? [side] : []));
    let shade: { dx: number; dy: number } | undefined;
    if (sides.length >= 2 && sides.length <= 5) {
      const start = sides.find((s) => !further[(s + 7) % 8]);
      let n = 0;
      if (start !== undefined) while (n < 8 && further[(start + n) % 8]) n++;
      if (start !== undefined && n === sides.length) {
        let dx = 0;
        let dy = 0;
        for (const s of sides) {
          const turn = (s / 4 - 1) * Math.PI;
          dx += Math.cos(turn);
          dy += Math.sin(turn);
        }
        const long = Math.max(...sides.map((s) => further[s])) - all;
        const one = Math.hypot(dx, dy) || 1;
        shade = { dx: Math.round((dx / one) * long), dy: Math.round((dy / one) * long) };
      }
    }
    return { all, shade };
  }
}

/**
 * What surrounds the letters, ring after ring: the outline drawn around them
 * (one colour all along, that the drawing further out is not) and how far it
 * goes, with its glow or its soft edge, the way their shadow falls, and the
 * colour near them.
 */
function surroundings(px: Pixels, area: Box, far: Uint8Array, height: number, color: RGB): { outline?: Letters['outline']; rim?: Letters['rim']; reach: number; shade?: { dx: number; dy: number }; near: RGB } {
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
  // On the other side of the background than the letters (black around white
  // ones on a grey wall), or clearly not the colour of the background.
  const beyond = isLight ? light(...rim) < light(...back) - 25 : light(...rim) > light(...back) + 25;
  // Measured point by point: over a black cape a black outline seemed to go on
  // to the end of it, and everything around the letters was taken off.
  const rays = new Rays(px, area, far, Math.max(10, Math.min(48, Math.round(height * 1.4))));
  let band = gap >= 140 ? rays.band(rim, limit) : undefined;
  const { all, shade } = rays.settles(Math.round(height));
  const top = Math.max(shares[1], shares[2], shares[3]);
  const ringed = gap >= 140 && top >= 0.55 && backShare <= 0.78 && (beyond || gapOf(rim, back) > 120 || top - backShare > 0.4);
  // (Mostly over something of its colour, it shows in a few places only. In
  // none of them, nor all at once: a soft shading was taken for it.)
  if (ringed) band ??= rays.band(rim, limit, 0.03);
  const mid = (top + backShare) / 2;
  let width = at;
  while (width < limit && shares[width + 1] >= mid) width++;
  const step = Math.max(1, Math.round(height * 0.04));
  // (The change is met all around them, not above or below only, as in a gradient.)
  const ends = all >= Math.max(2, width - step) && shares[Math.max(1, width - step)] - shares[Math.min(depth, width + 1 + step)] > (top - backShare) * 0.75;
  if (ringed && (band !== undefined || gapOf(rim, back) > 120 || ends)) {
    // (Among the dots of a tone the rays end anywhere, now and then all at once.)
    outline = { color: rim, width: Math.max(at, Math.min(width, band ?? Math.max(all, Math.round(height * 0.12)))) };
  } else if (band !== undefined && band >= 2) {
    // An outline of the colour of the background, seen where it cuts the
    // lines of the drawing (hair, speed lines).
    outline = { color: rim, width: band };
  }
  // A glow: from the letters on, its colour goes little by little to that of
  // the background, when an outline ends at once. (A second outline has a
  // colour of its own.)
  const axis = [0, 1, 2].map((k) => back[k] - rim[k]);
  const long = Math.hypot(...axis);
  let end = 0;
  if (outline && long > 40) {
    const gone = Array.from({ length: depth }, (_, d) => {
      const c = rings.median(d + 1);
      return [0, 1, 2].reduce((a, k) => a + (c[k] - rim[k]) * axis[k], 0) / (long * long);
    });
    const fading = gone.map((v, d) => ({ v, d: d + 1 })).filter(({ v }) => v > 0.12 && v < 0.88);
    const steep = Math.max(...gone.slice(2).map((v, d) => v - gone[d]));
    if (fading.length >= Math.max(4, height * 0.2) && steep < 0.5) {
      const { d } = fading[fading.length - 1];
      outline.glow = d;
      // To where nothing of it is left.
      end = d;
      while (end < Math.min(depth, d * 1.4) && gone[end - 1] < 0.95) end++;
    }
  }
  // A second outline: past the first one, a colour of its own all along the letters.
  let second: Letters['rim'];
  if (outline && !outline.glow && all >= outline.width + Math.max(2, height * 0.06)) {
    const from = Math.min(all, outline.width + 2);
    const c = rings.median(from, Math.max(from, all - 1));
    const same = rings.shares(c, 90);
    if (gapOf(c, outline.color) > 90 && Math.min(same[from], same[Math.max(from, all - 1)]) > 0.6 && same[Math.min(depth, all + 2)] < same[from] - 0.2) second = { color: c, width: all };
  }
  // (The outline's own soft edge: a pixel more.)
  const reach = Math.max(outline ? outline.width + 1 : 1, all, end) + Math.max(1, Math.round(height * 0.06));
  return { outline, rim: second, reach: Math.max(height >= 13 ? 3 : 2, reach), shade, near: rings.median(2, 4) };
}

/**
 * Adds to a mask of letters what is beside them, in the given places, and
 * nearer to their colour than to `rim`, what is around them: `most` pixels
 * further at most.
 */
function complete(px: Pixels, area: Box, mask: Uint8Array, places: Box[], color: RGB, rim: RGB, most: number): void {
  const axis = [0, 1, 2].map((k) => color[k] - rim[k]);
  const long = axis[0] * axis[0] + axis[1] * axis[1] + axis[2] * axis[2];
  if (long < 2500) return;
  const { w, h } = area;
  for (let pass = 0; pass < most; pass++) {
    const was = mask.slice();
    for (const b of places)
      for (let y = Math.max(1, b.y); y < Math.min(h - 1, b.y + b.h); y++)
        for (let x = Math.max(1, b.x); x < Math.min(w - 1, b.x + b.w); x++) {
          const p = y * w + x;
          if (was[p] || !(was[p - 1] || was[p + 1] || was[p - w] || was[p + w] || was[p - w - 1] || was[p - w + 1] || was[p + w - 1] || was[p + w + 1])) continue;
          const i = ((area.y + y) * px.width + area.x + x) * 4;
          const c = [px.data[i] - rim[0], px.data[i + 1] - rim[1], px.data[i + 2] - rim[2]];
          const share = (c[0] * axis[0] + c[1] * axis[1] + c[2] * axis[2]) / long;
          if (share >= 0.5 && Math.hypot(c[0] - share * axis[0], c[1] - share * axis[1], c[2] - share * axis[2]) <= Math.sqrt(long) * 0.35) mask[p] = 1;
        }
  }
}

interface SoftMark extends Mark {
  /** Where they are in the place examined. */
  pixels: number[];
}

/**
 * Marks of the letters' colour in a window of the place examined, even soft
 * ones: what is nearer to that colour than to `rim` (that of the letters'
 * outline, else of what is around there). `mask`: what is known of the
 * letters. Those that go on out of the window are said to be cut.
 */
function softMarks(px: Pixels, area: Box, window: Box, mask: Uint8Array, color: RGB, rim?: RGB): SoftMark[] {
  const x0 = Math.max(1, Math.floor(window.x));
  const y0 = Math.max(1, Math.floor(window.y));
  const w = Math.min(area.w - 1, Math.ceil(window.x + window.w)) - x0;
  const h = Math.min(area.h - 1, Math.ceil(window.y + window.h)) - y0;
  if (w < 2 || h < 2) return [];
  const at = (x: number, y: number) => ((area.y + y0 + y) * px.width + area.x + x0 + x) * 4;
  // A pixel around the letters known is their soft edge.
  const near = (x: number, y: number) => {
    const p = (y0 + y) * area.w + x0 + x;
    return mask[p] || mask[p - 1] || mask[p + 1] || mask[p - area.w] || mask[p + area.w];
  };
  if (!rim) {
    const seen: number[][] = [[], [], []];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (!near(x, y)) for (let k = 0; k < 3; k++) seen[k].push(px.data[at(x, y) + k]);
    if (seen[0].length < 6) return [];
    rim = seen.map((v) => v.sort((a, b) => a - b)[v.length >> 1]) as RGB;
  }
  const axis = [0, 1, 2].map((k) => color[k] - rim![k]);
  const long = Math.hypot(...axis);
  if (long < 50) return [];
  const on = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (near(x, y)) continue;
      const i = at(x, y);
      const c = [0, 1, 2].map((k) => px.data[i + k] - rim![k]);
      const share = (c[0] * axis[0] + c[1] * axis[1] + c[2] * axis[2]) / (long * long);
      if (share >= 0.42 && Math.hypot(...c.map((v, k) => v - share * axis[k])) <= long * 0.35) on[y * w + x] = 1;
    }
  const { marks, ids } = marksOf(on, w, h);
  const out = marks.map((m): SoftMark => ({ ...m, x: m.x + x0, y: m.y + y0, pixels: [] }));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (ids[y * w + x]) out[ids[y * w + x] - 1].pixels.push((y0 + y) * area.w + x0 + x);
  return out.filter((m) => m.n >= 2);
}

/** The colour of the shadow of letters: that of what is where they would be, moved, and is neither them nor their outline. */
function shadeColor(px: Pixels, area: Box, mask: Uint8Array, { dx, dy }: { dx: number; dy: number }, outline: number): RGB | undefined {
  const { w, h } = area;
  const far = distances(mask, w, h);
  const seen: number[][] = [[], [], []];
  for (let y = Math.max(0, -dy); y < h - Math.max(0, dy); y++)
    for (let x = Math.max(0, -dx); x < w - Math.max(0, dx); x++) {
      const to = (y + dy) * w + x + dx;
      if (!mask[y * w + x] || far[to] <= outline + 1) continue;
      const i = ((area.y + y + dy) * px.width + area.x + x + dx) * 4;
      for (let k = 0; k < 3; k++) seen[k].push(px.data[i + k]);
    }
  if (seen[0].length < 20) return undefined;
  return seen.map((v) => v.sort((a, b) => a - b)[v.length >> 1]) as RGB;
}

/** The marks of a mask, and the way they go when moved by `dx`, `dy`: letters and their shadow. */
function sweep(mask: Uint8Array, w: number, h: number, { dx, dy }: { dx: number; dy: number }): void {
  const from = mask.slice();
  const n = Math.max(Math.abs(dx), Math.abs(dy));
  for (let k = 1; k <= n; k++) {
    const mx = Math.round((dx * k) / n);
    const my = Math.round((dy * k) / n);
    for (let y = Math.max(0, -my); y < Math.min(h, h - my); y++)
      for (let x = Math.max(0, -mx); x < Math.min(w, w - mx); x++) if (from[y * w + x]) mask[(y + my) * w + x + mx] = 1;
  }
}

/**
 * How far letters lean right per unit of height: the lean that, undone, stands
 * the sides of their strokes up straightest, letter by letter. Told from the
 * letters alone: strands of hair behind them made upright ones italic. 0 when
 * they stand upright, or lean as much one way as the other (an "A", a "W").
 */
function slantOf(ids: Int32Array, w: number, lines: Line[], height: number): { slant: number; lean: number } {
  const sides: { u: number[]; v: number[] }[] = [];
  for (const l of lines) {
    const long = Math.hypot(1, l.slope);
    for (const m of l.marks) {
      if (m.h < height * 0.6) continue;
      const u: number[] = [];
      const v: number[] = [];
      for (let y = m.y; y < m.y + m.h; y++)
        for (let x = Math.max(0, m.x - 1); x < Math.min(w - 1, m.x + m.w); x++) {
          if ((ids[y * w + x] === m.id) === (ids[y * w + x + 1] === m.id)) continue;
          // In the frame of the line, from the middle of the letter.
          const dx = x + 1 - m.x - m.w / 2;
          const dy = y - m.y - m.h / 2;
          u.push((dx + dy * l.slope) / long);
          v.push((dy - dx * l.slope) / long);
        }
      if (u.length >= 8) sides.push({ u, v });
    }
  }
  if (sides.length < 4) return { slant: 0, lean: 0 };
  const reach = Math.ceil(height * 6);
  const bins = new Float64Array(reach * 2 + 4);
  // (Shared between the columns around: upright, the sides fall right on them.)
  const straight = (k: number) => {
    let sum = 0;
    for (const { u, v } of sides) {
      let lo = bins.length;
      let hi = 0;
      for (let i = 0; i < u.length; i++) {
        const x = Math.max(1, Math.min(reach * 2, u[i] + k * v[i] + reach));
        const at = Math.floor(x);
        const part = x - at;
        bins[at - 1] += (1 - part) / 2;
        bins[at] += 0.5;
        bins[at + 1] += 0.5;
        bins[at + 2] += part / 2;
        lo = Math.min(lo, at - 1);
        hi = Math.max(hi, at + 2);
      }
      for (let p = lo; p <= hi; p++) {
        sum += bins[p] * bins[p];
        bins[p] = 0;
      }
    }
    return sum;
  };
  const tried = Array.from({ length: 23 }, (_, i) => (i - 8) * 0.03).map((k) => ({ k, s: straight(k) }));
  const most = Math.max(...tried.map((t) => t.s));
  // The middle of those that do about as well.
  const good = tried.filter((t) => t.s > most * 0.985).map((t) => t.k);
  const lean = (good[0] + good[good.length - 1]) / 2;
  const rounded = Math.round(lean * 100) / 100;
  return { slant: Math.abs(lean) > 0.1 && most > straight(0) * 1.015 && most > straight(-lean) * 1.12 ? rounded : 0, lean: rounded };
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

  const { outline, rim, reach, shade, near } = surroundings(px, area, distances(mask, w, h), height, color);
  const boxes = lines.map((l) => l.box);
  const middleOf = (l: Line, x: number) => l.box.y + l.box.h / 2 + l.slope * (x - (l.box.x + l.box.w / 2));
  let missing = asked.n - lines.reduce((a, l) => a + l.count, 0);
  if (missing > 0 && (px.marks || !outline || height < 14)) {
    // Letters missing at the ends of the lines or among them: where the drawing
    // is nearly of their colour they were taken together with it, or the
    // network saw nothing there. Told apart with a finer eye, or a coarser one.
    const box = { x: asked.box.x - area.x, y: asked.box.y - area.y, w: asked.box.w, h: asked.box.h };
    const eyes: ((i: number, p: number) => boolean)[] = [36, 60, 100, 150, 210].map((within) => (i) => apart(px.data, i, color) < within);
    if (asked.n >= 8) {
      const strokes = strokesOf(px, area, Math.max(2, Math.round(height * 0.24)), light(...color) > 128);
      const strength = strengthOf(strokes, w, around(lines.map((l) => l.box)));
      if (strength >= 40) for (const share of [0.7, 0.55, 0.42]) eyes.push((_, p) => strokes[p] >= strength * share);
    }
    for (const eye of eyes) {
      if (missing <= 0) break;
      const on = new Uint8Array(w * h);
      for (let y = 0, p = 0; y < h; y++) for (let x = 0, i = ((area.y + y) * px.width + area.x) * 4; x < w; x++, p++, i += 4) on[p] = !mask[p] && eye(i, p) ? 1 : 0;
      if (asked.inside) onlyInside(on, area, asked.inside);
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
    // Still not found: joined to a line of the drawing of nearly their colour
    // (the crown they are written over). Where a line of letters has a hole a
    // letter wide with something of their colour in it, that is taken, the
    // drawing with it.
    for (const l of lines) {
      const own = boxes.filter((b) => Math.abs(b.y + b.h / 2 - middleOf(l, b.x + b.w / 2)) < height * 0.45).sort((a, b) => a.x - b.x);
      let end = own[0].x + own[0].w;
      for (const b of own) {
        const [x0, x1] = [end + 1, b.x - 1];
        end = Math.max(end, b.x + b.w);
        if (x1 - x0 < height) continue;
        const there: number[] = [];
        for (let x = x0; x < x1; x++) {
          const y0 = Math.max(0, Math.round(middleOf(l, x) - height * 0.58));
          for (let y = y0; y < Math.min(h, y0 + height * 1.16); y++) if (ids[y * w + x] && !mask[y * w + x]) there.push(y * w + x);
        }
        if (there.length < (x1 - x0) * height * 0.1) continue;
        for (const p of there) mask[p] = 1;
        boxes.push({ x: x0, y: Math.round(middleOf(l, (x0 + x1) / 2) - height / 2), w: x1 - x0, h: height });
      }
    }
  }

  // Dots, commas, accents, quotes, hyphens: the small marks on the lines, right
  // above them and after them, that have around them what the letters have
  // (their outline, or a clear edge), and are not specks of the drawing.
  // (The network is the least sure of the smallest ones: all it sees at all
  // that is of the colour of the letters.)
  let pool = { marks: marks.filter((m) => !chosen.has(m.id)), ids };
  if (px.marks) {
    const on = new Uint8Array(w * h);
    const seen = px.marks.all;
    for (let y = 1, p = w; y < h - 1; y++)
      for (let x = 0, at = (area.y + y) * px.width + area.x; x < w; x++, p++, at++)
        if (!mask[p] && (ids[p] || (seen[at] > 10 && apart(px.data, at * 4, color) < 110 && !mask[p - 1] && !mask[p + 1] && !mask[p - w] && !mask[p + w]))) on[p] = 1;
    if (asked.inside) onlyInside(on, area, asked.inside);
    pool = marksOf(on, w, h);
  }
  const edged = (m: Mark, off: number) => {
    let n = 0;
    let good = 0;
    const own = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && pool.ids[y * w + x] === m.id;
    for (let y = Math.max(0, m.y - off); y < Math.min(h, m.y + m.h + off); y++)
      for (let x = Math.max(0, m.x - off); x < Math.min(w, m.x + m.w + off); x++) {
        if (own(x, y) || !(own(x - off, y) || own(x + off, y) || own(x, y - off) || own(x, y + off))) continue;
        const i = ((area.y + y) * px.width + area.x + x) * 4;
        n++;
        if (outline ? apart(px.data, i, outline.color) < 170 : apart(px.data, i, color) > 130) good++;
      }
    return n > 0 && good / n >= (outline ? 0.7 : 0.8);
  };
  // (A shadow is on one side of them only: the network tells they are lettering.)
  const seen = (m: Mark) => {
    if (!px.marks) return false;
    let sum = 0;
    for (let y = m.y - 1; y <= m.y + m.h; y++) for (let x = m.x - 1; x <= m.x + m.w; x++) sum += px.marks.all[(area.y + y) * px.width + area.x + x] ?? 0;
    return sum > (m.w + 2) * (m.h + 2) * 170;
  };
  // A dot of three pixels is mostly soft edge: its outline is a pixel further.
  const like = (m: Mark) => edged(m, 2) || (outline !== undefined && outline.width >= 2 && edged(m, 3));
  const small = pool.marks.filter((m) => !m.cut && m.n >= 2 && m.w <= height * 1.4 && m.h <= height * 1.5).sort((a, b) => a.x - b.x);
  const added = new Map<number, Mark>();
  /** Several signs one after the other at an end of a line: the dots of the text. */
  let dotted = false;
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
      if (m.x < l.box.x - height * 0.7 || m.y < y - height * (past ? 0.7 : 0.95) || m.y + m.h > y + height * 0.85) continue;
      if (!like(m) && !(seen(m) && (!past || after < asked.run))) continue;
      added.set(m.id, m);
      if (past) {
        after++;
        right = Math.max(right, m.x + m.w);
      }
    }
    if (after >= 2) dotted = true;
  }
  // Many more of them than the text has signs: the dots of a screen tone, all
  // taken off with the letters. The signs are then looked for where they go.
  if (added.size > asked.signs * 2 + asked.n * 0.5 + 6) added.clear();
  boxes.push(...added.values());
  take(pool.ids, new Set(added.keys()));
  // Small letters are mostly soft edge: what is nearer to their colour than to
  // what is around, right beside them, is of them too.
  if (height < 16) complete(px, area, mask, lines.map((l) => ({ x: l.box.x - 2, y: l.box.y - 2, w: l.box.w + 4, h: l.box.h + 4 })), color, outline?.color ?? near, Math.max(1, Math.round(height * (outline ? 0.8 : 0.3))));
  // Those still missing, too small or too soft for the eye that found the
  // letters: the dots under "!" and "?", the dots, commas and brackets on
  // both ends of the lines.
  // (Marks taken inside the lines may be bits of small broken letters.)
  // (Among the letters of their own line, not under a longer one above.)
  const among = (m: Mark) => lines.some((l) => m.x >= l.box.x && m.x + m.w <= l.box.x + l.box.w && Math.abs(m.y + m.h / 2 - middleOf(l, m.x + m.w / 2)) < height);
  let expected = asked.signs - small.filter((m) => added.has(m.id) && !among(m)).length;
  const add = (m: SoftMark, count = 1) => {
    for (const p of m.pixels) mask[p] = 1;
    boxes.push(m);
    expected -= count;
  };
  for (const l of lines) {
    const feet = l.marks.filter((m) => m.h >= height * 0.6).map((m) => m.y + m.h - l.slope * (m.x + m.w / 2));
    const foot = feet.sort((a, b) => a - b)[feet.length >> 1] ?? l.box.y + l.box.h;
    const base = (x: number) => foot + l.slope * x;
    const dot = (m: Mark, most = 0.42) => m.w <= Math.max(3, height * most) && m.h <= Math.max(3, height * most);
    for (const m of l.marks) {
      const low = m.y + m.h;
      const at = base(m.x + m.w / 2);
      if (expected <= 0 || low > at - height * 0.14 || m.h < height * 0.5) continue;
      const under = { x: m.x - height * 0.25, y: low + 1, w: m.w + height * 0.4, h: at + height * 0.3 - low };
      const found = softMarks(px, area, under, mask, color, outline?.color).filter((k) => dot(k) && !k.cut);
      if (found.length > 0) add(found.sort((a, b) => b.n - a.n)[0]);
    }
    for (const side of [1, -1]) {
      const own = boxes.filter((b) => b.y + b.h / 2 > l.box.y - height * 0.3 && b.y + b.h / 2 < l.box.y + l.box.h + height * 0.3);
      let end = side > 0 ? Math.max(l.box.x + l.box.w, ...own.map((b) => (b.x < l.box.x + l.box.w + height * 2 ? b.x + b.w : 0))) : Math.min(l.box.x, ...own.map((b) => (b.x + b.w > l.box.x - height * 2 ? b.x : w)));
      const wide = height * (0.5 + Math.min(5, asked.run) * 0.45);
      const at = base(end);
      // (In small letters most of them are lower than its brackets, its capitals.)
      const up = asked.caps ? 1 : 1.4;
      const window = { x: side > 0 ? end : end - wide, y: at - height * 1.45 * up, w: wide, h: height * 1.9 * up };
      const found = expected > 0 && asked.run > 0 ? softMarks(px, area, window, mask, color, outline?.color).sort((a, b) => (side > 0 ? a.x - b.x : b.x + b.w - a.x - a.w)) : [];
      let taken = 0;
      for (const m of found) {
        // (Dots joined to the letters before them were counted twice: a bracket
        // closing the line is still taken.)
        if (expected <= (m.h >= height * 0.8 && taken > 0 ? -1 : 0) || taken >= asked.run) break;
        const gap = side > 0 ? m.x - end : end - m.x - m.w;
        if (gap > height * 0.65) break;
        const low = m.y + m.h - at;
        const point = dot(m) && low > -height * 0.22 && low < height * 0.35;
        const tall = m.h >= height * 0.6 && m.h <= height * 1.6 * up && m.w <= height * (outline ? 1.3 : 0.6) && low > -height * 0.35 && low < height * 0.45 * up;
        const quote = dot(m, 0.5) && low <= -height * 0.5;
        // Dots so close that they make one mark ("...", their shadow between them).
        const dots = asked.run >= 2 && m.w > m.h * 1.6 && m.w <= m.h * 2.4 * asked.run && m.h <= Math.max(3, height * 0.3) && low > -height * 0.22 && low < height * 0.35;
        if (m.cut || !(point || tall || quote || dots)) continue;
        const count = dots ? Math.max(1, Math.round(m.w / (m.h * 1.5))) : 1;
        add(m, count);
        taken += count;
        if (taken >= 2) dotted = true;
        end = side > 0 ? Math.max(end, m.x + m.w) : Math.min(end, m.x);
      }
    }
  }
  // A line of its own of nothing but dots, above the letters or below them.
  // (Not when they were found at the end of a line: a bit of the bubble's rim
  // above the text was taken for them.)
  if (expected >= 2 && asked.run >= 2 && !dotted && !lines.some((l) => l.slope)) {
    const all = around(lines.map((l) => l.box));
    for (const window of [
      { x: all.x - height, y: all.y - height * 2.4, w: all.w + height * 2, h: height * 2.2 },
      { x: all.x - height, y: all.y + all.h + height * 0.2, w: all.w + height * 2, h: height * 2.2 },
    ]) {
      const dots = softMarks(px, area, window, mask, color, outline?.color)
        .filter((m) => !m.cut && Math.max(m.w, m.h) <= Math.max(3, height * 0.42) && Math.min(m.w, m.h) >= height * 0.08)
        .sort((a, b) => a.x - b.x);
      for (const first of dots) {
        const row = [first];
        for (const m of dots) {
          const last = row[row.length - 1];
          if (m.x > last.x + last.w && m.x - last.x - last.w <= height * 0.7 && Math.abs(m.y + m.h - last.y - last.h) <= height * 0.12 && Math.abs(m.w - last.w) <= 2) row.push(m);
        }
        if (row.length < 2 || row.length > asked.run + 1) continue;
        for (const m of row) add(m);
        break;
      }
      if (expected < 2) break;
    }
  }
  const cast = shade && shadeColor(px, area, mask, shade, outline?.width ?? 0);
  if (shade) sweep(mask, w, h, shade);
  const far = distances(mask, w, h);
  const cover = coverOf(px, area, far, reach, height, lines, color, near, outline?.color);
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
    rim,
    shade: shade && cast ? { ...shade, color: cast } : undefined,
    angle: Math.round(angle * 10) / 10,
    ...slantOf(ids, w, lines, height),
    score: reading.score,
    whole: missing <= 0,
    area,
    far,
    reach,
    cover,
  };
}

/** From how sure the network is that a pixel was drawn with letters it is taken for it (of 255). */
const LETTERING = 100;
/** …and from how sure it may be, when it is of their colour. */
const FAINT = 40;

/**
 * How far each pixel is from what goes away with the letters. Their outline,
 * their shadow and their glow are what the network sees drawn with them; when
 * it does not see this text, or takes what is behind it for lettering too (the
 * dots of a tone), all that is within `reach` of its letters.
 */
function coverOf(px: Pixels, area: Box, far: Uint8Array, reach: number, height: number, lines: readonly Line[], color: RGB, ground: RGB, outline?: RGB): Uint8Array {
  const seen = px.marks && seenAround(px, px.marks, area, far, height, lines, color, ground, outline);
  if (seen) return seen;
  const out = new Uint8Array(area.w * area.h);
  for (let p = 0; p < out.length; p++) out[p] = Math.max(0, far[p] - reach);
  return out;
}

/** The colours of what goes away around the letters (`on`; `far`: how far each pixel is from them), each a good part of it. */
function colorsAround(px: Pixels, area: Box, on: Uint8Array, far: Uint8Array, end: number): RGB[] {
  const place = (p: number) => ((area.y + Math.floor(p / area.w)) * px.width + area.x + (p % area.w)) * 4;
  const from = Math.min(2, end - 1);
  const around: number[] = [];
  for (let p = 0; p < on.length; p++) if (on[p] && far[p] >= from) around.push(place(p));
  if (around.length < 40) return [];
  const count = new Map<number, number[]>();
  for (const i of around) {
    const k = ((px.data[i] >> 5) << 6) | ((px.data[i + 1] >> 5) << 3) | (px.data[i + 2] >> 5);
    const c = count.get(k);
    if (!c) count.set(k, [1, px.data[i], px.data[i + 1], px.data[i + 2]]);
    else {
      c[0]++;
      for (let j = 0; j < 3; j++) c[j + 1] += px.data[i + j];
    }
  }
  const colors: RGB[] = [];
  for (const [n, r, g, b] of [...count.values()].sort((a, b) => b[0] - a[0]).slice(0, 4)) {
    const c: RGB = [r / n, g / n, b / n];
    if (colors.some((o) => Math.abs(o[0] - c[0]) + Math.abs(o[1] - c[1]) + Math.abs(o[2] - c[2]) < 90)) continue;
    if (around.reduce((s, i) => s + (apart(px.data, i, c) < 90 ? 1 : 0), 0) > around.length * 0.25) colors.push(c);
  }
  return colors;
}

/**
 * The rest of what is drawn with the letters, that the network did not tell
 * from the drawing (their white outline by the paper between two panels, a
 * bit of their shadow): of one of the `colors` of what goes away around them,
 * no further from them, and that stops there. What goes on further away is
 * the drawing. Added to `on`.
 */
function takeRests(px: Pixels, area: Box, on: Uint8Array, far: Uint8Array, end: number, colors: readonly RGB[]): void {
  const { w, h } = area;
  if (colors.length === 0) return;
  const place = (p: number) => ((area.y + Math.floor(p / w)) * px.width + area.x + (p % w)) * 4;
  const like = new Uint8Array(w * h);
  const queue: number[] = [];
  for (let p = 0; p < on.length; p++) {
    if (on[p] || far[p] > end + 2) continue;
    const i = place(p);
    if (!colors.some((c) => apart(px.data, i, c) < 90)) continue;
    like[p] = 1;
    if (far[p] > end) queue.push(p);
  }
  // From where it goes on, back towards the letters.
  for (let k = 0; k < queue.length; k++) {
    const p = queue[k];
    like[p] = 0;
    const x = p % w;
    const y = (p - x) / w;
    for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v++)
      for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) {
        const q = v * w + u;
        if (!like[q] || far[q] >= far[p]) continue;
        like[q] = 0;
        queue.push(q);
      }
  }
  // (Not the specks between the ways back.)
  const { marks, ids } = marksOf(like, w, h);
  for (let p = 0; p < on.length; p++) if (ids[p] && marks[ids[p] - 1].n >= 6) on[p] = 1;
}

/** The same from what the network sees, null when it cannot be trusted there. `own`: how far each pixel is from the letters read. */
function seenAround(px: Pixels, seen: LetterMap, area: Box, own: Uint8Array, height: number, lines: readonly Line[], color: RGB, ground: RGB, outline?: RGB): Uint8Array | null {
  const { w, h } = area;
  const rim = outline ?? ground;
  const strokes = new Uint8Array(w * h);
  const sure = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const from = (area.y + y) * px.width + area.x;
    strokes.set(seen.letters.subarray(from, from + w), y * w);
    sure.set(seen.all.subarray(from, from + w), y * w);
  }
  let count = 0;
  let met = 0;
  const rest = new Uint8Array(w * h);
  for (let p = 0; p < own.length; p++) {
    if (own[p] === 0) {
      count++;
      if (sure[p] > LETTERING) met++;
    } else if (own[p] > 1 && own[p] <= height * 2 && strokes[p] > 128) rest[p] = 1;
  }
  if (met < count * 0.7) return null;
  // More strokes than the letters read. Beside their lines and of their colour
  // they are of this text: a bracket, a dot, one joined to the drawing. The
  // others are lines of the drawing (a mouth, speed lines), and what is around
  // those is no outline of the letters.
  const { marks, ids } = marksOf(rest, w, h);
  const least = new Uint8Array(marks.length + 1).fill(255);
  const deep = new Uint8Array(marks.length + 1);
  const like = new Int32Array(marks.length + 1);
  const same = new Int32Array(marks.length + 1);
  const sum = new Float64Array(marks.length + 1);
  // (A thin stroke is mostly soft edge: between their colour and what is around.)
  const way = [0, 1, 2].map((k) => rim[k] - color[k]);
  const long = Math.max(1, way.reduce((a, v) => a + v * v, 0));
  const isLike = (i: number) => {
    const t = Math.max(0, Math.min(1, way.reduce((a, v, k) => a + (px.data[i + k] - color[k]) * v, 0) / long));
    return apart(px.data, i, color) < 110 || (t < 0.7 && way.reduce((a, v, k) => a + Math.abs(px.data[i + k] - color[k] - t * v), 0) < 60);
  };
  for (let y = 0, p = 0; y < h; y++)
    for (let x = 0; x < w; x++, p++) {
      const id = ids[p];
      if (!id) continue;
      least[id] = Math.min(least[id], own[p]);
      deep[id] = Math.max(deep[id], own[p]);
      const i = ((area.y + y) * px.width + area.x + x) * 4;
      sum[id] += strokes[p];
      if (isLike(i)) like[id]++;
      if (apart(px.data, i, color) < 110) same[id]++;
    }
  const mask = new Uint8Array(w * h);
  const drawn = new Uint8Array(w * h);
  const kind = new Uint8Array(marks.length + 1);
  const rows = lines.map(({ box, slope }) => ({ box: { ...box }, middle: (x: number) => box.y + box.h / 2 + slope * (x - box.x - box.w / 2) }));
  const isSmall = (m: Mark) => Math.max(m.w, m.h) <= height * 0.45;
  const rowOf = (m: Mark) => {
    const x = m.x + m.w / 2;
    const y = m.y + m.h / 2;
    return rows.find(
      ({ box, middle }) =>
        m.x < box.x + box.w + height * 0.9 && m.x + m.w > box.x - height * 0.9 && ((y > box.y - height * 0.3 && y < box.y + box.h + height * 0.3) || Math.abs(y - middle(x)) < height * 0.7),
    );
  };
  // (One after the other: the bracket is beside the letter that was missed.)
  for (let more = true; more; ) {
    more = false;
    for (const m of marks) {
      if (kind[m.id] || like[m.id] < m.n * 0.5 || same[m.id] < m.n * 0.1 || m.h > height * 2.3) continue;
      const row = rowOf(m);
      // (Off their lines, only what it is as sure of as of letters.)
      if (!row && !(isSmall(m) && least[m.id] <= height * 0.7 && sum[m.id] > m.n * 190)) continue;
      kind[m.id] = 1;
      if (!row) continue;
      const end = Math.max(row.box.x + row.box.w, m.x + m.w);
      row.box.x = Math.min(row.box.x, m.x);
      row.box.w = end - row.box.x;
      more = true;
    }
  }
  for (const m of marks) if (!kind[m.id] && ((deep[m.id] > 2 && m.n > 5 && (like[m.id] < m.n * 0.25 || same[m.id] < m.n * 0.1)) || (deep[m.id] > 4 && !rowOf(m) && !isSmall(m)))) kind[m.id] = 2;
  for (let p = 0; p < mask.length; p++) {
    if (own[p] === 0 || kind[ids[p]] === 1) mask[p] = 1;
    else if (kind[ids[p]] === 2) drawn[p] = 1;
  }
  const far = distances(mask, w, h);
  const other = kind.includes(2) ? distances(drawn, w, h) : null;
  // How far their outline goes: to where little of what is that far from them
  // is seen as drawn with them.
  const most = Math.min(200, Math.max(10, Math.round(height * 1.4)));
  const all = new Int32Array(most + 1);
  const with_ = new Int32Array(most + 1);
  const on = new Uint8Array(w * h);
  for (let p = 0; p < on.length; p++) {
    const d = far[p];
    if (d > most) continue;
    all[d]++;
    if (d > 0 && (sure[p] <= LETTERING || (other && (other[p] === 0 || (d > 2 && other[p] <= d))))) continue;
    with_[d]++;
    on[p] = 1;
  }
  const share = (d: number) => with_[d] / Math.max(1, all[d]);
  let whole = 0;
  while (whole < most && share(whole + 1) >= 0.9) whole++;
  let end = whole;
  while (end < most && share(end + 1) >= 0.2) end++;
  if (end >= most * 0.9) return null;
  end = Math.max(2, end + 1);
  // (A letter read that it does not see has as much around it as the others.)
  const read = marksOf(own.map((d) => (d ? 0 : 1)), w, h);
  const found = new Int32Array(read.marks.length + 1);
  for (let p = 0; p < own.length; p++) if (read.ids[p] && sure[p] > LETTERING) found[read.ids[p]]++;
  const unseen = new Set(read.marks.filter((m) => found[m.id] < m.n * 0.4).map((m) => m.id));
  const blind = unseen.size ? distances(Uint8Array.from(read.ids, (id) => (unseen.has(id) ? 1 : 0)), w, h) : null;
  for (let p = 0; p < on.length; p++) {
    if (blind && blind[p] < end) on[p] = 1;
    else if (far[p] > end) on[p] = 0;
    else if (far[p] <= whole) on[p] = 1;
  }
  const colors = colorsAround(px, area, on, far, end);
  if (outline && !colors.some((c) => Math.abs(c[0] - outline[0]) + Math.abs(c[1] - outline[1]) + Math.abs(c[2] - outline[2]) < 60)) colors.push(outline);
  takeRests(px, area, on, far, end, colors);
  // (Joined to the letters: not a sound drawn close by.)
  const parts = marksOf(on, w, h);
  const near = new Uint8Array(parts.marks.length + 1).fill(255);
  for (let p = 0; p < on.length; p++) if (on[p]) near[parts.ids[p]] = Math.min(near[parts.ids[p]], far[p]);
  for (let p = 0; p < on.length; p++) if (on[p] && near[parts.ids[p]] > 0) on[p] = 0;
  // Small bits of the colour of their outline a little further along their
  // lines, that the network takes for lettering too: the last dots of a text,
  // of which the shadow alone is to be seen over paper of their own colour.
  if (outline) {
    const more = new Uint8Array(w * h);
    for (let p = 0; p < on.length; p++) {
      if (on[p] || sure[p] <= 160 || far[p] > height * 2) continue;
      if (apart(px.data, ((area.y + Math.floor(p / w)) * px.width + area.x + (p % w)) * 4, outline) < 90) more[p] = 1;
    }
    const bits = marksOf(more, w, h);
    const taken = new Set(bits.marks.filter((m) => !m.cut && m.n >= 4 && m.h <= height * 0.6 && m.w <= height * 2 && rowOf(m)).map((m) => m.id));
    if (taken.size > 0) for (let p = 0; p < on.length; p++) if (taken.has(bits.ids[p])) on[p] = 1;
  }
  // What they close in is of them too.
  const free = new Uint8Array(w * h);
  for (let p = 0; p < on.length; p++) free[p] = on[p] ? 0 : 1;
  const holes = marksOf(free, w, h);
  const wide = new Uint8Array(holes.marks.length + 1);
  for (let p = 0; p < on.length; p++) if (free[p]) wide[holes.ids[p]] = Math.max(wide[holes.ids[p]], far[p]);
  const closed = new Set(holes.marks.filter((m) => !m.cut && wide[m.id] <= end).map((m) => m.id));
  for (let p = 0; p < on.length; p++) if (free[p] && closed.has(holes.ids[p])) on[p] = 1;
  // (Their soft edges, and what the compression of the picture spread.)
  const out = distances(on, w, h);
  for (let p = 0; p < out.length; p++) if (out[p]) out[p]--;
  return out;
}

/**
 * What is under a text besides plain paper: how much of what is right around
 * its letters is drawn (the dots of a tone, hatching, speed lines), and
 * whether the paper itself changes colour there (a shaded bubble). Taken off
 * with one flat colour, such a text left a white block in the drawing.
 * `inside`: the bubble it is in, whose rim is no part of what is under it;
 * `others`: the texts close by.
 */
export function underLetters(px: Pixels, l: Letters, inside?: BubbleRegion, others: Box[] = []): { drawn: number; shaded: number } {
  const { area, far, cover } = l;
  const to = Math.max(l.reach + 5, Math.round(l.height * 0.8));
  const at: number[] = [];
  const cells = new Map<number, number[]>();
  const wide = Math.max(12, Math.round(l.height * 2));
  for (let y = 0; y < area.h; y++) {
    const py = area.y + y;
    const r = inside ? py - inside.y : 0;
    if (inside && (r < 3 || r >= inside.h - 3)) continue;
    for (let x = 0; x < area.w; x++) {
      const p = y * area.w + x;
      if (cover[p] < 2 || far[p] > to) continue;
      const px0 = area.x + x;
      if (inside && (inside.spans[r * 2] < 0 || px0 < inside.spans[r * 2] + 4 || px0 > inside.spans[r * 2 + 1] - 4)) continue;
      if (others.some((o) => px0 > o.x - 3 && px0 < o.x + o.w + 3 && py > o.y - 3 && py < o.y + o.h + 3)) continue;
      const i = (py * px.width + px0) * 4;
      at.push(i);
      const cell = Math.floor(y / wide) * 1000 + Math.floor(x / wide);
      const own = cells.get(cell);
      if (own) own.push(i);
      else cells.set(cell, [i]);
    }
  }
  if (at.length < 60) return { drawn: 0, shaded: 0 };
  const middle = (list: number[]): RGB => [0, 1, 2].map((k) => list.map((i) => px.data[i + k]).sort((a, b) => a - b)[list.length >> 1]) as RGB;
  const plain = middle(at);
  let shaded = 0;
  let off = 0;
  for (const list of cells.values()) {
    const own = list.length >= 40 ? middle(list) : plain;
    // (A cell mostly over something else is drawn over, not shaded.)
    const gap = gapOf(own, plain);
    if (gap < 150) shaded = Math.max(shaded, gap);
    for (const i of list) if (apart(px.data, i, gap < 150 ? own : plain) > 60) off++;
  }
  return { drawn: off / at.length, shaded };
}

/** How much of the letters is still to be seen in what is given in their place (`x`, `y`: where it lies on the page), 0 to 1. */
export function lettersKept(px: Pixels, l: Letters, given: { pixels: Pixels; x: number; y: number }): number {
  const { area, far } = l;
  let n = 0;
  let kept = 0;
  for (let y = 0; y < area.h; y++)
    for (let x = 0; x < area.w; x++) {
      if (far[y * area.w + x]) continue;
      const i = ((area.y + y) * px.width + area.x + x) * 4;
      if (apart(px.data, i, l.color) > 150) continue;
      n++;
      const gx = area.x + x - given.x;
      const gy = area.y + y - given.y;
      if (gx < 0 || gy < 0 || gx >= given.pixels.width || gy >= given.pixels.height) kept++;
      else if (apart(given.pixels.data, (gy * given.pixels.width + gx) * 4, l.color) < 150) kept++;
    }
  return n > 0 ? kept / n : 0;
}

/**
 * The drawing without the letters found: they are taken off with their
 * outline and their glow, `more` pixels further if asked, and the drawing
 * right around them goes on in their place. The rest stays as drawn.
 *
 * `others`: the letters of the texts close by, taken off too (the piece of
 * drawing given back may cover some of them), and `bubbles`, whose white and
 * whose lettering are no part of the drawing: neither is copied in the place
 * of the letters. (But for one the letters themselves are drawn over: what
 * was taken for a bubble there is the light part of a shaded one, a dark
 * cape, and does go on under them.)
 */
export function eraseLetters(
  px: Pixels,
  l: Letters,
  { more = 0, others = [], bubbles = [] }: { more?: number; others?: Letters[]; bubbles?: BubbleRegion[] } = {},
): { pixels: Pixels; x: number; y: number } | null {
  const { area, cover, far, reach } = l;
  let x0 = area.w, y0 = area.h, x1 = -1, y1 = -1;
  for (let y = 0; y < area.h; y++)
    for (let x = 0; x < area.w; x++) {
      if (cover[y * area.w + x] > more && far[y * area.w + x] > reach + more) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  if (x1 < 0) return null;
  // What is given back: the letters, and a pixel or two around.
  const own = { x0: Math.max(0, x0 - 2), y0: Math.max(0, y0 - 2), x1: Math.min(area.w - 1, x1 + 2), y1: Math.min(area.h - 1, y1 + 2) };
  // Enough of the drawing around to take the missing bits from.
  const pad = Math.max(20, Math.round(l.height * 2.2));
  x0 = Math.max(0, x0 - pad);
  y0 = Math.max(0, y0 - pad);
  x1 = Math.min(area.w - 1, x1 + pad);
  y1 = Math.min(area.h - 1, y1 + pad);
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const hole = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (cover[(y0 + y) * area.w + x0 + x] <= more) hole[y * w + x] = 1;
  const box = { x: area.x + x0, y: area.y + y0, w, h };
  const wide = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (far[(y0 + y) * area.w + x0 + x] <= reach + more) wide[y * w + x] = 1;
  // What else is no drawing to take bits from: the other texts, the bubbles.
  const beside = new Uint8Array(w * h);
  let some = false;
  for (const o of others) {
    if (o === l) continue;
    for (let y = Math.max(box.y, o.area.y); y < Math.min(box.y + h, o.area.y + o.area.h); y++)
      for (let x = Math.max(box.x, o.area.x); x < Math.min(box.x + w, o.area.x + o.area.w); x++) {
        if (o.cover[(y - o.area.y) * o.area.w + x - o.area.x] > 0) continue;
        beside[(y - box.y) * w + x - box.x] = 1;
        some = true;
      }
  }
  const kept = new Uint8Array(w * h);
  const under = (r: BubbleRegion) => {
    let n = 0;
    let on = 0;
    for (let y = 0; y < h; y++) {
      const row = box.y + y - r.y;
      const a = row >= 0 && row < r.h ? r.spans[row * 2] : -1;
      for (let x = 0; x < w; x++) {
        if (!hole[y * w + x]) continue;
        n++;
        if (a >= 0 && box.x + x >= a && box.x + x <= r.spans[row * 2 + 1]) on++;
      }
    }
    return on / Math.max(1, n);
  };
  for (const r of bubbles) {
    if (under(r) > 0.05) continue;
    for (let y = Math.max(box.y, r.y); y < Math.min(box.y + h, r.y + r.h); y++) {
      const a = r.spans[(y - r.y) * 2];
      if (a < 0) continue;
      for (let x = Math.max(box.x, a - 2); x <= Math.min(box.x + w - 1, r.spans[(y - r.y) * 2 + 1] + 2); x++) {
        const p = (y - box.y) * w + x - box.x;
        if (!hole[p]) kept[p] = 1;
        beside[p] = 1;
        some = true;
      }
    }
  }
  const pixels = (some ? heal(px, box, hole.map((v, p) => v || beside[p]), wide) : null) ?? heal(px, box, hole, wide);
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
