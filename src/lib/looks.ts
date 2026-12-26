/**
 * What is seen around each text of a page, measured on the image by the app
 * itself: the shape it is in (a round bubble, a spiky one, a cloud, a box,
 * nothing), where its tails lead, how big its letters are. An AI that reads
 * no image is told it beside the words: a box is the narrator's, a spiky
 * bubble is shouted, two bubbles whose tails lead to the same place are said
 * by one mouth. Without it, the words alone had to tell everything.
 */
import { bitmapPixels, decodeImage } from './image';
import { enclosingBubble, luminance, type BubbleRegion, type Pixels } from './imageproc';
import { bubbleShape, bubbleTails, type Tail } from './tails';
import type { Box } from './text';
import type { Bubble, Page } from './types';

/**
 * "round", "spiky" (a shout) and "cloud" (a thought) bubbles, "box" (straight
 * sides, sharp corners), "bubble" (another shape, or not whole), "blank" (no
 * bubble, on the empty page between drawings), "art" (no bubble, on a drawing).
 */
export type Form = 'round' | 'spiky' | 'cloud' | 'box' | 'bubble' | 'blank' | 'art';

export interface Look {
  form: Form;
  /** Light letters on black. */
  dark?: boolean;
  /** Its tails: where they end, and which way they point. */
  tails: Tail[];
  /** The bubble around it. */
  bubble?: Box;
}

/** Width the page is measured at: enough for a tail, quick on a phone. */
const WIDE = 640;
/** Height of page measured at once, and what is needed above and below a text (in widths). */
const STRIP = 2.4;
const MARGIN = 0.35;

/** How far a colour may be from the paper's to be paper too (the grain of a JPEG, a faint shading). */
const TOLERANCE = 42;
/** Rays sent around a text to follow the outline of its bubble. */
const RAYS = 240;

/** A part of a page being measured. */
export class Strip {
  /** Which text's paper each pixel was last found to be. */
  readonly mark: Uint16Array;
  turn = 0;
  constructor(readonly px: Pixels) {
    this.mark = new Uint16Array(px.width * px.height);
  }
}

const grown = (b: Box, by: number): Box => ({ x: b.x - by, y: b.y - by, w: b.w + by * 2, h: b.h + by * 2 });
const isIn = (b: Box, x: number, y: number) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;

/** The plain colour a text is lettered on, from what is just around it; null on a drawing. */
function paperOf(px: Pixels, box: Box): [number, number, number] | null {
  const { data, width: W, height: H } = px;
  const at: number[] = [];
  const near = grown(box, 3);
  const far = grown(box, 7);
  for (let y = Math.max(0, Math.round(far.y)); y < Math.min(H, far.y + far.h); y++)
    for (let x = Math.max(0, Math.round(far.x)); x < Math.min(W, far.x + far.w); x++) if (!isIn(near, x, y)) at.push((y * W + x) * 4);
  if (at.length < 20) return null;
  const bins = new Map<number, number>();
  for (const i of at) {
    const bin = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    bins.set(bin, (bins.get(bin) ?? 0) + 1);
  }
  const top = [...bins].reduce((m, v) => (v[1] > m[1] ? v : m))[0];
  const guess = [(top >> 8) * 16 + 8, ((top >> 4) & 15) * 16 + 8, (top & 15) * 16 + 8];
  const sum = [0, 0, 0];
  let n = 0;
  for (const i of at) {
    if (Math.abs(data[i] - guess[0]) > 22 || Math.abs(data[i + 1] - guess[1]) > 22 || Math.abs(data[i + 2] - guess[2]) > 22) continue;
    n++;
    for (let c = 0; c < 3; c++) sum[c] += data[i + c];
  }
  return n >= at.length * 0.55 ? [sum[0] / n, sum[1] / n, sum[2] / n] : null;
}

interface Patch {
  region: BubbleRegion;
  /** Is this pixel of the paper of the text? */
  has: (x: number, y: number) => boolean;
  /** It goes on past what is measured, above or below. */
  open: boolean;
}

