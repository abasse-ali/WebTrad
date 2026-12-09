/**
 * The tails of a speech bubble: a bubble points at the one who says it. The
 * inside of a bubble (BubbleRegion, its extent row by row) is an oval, a box,
 * or a ragged shape (a shout drawn with uneven sides and spiky corners); a
 * tail is a narrow part sticking out of it, above or below (rows much
 * narrower than the body, reaching past where the shape ends) or on a side
 * of an oval (a few rows reaching further than the oval would). Each tail
 * gives the point it ends at and its way, towards the one who speaks.
 * Only clear tails are told: a wrong one would mislead more than none. On a
 * ragged shape, every corner sticks out a little: only a part reaching much
 * further than the others is a tail.
 */
import { enclosingBubble, type BubbleRegion, type Pixels } from './imageproc';
import type { Box } from './text';

export interface Tail {
  /** Where the tail ends (pixels of the image the region was found in). */
  x: number;
  y: number;
  /** Unit vector from the body's middle towards the end of the tail. */
  dx: number;
  dy: number;
}

/** Rows narrower than this share of the widest are not the body (an oval's top and bottom, or a tail). */
const BODY = 0.45;

export type Shape = 'oval' | 'box' | 'ragged';

/** A part sticking out of a bubble: where it ends, on which side, and how far past the shape (px). */
export interface Candidate {
  x: number;
  y: number;
  side: 'top' | 'bottom' | 'left' | 'right';
  length: number;
  /** Rows it spans (on a side), or its width where it leaves the body (above, below). */
  span: number;
}

export interface BubbleShape {
  shape: Shape;
  /** Middle of the body, half width and half height (as an oval for an oval). */
  cx: number;
  cy: number;
  a: number;
  b: number;
  /** Share of the body's rows on the oval (within a few pixels). */
  fit: number;
  candidates: Candidate[];
}

type Row = { y: number; x0: number; x1: number };
const width = (row: Row) => row.x1 - row.x0 + 1;

function median(values: number[]): number {
  const s = [...values].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)] ?? 0;
}

/** The shape of a bubble found in an image `W` × `H`, and what sticks out of it. Null when it is not whole. */
export function bubbleShape(r: BubbleRegion, W: number, H: number): BubbleShape | null {
  // Cut by a side of the image: its shape is not whole.
  if (r.y <= 1 || r.y + r.h >= H - 1 || r.x <= 1 || r.x + r.w >= W - 1) return null;
  const rows: Row[] = [];
  for (let i = 0; i < r.spans.length / 2; i++) {
    const x0 = r.spans[i * 2];
    const x1 = r.spans[i * 2 + 1];
    if (x0 >= 0) rows.push({ y: r.y + i, x0, x1 });
  }
  if (rows.length < 12) return null;
  const maxW = Math.max(...rows.map(width));
  const body = rows.filter((row) => width(row) >= maxW * BODY);
  if (body.length < 8) return null;
  const top = body[0].y;
  const bottom = body[body.length - 1].y;
  const cy = (top + bottom) / 2;
  const half = (bottom - top) / 2;
  const centre = body.filter((row) => Math.abs(row.y - cy) <= half * 0.3);
  const mid = centre.length > 0 ? centre : body;
  const cx = median(mid.map((row) => (row.x0 + row.x1) / 2));
  const a = median(mid.map((row) => width(row) / 2));
  // As an oval: its narrow top and bottom rows are not counted in the body.
  const bOval = half / Math.sqrt(1 - BODY * BODY);
  // How many rows of the body lie on that oval (both edges within a few pixels).
  const tol = Math.max(4, a * 0.07);
  let on = 0;
  let counted = 0;
  for (const row of body) {
    const dyr = (row.y - cy) / bOval;
    if (Math.abs(dyr) > 0.85) continue;
    const e = a * Math.sqrt(1 - dyr * dyr);
    counted++;
    if (Math.abs(row.x1 - cx - e) <= tol && Math.abs(cx - row.x0 - e) <= tol) on++;
  }
  const fit = counted > 0 ? on / counted : 0;
  const boxShare = body.filter((row) => width(row) >= maxW * 0.93).length / body.length;
  const shape: Shape = boxShare >= 0.5 ? 'box' : fit >= 0.6 ? 'oval' : 'ragged';
  const b = shape === 'oval' ? bOval : half;
  const candidates: Candidate[] = [];
  // Above and below: the rows past the body, up to where a tail touching
  // something as light (a white hat) widens again.
  const vertical = (beyond: Row[], from: number, side: 'top' | 'bottom') => {
    if (beyond.length === 0) return;
    let tip = 0;
    for (let i = 1; i < beyond.length; i++) {
      if (Math.abs(beyond[i].y - beyond[i - 1].y) > 1) break;
      if (width(beyond[i]) <= width(beyond[tip])) tip = i;
      else if (width(beyond[i]) > width(beyond[tip]) * 2 + 4) break;
    }
    const tail = beyond.slice(0, tip + 1);
    const end = tail[tip];
    // The far half of it is narrow: a tail, not another shape merged with the bubble.
    const far = tail.slice(Math.floor(tail.length / 2));
    if (far.some((row) => width(row) > maxW * 0.3)) return;
    // Past where the oval would end (an oval's top is narrow too).
    const cap = shape === 'oval' ? b - half : 0;
    candidates.push({ x: (end.x0 + end.x1) / 2, y: end.y, side, length: Math.abs(end.y - from) - cap, span: width(tail[0]) });
  };
  vertical(rows.filter((row) => row.y < top).reverse(), top, 'top');
  vertical(rows.filter((row) => row.y > bottom), bottom, 'bottom');
  // On a side: a few rows reaching further than the oval would (or than the
  // box's sides, for the other shapes).
  for (const dir of [-1, 1] as const) {
    let best: { x: number; y: number; out: number } | null = null;
    let count = 0;
    for (const row of body) {
      const dyr = (row.y - cy) / b;
      if (Math.abs(dyr) > 0.8) continue;
      const expected = shape === 'oval' ? a * Math.sqrt(Math.max(0, 1 - dyr * dyr)) : a;
      const edge = dir < 0 ? row.x0 : row.x1;
      const out = (edge - cx) * dir - expected;
      if (out <= Math.max(4, a * 0.08)) continue;
      count++;
      if (!best || out > best.out) best = { x: edge, y: row.y, out };
    }
    // A tail is narrow where it leaves the bubble: a few rows, not a whole side.
    if (best && count <= body.length * 0.4) candidates.push({ x: best.x, y: best.y, side: dir < 0 ? 'left' : 'right', length: best.out, span: count });
  }
  return { shape, cx, cy, a, b, fit, candidates };
}

