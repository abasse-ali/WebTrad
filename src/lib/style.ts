/**
 * How the original lettering looks, measured on the page letter by letter: the
 * face the closest to it, how tall, how wide and how heavy its letters are,
 * how far apart its lines, how they go from one colour to another, their
 * second outline, their shadow. The translation is lettered the same.
 */
import { bytesOf } from './bytes';
import { SIZES, type FaceSize } from './facesizes';
import { CAP, LETTERS, PICTURES, SHAPES } from './faceshapes';
import type { Pixels } from './imageproc';
import type { Letters, RGB } from './letters';
import { TALK, type FacesSoFar } from './chapterfaces';
import type { FaceId, Lettering } from './types';

/** Rows of the small pictures compared: the foot of the line, and all of them. */
const FOOT = 26;
const ROWS = 36;
/** Those taken from the page, with some play up and down. */
const SEEN_FOOT = 32;
const SEEN_ROWS = 48;
/** Between two words, in heights of a capital. */
const SPACE = 0.42;

export const FACE_IDS = Object.keys(SIZES) as FaceId[];

/** Those of comics: what a bubble is lettered in when two faces are as close. */
const HAND: ReadonlySet<FaceId> = new Set(['comic', 'marker', 'neat', 'chunky']);

interface Glyph {
  adv: number;
  left: number;
  top: number;
  w: number;
  h: number;
  on: Float32Array;
}
interface Master {
  face: number;
  glyphs: Glyph[];
}

let masters: Master[] | undefined;
/** The letters of the faces, taken out of their file once. */
function drawnFaces(): Master[] {
  if (masters) return masters;
  const bytes = bytesOf(PICTURES);
  masters = FACE_IDS.flatMap((id, face) =>
    SHAPES[id].map((s): Master => {
      let at = s.at;
      const glyphs: Glyph[] = [];
      for (let g = 0; g < LETTERS.length; g++) {
        const [adv, left, top, w, h] = s.glyphs.slice(g * 5, g * 5 + 5);
        const on = new Float32Array(w * h);
        for (let i = 0; i < on.length; i++) on[i] = (i % 2 ? bytes[at + (i >> 1)] & 15 : bytes[at + (i >> 1)] >> 4) / 15;
        at += (on.length + 1) >> 1;
        glyphs.push({ adv: (adv / 100) * CAP, left, top, w, h, on });
      }
      return { face, glyphs };
    }),
  );
  return masters;
}

