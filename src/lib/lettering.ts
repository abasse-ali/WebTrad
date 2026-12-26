/**
 * The texts of a page as the network that finds letters sees them (nets.ts),
 * before anything is read: letter by letter, put together into lines, and
 * lines into texts. On paper, on a drawing, on someone's clothes, level or
 * tilted, whatever their colours.
 */
import type { LetterMap } from './nets';
import type { Box } from './text';

/** A text seen on a page. */
export interface SeenText extends Box {
  /** Its letters, more or less (two that touch make one mark). */
  marks: number;
  lines: number;
  /** Height of its capitals. */
  letter: number;
  /** Tilt of its lines in degrees, clockwise. */
  angle: number;
  /** How many pixels its letters are made of, and how long its lines are put end to end. */
  ink: number;
  long: number;
  /** The marks themselves, to draw them alone (numbers of `ids`). */
  which: number[];
}

/** The marks of a page and the texts they make. */
export interface Seen {
  texts: SeenText[];
  /** For each pixel, the number of the mark it is part of (0: none). */
  ids: Int32Array;
  width: number;
  height: number;
}

/** From how sure the network is that a pixel is part of a letter it is taken for one (of 255). */
const SURE = 128;

interface Mark extends Box {
  id: number;
  n: number;
  /** How sure the network is of it, on average (of 255). */
  sure: number;
}

interface Row extends Box {
  marks: Mark[];
  /** Height most of its marks have, and that of its tallest ones (the capitals of a text in small letters). */
  letter: number;
  tall: number;
  /** Its slope, and the height of its foot at x = 0. */
  slope: number;
  foot: number;
}

/** The marks the pixels surer than `sure` make, touching by a corner included. */
function marksIn(map: Uint8Array, W: number, H: number, sure: number): { marks: Mark[]; ids: Int32Array } {
  const ids = new Int32Array(W * H);
  const marks: Mark[] = [];
  const stack: number[] = [];
  for (let s = 0; s < ids.length; s++) {
    if (ids[s] || map[s] <= sure) continue;
    const id = marks.length + 1;
    let x0 = W, y0 = H, x1 = 0, y1 = 0, n = 0, sum = 0;
    ids[s] = id;
    stack.push(s);
    while (stack.length > 0) {
      const p = stack.pop()!;
      const x = p % W;
      const y = (p - x) / W;
      n++;
      sum += map[p];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (let v = Math.max(0, y - 1); v <= Math.min(H - 1, y + 1); v++)
        for (let u = Math.max(0, x - 1); u <= Math.min(W - 1, x + 1); u++) {
          const q = v * W + u;
          if (ids[q] || map[q] <= sure) continue;
          ids[q] = id;
          stack.push(q);
        }
    }
    marks.push({ id, x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, n, sure: sum / n });
  }
  return { marks, ids };
}

const middle = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;

const around = (boxes: readonly Box[]): Box => {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
};

/** Things put together two by two. */
function groups(n: number, link: (join: (a: number, b: number) => void) => void): number[][] {
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  link((a, b) => {
    parent[find(a)] = find(b);
  });
  const out = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    const list = out.get(r);
    if (list) list.push(i);
    else out.set(r, [i]);
  }
  return [...out.values()];
}

/** How a row of letters goes: its slope and the height of its foot, from the middles of its letters. */
function rowOf(marks: Mark[]): Row {
  const box = around(marks);
  const letter = middle(marks.flatMap((m) => Array.from({ length: Math.max(1, Math.round(m.w / m.h)) }, () => m.h)));
  let slope = 0;
  const tall = marks.filter((m) => m.h >= letter * 0.7);
  if (tall.length >= 3 && box.w >= letter * 2.5) {
    // The slope most pairs of its letters far enough from one another agree on.
    const slopes: number[] = [];
    for (let i = 0; i < tall.length; i++)
      for (let j = i + 1; j < tall.length; j++) {
        const dx = tall[j].x + tall[j].w / 2 - tall[i].x - tall[i].w / 2;
        if (Math.abs(dx) < box.w * 0.35) continue;
        slopes.push((tall[j].y + tall[j].h / 2 - tall[i].y - tall[i].h / 2) / dx);
      }
    if (slopes.length > 0) slope = middle(slopes);
  }
  const foot = middle(tall.map((m) => m.y + m.h - slope * (m.x + m.w / 2)));
  const heights = tall.map((m) => m.h).sort((a, b) => a - b);
  return { ...box, marks, letter, tall: Math.min(letter * 1.6, heights[Math.floor(heights.length * 0.85)]), slope, foot };
}

