/**
 * The tails of a speech bubble: a bubble points at the one who says it. The
 * inside of a bubble (BubbleRegion, its extent row by row) is an oval or a
 * box; a tail is a narrow part sticking out of it, above or below (rows much
 * narrower than the body, reaching past where the oval ends) or on a side
 * of an oval (a few rows reaching further than the oval would). Each tail
 * gives the point it ends at and its way, towards the one who speaks.
 * Only clear tails are told: a wrong one would mislead more than none.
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

/** The clear tails of a bubble found in an image `W` × `H`. */
export function bubbleTails(r: BubbleRegion, W: number, H: number): Tail[] {
  // Cut by a side of the image: its shape is not whole.
  if (r.y <= 1 || r.y + r.h >= H - 1 || r.x <= 1 || r.x + r.w >= W - 1) return [];
  const rows: { y: number; x0: number; x1: number }[] = [];
  for (let i = 0; i < r.spans.length / 2; i++) {
    const x0 = r.spans[i * 2];
    const x1 = r.spans[i * 2 + 1];
    if (x0 >= 0) rows.push({ y: r.y + i, x0, x1 });
  }
  if (rows.length < 12) return [];
  const width = (row: { x0: number; x1: number }) => row.x1 - row.x0 + 1;
  const maxW = Math.max(...rows.map(width));
  const body = rows.filter((row) => width(row) >= maxW * BODY);
  if (body.length < 8) return [];
  const top = body[0].y;
  const bottom = body[body.length - 1].y;
  const cy = (top + bottom) / 2;
  // A box (narration, square bubble): most of its rows as wide as it is.
  const box = body.filter((row) => width(row) >= maxW * 0.93).length >= body.length * 0.5;
  // The body's half height, as the oval it is (its narrow top and bottom rows not counted in).
  const b = box ? (bottom - top) / 2 : (bottom - top) / 2 / Math.sqrt(1 - BODY * BODY);
  const centre = body.filter((row) => Math.abs(row.y - cy) <= b * 0.3);
  const mid = centre.length > 0 ? centre : body;
  const cx = median(mid.map((row) => (row.x0 + row.x1) / 2));
  const a = median(mid.map((row) => width(row) / 2));
  const tails: Tail[] = [];
  const add = (x: number, y: number) => {
    const dx = x - cx;
    const dy = y - cy;
    const len = Math.hypot(dx, dy) || 1;
    tails.push({ x, y, dx: dx / len, dy: dy / len });
  };
  // Above and below: rows reaching well past where the oval would end, narrow at the end.
  const cap = box ? 0 : b * (1 - Math.sqrt(1 - BODY * BODY));
  const reach = cap * 1.6 + Math.max(8, b * 0.12);
  const vertical = (beyond: typeof rows, from: number) => {
    if (beyond.length === 0) return;
    // Its tip may touch something as light (a white hat): the tail ends at
    // the narrowest row before it widens again.
    let tip = 0;
    for (let i = 1; i < beyond.length; i++) {
      if (Math.abs(beyond[i].y - beyond[i - 1].y) > 1) break;
      if (width(beyond[i]) <= width(beyond[tip])) tip = i;
      else if (width(beyond[i]) > width(beyond[tip]) * 2 + 4) break;
    }
    const tail = beyond.slice(0, tip + 1);
    const end = tail[tip];
    if (Math.abs(end.y - from) <= reach) return;
    // The far half of it is narrow: a tail, not another shape merged with the bubble.
    const far = tail.slice(Math.floor(tail.length / 2));
    if (far.some((row) => width(row) > maxW * 0.3)) return;
    add((end.x0 + end.x1) / 2, end.y);
  };
  vertical(
    rows.filter((row) => row.y < top).reverse(),
    top,
  );
  vertical(
    rows.filter((row) => row.y > bottom),
    bottom,
  );
  // On a side of an oval: a few rows reaching further than the oval would.
  if (!box) {
    for (const dir of [-1, 1] as const) {
      let best: { x: number; y: number; out: number } | null = null;
      let count = 0;
      for (const row of body) {
        const dyr = (row.y - cy) / b;
        if (Math.abs(dyr) > 0.8) continue;
        const expected = a * Math.sqrt(Math.max(0, 1 - dyr * dyr));
        const edge = dir < 0 ? row.x0 : row.x1;
        const out = (edge - cx) * dir - expected;
        if (out <= Math.max(8, a * 0.25)) continue;
        count++;
        if (!best || out > best.out) best = { x: edge, y: row.y, out };
      }
      // A tail is narrow where it leaves the bubble: a few rows, not a whole side.
      if (best && count <= body.length * 0.4) add(best.x, best.y);
    }
  }
  return tails;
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

function median(values: number[]): number {
  const s = [...values].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)] ?? 0;
}