/**
 * Whether a part sticking out of a bubble of that shape is long enough to be
 * a tail (measured on the chapters of a webtoon: ovals, boxes and shouts).
 */
function isTail(s: BubbleShape, c: Candidate): boolean {
  const vertical = c.side === 'top' || c.side === 'bottom';
  // A smooth oval: anything sticking out of it is a tail, even a small one;
  // on a side, only below its middle (higher up, it is the bubble running
  // into something as light drawn behind it).
  if (s.shape === 'oval') return vertical ? c.length >= Math.max(8, s.b * 0.08) : c.y > s.cy && c.length >= Math.max(10, s.a * 0.15);
  // A box has straight sides: a tail leaves it from the top or the bottom.
  if (s.shape === 'box') return vertical && c.length >= Math.max(12, s.b * 0.15);
  // A ragged shape sticks out everywhere a little: from the top or the bottom, further than its corners do.
  return vertical && c.length >= Math.max(16, s.b * 0.3);
}

/** How much shorter than a tail the other parts sticking out must be, per shape. */
const NOISE: Record<Shape, number> = { oval: 0.5, box: 0.7, ragged: 0.6 };

/** The clear tails of a bubble found in an image `W` × `H`. */
export function bubbleTails(r: BubbleRegion, W: number, H: number): Tail[] {
  const s = bubbleShape(r, W, H);
  if (!s) return [];
  // Not a bubble, or bubbles run together: a shape far from any outline, or tall and thin (light rays, a sleeve).
  if ((s.shape === 'ragged' && s.fit < 0.15) || s.b > s.a * 2.2 || s.a < 20) return [];
  const found = s.candidates.filter((c) => isTail(s, c));
  if (found.length === 0) return [];
  // Out of both sides at once: the bubble runs over something as light (a white band across the panel).
  if (found.some((c) => c.side === 'left') && found.some((c) => c.side === 'right')) return [];
  // A tail stands out: what else sticks out of the bubble (a corner, a
  // rough rim) is much shorter than the shortest tail.
  const shortest = Math.min(...found.map((c) => c.length));
  if (s.candidates.some((c) => !found.includes(c) && c.length > shortest * NOISE[s.shape])) return [];
  return found.map((c) => {
    const dx = c.x - s.cx;
    const dy = c.y - s.cy;
    const len = Math.hypot(dx, dy) || 1;
    return { x: c.x, y: c.y, dx: dx / len, dy: dy / len };
  });
}

/**
 * The tails of the bubble around a text (`box`, where its letters are): the
 * bubble is found from the middle of the text, as far as its outline. None
 * when there is no bubble around it (text on the artwork, a dark bubble).
 */
export function tailsOf(px: Pixels, box: Box): Tail[] {
  const seed = { x: box.x + box.w * 0.3, y: box.y + box.h * 0.3, w: Math.max(1, box.w * 0.4), h: Math.max(1, box.h * 0.4) };
  const region = enclosingBubble(px, seed);
  return region ? bubbleTails(region, px.width, px.height) : [];
}