const number = new Map([...LETTERS].map((c, i) => [c, i]));
/** A text with the signs the small pictures have. */
export const plainSigns = (s: string): string =>
  s
    .replace(/[\u2018\u2019\u201a\u2032`´]/g, "'")
    .replace(/[\u201c\u201d\u201e\u2033«»]/g, '"')
    .replace(/[\u2010-\u2015~～]/g, '-')
    .replace(/…/g, '...')
    .replace(/[【［]/g, '[')
    .replace(/[】］]/g, ']')
    .replace(/！/g, '!')
    .replace(/？/g, '?');
const known = (word: string): boolean => [...word].every((c) => c === ' ' || number.has(c));

/** Some words as one of the faces writes them: its ink, `ROWS` rows. */
interface Written {
  w: number;
  on: Float32Array;
  /** Its ink on each row, and all of it. */
  rows: Float32Array;
  ink: number;
}

function write(m: Master, text: string): Written | null {
  let pen = 0;
  const put: { g: Glyph; x: number }[] = [];
  for (const c of text) {
    if (c === ' ') {
      pen += SPACE * CAP;
      continue;
    }
    const g = m.glyphs[number.get(c)!];
    put.push({ g, x: pen + g.left });
    pen += g.adv;
  }
  if (put.length === 0) return null;
  const from = Math.min(...put.map((p) => p.x));
  const to = Math.max(...put.map((p) => p.x + p.g.w));
  const w = Math.ceil(to - from) + 1;
  const on = new Float32Array(w * ROWS);
  const rows = new Float32Array(ROWS);
  let ink = 0;
  for (const { g, x } of put) {
    const at = Math.floor(x - from);
    const part = x - from - at;
    for (let r = 0; r < g.h; r++) {
      const row = FOOT + g.top + r;
      if (row < 0 || row >= ROWS) continue;
      for (let c = 0; c < g.w; c++) {
        const v = g.on[r * g.w + c];
        if (!v) continue;
        on[row * w + at + c] += v * (1 - part);
        on[row * w + at + c + 1] += v * part;
        rows[row] += v;
        ink += v;
      }
    }
  }
  return { w, on, rows, ink };
}

/** Where the words of a line start and end, as this face writes it (its spaces left out). */
function placesIn(m: Master, words: string[]): { from: number; to: number }[] {
  let pen = 0;
  return words.map((word) => {
    let from = Infinity;
    let to = pen;
    for (const c of word) {
      const g = m.glyphs[number.get(c) ?? number.get('o')!];
      from = Math.min(from, pen + g.left);
      to = Math.max(to, pen + g.left + g.w);
      pen += g.adv;
    }
    pen += SPACE * CAP;
    return { from: Math.min(from, to), to };
  });
}

const median = (v: number[]): number => [...v].sort((a, b) => a - b)[v.length >> 1] ?? 0;
const middle = (c: RGB[]): RGB => [median(c.map((v) => v[0])), median(c.map((v) => v[1])), median(c.map((v) => v[2]))];
const gap = (a: ArrayLike<number>, b: ArrayLike<number>): number => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);

/** The frame of the lines: along them (`u`) and across (`v`, downwards), from a point of the page. */
interface Frame {
  cos: number;
  sin: number;
}

/**
 * From the top of the letters to their foot: the colours of the middle of
 * their strokes, when they go from one to another little by little.
 */
function fadeOf(px: Pixels, l: Letters, f: Frame): { top: RGB; foot: RGB } | null {
  const { area, far, height } = l;
  if (height < 14) return null;
  const parts: RGB[][] = [[], [], [], [], []];
  const { w, h } = area;
  for (const line of l.lines) {
    const cx = line.x + line.w / 2 - area.x;
    const cy = line.y + line.h / 2 - area.y;
    for (let y = Math.max(1, Math.floor(line.y - area.y)); y < Math.min(h - 1, line.y - area.y + line.h); y++)
      for (let x = Math.max(1, Math.floor(line.x - area.x)); x < Math.min(w - 1, line.x - area.x + line.w); x++) {
        const p = y * w + x;
        if (far[p] || far[p - 1] || far[p + 1] || far[p - w] || far[p + w]) continue;
        const v = ((y - cy) * f.cos - (x - cx) * f.sin) / height + 0.5;
        if (v < 0.06 || v >= 0.94) continue;
        const i = ((area.y + y) * px.width + area.x + x) * 4;
        parts[Math.floor(((v - 0.06) / 0.88) * 5)].push([px.data[i], px.data[i + 1], px.data[i + 2]]);
      }
  }
  if (parts.some((p) => p.length < 12)) return null;
  const at = parts.map(middle);
  const [top, foot] = [at[0], at[4]];
  const axis = [0, 1, 2].map((k) => foot[k] - top[k]);
  const long = Math.hypot(...axis);
  if (gap(top, foot) < 70) return null;
  // Little by little, each step further than the one before.
  const gone = at.map((c) => [0, 1, 2].reduce((a, k) => a + (c[k] - top[k]) * axis[k], 0) / (long * long));
  for (let i = 1; i < 5; i++) if (gone[i] - gone[i - 1] < 0.06 || gone[i] - gone[i - 1] > 0.6) return null;
  // (All the letters alike: not the light of the drawing seen through them.)
  const off = (part: number) => median(parts[part].map((c) => gap(c, at[part])));
  if (off(0) + off(4) > gap(top, foot) * 0.45) return null;
  const out = (from: RGB, to: RGB): RGB => [0, 1, 2].map((k) => Math.max(0, Math.min(255, Math.round(from[k] + (from[k] - to[k]) * 0.12)))) as RGB;
  return { top: out(top, foot), foot: out(foot, top) };
}

/** How much of each pixel around the letters is of them (0 to 1), their soft edges told from the colours. */
function inkOf(px: Pixels, l: Letters, f: Frame, fade: { top: RGB; foot: RGB } | null): Float32Array {
  const { area, far, height } = l;
  const { w, h } = area;
  const on = new Float32Array(w * h);
  let ground = l.outline?.color;
  if (!ground) {
    const near: RGB[] = [];
    for (let p = 0; p < far.length; p += far.length > 40_000 ? 3 : 1) {
      if (far[p] < 2 || far[p] > 4) continue;
      const i = ((area.y + Math.floor(p / w)) * px.width + area.x + (p % w)) * 4;
      near.push([px.data[i], px.data[i + 1], px.data[i + 2]]);
    }
    ground = near.length > 0 ? middle(near) : [255, 255, 255];
  }
  // Which line each row of a level text is of, for letters that change colour on the way down.
  const feet = fade ? l.lines.map((b) => ({ x: b.x + b.w / 2 - area.x, y: b.y + b.h / 2 - area.y })) : [];
  const letter: RGB = [...l.color];
  let axis = [0, 1, 2].map((k) => letter[k] - ground![k]);
  let long = axis[0] ** 2 + axis[1] ** 2 + axis[2] ** 2;
  if (Math.sqrt(long) < 40 && !fade) {
    for (let p = 0; p < far.length; p++) on[p] = far[p] ? 0 : 1;
    return on;
  }
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      if (far[p] > 2) continue;
      if (!far[p] && !far[p - 1] && !far[p + 1] && !far[p - w] && !far[p + w]) {
        on[p] = 1;
        continue;
      }
      const i = ((area.y + y) * px.width + area.x + x) * 4;
      if (fade) {
        let best = Infinity;
        for (const c of feet) {
          const v = (y - c.y) * f.cos - (x - c.x) * f.sin;
          if (Math.abs(v) < Math.abs(best)) best = v;
        }
        const t = Math.max(0, Math.min(1, best / height + 0.5));
        for (let k = 0; k < 3; k++) letter[k] = fade.top[k] + (fade.foot[k] - fade.top[k]) * t;
        axis = [0, 1, 2].map((k) => letter[k] - ground![k]);
        long = Math.max(1, axis[0] ** 2 + axis[1] ** 2 + axis[2] ** 2);
      }
      const a = ((px.data[i] - ground[0]) * axis[0] + (px.data[i + 1] - ground[1]) * axis[1] + (px.data[i + 2] - ground[2]) * axis[2]) / long;
      const v = Math.max(far[p] ? 0 : 0.3, Math.min(1, a));
      on[p] = v < 0.08 || (far[p] === 2 && v > 0.5) ? 0 : v;
    }
  return on;
}

/** A line of the page stood up straight, at the scale of the small pictures. */
interface Strip {
  w: number;
  on: Float32Array;
  /** Where its middle is across the lines, in pixels of the page. */
  at: number;
}

function stripOf(l: Letters, ink: Float32Array, line: { x: number; y: number; w: number; h: number }, f: Frame): Strip {
  const { area, height } = l;
  const k = height / CAP;
  const cx = line.x + line.w / 2 - area.x;
  const cy = line.y + line.h / 2 - area.y;
  const long = line.w / Math.max(0.5, f.cos);
  const w = Math.max(4, Math.ceil(long / k) + 2 * CAP);
  const on = new Float32Array(w * SEEN_ROWS);
  const fine = Math.max(1, Math.min(5, Math.round(k)));
  const lean = l.slant;
  const at = -cx * f.sin + cy * f.cos;
  // Half way to the lines above and below: what is further is theirs.
  let [up, down] = [-Infinity, Infinity];
  for (const o of l.lines) {
    const off = -(o.x + o.w / 2 - area.x) * f.sin + (o.y + o.h / 2 - area.y) * f.cos - at;
    if (off < -height * 0.5) up = Math.max(up, off / 2);
    if (off > height * 0.5) down = Math.min(down, off / 2);
  }
  for (let r = 0; r < SEEN_ROWS; r++) {
    const middle = (r + 0.5 - SEEN_FOOT) * k + height / 2;
    if (middle < up || middle > down) continue;
    for (let c = 0; c < w; c++) {
      let sum = 0;
      for (let a = 0; a < fine; a++)
        for (let b = 0; b < fine; b++) {
          const v = (r + (a + 0.5) / fine - SEEN_FOOT) * k + height / 2;
          const u = (c + (b + 0.5) / fine - w / 2) * k - lean * v;
          const x = cx + u * f.cos - v * f.sin - 0.5;
          const y = cy + u * f.sin + v * f.cos - 0.5;
          const xi = Math.floor(x);
          const yi = Math.floor(y);
          if (xi < 0 || yi < 0 || xi >= area.w - 1 || yi >= area.h - 1) continue;
          const [fx, fy] = [x - xi, y - yi];
          const p = yi * area.w + xi;
          sum += (ink[p] * (1 - fx) + ink[p + 1] * fx) * (1 - fy) + (ink[p + area.w] * (1 - fx) + ink[p + area.w + 1] * fx) * fy;
        }
      on[r * w + c] = sum / (fine * fine);
    }
  }
  return { w, on, at };
}

/** The words of a text put on its lines as they are on the page: by its line breaks, or by how long each line is. */
export function wordsOnLines(text: string, lines: { w: number }[]): string[][] | null {
  const rows = text
    .split('\n')
    .map((r) => r.trim().split(/\s+/).filter(Boolean))
    .filter((r) => r.length > 0);
  if (rows.length === lines.length) return rows;
  const words = rows.flat();
  const n = lines.length;
  if (words.length < n) return null;
  const long = (from: number, to: number) => words.slice(from, to).reduce((a, w) => a + w.length + 0.6, -0.6);
  const all = lines.reduce((a, l) => a + l.w, 0);
  const unit = all / (long(0, words.length) - (n - 1) * 0.6);
  // best[k][j]: the first j words on the first k lines.
  const best = Array.from({ length: n + 1 }, () => new Array<number>(words.length + 1).fill(Infinity));
  const from = Array.from({ length: n + 1 }, () => new Array<number>(words.length + 1).fill(0));
  best[0][0] = 0;
  for (let k = 1; k <= n; k++)
    for (let j = k; j <= words.length; j++)
      for (let i = k - 1; i < j; i++) {
        const cost = best[k - 1][i] + (long(i, j) * unit - lines[k - 1].w) ** 2;
        if (cost < best[k][j]) {
          best[k][j] = cost;
          from[k][j] = i;
        }
      }
  const out: string[][] = [];
  for (let k = n, j = words.length; k > 0; k--) {
    out.unshift(words.slice(from[k][j], j));
    j = from[k][j];
  }
  return out;
}

/** Some words found on a line of the page: from which column of its strip to which. */
interface Unit {
  text: string;
  /** Which words of the line they are: the first one, and the one after the last. */
  first: number;
  next: number;
  letters: number;
  line: number;
  from: number;
  to: number;
}

/** The words of a line on its strip, each between two gaps: where the reference face says they are, or right beside. */
function unitsOf(strip: Strip, words: string[], line: number, m: Master): Unit[] {
  const { w, on } = strip;
  const cols = new Float32Array(w);
  for (let r = SEEN_FOOT - 18; r < SEEN_FOOT + 3; r++) for (let c = 0; c < w; c++) cols[c] += on[r * w + c];
  let from = 0;
  let to = w - 1;
  while (from < w && cols[from] < 0.6) from++;
  while (to > from && cols[to] < 0.6) to--;
  if (to - from < 4) return [];
  const said = placesIn(m, words);
  const own = said[said.length - 1].to - said[0].from;
  const k = (to + 1 - from) / own;
  if (k < 0.5 || k > 2) return [];
  const units: Unit[] = [];
  let start = from;
  let first = 0;
  let text = words[0];
  for (let i = 1; i < words.length; i++) {
    const guess = from + ((said[i - 1].to + said[i].from) / 2 - said[0].from) * k;
    // The widest gap near there.
    let best = 0;
    let cut: [number, number] | null = null;
    let run = -1;
    for (let c = Math.max(start, Math.floor(guess - CAP * 1.1)); c <= Math.min(to, Math.ceil(guess + CAP * 1.1)); c++) {
      if (cols[c] < 0.45) {
        if (run < 0) run = c;
        const long = c - run + 1;
        const worth = long - Math.max(0, Math.abs((run + c) / 2 - guess) - 2) * 0.3;
        if (long >= CAP * 0.16 && worth > best) {
          best = worth;
          cut = [run, c];
        }
      } else run = -1;
    }
    if (cut) {
      units.push({ text, first, next: i, letters: 0, line, from: start, to: cut[0] });
      start = cut[1] + 1;
      first = i;
      text = words[i];
    } else text += ` ${words[i]}`;
  }
  units.push({ text, first, next: words.length, letters: 0, line, from: start, to: to + 1 });
  return units
    .map((u) => {
      let [a, b] = [u.from, u.to];
      while (a < b && cols[a] < 0.3) a++;
      while (b > a && cols[b - 1] < 0.3) b--;
      return { ...u, from: a, to: b, letters: u.text.replace(/[^\p{L}\p{N}]/gu, '').length };
    })
    .filter((u) => u.letters > 0 && u.to - u.from >= 3 && known(u.text));
}

/** The ink of some rows and columns made a little softer, then how far it is from its mean. */
function soften(src: Float32Array, w: number, h: number): Float32Array {
  const a = new Float32Array(src.length);
  for (let r = 0; r < h; r++)
    for (let c = 0, p = r * w; c < w; c++, p++) a[p] = src[p] / 2 + ((c > 0 ? src[p - 1] : 0) + (c < w - 1 ? src[p + 1] : 0)) / 4;
  const b = new Float32Array(src.length);
  for (let p = 0; p < b.length; p++) b[p] = a[p] / 2 + ((p >= w ? a[p - w] : 0) + (p < b.length - w ? a[p + w] : 0)) / 4;
  return b;
}

function alike(a: Float32Array, b: Float32Array): number {
  let [sa, sb, ab, aa, bb] = [0, 0, 0, 0, 0];
  for (let i = 0; i < a.length; i++) {
    sa += a[i];
    sb += b[i];
    ab += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  const n = a.length;
  const d = (aa - (sa * sa) / n) * (bb - (sb * sb) / n);
  return d > 0 ? (ab - (sa * sb) / n) / Math.sqrt(d) : 0;
}

/** Rows compared: from the accents down to the tail of a "g". */
const FIRST = 4;

/** Some words of the page, at the width and on the rows of the small pictures. */
function seenAs(strip: Strip, u: Unit, w: number, scale: number, shift: number): Float32Array {
  const out = new Float32Array((w + 4) * (ROWS - FIRST));
  const k = (u.to - u.from) / w;
  for (let r = FIRST; r < ROWS; r++) {
    const y = SEEN_FOOT + (r + 0.5 - FOOT) * scale + shift - 0.5;
    const yi = Math.floor(y);
    if (yi < 0 || yi >= SEEN_ROWS - 1) continue;
    const fy = y - yi;
    for (let c = 0; c < w; c++) {
      const x = Math.max(u.from, Math.min(u.to - 1, u.from + (c + 0.5) * k - 0.5));
      const xi = Math.min(strip.w - 2, Math.floor(x));
      const fx = x - xi;
      const p = yi * strip.w + xi;
      const { on } = strip;
      out[(r - FIRST) * (w + 4) + c + 2] = (on[p] * (1 - fx) + on[p + 1] * fx) * (1 - fy) + (on[p + strip.w] * (1 - fx) + on[p + strip.w + 1] * fx) * fy;
    }
  }
  return out;
}

function padded(t: Written): Float32Array {
  const out = new Float32Array((t.w + 4) * (ROWS - FIRST));
  for (let r = FIRST; r < ROWS; r++) out.set(t.on.subarray(r * t.w, (r + 1) * t.w), (r - FIRST) * (t.w + 4) + 2);
  return out;
}

const SCALES = [0.86, 0.89, 0.92, 0.95, 0.98, 1, 1.02, 1.05, 1.08, 1.11, 1.14];

/** How big the letters of the page are against the small ones, and how far down each line is: their rows of ink one on the other. */
function rowsMatch(seen: Float32Array[], face: Float32Array[]): { scale: number; shifts: number[] } {
  let best = { sum: -Infinity, scale: 1, shifts: seen.map(() => 0) };
  for (const scale of SCALES) {
    let sum = 0;
    const shifts = seen.map((rows, i) => {
      let top = -Infinity;
      let at = 0;
      for (let shift = -5; shift <= 5; shift += 0.5) {
        let [sa, sb, ab, aa, bb] = [0, 0, 0, 0, 0];
        for (let r = 0; r < ROWS; r++) {
          const y = SEEN_FOOT + (r + 0.5 - FOOT) * scale + shift - 0.5;
          const yi = Math.floor(y);
          const a = yi < 0 || yi >= SEEN_ROWS - 1 ? 0 : rows[yi] * (1 - y + yi) + rows[yi + 1] * (y - yi);
          const b = face[i][r];
          sa += a;
          sb += b;
          ab += a * b;
          aa += a * a;
          bb += b * b;
        }
        const d = (aa - (sa * sa) / ROWS) * (bb - (sb * sb) / ROWS);
        const s = (d > 0 ? (ab - (sa * sb) / ROWS) / Math.sqrt(d) : 0) - Math.abs(shift) * 0.002;
        if (s > top) {
          top = s;
          at = shift;
        }
      }
      sum += top;
      return at;
    });
    sum -= Math.abs(Math.log(scale)) * 0.1 * seen.length;
    if (sum > best.sum) best = { sum, scale, shifts };
  }
  return best;
}

/** What was measured of a text (lengths in pixels of the picture given). */
export interface Look {
  /** For each face, how alike its letters are (1: the same); none when no word could be compared. */
  faces?: Float32Array;
  /** How many letters were compared, and how many the text has. */
  compared: number;
  letters: number;
  words: number;
  /** Lettered in capitals. */
  caps: boolean;
  /** Light letters, on something dark. */
  light: boolean;
  /** How far they lean, when it is too little to call them italic. */
  lean: number;
  cap: number;
  wide?: number;
  ink?: number;
  /** Between two words, in heights of a capital. */
  space?: number;
  lead?: number;
  rows: number;
  fade?: { top: RGB; foot: RGB };
  rim?: { color: RGB; width: number };
  shade?: { x: number; y: number; color: RGB };
}

/** Most of its words compared, the longest ones. */
const MOST = 7;

/** Measures the lettering of a text whose letters were found. */
export function lookAt(px: Pixels, l: Letters, given: string): Look {
  const turn = (l.angle * Math.PI) / 180;
  const f: Frame = { cos: Math.cos(turn), sin: Math.sin(turn) };
  const text = plainSigns(given);
  const letters = text.replace(/[^\p{L}\p{N}]/gu, '').length;
  const fade = fadeOf(px, l, f);
  const look: Look = {
    compared: 0,
    letters,
    words: text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length,
    caps: text === text.toUpperCase(),
    light: (l.color[0] * 299 + l.color[1] * 587 + l.color[2] * 114) / 1000 > 140,
    lean: l.slant || l.lean,
    cap: l.height,
    rows: l.lines.length,
    fade: fade ?? undefined,
    rim: l.rim && { color: l.rim.color, width: l.rim.width },
    shade: l.shade && { x: l.shade.dx, y: l.shade.dy, color: l.shade.color },
  };
  const across = l.lines.map((b) => -(b.x + b.w / 2) * f.sin + (b.y + b.h / 2) * f.cos);
  const steps = (at: number[]) => at.slice(1).map((v, i) => v - at[i]);
  if (across.length > 1) look.lead = median(steps(across)) / l.height;
  const set = wordsOnLines(text, l.lines);
  if (!set || !/[A-Za-z]/.test(text) || l.height < 7) return look;
  const all = drawnFaces();
  const reference = all.find((m) => FACE_IDS[m.face] === 'comic')!;
  const heavy = all[all.indexOf(reference) + 1];
  const ink = inkOf(px, l, f, fade);
  const strips = l.lines.map((line) => stripOf(l, ink, line, f));
  const rowsOf = (units: Unit[], line: number) => {
    const rows = new Float32Array(SEEN_ROWS);
    const { w, on } = strips[line];
    for (const u of units) if (u.line === line) for (let r = 0; r < SEEN_ROWS; r++) for (let c = u.from; c < u.to; c++) rows[r] += on[r * w + c];
    return rows;
  };
  const setAs = (cased: (word: string, first: boolean) => string) => {
    const units = set.flatMap((words, i) => (words.length ? unitsOf(strips[i], words.map((w, k) => cased(w, i + k === 0)), i, heavy) : []));
    const chosen = [...units].sort((a, b) => b.letters - a.letters).slice(0, MOST);
    const lines = [...new Set(chosen.map((u) => u.line))].sort((a, b) => a - b);
    // Between two words of a line, one right after the other.
    const gaps = units.flatMap((u, i) => (i > 0 && units[i - 1].line === u.line && units[i - 1].next === u.first ? [u.from - units[i - 1].to] : []));
    return { units: chosen, lines, gaps, seen: lines.map((i) => rowsOf(chosen, i)) };
  };
  type Set = ReturnType<typeof setAs>;
  const against = (m: Master, s: Set) => {
    const drawn = s.units.map((u) => write(m, u.text)!);
    const face = s.lines.map((line) => {
      const rows = new Float32Array(ROWS);
      s.units.forEach((u, i) => u.line === line && drawn[i].rows.forEach((v, r) => (rows[r] += v)));
      return rows;
    });
    return { drawn, ...rowsMatch(s.seen, face) };
  };
  const score = (m: Master, s: Set, heavier?: Master) => {
    const fit = against(m, s);
    let sum = 0;
    let mixed = 0;
    let n = 0;
    const wide: number[] = [];
    s.units.forEach((u, i) => {
      const t = fit.drawn[i];
      const part = soften(seenAs(strips[u.line], u, t.w, fit.scale, fit.shifts[s.lines.indexOf(u.line)]), t.w + 4, ROWS - FIRST);
      const a = soften(padded(t), t.w + 4, ROWS - FIRST);
      sum += alike(part, a) * u.letters;
      if (heavier) {
        // Between the lightest and the heaviest of a face: both at once.
        const b = write(heavier, u.text)!;
        const other = soften(padded(squeezed(b, t.w)), t.w + 4, ROWS - FIRST);
        for (let p = 0; p < a.length; p++) a[p] += other[p];
        mixed += alike(part, a) * u.letters;
      }
      n += u.letters;
      wide.push((u.to - u.from) / t.w / fit.scale);
    });
    return { alike: Math.max(sum, mixed) / Math.max(1, n) - Math.abs(Math.log(median(wide))) * 0.1, fit };
  };
  let own = setAs((w) => w);
  if (own.units.length === 0) return look;
  // Read in small letters and lettered in capitals, or the other way round: told by what is on the page.
  if (/[a-zA-Z]/.test(text)) {
    const other = setAs(look.caps ? (w, first) => (first ? w[0] + w.slice(1).toLowerCase() : w.toLowerCase()) : (w) => w.toUpperCase());
    // Capitals all go up to the same height, whatever the face: how much of the words does.
    const off = (s: Set) => {
      const fit = against(heavy, s);
      const each = s.units.map((u, i) => {
        const t = fit.drawn[i];
        return highPart(seenAs(strips[u.line], u, t.w, fit.scale, fit.shifts[s.lines.indexOf(u.line)]), t.w + 4) - highPart(padded(t), t.w + 4);
      });
      return Math.abs(median(each));
    };
    const better = other.units.length > 0 ? score(heavy, other).alike - score(heavy, own).alike + (off(own) - off(other)) * 0.5 : -1;
    if (better > (look.caps ? 0.08 : 0.03)) {
      own = other;
      look.caps = !look.caps;
    }
  }
  const faces = new Float32Array(FACE_IDS.length).fill(-1);
  const fits: { alike: number; scale: number; shifts: number[] }[] = [];
  all.forEach((m, i) => {
    const s = score(m, own, all[i + 1]?.face === m.face ? all[i + 1] : undefined);
    faces[m.face] = Math.max(faces[m.face], s.alike);
    fits.push({ alike: s.alike, scale: s.fit.scale, shifts: s.fit.shifts });
  });
  // What tells the faces from each other: all of them have the same letters, whose common
  // shape says nothing. It is taken off, from them as from the page.
  const apartness = apartFrom(all, own.units, strips, fits, own.lines);
  fits.sort((a, b) => b.alike - a.alike);
  look.faces = faces.map((v, i) => v + apartness[i] * 0.4);
  look.compared = own.units.reduce((a, u) => a + u.letters, 0);
  const scale = median(fits.slice(0, 5).map((s) => s.scale));
  look.cap = l.height * scale;
  const words = own.units.map((u) => ({ u, t: write(heavy, u.text)! }));
  look.wide = median(words.map(({ u, t }) => (u.to - u.from) / t.w / scale));
  look.ink = median(
    words.map(({ u, t }) => {
      const { w, on } = strips[u.line];
      let sum = 0;
      for (let r = SEEN_FOOT - 26; r < SEEN_FOOT + 10; r++) for (let c = u.from; c < u.to; c++) sum += on[r * w + c];
      return sum / (scale * scale) / t.ink;
    }),
  );
  if (own.gaps.length > 0) look.space = median(own.gaps) / CAP / scale;
  if (across.length > 1) {
    // From foot to foot, on the lines whose words were found.
    const feet = own.lines.map((line, i) => ({ line, at: strips[line].at + (fits[0].shifts[i] * l.height) / CAP }));
    const between = feet.slice(1).map((b, i) => (b.at - feet[i].at) / (b.line - feet[i].line));
    if (between.length > 0) look.lead = median(between) / look.cap;
  }
  return look;
}

/** How much of the width of a word goes up to the top of the capitals. */
function highPart(on: Float32Array, w: number): number {
  const [top, foot] = [FOOT - CAP - FIRST, FOOT - FIRST];
  let [up, all] = [0, 0];
  for (let c = 0; c < w; c++) {
    let [high, any] = [0, 0];
    for (let r = Math.max(0, top - 2); r <= foot; r++) {
      const v = on[r * w + c];
      any = Math.max(any, v);
      if (r < top + CAP * 0.24) high = Math.max(high, v);
    }
    if (any < 0.5) continue;
    all++;
    if (high >= 0.5) up++;
  }
  return all > 0 ? up / all : 1;
}

/** How each face goes with the page once what all of them have in common is taken off both (1: the same). */
function apartFrom(all: Master[], units: Unit[], strips: Strip[], fits: { alike: number; scale: number; shifts: number[] }[], lines: number[]): Float32Array {
  const best = fits.map((f, i) => ({ ...f, i })).sort((a, b) => b.alike - a.alike).slice(0, 5);
  const scale = median(best.map((b) => b.scale));
  const out = new Float32Array(FACE_IDS.length);
  let n = 0;
  for (const u of units) {
    const at = lines.indexOf(u.line);
    const shift = median(best.map((b) => b.shifts[at]));
    const drawn = all.map((m) => write(m, u.text)!);
    const w = Math.round(median(drawn.map((d) => d.w)));
    const cells = (w + 4) * (ROWS - FIRST);
    const unit = (v: Float32Array): Float32Array => {
      let mean = 0;
      for (const x of v) mean += x;
      mean /= v.length;
      let long = 0;
      for (let p = 0; p < v.length; p++) {
        v[p] -= mean;
        long += v[p] * v[p];
      }
      long = Math.sqrt(long) || 1;
      for (let p = 0; p < v.length; p++) v[p] /= long;
      return v;
    };
    const seen = unit(soften(seenAs(strips[u.line], u, w, scale, shift), w + 4, ROWS - FIRST));
    const masters = drawn.map((d) => unit(soften(padded(squeezed(d, w)), w + 4, ROWS - FIRST)));
    // One picture a face: between its lightest and its heaviest letters, the closest to the page.
    const faces = FACE_IDS.map((_, face) => {
      const own = masters.filter((_, i) => all[i].face === face);
      const near = own.map((m) => m.reduce((a, v, p) => a + v * seen[p], 0));
      const at = near.indexOf(Math.max(...near));
      if (own.length === 1) return own[0];
      const both = own[0].map((v, p) => v + own[1][p]);
      const mix = unit(both);
      return mix.reduce((a, v, p) => a + v * seen[p], 0) > near[at] ? mix : own[at];
    });
    const common = new Float32Array(cells);
    for (const f of faces) for (let p = 0; p < cells; p++) common[p] += f[p];
    unit(common);
    const without = (v: Float32Array): Float32Array => {
      let k = 0;
      for (let p = 0; p < cells; p++) k += v[p] * common[p];
      return unit(v.map((x, p) => x - k * common[p]));
    };
    const rest = without(seen);
    faces.forEach((f, i) => {
      const own = without(f);
      let k = 0;
      for (let p = 0; p < cells; p++) k += own[p] * rest[p];
      out[i] += k * u.letters;
    });
    n += u.letters;
  }
  return out.map((v) => v / Math.max(1, n));
}

/** Written narrower or wider. */
function squeezed(t: Written, w: number): Written {
  if (w === t.w) return t;
  const on = new Float32Array(w * ROWS);
  const k = t.w / w;
  for (let c = 0; c < w; c++) {
    const x = Math.max(0, Math.min(t.w - 1.001, (c + 0.5) * k - 0.5));
    const at = Math.floor(x);
    const part = x - at;
    for (let r = 0; r < ROWS; r++) on[r * w + c] = t.on[r * t.w + at] * (1 - part) + (at + 1 < t.w ? t.on[r * t.w + at + 1] * part : 0);
  }
  return { ...t, w, on };
}

/** A text of a page, what was measured of it, and whether it is in a bubble or a box. */
export interface Seen {
  id: string;
  /** Nothing when its letters were not found one by one. */
  look?: Look;
  inside: boolean;
}
type Measured = Seen & { look: Look };

const hex = (c: ArrayLike<number>): string => '#' + Array.from(c, (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
const round = (v: number, by = 100): number => Math.round(v * by) / by;

/** How a text is lettered, and how far its letters lean when it is as little as those of the others do. */
export interface Settled {
  lettering: Lettering;
  slant?: number;
}

/**
 * The lettering of each text of a page: the conversation in one face, the
 * one the closest to all of it, as in the original (told text by text it
 * would change from one bubble to the next); a text that is clearly not
 * lettered like the others (a cry, a letter, the window of a game) in its own.
 */
export function settle(all: Seen[], before: FacesSoFar = {}, scale = 1): Map<string, Settled> {
  const out = new Map<string, Settled>();
  const texts = all.filter((t): t is Measured => t.look !== undefined);
  const inBubbles = texts.filter((t) => t.inside && t.look.letters >= 2);
  const usual = median((inBubbles.length > 0 ? inBubbles : texts).map((t) => t.look.cap));
  const talks = (t: Measured) => t.look.cap <= usual * 1.3 && (t.inside || t.look.words >= 3);
  const talk = texts.filter((t) => t.look.faces && talks(t));
  const mean = (list: Measured[], face: number) => {
    let sum = 0;
    let n = 0;
    for (const t of list) {
      sum += t.look.faces![face] * t.look.compared;
      n += t.look.compared;
    }
    return n > 0 ? sum / n : 0;
  };
  // What a face cannot do: be as narrow, as wide, as light as the original.
  const unfit = ({ wide, ink }: Look, face: number): number => {
    if (!wide || !ink) return 0;
    const [light, heavy = light] = SIZES[FACE_IDS[face]] as readonly FaceSize[];
    const stretch = wide / ((light.wide + heavy.wide) / 2);
    const over = (v: number, free: number) => Math.max(0, v - free);
    return over(Math.abs(Math.log(stretch)), 0.3) * 0.5 + over(Math.log((light.ink * stretch) / ink), 0.12) * 0.4 + over(Math.log(ink / (heavy.ink * stretch)), 0.25) * 0.2;
  };
  for (const t of texts) t.look.faces = t.look.faces?.map((v, face) => v - unfit(t.look, face) + (t.inside && HAND.has(FACE_IDS[face]) ? 0.02 : 0));
  const closest = (score: (face: number) => number, allowed: (id: FaceId) => boolean): number => {
    let best = -1;
    let top = -Infinity;
    FACE_IDS.forEach((id, face) => {
      const s = allowed(id) ? score(face) : -Infinity;
      if (s > top) {
        top = s;
        best = face;
      }
    });
    return best;
  };
  const inTalk = (id: FaceId) => TALK.has(id);
  const comic = FACE_IDS.indexOf('comic');
  // Dark letters on paper are those of the conversation; light ones on a dark
  // bubble (a monster, a narrator) may well be another's: two dragons talking
  // gave their letters to everybody on the page.
  const dark = talk.filter((t) => !t.look.light);
  const count = (list: Measured[]) => list.reduce((a, t) => a + t.look.compared, 0);
  const most = count(dark) >= 8 ? dark : talk;
  const letters = count(most);
  let main = letters >= 8 ? closest((face) => mean(most, face), inTalk) : -1;
  // The face of the pages before: kept unless another is clearly closer.
  const past = Object.entries(before).sort((a, b) => b[1]! - a[1]!)[0] as [FaceId, number] | undefined;
  if (past) {
    const face = FACE_IDS.indexOf(past[0]);
    const sure = Math.min(1, past[1] / 300) * Math.min(1, 200 / Math.max(1, letters));
    if (main < 0 || mean(most, main) - mean(most, face) < 0.012 + 0.03 * sure) main = face;
  }
  if (main < 0) main = comic;
  // The light ones keep the same face, but for a better one for all of them.
  const light = most === dark ? talk.filter((t) => t.look.light) : [];
  let mainOfLight = main;
  if (count(light) >= 8) {
    const face = closest((k) => mean(light, k), inTalk);
    if (mean(light, face) - mean(light, main) > (count(light) >= 24 ? 0.03 : 0.05)) mainOfLight = face;
  }
  const mainOf = (t: Measured) => (t.look.light ? mainOfLight : main);
  // Those lettered otherwise, each on its own first.
  const apart = new Map<Measured, number>();
  for (const t of texts) {
    if (!t.look.faces) continue;
    const { faces, compared, words } = t.look;
    const usually = mainOf(t);
    const short = words <= 5 || t.look.letters <= 26;
    const big = t.look.cap >= usual * 1.25 || !t.inside;
    // (A word or two of a conversation say too little of their face.)
    if (compared < 8 && !big) continue;
    const own = closest((face) => faces[face], (id) => TALK.has(id) || (short && big));
    const more = compared >= 24 ? 0.05 : compared >= 12 ? 0.065 : compared >= 6 ? 0.085 : 0.14;
    if (own !== usually && faces[own] - faces[usually] > (talks(t) ? more : more * 0.6)) apart.set(t, own);
  }
  // Those alike together: one face for all the boxes of a narrator.
  for (const [t, own] of apart) {
    const group = [...apart.keys()].filter((o) => o.inside === t.inside && Math.abs(Math.log(o.look.cap / t.look.cap)) < 0.18);
    if (group.length < 2) continue;
    const face = closest((k) => mean(group, k), (id) => TALK.has(id) || group.every((o) => o.look.words <= 5));
    if (t.look.faces![own] - t.look.faces![face] < 0.04) apart.set(t, face);
  }
  const faceOf = (t: Measured) => apart.get(t) ?? mainOf(t);
  /** What is usual in the conversation. */
  const usually = (key: 'wide' | 'ink' | 'space' | 'lead'): number | undefined => {
    const each = talk.flatMap((t) => (faceOf(t) === main && t.look[key] !== undefined ? [t.look[key]] : []));
    return each.length > 0 ? round(median(each)) : undefined;
  };
  const lead = usually('lead');
  /** The middle of what is measured on some texts, each counting for its letters. */
  const weighed = (list: { v: number; n: number }[]): number | undefined => {
    const each = [...list].sort((a, b) => a.v - b.v);
    const half = each.reduce((a, e) => a + e.n, 0) / 2;
    let sum = 0;
    return each.find((e) => (sum += e.n) >= half)?.v;
  };
  for (const t of texts) {
    const { look } = t;
    // The sizes, widths and weights of a conversation are the same everywhere:
    // measured together, more exact than each of them.
    // (A cry, a title: each its own.)
    const like = talks(t) ? texts.filter((o) => talks(o) && faceOf(o) === faceOf(t) && o.look.caps === look.caps && Math.abs(Math.log(o.look.cap / look.cap)) < 0.09) : [t];
    const heights = like.filter((o) => o.look.faces).map((o) => o.look.cap);
    const cap = heights.length >= 2 && look.faces ? median(heights) : look.cap;
    // (`sure`: from how many letters a text may be another way than the others.)
    const shared = (key: 'wide' | 'ink' | 'space', close: number, sure: number): number | undefined => {
      const v = look[key];
      const m = weighed(like.flatMap((o) => (o.look[key] === undefined ? [] : [{ v: o.look[key]!, n: o.look.compared }])));
      return m === undefined ? v : v === undefined || look.compared < sure || Math.abs(Math.log(v / m)) < close ? m : v;
    };
    const wide = shared('wide', 0.14, 18);
    const ink = shared('ink', 0.2, 8);
    const space = shared('space', 0.4, 30);
    // Handwriting leans a little: told by all of it together, never by one text.
    const leans = like.filter((o) => o.look.compared >= 6).map((o) => ({ v: o.look.lean, n: o.look.compared }));
    const lean = leans.length >= 3 || count(like) >= 40 ? weighed(leans) : undefined;
    const agreed = lean !== undefined && Math.abs(lean) >= 0.04 && leans.reduce((a, o) => a + (Math.abs(o.v - lean) <= 0.045 ? o.n : 0), 0) >= count(like) * 0.65;
    const lettering: Lettering = {
      face: FACE_IDS[faceOf(t)],
      cap: round(cap / scale, 10),
      wide: wide === undefined ? undefined : round(wide),
      ink: ink === undefined ? undefined : round(ink),
      space: space === undefined ? undefined : round(space),
      lead: look.lead === undefined ? (talks(t) ? lead : undefined) : round(look.lead),
      rows: look.rows,
      fade: look.fade ? [hex(look.fade.top), hex(look.fade.foot)] : undefined,
      rim: look.rim && { color: hex(look.rim.color), width: round(look.rim.width / look.cap) },
      shade: look.shade && { x: round(look.shade.x / look.cap), y: round(look.shade.y / look.cap), color: hex(look.shade.color) },
    };
    out.set(t.id, { lettering, slant: agreed ? lean : undefined });
  }
  // Those that could not be measured: like the others.
  if (letters >= 8 || past)
    for (const t of all) if (!t.look) out.set(t.id, { lettering: { face: FACE_IDS[main], wide: usually('wide'), ink: usually('ink'), space: usually('space'), lead } });
  return out;
}