/** Where the foot of a row is at `x`. */
const footAt = (r: Row, x: number) => r.foot + r.slope * x;

/**
 * A row without what is no letter of it: the jagged edge of a shouted bubble,
 * a fold, a blade of grass beside a word is wider than the letters, lower, and
 * does not stand on their line. (A dash is much lower.)
 */
function withoutStrays(row: Row): Row {
  const { letter } = row;
  const odd = row.marks.filter((m) => m.w > letter * 1.5 && m.h > letter * 0.35 && m.h < letter * 0.85);
  if (odd.length === 0 || row.marks.length - odd.length < 3) return row;
  // (Their line is that of the others: a short one would lean towards them.)
  const line = rowOf(row.marks.filter((m) => !odd.includes(m)));
  const strays = odd.filter((m) => Math.abs(footAt(line, m.x + m.w / 2) + (Math.abs(line.slope) * m.w) / 2 - m.y - m.h) > letter * 0.3);
  return strays.length === 0 ? row : strays.length === odd.length ? line : rowOf(row.marks.filter((m) => !strays.includes(m)));
}

/** How sure the network is of a row. */
const sureOf = (r: Row): number => r.marks.reduce((a, m) => a + m.sure * m.n, 0) / Math.max(1, r.marks.reduce((a, m) => a + m.n, 0));

/**
 * Whether a mark alone on its line is no word of the text whose letters `r`
 * are: wide and low when those are drawn apart from one another, or one the
 * network is far less sure of, it is a part of the drawing.
 */
const isStrayLine = (line: Row, r: Row): boolean =>
  r.marks.length >= 4 &&
  ((line.marks.length === 1 && line.w > r.tall * 1.5 && line.h < r.tall * 0.85 && r.marks.filter((m) => m.w <= m.h * 1.3).length >= r.marks.length * 0.75) ||
    (line.marks.length <= 2 && sureOf(line) < 190 && sureOf(r) > 212));