/** The paper around a text, as far as it goes. */
function patchOf(strip: Strip, box: Box, paper: [number, number, number]): Patch | null {
  const { data, width: W, height: H } = strip.px;
  const { mark } = strip;
  const id = ++strip.turn;
  const [r, g, b] = paper;
  const plain = (q: number) => {
    const i = q * 4;
    return Math.abs(data[i] - r) <= TOLERANCE && Math.abs(data[i + 1] - g) <= TOLERANCE && Math.abs(data[i + 2] - b) <= TOLERANCE;
  };
  const stack: number[] = [];
  const near = grown(box, 3);
  const far = grown(box, 7);
  for (let y = Math.max(0, Math.round(far.y)); y < Math.min(H, far.y + far.h); y++)
    for (let x = Math.max(0, Math.round(far.x)); x < Math.min(W, far.x + far.w); x++) {
      const q = y * W + x;
      if (isIn(near, x, y) || mark[q] === id || !plain(q)) continue;
      mark[q] = id;
      stack.push(q);
    }
  let [x0, y0, x1, y1, area] = [W, H, -1, -1, 0];
  while (stack.length > 0) {
    const q = stack.pop()!;
    const x = q % W;
    const y = (q - x) / W;
    area++;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    if (x > 0 && mark[q - 1] !== id && plain(q - 1)) { mark[q - 1] = id; stack.push(q - 1); }
    if (x < W - 1 && mark[q + 1] !== id && plain(q + 1)) { mark[q + 1] = id; stack.push(q + 1); }
    if (y > 0 && mark[q - W] !== id && plain(q - W)) { mark[q - W] = id; stack.push(q - W); }
    if (y < H - 1 && mark[q + W] !== id && plain(q + W)) { mark[q + W] = id; stack.push(q + W); }
  }
  if (area === 0) return null;
  const h = y1 - y0 + 1;
  const spans = new Int32Array(h * 2).fill(-1);
  for (let y = 0; y < h; y++) {
    const row = (y0 + y) * W;
    let a = x0;
    while (a <= x1 && mark[row + a] !== id) a++;
    if (a > x1) continue;
    let z = x1;
    while (mark[row + z] !== id) z--;
    spans[y * 2] = a;
    spans[y * 2 + 1] = z;
  }
  const region = { x: x0, y: y0, w: x1 - x0 + 1, h, spans, area, inkBox: box, ink: 1 };
  return { region, has: (x, y) => x >= 0 && y >= 0 && x < W && y < H && mark[y * W + x] === id, open: y0 <= 1 || y1 >= H - 2 };
}

/** Something else than letters is drawn on the paper: the folds of a shirt, not a bubble. */
function drawnOn({ region: r, has }: Patch, texts: Box[]): boolean {
  // Where the paper starts and ends in each column: what lies between two spikes of a shout is outside of it.
  const tops = new Int32Array(r.w).fill(-1);
  const ends = new Int32Array(r.w);
  for (let y = 0; y < r.h; y++)
    for (let x = Math.max(0, r.spans[y * 2] - r.x); x <= r.spans[y * 2 + 1] - r.x; x++) {
      if (!has(r.x + x, r.y + y)) continue;
      if (tops[x] < 0) tops[x] = y;
      ends[x] = y;
    }
  let ink = 0;
  let inside = 0;
  for (let y = 0; y < r.h; y += 2) {
    const [a, z] = [r.spans[y * 2], r.spans[y * 2 + 1]];
    if (a < 0) continue;
    for (let x = a + 4; x <= z - 4; x += 2) {
      if (y < tops[x - r.x] + 4 || y > ends[x - r.x] - 4) continue;
      inside++;
      if (!has(x, r.y + y) && !texts.some((t) => isIn(t, x, r.y + y))) ink++;
    }
  }
  return inside > 0 && ink / inside > 0.05;
}

/**
 * How the outline of a bubble comes and goes around its text: how many times
 * it goes out, how far (as a share of the bubble's own size), and where it
 * is on average between two turns (0: it stays in and shoots out, as a shout
 * does; 1: it stays out and dips in, as a cloud). `again`: the share of it
 * with the same paper just past it, which is no outline but a line drawn on
 * the paper (the stripes of a shirt).
 */
