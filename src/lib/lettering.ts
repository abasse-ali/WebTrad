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
    let x0 = W, y0 = H, x1 = 0, y1 = 0, n = 0;
    ids[s] = id;
    stack.push(s);
    while (stack.length > 0) {
      const p = stack.pop()!;
      const x = p % W;
      const y = (p - x) / W;
      n++;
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
    marks.push({ id, x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, n });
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
  }).map((g) => rowOf(g.map((i) => tall[i])));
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
        if (low < big * 0.62) continue;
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
  for (const t of texts) {
    const marks = t.flatMap((r) => r.marks);
    const letter = middle(t.flatMap((r) => r.marks.map(() => r.tall)));
    const long = t.reduce((a, b) => (b.w > a.w ? b : a));
    const box = around(marks);
    // The dots and commas beside its letters.
    for (const m of small) {
      if (m.x + m.w < box.x - letter || m.x > box.x + box.w + letter || m.y + m.h < box.y - letter * 0.4 || m.y > box.y + box.h + letter * 0.4) continue;
      const near = t.some((r) => {
        const x = m.x + m.w / 2;
        const up = footAt(r, x) - m.y - m.h / 2;
        return x > r.x - letter * 0.9 && x < r.x + r.w + letter * 0.9 && up > -letter * 0.35 && up < letter * 1.4;
      });
      if (near) marks.push(m);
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

/**
 * Which text seen on the page each text read is, from where its box was said
 * to be, how many letters it has and how tall they would be in that box: a
 * reader says well what is written, and only roughly where.
 */
export function matchSeen(read: readonly { box: Box; text: string }[], seen: readonly SeenText[], W: number): (SeenText | undefined)[] {
  const pairs: { i: number; j: number; score: number }[] = [];
  for (const [i, r] of read.entries()) {
    const signs = [...r.text.replace(/[^\p{L}\p{N}]/gu, '')].length;
    if (signs < 2) continue;
    for (const [j, s] of seen.entries()) {
      // As many letters as its marks, or more: some are drawn touching.
      const most = Math.max(s.marks, Math.round(s.long / (s.letter * 0.82)));
      const few = Math.max(1, Math.min(s.marks, most) * 0.8);
      const fits = signs < few ? signs / few : signs > most * 1.15 ? (most * 1.15) / signs : 1;
      const dx = Math.max(0, Math.abs(s.x + s.w / 2 - r.box.x - r.box.w / 2) - Math.min(s.w, r.box.w) * 0.15) / W;
      const dy = Math.max(0, Math.abs(s.y + s.h / 2 - r.box.y - r.box.h / 2) - Math.min(s.h, r.box.h) * 0.15) / W;
      const near = Math.exp(-((dx * dx) / 0.018 + (dy * dy) / 0.012));
      const wide = Math.min(s.w, r.box.w) / Math.max(s.w, r.box.w);
      const score = fits * fits * near * (0.6 + 0.4 * wide);
      if (score > 0.3) pairs.push({ i, j, score });
    }
  }
  const out = new Array<SeenText | undefined>(read.length).fill(undefined);
  const taken = new Set<number>();
  for (const p of pairs.sort((a, b) => b.score - a.score)) {
    if (out[p.i] || taken.has(p.j)) continue;
    out[p.i] = seen[p.j];
    taken.add(p.j);
  }
  return out;
}