/** The texts the network sees on a page. */
export function textsSeen(map: LetterMap, W: number, H: number): Seen {
  const { marks: all, ids } = marksIn(map.letters, W, H, SURE);
  const least = Math.max(5, W * 0.006);
  const tall = all.filter((m) => m.h >= least && m.n >= least).sort((a, b) => a.x - b.x);
  const small = all.filter((m) => !(m.h >= least && m.n >= least) && m.n >= 3);
  // Letters side by side make a row.
  const widest = Math.max(0, ...tall.map((m) => m.w));
  const pieces = groups(tall.length, (join) => {
    for (let i = 0; i < tall.length; i++) {
      const a = tall[i];
      for (let j = i + 1; j < tall.length; j++) {
        const b = tall[j];
        if (b.x > a.x + widest + a.h * 3) break;
        const big = Math.max(a.h, b.h);
        const low = Math.min(a.h, b.h);
        const gap = Math.max(b.x - a.x - a.w, a.x - b.x - b.w);
        if (gap > (low >= big * 0.6 ? big * 0.95 : low * 0.8)) continue;
        const over = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        // (A comma, the dot of an "i", the bar of a "!": beside a letter.)
        if (over < low * (low >= big * 0.6 ? 0.45 : 0.6)) continue;
        if (low < big * 0.3 && gap > big * 0.4) continue;
        join(i, j);
      }
    }
  }).map((g) => withoutStrays(rowOf(g.map((i) => tall[i]))));
  // Pieces of one row: words set wide apart, the "!" after "YOU…".
  const rows = groups(pieces.length, (join) => {
    for (let i = 0; i < pieces.length; i++)
      for (let j = 0; j < pieces.length; j++) {
        const [a, b] = [pieces[i], pieces[j]];
        const gap = b.x - a.x - a.w;
        if (i === j || b.x < a.x || gap > Math.max(a.tall, b.tall) * 2.4) continue;
        const big = Math.max(a.tall, b.tall);
        if (Math.min(a.tall, b.tall) < big * 0.62) continue;
        const long = a.marks.length >= b.marks.length ? a : b;
        const x = long === a ? b.x + b.w / 2 : a.x + a.w / 2;
        const other = long === a ? b : a;
        if (Math.abs(footAt(long, x) - other.y - other.h) > big * 0.32) continue;
        const dots = small.some((m) => m.x >= a.x + a.w - 1 && m.x + m.w <= b.x + 1 && Math.abs(footAt(long, m.x) - m.y - m.h) < big * 0.35);
        if (gap <= big * 1.25 || dots) join(i, j);
      }
  }).map((g) => (g.length === 1 ? pieces[g[0]] : rowOf(g.flatMap((i) => pieces[i].marks))));
  // Rows under one another make a text.
  const texts = groups(rows.length, (join) => {
    for (let i = 0; i < rows.length; i++)
      for (let j = i + 1; j < rows.length; j++) {
        const [a, b] = [rows[i], rows[j]];
        const big = Math.max(a.tall, b.tall);
        const low = Math.min(a.tall, b.tall);
        if (low < big * 0.62 || isStrayLine(a, b) || isStrayLine(b, a)) continue;
        const long = a.w >= b.w ? a : b;
        const short = long === a ? b : a;
        const x = short.x + short.w / 2;
        // From foot to foot, across the lines.
        const down = Math.abs(footAt(short, x) - footAt(long, x)) / Math.hypot(1, long.slope);
        if (down > big * 2.2 || down < low * 0.5) continue;
        const over = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        if (over < Math.min(a.w, b.w) * 0.4) continue;
        if (Math.abs(a.slope - b.slope) > 0.16 && Math.min(a.marks.length, b.marks.length) >= 4) continue;
        join(i, j);
      }
  }).map((g) => g.map((i) => rows[i]));
  const out: SeenText[] = [];
  // Their dots and commas, those of big letters too: a mark alone, or a few
  // ("…"), far smaller than the letters beside it.
  const few = texts.filter((t) => t.length === 1 && t[0].marks.length <= 4).map((t) => t[0].marks);
  const dots = [...small, ...few.flat()].sort((a, b) => a.x - b.x);
  const among = new Set(few.filter((l) => l.length > 1).flat());
  const taken = new Set<Mark>();
  for (const t of texts.sort((a, b) => Math.max(...b.map((r) => r.tall)) - Math.max(...a.map((r) => r.tall)))) {
    if (t.every((r) => r.marks.every((m) => taken.has(m)))) continue;
    const marks = t.flatMap((r) => r.marks);
    const letter = middle(t.flatMap((r) => r.marks.map(() => r.tall)));
    const long = t.reduce((a, b) => (b.w > a.w ? b : a));
    const box = around(marks);
    const ends = t.map((r) => r.x + r.w);
    for (const m of dots) {
      if (taken.has(m) || marks.includes(m) || m.h > letter * 0.5 || m.w > letter * 0.8) continue;
      // (Not a word in small letters beside big ones.)
      if (among.has(m) && (Math.max(m.w, m.h) > letter * 0.32 || Math.max(m.w, m.h) > Math.min(m.w, m.h) * 2 || m.n < m.w * m.h * 0.5)) continue;
      if (m.x + m.w < box.x - letter || m.y + m.h < box.y - letter * 0.4 || m.y > box.y + box.h + letter * 0.4) continue;
      const x = m.x + m.w / 2;
      const at = t.findIndex((r, i) => {
        const up = footAt(r, x) - m.y - m.h / 2;
        return x > r.x - letter * 0.9 && x < ends[i] + letter * 0.9 && up > -letter * 0.35 && up < letter * 1.4;
      });
      if (at < 0) continue;
      marks.push(m);
      if (marks.length > 2) taken.add(m);
      // (The dots of "…", one after the other.)
      ends[at] = Math.max(ends[at], Math.min(m.x + m.w, t[at].x + t[at].w + letter * 2.5));
    }
    out.push({
      ...around(marks),
      marks: marks.length,
      lines: t.length,
      letter,
      angle: Math.round(((Math.atan(long.slope) * 180) / Math.PI) * 10) / 10,
      ink: marks.reduce((n, m) => n + m.n, 0),
      long: t.reduce((n, r) => n + r.w, 0),
      which: marks.map((m) => m.id),
    });
  }
  return { texts: out.sort((a, b) => a.y - b.y || a.x - b.x), ids, width: W, height: H };
}