function outline(patch: Patch, box: Box, texts: Box[]): { peaks: number; depth: number; out: number; again: number } {
  const { region: r, has } = patch;
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const [a, b] = [r.w / 2, r.h / 2];
  const far = new Float32Array(RAYS);
  let again = 0;
  for (let i = 0; i < RAYS; i++) {
    const t = (i / RAYS) * Math.PI * 2;
    const [dx, dy] = [Math.cos(t), Math.sin(t)];
    let d = Math.min((box.w / 2 + 2) / Math.max(1e-6, Math.abs(dx)), (box.h / 2 + 2) / Math.max(1e-6, Math.abs(dy)));
    for (let miss = 0; miss < 2 && d < 2000; d++) {
      const [x, y] = [Math.round(cx + dx * d), Math.round(cy + dy * d)];
      miss = has(x, y) || texts.some((o) => isIn(o, x, y)) ? 0 : miss + 1;
    }
    for (let past = 0, more = 0; past < 12 && more < 4; past++) {
      more = has(Math.round(cx + dx * (d + past)), Math.round(cy + dy * (d + past))) ? more + 1 : 0;
      if (more === 4) again++;
    }
    // Against an oval of its size: long bubbles go far on both sides, round ones as much all around.
    far[i] = (d - 2) * Math.hypot(dx / a, dy / b);
  }
  // Around once, from where it is the nearest: from one turn to the next.
  let start = 0;
  for (let i = 1; i < RAYS; i++) if (far[i] < far[start]) start = i;
  const at = (i: number) => far[(start + i) % RAYS];
  const step = 0.045;
  const ends = [0];
  let best = 0;
  let way = 1;
  for (let i = 1; i <= RAYS; i++) {
    if ((at(i) - at(best)) * way > 0) best = i;
    else if ((at(best) - at(i)) * way >= step) {
      ends.push(best);
      way = -way;
      best = i;
    }
  }
  ends.push(RAYS);
  let [depth, sum, n] = [0, 0, 0];
  for (let k = 1; k < ends.length; k++) {
    const [i, j] = [ends[k - 1], ends[k]];
    const low = Math.min(at(i), at(j));
    const span = Math.abs(at(i) - at(j));
    depth += span;
    if (span < step) continue;
    for (let m = i; m < j; m++) {
      sum += Math.min(1, Math.max(0, (at(m) - low) / span));
      n++;
    }
  }
  return { peaks: Math.floor((ends.length - 1) / 2), depth: depth / Math.max(1, ends.length - 1), out: n > 0 ? sum / n : 0.5, again: again / RAYS };
}

/** Straight up to its corners (a caption, a game's window), not rounded as many bubbles are. */
function sharp(r: BubbleRegion): boolean {
  const widths: number[] = [];
  for (let i = 0; i < r.h; i++) widths.push(r.spans[i * 2] < 0 ? 0 : r.spans[i * 2 + 1] - r.spans[i * 2] + 1);
  const full = Math.max(...widths) * 0.97;
  const most = Math.max(3, Math.min(r.w, r.h) * 0.05);
  const first = widths.findIndex((w) => w >= full);
  const last = [...widths].reverse().findIndex((w) => w >= full);
  return first <= most && last <= most;
}

/** The shape of a bubble that is neither a shout's nor a cloud. */
function smoothForm(r: BubbleRegion, W: number, H: number, tails: number): Form {
  const s = bubbleShape(r, W, H);
  if (!s) return 'bubble';
  if (s.shape === 'box') return tails === 0 && sharp(r) ? 'box' : 'bubble';
  return s.shape === 'oval' ? 'round' : 'bubble';
}

/** The page is empty across its whole width at the height of the text: not a drawing, the space between two. */
function onBlank(px: Pixels, box: Box): boolean {
  const { data, width: W, height: H } = px;
  const pad = Math.max(4, box.h * 0.25);
  const y0 = Math.max(0, Math.round(box.y - pad));
  const y1 = Math.min(H, Math.round(box.y + box.h + pad));
  const [x0, x1] = [box.x - pad, box.x + box.w + pad];
  let [n, sum, edges] = [0, 0, 0];
  for (let y = y0; y < y1; y += 2)
    for (let x = 2; x < W - 3; x += 2) {
      if (x >= x0 && x <= x1) continue;
      const l = luminance(data, (y * W + x) * 4);
      n++;
      sum += l;
      if (Math.abs(l - luminance(data, (y * W + x + 1) * 4)) > 20) edges++;
    }
  if (n < 40 || edges / n > 0.006) return false;
  let far = 0;
  for (let y = y0; y < y1; y += 2) for (let x = 2; x < W - 3; x += 2) if ((x < x0 || x > x1) && Math.abs(luminance(data, (y * W + x) * 4) - sum / n) > 24) far++;
  return far / n < 0.03;
}

/**
 * What is around a text (`box`, where its letters are) in a part of a page.
 * `texts`: the other ones there; `known`: the bubble found around it when it
 * was translated.
 */
export function lookAt(strip: Strip, box: Box, texts: Box[] = [], known?: BubbleRegion): Look {
  const { width: W, height: H } = strip.px;
  const black = (c: readonly number[] | null) => (c && 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2] < 75 ? { dark: true } : {});
  const paper = paperOf(strip.px, box);
  const all = [box, ...texts].map((t) => grown(t, 5));
  const boxOf = (r: BubbleRegion): Box => ({ x: r.x, y: r.y, w: r.w, h: r.h });
  // It holds the whole text: a plain patch behind a few of its letters does not.
  const holds = (r: BubbleRegion) => r.x <= box.x + box.w * 0.1 && r.x + r.w >= box.x + box.w * 0.9 && r.y <= box.y + box.h * 0.15 && r.y + r.h >= box.y + box.h * 0.85;
  const patch = paper && patchOf(strip, box, paper);
  if (patch && holds(patch.region) && patch.region.w < W * 0.96 && patch.region.h < W * 1.3) {
    const r = patch.region;
    let filled = 0;
    for (let i = 0; i < r.h; i++) if (r.spans[i * 2] >= 0) filled += r.spans[i * 2 + 1] - r.spans[i * 2] + 1;
    if (filled >= r.w * r.h * 0.42 && !drawnOn(patch, all)) {
      const tails = bubbleTails(r, W, H);
      const o = outline(patch, box, all);
      if (o.again > 0.2) return { form: 'art', ...black(paper), tails: [] };
      const form = o.peaks < 7 || patch.open ? smoothForm(r, W, H, tails.length) : o.out > 0.6 ? 'cloud' : o.depth > 0.1 ? 'spiky' : smoothForm(r, W, H, tails.length);
      return { form, ...black(paper), tails: form === 'spiky' || form === 'cloud' ? [] : tails, bubble: boxOf(r) };
    }
  }
  // Its outline is open somewhere, and the paper ran out through it: it is closed there, as when it was translated.
  if (known) {
    const seed = { x: box.x + box.w * 0.3, y: box.y + box.h * 0.3, w: Math.max(1, box.w * 0.4), h: Math.max(1, box.h * 0.4) };
    const closed = enclosingBubble(strip.px, seed);
    if (closed && holds(closed)) return { form: smoothForm(closed, W, H, 0), tails: bubbleTails(closed, W, H), bubble: boxOf(closed) };
    return { form: smoothForm(known, W, H, 0), ...black(paper), tails: [], bubble: boxOf(known) };
  }
  return { form: onBlank(strip.px, box) ? 'blank' : 'art', ...black(paper), tails: [] };
}

/** The inside of a bubble as it was found when the page was translated, at the scale and place of a part of the page. */
function knownRegion(b: Bubble, k: number, top: number): BubbleRegion | undefined {
  const s = b.shape;
  if (!s || s.x.length < 4) return undefined;
  const rows = s.x.length / 2;
  const h = Math.max(1, Math.round(rows * s.step * k));
  const spans = new Int32Array(h * 2);
  let [x0, x1, area] = [Infinity, -Infinity, 0];
  for (let i = 0; i < h; i++) {
    const r = Math.min(rows - 1, Math.floor(i / (s.step * k)));
    spans[i * 2] = Math.round(s.x[r * 2] * k);
    spans[i * 2 + 1] = Math.round(s.x[r * 2 + 1] * k);
    x0 = Math.min(x0, spans[i * 2]);
    x1 = Math.max(x1, spans[i * 2 + 1]);
    area += spans[i * 2 + 1] - spans[i * 2];
  }
  const y = Math.round((s.y - top) * k);
  return { x: x0, y, w: x1 - x0 + 1, h, spans, area, inkBox: { x: x0, y, w: x1 - x0 + 1, h }, ink: 1 };
}