/** Whether a text seen is worth reading on its own: not a dot, a comma or a speck of the drawing. */
export const isWorthReading = (t: SeenText): boolean => (t.marks >= 3 ? t.letter >= 7 : t.marks === 2 && t.letter >= 11 && t.w >= t.letter * 1.1);

/**
 * The "!" that close a text, by their shape: a narrow stem over a dot. (Tilted
 * or outlined, the recogniser takes them for letters: "RUNI", "STOP ITA".)
 * How many they are, and their marks.
 */
export function bangsAtEnd({ ids, width }: Seen, map: LetterMap, t: SeenText): { count: number; marks: number[] } {
  const L = t.letter;
  const found = { count: 0, marks: [] as number[] };
  if (L < 14) return found;
  const [cos, sin] = [Math.cos((t.angle * Math.PI) / 180), Math.sin((t.angle * Math.PI) / 180)];
  // Its marks seen with their lines level: `v` goes down them, `u` along.
  const own = new Set(t.which);
  const pixels = new Map<number, { u: number; v: number; sure: number }[]>();
  for (let y = t.y; y < t.y + t.h; y++)
    for (let x = t.x; x < t.x + t.w; x++) {
      const p = y * width + x;
      if (!own.has(ids[p])) continue;
      const list = pixels.get(ids[p]) ?? [];
      if (list.length === 0) pixels.set(ids[p], list);
      list.push({ u: x * cos + y * sin, v: y * cos - x * sin, sure: map.letters[p] });
    }
  const marks = [...pixels].map(([id, list]) => {
    let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const { u, v } of list) {
      u0 = Math.min(u0, u);
      u1 = Math.max(u1, u);
      v0 = Math.min(v0, v);
      v1 = Math.max(v1, v);
    }
    return { id, list, u0, u1, v0, v1 };
  });
  const tall = marks.filter((m) => m.v1 - m.v0 > L * 0.5);
  if (tall.length === 0) return found;
  const lowest = Math.max(...tall.map((m) => m.v1));
  const last = tall.filter((m) => m.v1 > lowest - L * 0.85).sort((a, b) => b.u1 - a.u1);
  for (const m of last) {
    // How wide it is on each of its rows: a stem is narrow on all of them, leaning or not.
    const rows = new Map<number, { from: number; to: number; ink: number }>();
    for (const { u, v, sure } of m.list) {
      const r = Math.round(v - m.v0);
      const row = rows.get(r);
      if (!row) rows.set(r, { from: u, to: u, ink: sure });
      else {
        row.from = Math.min(row.from, u);
        row.to = Math.max(row.to, u);
        row.ink += sure;
      }
    }
    const all = [...rows].sort((a, b) => a[0] - b[0]).map(([, r]) => r);
    if (middle(all.map((r) => r.to - r.from + 1)) > L * 0.32 || Math.max(...all.map((r) => r.to - r.from + 1)) > L * 0.42) break;
    // Its dot: apart under it, or joined to it by a neck.
    const beside = (d: { u0: number; u1: number }) => Math.abs((d.u0 + d.u1) / 2 - (m.u0 + m.u1) / 2);
    const under = marks
      .filter((d) => d !== m && d.v1 - d.v0 < L * 0.45 && d.u1 - d.u0 < L * 0.45 && d.v0 > m.v1 - 1 && d.v1 < m.v1 + L * 0.6 && beside(d) < L * 0.3 && !found.marks.includes(d.id))
      .sort((a, b) => beside(a) - beside(b))
      .slice(0, 1);
    const body = middle(all.slice(0, Math.ceil(all.length * 0.6)).map((r) => r.ink));
    const low = all.slice(Math.floor(all.length * 0.55), Math.ceil(all.length * 0.92)).map((r) => r.ink);
    const end = Math.max(...all.slice(Math.floor(all.length * 0.8)).map((r) => r.ink));
    const neck = Math.min(...low);
    if (under.length === 0 && !(neck < body * 0.68 && end > neck * 1.25)) break;
    found.count++;
    found.marks.push(m.id, ...under.map((d) => d.id));
  }
  return found;
}

/**
 * Whether a shape taken for a bubble is only the thick outline drawn around
 * the letters of a text: nearly all of it was drawn with them.
 */
export function isOnlyOutline(r: Box & { spans: Int32Array }, map: LetterMap, W: number): boolean {
  let n = 0;
  let drawn = 0;
  for (let y = 0; y < r.h; y++) {
    const from = r.spans[y * 2];
    if (from < 0) continue;
    for (let x = from, p = (r.y + y) * W + from; x <= r.spans[y * 2 + 1]; x++, p++) {
      n++;
      if (map.all[p] > 90) drawn++;
    }
  }
  return n > 0 && drawn / n > 0.85;
}

/** A text read, and roughly where. */
interface ReadText {
  box: Box;
  text: string;
}

/** How well each text read would be each text seen, wherever they are: as many letters, as wide, as tall. */
function likeness(read: readonly ReadText[], seen: readonly SeenText[]): Float64Array {
  const out = new Float64Array(read.length * seen.length);
  for (const [i, r] of read.entries()) {
    const signs = [...r.text.replace(/[^\p{L}\p{N}]/gu, '')].length;
    if (signs < 2) continue;
    // Capitals about this tall fill such a box.
    const letter = 0.85 * Math.sqrt((r.box.w * r.box.h) / Math.max(2, r.text.trim().length));
    for (const [j, s] of seen.entries()) {
      // As many letters as its marks, or as go in its lines: some are drawn
      // touching, and specks of the drawing are taken for some.
      const room = s.long / (s.letter * 0.82);
      const most = Math.max(s.marks, room) * 1.15;
      const few = Math.max(1, Math.min(s.marks, room) * 0.8);
      const fits = signs < few ? signs / few : signs > most ? most / signs : 1;
      const tall = Math.min(1, (2 * Math.min(letter, s.letter)) / Math.max(letter, s.letter));
      out[i * seen.length + j] = fits * fits * (0.6 + 0.4 * (Math.min(s.w, r.box.w) / Math.max(s.w, r.box.w))) * (0.5 + 0.5 * tall);
    }
  }
  return out;
}

/** The boxes read moved down by `y → a·y + b` and right by `right`, each tied to the text seen it is most likely, and how sure it all is. */
function tied(read: readonly ReadText[], seen: readonly SeenText[], like: Float64Array, W: number, a = 1, b = 0, right = 0): { at: number[]; sure: number } {
  const pairs: { i: number; j: number; score: number }[] = [];
  for (const [i, { box }] of read.entries())
    for (const [j, s] of seen.entries()) {
      const alike = like[i * seen.length + j];
      if (alike <= 0.3) continue;
      const dx = Math.max(0, Math.abs(s.x + s.w / 2 - box.x - box.w / 2 - right) - Math.min(s.w, box.w) * 0.15) / W;
      const dy = Math.max(0, Math.abs(s.y + s.h / 2 - a * (box.y + box.h / 2) - b) - Math.min(s.h, box.h) * 0.15) / W;
      const score = alike * Math.exp(-((dx * dx) / 0.018 + (dy * dy) / 0.012));
      if (score > 0.3) pairs.push({ i, j, score });
    }
  const at = new Array<number>(read.length).fill(-1);
  const taken = new Set<number>();
  let sure = 0;
  for (const p of pairs.sort((p, q) => q.score - p.score)) {
    if (at[p.i] >= 0 || taken.has(p.j)) continue;
    at[p.i] = p.j;
    taken.add(p.j);
    sure += p.score;
  }
  return { at, sure };
}