/** What is around each text of a page (its own pixels), by bubble id. */
export async function looksOf(page: Page, items: Bubble[]): Promise<Map<string, Look>> {
  const out = new Map<string, Look>();
  if (items.length === 0) return out;
  const bitmap = await decodeImage(page.blob);
  try {
    const { width: W, height: H } = bitmap;
    const k = Math.min(1, WIDE / W);
    const stripH = Math.min(H, Math.round(W * STRIP));
    const margin = W * MARGIN;
    let left = [...items].sort((a, b) => a.y - b.y);
    while (left.length > 0) {
      const first = left[0];
      const top = Math.max(0, Math.min(H - stripH, Math.round(first.y - margin)));
      const inside = left.filter((b) => b === first || ((top === 0 || b.y - margin >= top) && (top + stripH >= H || b.y + b.h + margin <= top + stripH)));
      left = left.filter((b) => !inside.includes(b));
      const strip = new Strip(bitmapPixels(bitmap, k, { x: 0, y: top, w: W, h: stripH }));
      const boxes = new Map(page.bubbles.map((b) => [b.id, { x: b.x * k, y: (b.y - top) * k, w: b.w * k, h: b.h * k }]));
      for (const b of inside) {
        const box = { x: b.x * k, y: (b.y - top) * k, w: b.w * k, h: b.h * k };
        const others = [...boxes].filter(([id]) => id !== b.id).map(([, o]) => o);
        const look = lookAt(strip, box, others, knownRegion(b, k, top));
        out.set(b.id, {
          ...look,
          tails: look.tails.map((t) => ({ ...t, x: t.x / k, y: t.y / k + top })),
          ...(look.bubble ? { bubble: { x: look.bubble.x / k, y: look.bubble.y / k + top, w: look.bubble.w / k, h: look.bubble.h / k } } : {}),
        });
      }
      // The voice goes on and the page glides meanwhile.
      await new Promise((r) => setTimeout(r));
    }
  } finally {
    bitmap.close();
  }
  return out;
}

// --- one text beside the others ------------------------------------------------------

/** A text in the drawing its pages make, one under the other: in thousandths of its width. */
export interface Placed {
  box: Box;
  look?: Look;
  /** The page it is on (their order). */
  page: number;
  /** Height of its letters. */
  letters?: number;
}

/** The texts of pages that follow each other, in one drawing. */
export function placed(pages: Pick<Page, 'width' | 'height'>[], texts: { page: number; b: Bubble; look?: Look }[]): Placed[] {
  const tops: number[] = [];
  let y = 0;
  for (const p of pages) {
    tops.push(y);
    y += (p.height / Math.max(1, p.width)) * 1000 || 0;
  }
  return texts.map(({ page, b, look }) => {
    const k = 1000 / Math.max(1, pages[page].width || 1);
    const put = (box: Box): Box => ({ x: box.x * k, y: tops[page] + box.y * k, w: box.w * k, h: box.h * k });
    return {
      page,
      box: put(b),
      ...(b.fontSize ? { letters: b.fontSize * k } : {}),
      ...(look
        ? { look: { ...look, tails: look.tails.map((t) => ({ ...t, x: t.x * k, y: tops[page] + t.y * k })), ...(look.bubble ? { bubble: put(look.bubble) } : {}) } }
        : {}),
    };
  });
}

/** How far past the end of its tail a mouth is looked for. */
const REACH = 450;

/** How far one goes from (x, y) along (dx, dy) before entering a box. */
function until(t: Tail, box: Box | undefined, most: number): number {
  if (!box) return most;
  let near = 0;
  let far = most;
  for (const [at, way, from, size] of [[t.x, t.dx, box.x, box.w], [t.y, t.dy, box.y, box.h]]) {
    if (Math.abs(way) < 1e-6) {
      if (at < from || at > from + size) return most;
      continue;
    }
    const a = (from - at) / way;
    const b = (from + size - at) / way;
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
  }
  return near < far ? near : most;
}