/**
 * Which text seen on the page each text read is, from where its box was said
 * to be, how many letters it has and how wide that box is: a reader says well
 * what is written, and only roughly where.
 */
export function matchSeen(read: readonly ReadText[], seen: readonly SeenText[], W: number): (SeenText | undefined)[] {
  return tied(read, seen, likeness(read, seen), W).at.map((j) => (j < 0 ? undefined : seen[j]));
}

/** Where the boxes of a model go: `y → a·y + b`, `right` pixels to the right, and the text seen each of its texts is. */
export interface Tied {
  a: number;
  b: number;
  right: number;
  at: (SeenText | undefined)[];
}

/**
 * The same for the texts a model read on one image. All its boxes may be off
 * the same way: shifted, or squeezed and stretched (it takes a tall image for
 * a shorter one). The way that ties its texts best to those seen, if it does
 * so clearly better than the boxes as they are.
 */
export function tieTexts(read: readonly ReadText[], seen: readonly SeenText[], W: number, bounds: { top: number; bottom: number }): Tied {
  const like = likeness(read, seen);
  const asGiven = tied(read, seen, like, W);
  let best = { a: 1, b: 0, right: 0, ...asGiven };
  const cy = (b: Box) => b.y + b.h / 2;
  const cx = (b: Box) => b.x + b.w / 2;
  // Every text likely to be one of the longest texts read, not too far to its side.
  const likely = read
    .map((r, i) => ({ r, i }))
    .sort((p, q) => q.r.text.length - p.r.text.length)
    .slice(0, 12)
    .flatMap(({ r, i }) =>
      seen
        .map((s, j) => ({ i, j, r, s, alike: like[i * seen.length + j] }))
        .filter((p) => p.alike > 0.6 && Math.abs(cx(p.s) - cx(r.box)) < W * 0.2)
        .sort((p, q) => q.alike - p.alike)
        .slice(0, 4),
    );
  const margin = (bounds.bottom - bounds.top) * 0.03;
  const consider = (a: number, b: number) => {
    if (!(a >= 0.5 && a <= 2) || read.some((r) => a * cy(r.box) + b < bounds.top - margin || a * cy(r.box) + b > bounds.bottom + margin)) return;
    const t = tied(read, seen, like, W, a, b);
    if (t.sure > best.sure + 1e-6) best = { a, b, right: 0, ...t };
  };
  if (asGiven.sure < read.length * 0.9)
    for (const [k, p] of likely.entries()) {
      consider(1, cy(p.s) - cy(p.r.box));
      for (const q of likely.slice(k + 1)) {
        const from = cy(p.r.box) - cy(q.r.box);
        if (p.i === q.i || p.j === q.j || Math.abs(from) < W * 0.1) continue;
        const a = (cy(p.s) - cy(q.s)) / from;
        consider(a, cy(p.s) - a * cy(p.r.box));
      }
    }
  const tiedBy = (t: { at: number[] }) => t.at.filter((j) => j >= 0).length;
  // A coincidence of two texts is no proof.
  if (tiedBy(best) < Math.max(3, tiedBy(asGiven) + 1) || best.sure < asGiven.sure + 0.8) best = { a: 1, b: 0, right: 0, ...asGiven };
  // What is left of a shift, the same for all of them.
  const off = best.at.flatMap((j, i) => (j < 0 ? [] : [{ x: cx(seen[j]) - cx(read[i].box), y: cy(seen[j]) - best.a * cy(read[i].box) - best.b }]));
  if (off.length >= 2) {
    const right = middle(off.map((o) => o.x));
    const b = best.b + middle(off.map((o) => o.y));
    const t = tied(read, seen, like, W, best.a, b, right);
    if (t.sure >= best.sure) best = { a: best.a, b, right, ...t };
  }
  return { a: best.a, b: best.b, right: best.right, at: best.at.map((j) => (j < 0 ? undefined : seen[j])) };
}