/** How near two tails come to each other, followed to where a mouth can be; `far`: how far past their ends that is, together. */
function between(a: Tail, reachA: number, b: Tail, reachB: number): { near: number; far: number } {
  let best = { near: Infinity, far: 0 };
  for (let i = 0; i <= 30; i++) {
    const s = (reachA * i) / 30;
    const [x, y] = [a.x + a.dx * s, a.y + a.dy * s];
    // The point of the other one nearest to this one.
    const t = Math.max(0, Math.min(reachB, (x - b.x) * b.dx + (y - b.y) * b.dy));
    const near = Math.hypot(x - b.x - b.dx * t, y - b.y - b.dy * t);
    if (near < best.near) best = { near, far: s + t };
  }
  return best;
}

/** What two texts are to each other: in one bubble, said by one mouth, by two; undefined when nothing tells. */
export function relation(a: Placed, b: Placed): 'joined' | 'same' | 'other' | undefined {
  const [p, q] = [a.look?.bubble, b.look?.bubble];
  if (p && q) {
    const off = Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y), Math.abs(p.x + p.w - q.x - q.w), Math.abs(p.y + p.h - q.y - q.h));
    if (off < 14) return 'joined';
  }
  // (Several tails: said by several.)
  if (a.look?.tails.length !== 1 || b.look?.tails.length !== 1) return undefined;
  const [s, t] = [a.look.tails[0], b.look.tails[0]];
  const tips = Math.hypot(s.x - t.x, s.y - t.y);
  const { near, far } = between(s, until(s, q, REACH), t, until(t, p, REACH));
  // The further their mouth is, the less sure the way they point: two faces side by side are not one.
  if (tips < 650 && near <= Math.max(16, 62 - far * 0.07)) return 'same';
  if (tips > 350 && near > 200 && Math.abs(a.box.y + a.box.h / 2 - b.box.y - b.box.h / 2) < 800) return 'other';
  return undefined;
}

const NAMES: Record<Form, string> = {
  round: 'round bubble',
  spiky: 'spiky bubble',
  cloud: 'cloud bubble',
  box: 'box',
  bubble: 'bubble',
  blank: 'no bubble, on the empty page',
  art: 'no bubble, on the drawing',
};

/** How many texts back one is compared with. */
const BACK = 4;

export interface Seen {
  /** What is written before each text for the AI ("[round bubble; same mouth as 2]"). */
  notes: string[];
  /** Before it, the drawing goes on in silence ("far"), or a page is turned ("page"). */
  apart: ('' | 'far' | 'page')[];
  /** Texts said by one mouth (their places in the list), and whether they are in one bubble. */
  same: { a: number; b: number; joined: boolean }[];
}

/** What is told to the AI of each text, beside its words. `flowing`: a webtoon, one long drawing. */
export function describe(list: Placed[], flowing: boolean): Seen {
  const sizes = list.map((p) => p.letters ?? 0).filter((v) => v > 0).sort((a, b) => a - b);
  const usual = sizes.length >= 3 ? sizes[Math.floor(sizes.length / 2)] : 0;
  const notes: string[] = [];
  const apart: Seen['apart'] = [];
  const same: Seen['same'] = [];
  list.forEach((p, i) => {
    const said: string[] = [];
    if (p.look) {
      said.push((p.look.dark ? 'black ' : '') + NAMES[p.look.form]);
      if (p.look.tails.length > 1) said.push(`${p.look.tails.length} tails`);
    }
    if (usual > 0 && p.letters) {
      if (p.letters >= usual * 1.5) said.push('big letters');
      else if (p.letters <= usual * 0.68) said.push('small letters');
    }
    let one = false;
    let two = false;
    for (let j = i - 1; j >= Math.max(0, i - BACK) && !(one && two); j--) {
      if (!flowing && list[j].page !== p.page) break;
      const as = relation(p, list[j]);
      if (!one && (as === 'joined' || as === 'same')) {
        one = true;
        said.push(as === 'joined' ? `joined to ${j + 1}` : `same mouth as ${j + 1}`);
        same.push({ a: j, b: i, joined: as === 'joined' });
      } else if (!two && as === 'other') {
        two = true;
        said.push(`not the mouth of ${j + 1}`);
      }
    }
    const last = list[i - 1];
    const gap = last ? p.box.y - last.box.y - last.box.h : 0;
    apart.push(last && !flowing && p.page !== last.page ? 'page' : last && flowing && gap > 900 ? 'far' : '');
    notes.push(said.length > 0 ? `[${said.join('; ')}] ` : '');
  });
  return { notes, apart, same };
}
