/**
 * Small image-processing toolkit working on raw RGBA pixels:
 *  - speech-bubble detection (bright connected regions that contain dark text)
 *  - background colour estimation for erasing text
 *  - largest text area that fits inside a bubble
 * Everything is plain TypeScript so it runs in the main thread or a worker.
 */
import type { LetterMap } from './nets';
import type { Box } from './text';

export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  /** Where its letters are, once they were looked for (see nets.ts). */
  marks?: LetterMap | null;
}

export interface BubbleRegion extends Box {
  /** Per-row horizontal extent of the bubble interior, relative to `y`. */
  spans: Int32Array; // [minX0, maxX0, minX1, maxX1, ...] (absolute x), -1 when empty
  area: number;
  /** Dark pixels enclosed by the bubble (≈ text). */
  inkBox: Box;
  ink: number;
  /** The lettering is coloured (pink whispers, red shouts), not dark. */
  tinted?: boolean;
  /** Light letters in a dark bubble or box: found on the negative of the page. */
  dark?: boolean;
}

/**
 * The page in negative: a black bubble with white letters reads there as a
 * white one with black letters, for everything written for those.
 */
export function negative(px: Pixels): Pixels {
  const data = new Uint8ClampedArray(px.data.length);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 255 - px.data[i];
    data[i + 1] = 255 - px.data[i + 1];
    data[i + 2] = 255 - px.data[i + 2];
    data[i + 3] = px.data[i + 3];
  }
  return { data, width: px.width, height: px.height };
}

/** The opposite of a colour (a colour measured on the negative of the page). */
export function opposite(hex: string): string {
  return toHex(parseHex(hex).map((v) => 255 - v));
}

/** Coloured lettering on paper: clearly not white, clearly a colour. */
function isTint(data: Uint8ClampedArray, i: number): boolean {
  const r = data[i];
  const g = data[i + 1];
  const b = data[i + 2];
  return Math.max(r, g, b) - Math.min(r, g, b) >= 60 && (r * 299 + g * 587 + b * 114) / 1000 < 215;
}

export function luminance(data: Uint8ClampedArray, i: number): number {
  return (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
}

/**
 * A bright area is a bubble when its inside is plain paper: no colour
 * (lit skin is pink, a lamp is yellow) and flat (a white shirt, a fist or
 * a highlight has shading). Measured on the middle of the area, where the
 * lettering and a grainy rim weigh least; dark pixels (the letters) and the
 * grey of anti-aliasing around them are left out.
 */
export function looksLikeBubble(
  data: Uint8ClampedArray,
  labels: Int32Array,
  id: number,
  W: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  maxSpread = 9,
  maxChroma = 22,
): boolean {
  const mx = Math.round((x1 - x0) * 0.2);
  const my = Math.round((y1 - y0) * 0.2);
  const step = Math.max(1, Math.round(Math.sqrt(((x1 - x0) * (y1 - y0)) / 4000)));
  let n = 0;
  let sum = 0;
  let sumSq = 0;
  let chroma = 0;
  for (let y = y0 + my; y <= y1 - my; y += step) {
    for (let x = x0 + mx; x <= x1 - mx; x += step) {
      const p = y * W + x;
      if (labels[p] !== id) continue;
      const i = p * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const l = (r * 299 + g * 587 + b * 114) / 1000;
      n++;
      sum += l;
      sumSq += l * l;
      chroma += Math.max(r, g, b) - Math.min(r, g, b);
    }
  }
  if (n < 12) return true; // too small to judge: the other checks decide
  const mean = sum / n;
  const spread = Math.sqrt(Math.max(0, sumSq / n - mean * mean));
  return chroma / n < maxChroma && spread < maxSpread;
}

/**
 * Lettering switches between ink and paper many times along a line (every
 * stroke of every letter); the folds of a white shirt or the outline of an
 * arm cross a row once or twice. Counted on the rows that hold ink, per 100
 * pixels of width.
 */
export function looksLikeLettering(lum: Uint8Array, W: number, box: Box, isInk?: (p: number) => boolean): boolean {
  let rows = 0;
  let switches = 0;
  for (let y = box.y; y < box.y + box.h; y++) {
    let prev = false;
    let n = 0;
    for (let x = box.x; x < box.x + box.w; x++) {
      const dark = isInk ? isInk(y * W + x) : lum[y * W + x] < 128;
      if (dark !== prev) n++;
      prev = dark;
    }
    if (n > 0) {
      rows++;
      switches += n;
    }
  }
  if (rows === 0) return false;
  // Narrow ink ("I…", "!") is judged on its own width, but never below 4 switches a row.
  return switches / rows >= Math.min(4, Math.max(2, (box.w / 100) * 5));
}

/**
 * Finds speech bubbles: connected regions of bright pixels, large enough,
 * not spanning the whole page, and containing enclosed dark "ink".
 */
export function detectBubbles(px: Pixels, opts: { bright?: number; minSide?: number; shaded?: boolean } = {}): BubbleRegion[] {
  const { data, width: W, height: H } = px;
  const bright = opts.bright ?? 200;
  const minSide = opts.minSide ?? Math.max(24, Math.round(W * 0.04));
  const lum = new Uint8Array(W * H);
  for (let p = 0, i = 0; p < lum.length; p++, i += 4) lum[p] = luminance(data, i);

  const labels = new Int32Array(W * H);
  const stack = new Int32Array(W * H);
  const comps: { id: number; x0: number; y0: number; x1: number; y1: number; area: number }[] = [];
  let next = 1;
  for (let start = 0; start < lum.length; start++) {
    if (labels[start] !== 0 || lum[start] < bright) continue;
    const id = next++;
    let sp = 0;
    stack[sp++] = start;
    labels[start] = id;
    let x0 = W, y0 = H, x1 = 0, y1 = 0, area = 0;
    while (sp > 0) {
      const p = stack[--sp];
      const x = p % W;
      const y = (p - x) / W;
      area++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (x > 0 && labels[p - 1] === 0 && lum[p - 1] >= bright) { labels[p - 1] = id; stack[sp++] = p - 1; }
      if (x < W - 1 && labels[p + 1] === 0 && lum[p + 1] >= bright) { labels[p + 1] = id; stack[sp++] = p + 1; }
      if (y > 0 && labels[p - W] === 0 && lum[p - W] >= bright) { labels[p - W] = id; stack[sp++] = p - W; }
      if (y < H - 1 && labels[p + W] === 0 && lum[p + W] >= bright) { labels[p + W] = id; stack[sp++] = p + W; }
    }
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    if (w < minSide || h < minSide) continue;
    if (w > W * 0.92) continue; // page background / gutter, not a bubble
    // Bubbles are ellipses or rounded boxes (≥ 0.78 of their box); clothes and
    // highlights are ragged. A little margin for grainy rims and letters.
    if (area < w * h * 0.6) continue;
    // Shaded ones: pure grey (no colour at all), gradients and highlights allowed.
    if (!looksLikeBubble(data, labels, id, W, x0, y0, x1, y1, opts.shaded ? 36 : 9, opts.shaded ? 6 : 22)) continue;
    // Shaded (grey, glossy) bubbles are only taken on a dark page, where
    // nothing else light and round holds lettering.
    // They are wide ovals inside the page (a lit desk or wall is tall, or cut by the edge).
    if (opts.shaded && (w < h * 0.9 || area < w * h * 0.7 || x0 <= 2 || x1 >= W - 3 || ringLuminance(data, W, H, x0, y0, x1, y1) > 150)) continue;
    comps.push({ id, x0, y0, x1, y1, area });
  }

  const regions: BubbleRegion[] = [];
  for (const c of comps) {
    const h = c.y1 - c.y0 + 1;
    const spans = new Int32Array(h * 2).fill(-1);
    let ink = 0;
    let ix0 = W, iy0 = H, ix1 = -1, iy1 = -1;
    // Coloured lettering (pink, red…), counted apart: used when there is no dark ink.
    let tint = 0;
    let tx0 = W, ty0 = H, tx1 = -1, ty1 = -1;
    for (let r = 0; r < h; r++) {
      const y = c.y0 + r;
      let minX = -1, maxX = -1;
      for (let x = c.x0; x <= c.x1; x++) {
        if (labels[y * W + x] === c.id) {
          if (minX < 0) minX = x;
          maxX = x;
        }
      }
      spans[r * 2] = minX;
      spans[r * 2 + 1] = maxX;
      if (minX < 0) continue;
      // Skip the inner rim: textured or blurred bubble borders are not text.
      const rim = Math.max(3, Math.round((maxX - minX) * 0.04));
      for (let x = minX + rim; x <= maxX - rim; x++) {
        const p = y * W + x;
        if (labels[p] === c.id) continue;
        if (lum[p] < 128) {
          ink++;
          if (x < ix0) ix0 = x;
          if (x > ix1) ix1 = x;
          if (y < iy0) iy0 = y;
          if (y > iy1) iy1 = y;
        } else if (isTint(data, p * 4)) {
          tint++;
          if (x < tx0) tx0 = x;
          if (x > tx1) tx1 = x;
          if (y < ty0) ty0 = y;
          if (y > ty1) ty1 = y;
        }
      }
    }
    // Coloured marks and (almost) no dark ink: a bubble lettered in colour.
    const tinted = tint >= 24 && tint > ink * 3;
    if (tinted) {
      ink = tint;
      ix0 = tx0;
      iy0 = ty0;
      ix1 = tx1;
      iy1 = ty1;
    }
    // A few dozen ink pixels already make a short word ("I...") at small sizes.
    if (ink < 6 || ink > c.area * 0.6) continue;
    const inkBox = { x: ix0, y: iy0, w: ix1 - ix0 + 1, h: iy1 - iy0 + 1 };
    // Text should sit well inside the bubble, not be a line hugging its border.
    if (inkBox.w < 6 || inkBox.h < 6) continue;
    // Its ink must look like letters, not like the folds of a white shirt.
    if (!looksLikeLettering(lum, W, inkBox, tinted ? (p) => lum[p] >= 128 && isTint(data, p * 4) : undefined)) continue;
    regions.push({ x: c.x0, y: c.y0, w: c.x1 - c.x0 + 1, h, spans, area: c.area, inkBox, ink, ...(tinted ? { tinted } : {}) });
  }
  return regions;
}

/**
 * Bubbles of every kind. Thought bubbles with a soft, grainy rim on a light
 * background (pink, grey) blend into it at the usual threshold and come out
 * as one huge rejected area: a stricter pass finds their pure-white inside.
 */
export function detectAllBubbles(px: Pixels): BubbleRegion[] {
  const regions = detectBubbles(px);
  const overlap = (a: Box, b: Box) => {
    const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return w > 0 && h > 0 ? (w * h) / Math.min(a.w * a.h, b.w * b.h) : 0;
  };
  for (const strict of detectBubbles(px, { bright: 240 })) {
    if (!regions.some((r) => overlap(r, strict) > 0.5)) regions.push(strict);
  }
  // Whispered lines: grey bubbles with a gradient and a glossy highlight,
  // on a dark page. Missed above (not plain white), their text was taken
  // for part of the artwork: blurred away, or left in English.
  for (const shaded of detectBubbles(px, { bright: 170, shaded: true })) {
    if (!regions.some((r) => overlap(r, shaded) > 0.3)) regions.push(shaded);
  }
  return regions;
}

/** Mean luminance just outside a box (a few pixels around it). */
function ringLuminance(data: Uint8ClampedArray, W: number, H: number, x0: number, y0: number, x1: number, y1: number): number {
  const d = 4;
  let sum = 0;
  let n = 0;
  const add = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    sum += luminance(data, (y * W + x) * 4);
    n++;
  };
  for (let x = x0 - d; x <= x1 + d; x += 2) {
    add(x, y0 - d);
    add(x, y1 + d);
  }
  for (let y = y0 - d; y <= y1 + d; y += 2) {
    add(x0 - d, y);
    add(x1 + d, y);
  }
  return n ? sum / n : 255;
}

/**
 * The bubble around some lettering, found from the lettering itself: the
 * light paper it sits on, flooded from `seed` (a box on the letters) until
 * its outline. Finds the bubbles `detectBubbles` leaves out for their shape:
 * spiky shouts, torn or jagged rims, bubbles as wide as the page, or holding
 * only "…?". Null when the paper is not enclosed (the page background),
 * is not plain (a white shirt, a lit wall) or holds no ink.
 */
/**
 * A filled shape with its narrow necks cut: the pixels farther than `k`
 * from its edge, the part of them touching the seed box, grown back by `k`
 * within the shape. Null when nothing of the seed box survives.
 */
export function cutNecks(mask: Uint8Array, W: number, H: number, k: number, sx0: number, sy0: number, sx1: number, sy1: number): Uint8Array | null {
  // Distance to the outside (chamfer 1/1, two passes): enough for small k.
  const big = 1 << 15;
  const d = new Uint16Array(W * H);
  for (let i = 0; i < d.length; i++) d[i] = mask[i] ? big : 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!d[i]) continue;
      const up = y > 0 ? d[i - W] : 0;
      const left = x > 0 ? d[i - 1] : 0;
      d[i] = Math.min(d[i], up + 1, left + 1);
    }
  for (let y = H - 1; y >= 0; y--)
    for (let x = W - 1; x >= 0; x--) {
      const i = y * W + x;
      if (!d[i]) continue;
      const down = y < H - 1 ? d[i + W] : 0;
      const right = x < W - 1 ? d[i + 1] : 0;
      d[i] = Math.min(d[i], down + 1, right + 1);
    }
  // The core touching the seed box.
  const core = new Uint8Array(W * H);
  const stack: number[] = [];
  for (let y = Math.max(0, sy0); y <= Math.min(H - 1, sy1); y++)
    for (let x = Math.max(0, sx0); x <= Math.min(W - 1, sx1); x++) {
      const i = y * W + x;
      if (d[i] > k && !core[i]) {
        core[i] = 1;
        stack.push(i);
      }
    }
  if (stack.length === 0) return null;
  while (stack.length > 0) {
    const i = stack.pop()!;
    const x = i % W;
    for (const n of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
      if (n < 0 || n >= W * H || core[n] || d[n] <= k) continue;
      core[n] = 1;
      stack.push(n);
    }
  }
  // Grown back by k (plus one) within the shape: the rim of the bubble returns.
  const out = new Uint8Array(W * H);
  let front: number[] = [];
  for (let i = 0; i < core.length; i++) if (core[i]) { out[i] = 1; front.push(i); }
  for (let step = 0; step <= k; step++) {
    const next: number[] = [];
    for (const i of front) {
      const x = i % W;
      for (const n of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
        if (n < 0 || n >= W * H || out[n] || !mask[n]) continue;
        out[n] = 1;
        next.push(n);
      }
    }
    front = next;
  }
  return out;
}

export function enclosingBubble(px: Pixels, seed: Box, bright = 200, cutDone = false): BubbleRegion | null {
  const { data, width: W, height: H } = px;
  // A bubble is never much taller than the page is wide: the search stays in a window.
  const reach = Math.round(W * 0.9);
  const wy0 = Math.max(0, Math.floor(seed.y) - reach);
  const wy1 = Math.min(H, Math.ceil(seed.y + seed.h) + reach);
  const wh = wy1 - wy0;
  if (wh <= 0) return null;
  const seen = new Uint8Array(W * wh);
  const stack: number[] = [];
  const isBright = (x: number, y: number) => luminance(data, (y * W + x) * 4) >= bright;
  const sx0 = Math.max(0, Math.floor(seed.x) - 2);
  const sx1 = Math.min(W - 1, Math.ceil(seed.x + seed.w) + 2);
  const sy0 = Math.max(wy0, Math.floor(seed.y) - 2);
  const sy1 = Math.min(wy1 - 1, Math.ceil(seed.y + seed.h) + 2);
  for (let y = sy0; y <= sy1; y++) {
    for (let x = sx0; x <= sx1; x++) {
      const q = (y - wy0) * W + x;
      if (!seen[q] && isBright(x, y)) {
        seen[q] = 1;
        stack.push(q);
      }
    }
  }
  if (stack.length === 0) return null;
  let x0 = W, y0 = H, x1 = 0, y1 = 0, area = 0;
  while (stack.length > 0) {
    const q = stack.pop()!;
    const x = q % W;
    const wy = (q - x) / W;
    const y = wy + wy0;
    area++;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    if (x > 0 && !seen[q - 1] && isBright(x - 1, y)) { seen[q - 1] = 1; stack.push(q - 1); }
    if (x < W - 1 && !seen[q + 1] && isBright(x + 1, y)) { seen[q + 1] = 1; stack.push(q + 1); }
    if (wy > 0 && !seen[q - W] && isBright(x, y - 1)) { seen[q - W] = 1; stack.push(q - W); }
    if (wy < wh - 1 && !seen[q + W] && isBright(x, y + 1)) { seen[q + W] = 1; stack.push(q + W); }
  }
  // Paper running out of the window above or below is the page, not a bubble.
  // Nor is a shape too tall. Either may be a bubble whose outline is broken
  // where a white patch touches it (a censor bar, a splash): the paper ran
  // out through that narrow gap. The narrow necks are cut and the part
  // around the lettering is kept.
  // So is the white between two panels, as wide as the page, that a bubble's
  // tail opens on.
  const failed = () => (y0 <= wy0 && wy0 > 0) || (y1 >= wy1 - 1 && wy1 < H) || y1 - y0 + 1 > reach || isGutter(x0, x1);
  const isGutter = (from: number, to: number) => to - from + 1 >= W * 0.8 && (from <= 2 || to >= W - 3);
  if (failed() && !cutDone) {
    for (const k of [4, 7, 11]) {
      const cut = cutNecks(seen, W, wh, k, sx0, sy0 - wy0, sx1, sy1 - wy0);
      if (!cut) continue;
      let cx0 = W, cy0 = H, cx1 = 0, cy1 = 0, carea = 0;
      for (let q = 0; q < cut.length; q++) {
        if (!cut[q]) continue;
        const x = q % W;
        const y = (q - x) / W + wy0;
        carea++;
        if (x < cx0) cx0 = x;
        if (x > cx1) cx1 = x;
        if (y < cy0) cy0 = y;
        if (y > cy1) cy1 = y;
      }
      if ((cy0 <= wy0 && wy0 > 0) || (cy1 >= wy1 - 1 && wy1 < H) || cy1 - cy0 + 1 > reach || isGutter(cx0, cx1)) continue;
      seen.set(cut);
      x0 = cx0; y0 = cy0; x1 = cx1; y1 = cy1; area = carea;
      break;
    }
  }
  if (failed()) return null;
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  if (h > reach || w < seed.w * 0.8 || h < seed.h * 0.8) return null;
  const spans = new Int32Array(h * 2).fill(-1);
  let n = 0, sum = 0, sumSq = 0, chroma = 0;
  const step = Math.max(1, Math.round(Math.sqrt(area / 4000)));
  for (let r = 0; r < h; r++) {
    const row = (y0 + r - wy0) * W;
    let minX = -1, maxX = -1;
    for (let x = x0; x <= x1; x++) {
      if (!seen[row + x]) continue;
      if (minX < 0) minX = x;
      maxX = x;
      if (r % step === 0 && x % step === 0) {
        const i = ((y0 + r) * W + x) * 4;
        const l = luminance(data, i);
        n++;
        sum += l;
        sumSq += l * l;
        chroma += Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]);
      }
    }
    spans[r * 2] = minX;
    spans[r * 2 + 1] = maxX;
  }
  // Plain paper only, as for the other bubbles.
  if (n >= 12) {
    const mean = sum / n;
    if (chroma / n >= 22 || Math.sqrt(Math.max(0, sumSq / n - mean * mean)) >= 9) return null;
  }
  // The ink it encloses, away from the rim.
  let ink = 0;
  let ix0 = W, iy0 = H, ix1 = -1, iy1 = -1;
  for (let r = 0; r < h; r++) {
    const minX = spans[r * 2];
    const maxX = spans[r * 2 + 1];
    if (minX < 0) continue;
    const y = y0 + r;
    const row = (y - wy0) * W;
    const rim = Math.max(3, Math.round((maxX - minX) * 0.04));
    for (let x = minX + rim; x <= maxX - rim; x++) {
      if (seen[row + x] || luminance(data, (y * W + x) * 4) >= 128) continue;
      ink++;
      if (x < ix0) ix0 = x;
      if (x > ix1) ix1 = x;
      if (y < iy0) iy0 = y;
      if (y > iy1) iy1 = y;
    }
  }
  if (ink < 6 || ink > area * 0.6) return null;
  return { x: x0, y: y0, w, h, spans, area, inkBox: { x: ix0, y: iy0, w: ix1 - ix0 + 1, h: iy1 - iy0 + 1 }, ink };
}

/** Copies a region to a new RGBA buffer, painting everything outside the bubble white. */
export function maskedCrop(px: Pixels, region: BubbleRegion, pad = 6): { pixels: Pixels; x: number; y: number; ink: Box | null } {
  const x0 = Math.max(0, region.x - pad);
  const y0 = Math.max(0, region.y - pad);
  const x1 = Math.min(px.width, region.x + region.w + pad);
  const y1 = Math.min(px.height, region.y + region.h + pad);
  const w = x1 - x0;
  const h = y1 - y0;
  const out = new Uint8ClampedArray(w * h * 4).fill(255);
  // The inner edge of the bubble is left white: the specks of grainy or spiky
  // rims were read as stray characters ("3 AND I SHOULD… &", "% TISSUES").
  const bandX = Math.max(3, Math.round(region.w * 0.07));
  const bandY = Math.max(3, Math.round(region.h * 0.07));
  // Ink left once the rim is blanked: the lettering alone.
  let ix0 = Infinity, iy0 = Infinity, ix1 = -1, iy1 = -1;
  const inkX: number[] = [];
  const inkY: number[] = [];
  // Ink without colour: the lettering. A watermark crossing the bubble
  // ("TOOMICS.com" in red) is left out when most of the ink is plain.
  const plainX: number[] = [];
  const plainY: number[] = [];
  const top = new Int32Array(region.w).fill(-1);
  const bottom = new Int32Array(region.w).fill(-1);
  for (let r = 0; r < region.h; r++) {
    const minX = region.spans[r * 2];
    const maxX = region.spans[r * 2 + 1];
    if (minX < 0) continue;
    for (let x = minX; x <= maxX; x++) {
      const c = x - region.x;
      if (top[c] < 0) top[c] = r;
      bottom[c] = r;
    }
  }
  for (let y = y0; y < y1; y++) {
    const r = y - region.y;
    if (r < 0 || r >= region.h) continue;
    const minX = region.spans[r * 2];
    const maxX = region.spans[r * 2 + 1];
    if (minX < 0) continue;
    const from = Math.max(minX + bandX, x0);
    const to = Math.min(maxX - bandX, x1 - 1);
    for (let x = from; x <= to; x++) {
      const c = x - region.x;
      if (r < top[c] + bandY || r > bottom[c] - bandY) continue;
      if (region.tinted ? isTint(px.data, (y * px.width + x) * 4) : luminance(px.data, (y * px.width + x) * 4) < 128) {
        if (x < ix0) ix0 = x;
        if (x > ix1) ix1 = x;
        if (y < iy0) iy0 = y;
        if (y > iy1) iy1 = y;
        inkX.push(x);
        inkY.push(y);
        const i = (y * px.width + x) * 4;
        const d = px.data;
        if (Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) < 70) {
          plainX.push(x);
          plainY.push(y);
        }
      }
      const si = (y * px.width + x) * 4;
      const di = ((y - y0) * w + (x - x0)) * 4;
      out[di] = px.data[si];
      out[di + 1] = px.data[si + 1];
      out[di + 2] = px.data[si + 2];
    }
  }
  const usePlain = !region.tinted && plainX.length >= inkX.length * 0.3;
  const ink = ix1 >= 0 ? (lettering(usePlain ? plainX : inkX, usePlain ? plainY : inkY, region) ?? { x: ix0, y: iy0, w: ix1 - ix0 + 1, h: iy1 - iy0 + 1 }) : null;
  return { pixels: { data: out, width: w, height: h }, x: x0, y: y0, ink };
}

/**
 * Box of the lettering among the dark pixels of a bubble. Grainy or spiky
 * bubble rims leave specks far from the text: taken into the box, they made
 * it nearly as big as the bubble and off-centre, and the translation was
 * then lettered too big, in a tall narrow column, beside the original place.
 * Rows (then columns) holding ink are grouped when they are close; the group
 * holding most ink is the text.
 */
export function lettering(xs: number[], ys: number[], region: Box): Box | null {
  if (xs.length === 0) return null;
  const densest = (values: number[], from: number, size: number, gap: number): [number, number] | null => {
    const counts = new Int32Array(size);
    for (const v of values) counts[v - from]++;
    // A row with one or two dark pixels is a speck, not a line of letters.
    let peak = 0;
    for (const c of counts) peak = Math.max(peak, c);
    const floor = Math.max(1, Math.min(3, Math.round(peak * 0.04)));
    let best: [number, number] | null = null;
    let bestSum = 0;
    let start = -1;
    let end = -1;
    let sum = 0;
    let empty = 0;
    for (let i = 0; i <= size; i++) {
      const on = i < size && counts[i] >= floor;
      if (on) {
        if (start < 0) start = i;
        end = i;
        sum += counts[i];
        empty = 0;
      } else if (start >= 0 && ++empty > gap) {
        if (sum > bestSum) {
          bestSum = sum;
          best = [start + from, end + from];
        }
        start = -1;
        sum = 0;
        empty = 0;
      }
    }
    if (start >= 0 && sum > bestSum) best = [start + from, end + from];
    return best;
  };
  const rows = densest(ys, region.y, region.h, Math.max(4, Math.round(region.h * 0.08)));
  if (!rows) return null;
  const inRows = xs.filter((_, i) => ys[i] >= rows[0] && ys[i] <= rows[1]);
  const cols = densest(inRows, region.x, region.w, Math.max(6, Math.round(region.w * 0.1)));
  if (!cols) return null;
  return { x: cols[0], y: rows[0], w: cols[1] - cols[0] + 1, h: rows[1] - rows[0] + 1 };
}

/** Largest axis-aligned rectangle centred on (cx, cy) that stays inside the bubble. */
export function innerBox(region: BubbleRegion, cx: number, cy: number, minH: number): Box {
  let best: Box = { x: cx, y: cy, w: 0, h: 0 };
  let bestScore = -1;
  const halfMax = Math.max(Math.round(cy - region.y), Math.round(region.y + region.h - cy));
  const step = Math.max(2, Math.round(region.h / 60));
  for (let half = Math.max(4, Math.round(minH / 2)); half <= halfMax; half += step) {
    const top = Math.round(cy - half);
    const bottom = Math.round(cy + half);
    if (top < region.y || bottom >= region.y + region.h) break;
    let halfW = Infinity;
    for (let y = top; y <= bottom; y++) {
      const r = y - region.y;
      const minX = region.spans[r * 2];
      const maxX = region.spans[r * 2 + 1];
      if (minX < 0) { halfW = 0; break; }
      halfW = Math.min(halfW, cx - minX, maxX - cx);
    }
    if (halfW <= 0 || !Number.isFinite(halfW)) break;
    const w = halfW * 2;
    const h = half * 2;
    // Prefer roomy areas, wider than tall like a block of text: a tall
    // narrow column (a bubble merged with bright artwork below) is avoided.
    const aspect = w / h;
    const score = w * h * (aspect > 4 ? 4 / aspect : aspect < 1.1 ? (aspect / 1.1) ** 2 : 1);
    if (score > bestScore) {
      bestScore = score;
      best = { x: cx - halfW, y: top, w, h };
    }
  }
  return best;
}

export interface BackgroundInfo {
  /** Median colour on the box border, as #rrggbb. */
  fill: string;
  /** Share of border pixels close to the median: 1 = flat bubble background. */
  uniformity: number;
  luminance: number;
}

/** Estimates the colour behind a text box by sampling a ring around it. */
export function sampleBackground(px: Pixels, box: Box, ring = 3): BackgroundInfo {
  const { data, width: W, height: H } = px;
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  const x0 = Math.max(0, Math.round(box.x) - ring);
  const y0 = Math.max(0, Math.round(box.y) - ring);
  const x1 = Math.min(W - 1, Math.round(box.x + box.w) + ring);
  const y1 = Math.min(H - 1, Math.round(box.y + box.h) + ring);
  const push = (x: number, y: number) => {
    const i = (y * W + x) * 4;
    rs.push(data[i]);
    gs.push(data[i + 1]);
    bs.push(data[i + 2]);
  };
  const stepX = Math.max(1, Math.round((x1 - x0) / 80));
  const stepY = Math.max(1, Math.round((y1 - y0) / 80));
  for (let x = x0; x <= x1; x += stepX) {
    push(x, y0);
    push(x, y1);
  }
  for (let y = y0; y <= y1; y += stepY) {
    push(x0, y);
    push(x1, y);
  }
  const median = (arr: number[]) => {
    const s = [...arr].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)] ?? 255;
  };
  const r = median(rs);
  const g = median(gs);
  const b = median(bs);
  let close = 0;
  for (let i = 0; i < rs.length; i++) {
    if (Math.abs(rs[i] - r) + Math.abs(gs[i] - g) + Math.abs(bs[i] - b) < 60) close++;
  }
  const hex = (v: number) => v.toString(16).padStart(2, '0');
  return {
    fill: `#${hex(r)}${hex(g)}${hex(b)}`,
    uniformity: rs.length ? close / rs.length : 1,
    luminance: (r * 299 + g * 587 + b * 114) / 1000,
  };
}

export function contrastColor(fill: string): string {
  const v = parseInt(fill.slice(1), 16);
  const lum = (((v >> 16) & 255) * 299 + ((v >> 8) & 255) * 587 + (v & 255) * 114) / 1000;
  return lum > 140 ? '#111111' : '#ffffff';
}

// --- look of the original lettering ---------------------------------------------

export interface InkInfo {
  /** Colour of the letters as #rrggbb (near-black and near-white are snapped). */
  color: string;
  /** Exact colours to erase: the letters and, when they are outlined, their outline. */
  tones: [number, number, number][];
}

const colorDistance = (data: Uint8ClampedArray, i: number, c: readonly number[]) =>
  Math.abs(data[i] - c[0]) + Math.abs(data[i + 1] - c[1]) + Math.abs(data[i + 2] - c[2]);

function medianOf(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
}

export const toHex = (c: readonly number[]) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

/** Colour of letters as drawn on the page: near black is black, near white is white. */
export function letterColor(rgb: readonly number[]): string {
  const lum = (rgb[0] * 299 + rgb[1] * 587 + rgb[2] * 114) / 1000;
  const spread = Math.max(...rgb) - Math.min(...rgb);
  return lum < 60 && spread < 22 ? '#111111' : lum > 228 && spread < 24 ? '#ffffff' : toHex(rgb);
}

export function parseHex(hex: string): [number, number, number] {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/**
 * Colour of the lettering inside a box: the pixels that stand out from the
 * background, darker or lighter, whichever group is bigger. The other group,
 * when sizeable, is the outline of the letters.
 */
export function sampleInk(px: Pixels, box: Box, background: string): InkInfo | null {
  const { data, width: W, height: H } = px;
  const bg = parseHex(background);
  const bgLum = (bg[0] * 299 + bg[1] * 587 + bg[2] * 114) / 1000;
  const x0 = Math.max(0, Math.round(box.x));
  const y0 = Math.max(0, Math.round(box.y));
  const x1 = Math.min(W, Math.round(box.x + box.w));
  const y1 = Math.min(H, Math.round(box.y + box.h));
  const step = Math.max(1, Math.round(Math.sqrt(((x1 - x0) * (y1 - y0)) / 20000)));
  const dark: number[][] = [[], [], []];
  const light: number[][] = [[], [], []];
  // Pixels of each group that sit right next to the background: an outline
  // touches it, the letters it surrounds do not.
  let darkEdge = 0;
  let lightEdge = 0;
  const isBackground = (x: number, y: number) => x < 0 || x >= W || colorDistance(data, (y * W + x) * 4, bg) < 110;
  // White letters outlined in black on a light wall: their white is close
  // to the wall's and was taken for it (the French came out black). Pixels
  // clearly lighter than the background, right inside a dark stroke, are
  // letters too.
  const nearDark = (x: number, y: number) => {
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        if (luminance(data, (yy * W + xx) * 4) < bgLum - 80) return true;
      }
    return false;
  };
  for (let y = y0; y < y1; y += step) {
    for (let x = x0; x < x1; x += step) {
      const i = (y * W + x) * 4;
      if (colorDistance(data, i, bg) < 110) {
        const lighter = luminance(data, i) >= bgLum + 18 && colorDistance(data, i, bg) >= 45;
        if (!lighter || !nearDark(x, y)) continue;
      }
      const isDark = luminance(data, i) < bgLum;
      const edge = isBackground(x - 3, y) || isBackground(x + 3, y) ? 1 : 0;
      if (isDark) darkEdge += edge;
      else lightEdge += edge;
      const group = isDark ? dark : light;
      group[0].push(data[i]);
      group[1].push(data[i + 1]);
      group[2].push(data[i + 2]);
    }
  }
  let [main, other] = dark[0].length >= light[0].length ? [dark, light] : [light, dark];
  if (main[0].length < 12) return null;
  const outlined = other[0].length >= Math.max(12, main[0].length * 0.25);
  if (outlined) {
    // Outlined letters: the outline can weigh as much as the letters. The
    // letters are the group that is cut off from the background.
    const edgeShare = (g: number[][]) => (g === dark ? darkEdge : lightEdge) / g[0].length;
    if (edgeShare(main) > edgeShare(other) * 1.5) [main, other] = [other, main];
  }
  // Small lettering is mostly anti-aliased edge: take the half of the pixels
  // furthest from the background (the core of the strokes), not all of them.
  const core = (g: number[][]): number[][] => {
    const idx = g[0].map((_, i) => i);
    const lum = (i: number) => (g[0][i] * 299 + g[1][i] * 587 + g[2][i] * 114) / 1000;
    idx.sort((a, b) => Math.abs(lum(b) - bgLum) - Math.abs(lum(a) - bgLum));
    const keep = idx.slice(0, Math.max(6, Math.ceil(idx.length / 2)));
    return [keep.map((i) => g[0][i]), keep.map((i) => g[1][i]), keep.map((i) => g[2][i])];
  };
  const strokes = core(main);
  const rgb: [number, number, number] = [medianOf(strokes[0]), medianOf(strokes[1]), medianOf(strokes[2])];
  const tones = [rgb];
  if (outlined) tones.push([medianOf(other[0]), medianOf(other[1]), medianOf(other[2])]);
  return { color: letterColor(rgb), tones };
}

/**
 * Clears from `mask` the connected marks that are not lettering: those that
 * touch its border and are longer than a letter, and those far bigger than
 * a line of letters.
 */
function keepLines(mask: Uint8Array, w: number, h: number, maxGlyph: number): void {
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    const members: number[] = [];
    let x0 = w, y0 = h, x1 = 0, y1 = 0;
    stack.push(start);
    seen[start] = 1;
    while (stack.length > 0) {
      const p = stack.pop()!;
      members.push(p);
      const x = p % w;
      const y = (p - x) / w;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const q = yy * w + xx;
          if (mask[q] && !seen[q]) {
            seen[q] = 1;
            stack.push(q);
          }
        }
      }
    }
    const cw = x1 - x0 + 1;
    const ch = y1 - y0 + 1;
    const onBorder = x0 === 0 || y0 === 0 || x1 === w - 1 || y1 === h - 1;
    // Lines crossing the box, and shapes far bigger than letters (hair, a shirt of the ink colour).
    if ((onBorder && (cw > maxGlyph || ch > maxGlyph)) || (cw > maxGlyph * 3 && ch > maxGlyph * 3)) for (const p of members) mask[p] = 0;
  }
}

/**
 * The background under a box rebuilt from what lies around it: each pixel
 * blends the colours just left and right of its row with those just above
 * and below its column (a gradient, a shading carries on under the
 * letters), with the grain of the drawing around added. For lettering the
 * letter-by-letter repair leaves readable (screen tones, grainy shading).
 */
export function smoothFill(px: Pixels, box: Box, within?: (x: number, y: number) => boolean): (Pixels & { grain: number; texture: number }) | null {
  const { width: W, height: H, data } = px;
  const x0 = Math.max(0, Math.round(box.x));
  const y0 = Math.max(0, Math.round(box.y));
  const w = Math.min(W, Math.round(box.x + box.w)) - x0;
  const h = Math.min(H, Math.round(box.y + box.h)) - y0;
  if (w < 4 || h < 4) return null;
  const B = 3;
  const avg = (xs: number[], ys: number[]): [number, number, number] | null => {
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    for (const y of ys)
      for (const x of xs) {
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const i = (y * W + x) * 4;
        r += data[i];
        g += data[i + 1];
        b += data[i + 2];
        n++;
      }
    return n ? [r / n, g / n, b / n] : null;
  };
  const range = (a: number, n: number) => Array.from({ length: n }, (_, k) => a + k);
  const left: ([number, number, number] | null)[] = [];
  const right: ([number, number, number] | null)[] = [];
  for (let y = 0; y < h; y++) {
    left.push(avg(range(x0 - B, B), [y0 + y]));
    right.push(avg(range(x0 + w, B), [y0 + y]));
  }
  const top: ([number, number, number] | null)[] = [];
  const bottom: ([number, number, number] | null)[] = [];
  for (let x = 0; x < w; x++) {
    top.push(avg([x0 + x], range(y0 - B, B)));
    bottom.push(avg([x0 + x], range(y0 + h, B)));
  }
  // A thin line crossing a side (a bubble's outline, a panel border) was
  // drawn across the whole box: each sample takes the median of its
  // neighbours along the side.
  const steady = (side: ([number, number, number] | null)[]) => {
    const r = 4;
    return side.map((v, k) => {
      if (!v) return v;
      const near = side.slice(Math.max(0, k - r), k + r + 1).filter(Boolean) as [number, number, number][];
      const med = (c: number) => near.map((n) => n[c]).sort((a, b) => a - b)[Math.floor(near.length / 2)];
      return [med(0), med(1), med(2)] as [number, number, number];
    });
  };
  for (const side of [left, right, top, bottom]) side.splice(0, side.length, ...steady(side));
  // The grain: how much neighbouring pixels around the box differ. The
  // median, not the mean: lines of the drawing crossing the border (a
  // bubble's outline) made a smooth gradient look grainy, and it was
  // rebuilt as a speckled grey rectangle.
  const diffs: number[] = [];
  const lumAt = (x: number, y: number) => luminance(data, (y * W + x) * 4);
  for (let x = x0; x < x0 + w - 1; x++)
    for (const y of [y0 - 2, y0 + h + 1]) {
      if (y < 0 || y >= H) continue;
      diffs.push(Math.abs(lumAt(x, y) - lumAt(x + 1, y)));
    }
  for (let y = y0; y < y0 + h - 1; y++)
    for (const x of [x0 - 2, x0 + w + 1]) {
      if (x < 0 || x >= W - 1) continue;
      diffs.push(Math.abs(lumAt(x, y) - lumAt(x, y + 1)));
    }
  diffs.sort((a, b) => a - b);
  // For a normal spread, the median difference of neighbours is about 0.95 σ.
  const grain = diffs.length ? Math.min(30, diffs[Math.floor(diffs.length / 2)] / 0.95) : 0;
  // How busy the drawing around is, lines included (hair, an edge): a
  // background rebuilt by blending its sides only suits a plain one.
  const texture = diffs.length ? Math.min(30, Math.sqrt(diffs.reduce((a, d) => a + d * d, 0) / diffs.length / 2)) : 0;
  let seed = 12345;
  const noise = () => {
    // Sum of uniforms: about a normal spread.
    let t = 0;
    for (let k = 0; k < 3; k++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      t += seed / 0x7fffffff - 0.5;
    }
    return t * 2;
  };
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const src = ((y0 + y) * W + x0 + x) * 4;
      if (within && !within(x0 + x, y0 + y)) {
        out.set(data.subarray(src, src + 4), o);
        continue;
      }
      const u = (x + 0.5) / w;
      const v = (y + 0.5) / h;
      const L = left[y] ?? right[y];
      const R = right[y] ?? left[y];
      const T = top[x] ?? bottom[x];
      const Bm = bottom[x] ?? top[x];
      const n = grain * noise();
      for (let c = 0; c < 3; c++) {
        const hz = L && R ? L[c] * (1 - u) + R[c] * u : null;
        const vt = T && Bm ? T[c] * (1 - v) + Bm[c] * v : null;
        // The nearer pair of sides counts more.
        const wh = 1 / (Math.min(u, 1 - u) + 0.05);
        const wv = 1 / (Math.min(v, 1 - v) + 0.05);
        const val = hz !== null && vt !== null ? (hz * wh + vt * wv) / (wh + wv) : (hz ?? vt ?? data[src + c]);
        out[o + c] = val + n;
      }
      out[o + 3] = 255;
    }
  }
  return { data: out, width: w, height: h, grain, texture };
}

/**
 * The letters of `tone` inside `box`, grown by `grow` pixels (their outline
 * and soft edge): 1 where they are, in the box's own pixels.
 */
export function toneMask(
  px: Pixels,
  box: Box,
  /** The letters' colour first, then that of their outline (taken only right around them). */
  tones: readonly (readonly number[])[],
  grow: number,
  within?: (x: number, y: number) => boolean,
): Uint8Array | null {
  const tone = tones[0];
  const x0 = Math.max(0, Math.round(box.x));
  const y0 = Math.max(0, Math.round(box.y));
  const w = Math.min(px.width, Math.round(box.x + box.w)) - x0;
  const h = Math.min(px.height, Math.round(box.y + box.h)) - y0;
  if (w < 4 || h < 4) return null;
  let mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (within && !within(x0 + x, y0 + y)) continue;
      if (colorDistance(px.data, ((y0 + y) * px.width + x0 + x) * 4, tone) < 120) mask[y * w + x] = 1;
    }
  // The outline: of its colour and next to the letters.
  for (const other of tones.slice(1)) {
    for (let round = 0; round < Math.max(2, grow); round++) {
      const was = mask.slice();
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const p = y * w + x;
          if (was[p] || (within && !within(x0 + x, y0 + y))) continue;
          const touches = (x > 0 && was[p - 1]) || (x < w - 1 && was[p + 1]) || (y > 0 && was[p - w]) || (y < h - 1 && was[p + w]);
          if (touches && colorDistance(px.data, ((y0 + y) * px.width + x0 + x) * 4, other) < 120) mask[p] = 1;
        }
    }
  }
  for (let pass = 0; pass < grow; pass++) {
    const next = mask.slice();
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (mask[p]) continue;
        if ((x > 0 && mask[p - 1]) || (x < w - 1 && mask[p + 1]) || (y > 0 && mask[p - w]) || (y < h - 1 && mask[p + w])) next[p] = 1;
      }
    mask = next;
  }
  return mask;
}

/**
 * Removes lettering drawn over artwork: pixels close to the ink colours are
 * masked (plus a margin for anti-aliasing) and filled from their surroundings,
 * layer by layer from the edge of each letter inwards. Returns the repaired
 * crop, or null when too much of the box would have to be invented.
 */
export function inpaintText(
  px: Pixels,
  box: Box,
  tones: readonly (readonly number[])[],
  margin: number,
  /** Limits what may be erased (page coordinates of `px`), e.g. to a tilted band. */
  within?: (x: number, y: number) => boolean,
  /**
   * Size of the biggest letter, in pixels. When given, marks of the ink
   * colour that run out of the box and are longer than a letter (the outline
   * of a bubble, the border of a panel, a strand of hair) are kept.
   */
  maxGlyph?: number,
): Pixels | null {
  const x0 = Math.max(0, Math.round(box.x));
  const y0 = Math.max(0, Math.round(box.y));
  const w = Math.min(px.width, Math.round(box.x + box.w)) - x0;
  const h = Math.min(px.height, Math.round(box.y + box.h)) - y0;
  if (w < 4 || h < 4 || tones.length === 0) return null;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const start = ((y0 + y) * px.width + x0) * 4;
    out.set(px.data.subarray(start, start + w * 4), y * w * 4);
  }
  let mask = new Uint8Array(w * h);
  for (let p = 0; p < mask.length; p++) {
    if (within && !within(x0 + (p % w), y0 + Math.floor(p / w))) continue;
    if (colorDistance(out, p * 4, tones[0]) < 120) mask[p] = 1;
  }
  // The outline's colour only right around the strokes: white outlines on a
  // light drawing took the window, the kettle, the whole light background,
  // rebuilt as a patchwork of squares.
  if (tones.length > 1) {
    const reach = Math.max(2, Math.round(margin * 2.5));
    let near = mask.slice();
    for (let pass = 0; pass < reach; pass++) {
      const next = near.slice();
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const p = y * w + x;
          if (near[p]) continue;
          if ((x > 0 && near[p - 1]) || (x < w - 1 && near[p + 1]) || (y > 0 && near[p - w]) || (y < h - 1 && near[p + w])) next[p] = 1;
        }
      near = next;
    }
    for (let p = 0; p < mask.length; p++) {
      if (mask[p] || !near[p]) continue;
      if (within && !within(x0 + (p % w), y0 + Math.floor(p / w))) continue;
      if (tones.slice(1).some((c) => colorDistance(out, p * 4, c) < 120)) mask[p] = 1;
    }
  }
  if (maxGlyph) keepLines(mask, w, h, maxGlyph);
  // Grow the mask over the blurred rim of the letters.
  const grow = Math.max(1, Math.min(6, Math.round(margin)));
  for (let pass = 0; pass < grow; pass++) {
    const next = mask.slice();
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (mask[p]) continue;
        if ((x > 0 && mask[p - 1]) || (x < w - 1 && mask[p + 1]) || (y > 0 && mask[p - w]) || (y < h - 1 && mask[p + w])) next[p] = 1;
      }
    }
    mask = next;
  }
  return fillHole(px, { x: x0, y: y0, w, h }, mask, margin, grow);
}

/**
 * The pixels of `mask` (1, in the pixels of `box`) filled from the drawing
 * right around them: smoothly, layer by layer, and along the edges of the
 * drawing that cross them. Everything else stays as drawn. Null when the
 * hole is (nearly) the whole box: nothing to fill it from.
 */
export function fillHole(px: Pixels, box: Box, holeMask: Uint8Array, margin: number, grow = Math.max(1, Math.min(6, Math.round(margin)))): Pixels | null {
  const x0 = Math.max(0, Math.round(box.x));
  const y0 = Math.max(0, Math.round(box.y));
  const w = Math.min(px.width, Math.round(box.x + box.w)) - x0;
  const h = Math.min(px.height, Math.round(box.y + box.h)) - y0;
  if (w < 4 || h < 4 || holeMask.length !== w * h) return null;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const start = ((y0 + y) * px.width + x0) * 4;
    out.set(px.data.subarray(start, start + w * 4), y * w * 4);
  }
  const mask = holeMask.slice();
  let masked = 0;
  for (let p = 0; p < mask.length; p++) masked += mask[p];
  if (masked === 0 || masked > mask.length * 0.75) return null;
  const hole = mask.slice();
  const src = out.slice();
  // 1. Layer by layer from the edge of each letter inwards (smooth on plain
  // or shaded drawing).
  for (let guard = 0; masked > 0 && guard < w + h; guard++) {
    const filled: number[] = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (!mask[p]) continue;
        let r = 0, g = 0, b = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            const yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
            const q = yy * w + xx;
            if (mask[q]) continue;
            r += out[q * 4];
            g += out[q * 4 + 1];
            b += out[q * 4 + 2];
            n++;
          }
        }
        if (n === 0) continue;
        out[p * 4] = r / n;
        out[p * 4 + 1] = g / n;
        out[p * 4 + 2] = b / n;
        out[p * 4 + 3] = 255;
        filled.push(p);
      }
    }
    if (filled.length === 0) return null; // nothing known to start from
    for (const p of filled) mask[p] = 0;
    masked -= filled.length;
  }
  // 2. Where an edge of the drawing crosses the letters (white paper against
  // dark hair), the two sides along it agree and those across it do not:
  // the drawing is taken along it, and the edge goes on straight through
  // instead of being blurred into a smudge.
  const known = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && !hole[y * w + x];
  const skip = Math.max(1, Math.min(3, Math.round(margin)));
  const reachOut = (x: number, y: number, dx: number, dy: number): [number, number] => {
    for (let k = 1; k < w + h; k++) {
      const xx = x + dx * k;
      const yy = y + dy * k;
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) return [-1, 0];
      if (!known(xx, yy)) continue;
      // A little past the edge of the hole (the soft edge of the letters).
      let kk = k;
      for (let s2 = 1; s2 <= skip && known(x + dx * (k + s2), y + dy * (k + s2)); s2++) kk = k + s2;
      return [(y + dy * kk) * w + (x + dx * kk), kk];
    }
    return [-1, 0];
  };
  const dirs: [number, number][] = [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1],
  ];
  const edge = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (!hole[p]) continue;
      let best: { a: number; c: number; t: number; diff: number } | null = null;
      let worst = 0;
      let pairs = 0;
      for (const [dx, dy] of dirs) {
        const [a, da] = reachOut(x, y, -dx, -dy);
        const [c, db] = reachOut(x, y, dx, dy);
        if (a < 0 || c < 0) continue;
        pairs++;
        const diff = colorDistance(src, a * 4, [src[c * 4], src[c * 4 + 1], src[c * 4 + 2]]);
        worst = Math.max(worst, diff);
        if (!best || diff < best.diff) best = { a, c, t: da / (da + db), diff };
      }
      // A real edge: one way the sides match, another way they clearly do not.
      if (!best || pairs < 2 || best.diff > 45 || worst < 150) continue;
      edge[p] = 1;
      for (let k = 0; k < 3; k++) out[p * 4 + k] = src[best.a * 4 + k] * (1 - best.t) + src[best.c * 4 + k] * best.t;
    }
  }
  // Soften the filled area so the layers do not show: more for thick
  // letters, whose holes, filled from all sides, showed as a patchwork of
  // squares on a blurred background. Not across the edges carried through.
  const passes = Math.max(2, Math.min(8, Math.round(grow * 1.5)));
  for (let pass = 0; pass < passes; pass++) {
    const prev = out.slice();
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const p = y * w + x;
        if (!hole[p] || edge[p]) continue;
        for (let c = 0; c < 3; c++) {
          out[p * 4 + c] =
            (prev[p * 4 + c] * 4 + prev[(p - 1) * 4 + c] + prev[(p + 1) * 4 + c] + prev[(p - w) * 4 + c] + prev[(p + w) * 4 + c]) / 8;
        }
      }
    }
  }
  return { data: out, width: w, height: h };
}

/** Takes off a mask the marks lying in one of these boxes. What was taken off, and its soft edge. */
function keepMarks(mask: Uint8Array, w: number, h: number, boxes: Box[]): Uint8Array {
  const kept = new Uint8Array(w * h);
  const seen = new Uint8Array(w * h);
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    const mark = [start];
    seen[start] = 1;
    let sx = 0;
    let sy = 0;
    for (let k = 0; k < mark.length; k++) {
      const p = mark[k];
      const x = p % w;
      const y = (p - x) / w;
      sx += x;
      sy += y;
      for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v++)
        for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) {
          const q = v * w + u;
          if (!mask[q] || seen[q]) continue;
          seen[q] = 1;
          mark.push(q);
        }
    }
    const [cx, cy] = [sx / mark.length, sy / mark.length];
    if (!boxes.some((b) => cx >= b.x - 2 && cx <= b.x + b.w + 2 && cy >= b.y - 2 && cy <= b.y + b.h + 2)) continue;
    for (const p of mark) {
      mask[p] = 0;
      const x = p % w;
      const y = (p - x) / w;
      for (let v = Math.max(0, y - 2); v <= Math.min(h - 1, y + 2); v++) for (let u = Math.max(0, x - 2); u <= Math.min(w - 1, x + 2); u++) kept[v * w + u] = 1;
    }
  }
  return kept;
}

/**
 * Takes out of `inside` and `mask` (both of `area`) what is outside a bubble
 * though its rows go past it: the drawing between its body and a curved tail
 * was painted over, as letters are. It is reached from around the bubble by a
 * brush too thick for the strokes of the letters.
 */
function leaveNotches(px: Pixels, region: BubbleRegion, area: Box, color: [number, number, number], letter: number, inside: Uint8Array, mask: Uint8Array): void {
  const far = Math.ceil(letter * 1.5);
  const end = (y: number, side: 0 | 1): number => (y < region.y || y >= region.y + region.h ? -1 : region.spans[(y - region.y) * 2 + side]);
  // Such a place is where a row is suddenly much longer than the next one.
  let jump = false;
  for (let y = Math.max(region.y + 1, area.y - far); y < Math.min(region.y + region.h, area.y + area.h + far) && !jump; y++)
    for (const side of [0, 1] as const) if (end(y, side) >= 0 && end(y - 1, side) >= 0 && Math.abs(end(y, side) - end(y - 1, side)) > letter * 0.5) jump = true;
  if (!jump) return;
  const x0 = Math.max(0, area.x - far);
  const y0 = Math.max(0, area.y - far);
  const w = Math.min(px.width, area.x + area.w + far) - x0;
  const h = Math.min(px.height, area.y + area.h + far) - y0;
  // How far from the paper each of the other pixels is.
  const deep = new Uint8Array(w * h);
  for (let y = 0, p = 0; y < h; y++) for (let x = 0, i = ((y0 + y) * px.width + x0) * 4; x < w; x++, p++, i += 4) deep[p] = colorDistance(px.data, i, color) > 45 ? 255 : 0;
  const least = (p: number, q: number) => {
    if (deep[q] + 1 < deep[p]) deep[p] = deep[q] + 1;
  };
  for (let y = 0, p = 0; y < h; y++)
    for (let x = 0; x < w; x++, p++) {
      if (!deep[p]) continue;
      if (x > 0) least(p, p - 1);
      if (y > 0) for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) least(p, p - w + u - x);
    }
  for (let y = h - 1, p = w * h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--, p--) {
      if (!deep[p]) continue;
      if (x < w - 1) least(p, p + 1);
      if (y < h - 1) for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) least(p, p + w + u - x);
    }
  const brush = Math.max(2, Math.round(letter * 0.12));
  // 1: reached; then what is left around, up to where the brush did not go.
  const out = new Uint8Array(w * h);
  let edge: number[] = [];
  for (let y = 0, p = 0; y < h; y++) {
    const [from, to] = [end(y0 + y, 0), end(y0 + y, 1)];
    for (let x = 0; x < w; x++, p++)
      if (deep[p] > brush && (from < 0 || x0 + x < from || x0 + x > to)) {
        out[p] = 1;
        edge.push(p);
      }
  }
  const spread = (thick: number, steps: number) => {
    for (let n = 0; n < steps && edge.length > 0; n++) {
      const next: number[] = [];
      for (const p of edge) {
        const x = p % w;
        for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
          if (q < 0 || q >= out.length || out[q] || deep[q] <= thick) continue;
          out[q] = 1;
          next.push(q);
        }
      }
      edge = next;
    }
  };
  spread(brush, Infinity);
  edge = [];
  for (let p = 0; p < out.length; p++) if (out[p]) edge.push(p);
  spread(0, brush * 2 + 3);
  for (let y = 0; y < area.h; y++)
    for (let x = 0; x < area.w; x++) {
      if (!out[(area.y + y - y0) * w + area.x + x - x0]) continue;
      inside[y * area.w + x] = 0;
      mask[y * area.w + x] = 0;
    }
}

/**
 * Erases the lettering of a plain bubble without leaving its outline: inside
 * `rect`, every pixel of the bubble interior that differs from the fill (the
 * letters, their anti-aliasing, stray dots OCR boxes missed) is painted with
 * the fill. Pixels outside the bubble shape are kept, so nothing sticks out
 * of a round or grainy bubble. Returns the repaired crop of `rect`.
 */
export function cleanBubble(
  px: Pixels,
  region: BubbleRegion,
  rect: Box,
  fill: string,
  /** Size of the biggest letter: longer marks crossing the box (the bubble's own outline, where its shape was not closed) are kept. */
  maxGlyph?: number,
  /** Where other lettering of the bubble is, that stays as drawn. */
  others: Box[] = [],
): { pixels: Pixels; x: number; y: number } {
  const color = parseHex(fill);
  const x0 = Math.max(region.x, Math.floor(rect.x));
  const y0 = Math.max(region.y, Math.floor(rect.y));
  const x1 = Math.min(region.x + region.w, Math.ceil(rect.x + rect.w));
  const y1 = Math.min(region.y + region.h, Math.ceil(rect.y + rect.h));
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);
  const out = new Uint8ClampedArray(w * h * 4);
  const mask = new Uint8Array(w * h);
  const inside = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const r = y0 + y - region.y;
    const minX = region.spans[r * 2];
    const maxX = region.spans[r * 2 + 1];
    for (let x = 0; x < w; x++) {
      const si = ((y0 + y) * px.width + (x0 + x)) * 4;
      const di = (y * w + x) * 4;
      out[di] = px.data[si];
      out[di + 1] = px.data[si + 1];
      out[di + 2] = px.data[si + 2];
      out[di + 3] = 255;
      const ax = x0 + x;
      // Two pixels away from the rim: the outline of the bubble stays.
      if (minX < 0 || ax < minX + 2 || ax > maxX - 2) continue;
      inside[y * w + x] = 1;
      if (colorDistance(px.data, si, color) > 45) mask[y * w + x] = 1;
    }
  }
  if (maxGlyph) {
    leaveNotches(px, region, { x: x0, y: y0, w, h }, color, maxGlyph, inside, mask);
    keepLines(mask, w, h, maxGlyph);
  }
  const kept = others.length > 0 ? keepMarks(mask, w, h, others.map((b) => ({ x: b.x - x0, y: b.y - y0, w: b.w, h: b.h }))) : null;
  // Two to four more pixels around each letter (more for bigger lettering)
  // for the faint edge of anti-aliasing and of a soft or enlarged page:
  // with one, the outline of the letters stayed as a grey ghost of the
  // English under the translation.
  const passes = Math.max(2, Math.min(4, Math.round(Math.min(w, h) / 30)));
  for (let pass = 0; pass < passes; pass++) {
    const was = mask.slice();
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (!inside[p] || was[p]) continue;
        if ((x > 0 && was[p - 1]) || (x < w - 1 && was[p + 1]) || (y > 0 && was[p - w]) || (y < h - 1 && was[p + w])) mask[p] = 2;
      }
    }
  }
  if (kept) for (let p = 0; p < mask.length; p++) if (kept[p]) mask[p] = 0;
  // The bubble's own colour here (a shaded or tinted bubble is not the same
  // colour everywhere): the median of what is left around the letters.
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  for (let p = 0; p < mask.length; p += 3) {
    if (!inside[p] || mask[p]) continue;
    rs.push(out[p * 4]);
    gs.push(out[p * 4 + 1]);
    bs.push(out[p * 4 + 2]);
  }
  const mid = (v: number[]) => v.sort((a, b) => a - b)[Math.floor(v.length / 2)];
  const local: [number, number, number] = rs.length > 20 ? [mid(rs), mid(gs), mid(bs)] : [color[0], color[1], color[2]];
  const paint = colorDistance(new Uint8ClampedArray([...local, 255]), 0, color) < 60 ? local : [color[0], color[1], color[2]];
  // The faint grey edges of the letters, further out (spread by the page's
  // compression, they stayed as a ghost of the English): taken while they
  // are a little off the bubble's colour, next to what is erased.
  for (let pass = 0; pass < 5; pass++) {
    const was = mask.slice();
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (!inside[p] || was[p]) continue;
        if (!((x > 0 && was[p - 1]) || (x < w - 1 && was[p + 1]) || (y > 0 && was[p - w]) || (y < h - 1 && was[p + w]))) continue;
        if (!kept?.[p] && colorDistance(out, p * 4, paint) > 12) mask[p] = 2;
      }
  }
  for (let p = 0; p < mask.length; p++) {
    if (!mask[p]) continue;
    out[p * 4] = paint[0];
    out[p * 4 + 1] = paint[1];
    out[p * 4 + 2] = paint[2];
  }
  return { pixels: { data: out, width: w, height: h }, x: x0, y: y0 };
}

/**
 * Tilt of the lettering inside a region, in degrees clockwise: the angle at
 * which the ink pixels line up best in rows (projection profile). Does not
 * depend on how the OCR cut the text into lines. 0 when there is too little ink.
 */
export function textSkew(px: Pixels, region: BubbleRegion, maxAngle = 25): number {
  const { data, width: W } = px;
  const xs: number[] = [];
  const ys: number[] = [];
  const { x: bx, y: by, w: bw, h: bh } = region.inkBox;
  const step = Math.max(1, Math.round(Math.sqrt((bw * bh) / 20000)));
  for (let y = by; y < by + bh; y += step) {
    const r = y - region.y;
    const minX = region.spans[r * 2];
    const maxX = region.spans[r * 2 + 1];
    if (minX < 0) continue;
    for (let x = Math.max(bx, minX + 3); x < Math.min(bx + bw, maxX - 2); x += step) {
      if (luminance(data, (y * W + x) * 4) < 140) {
        xs.push(x - bx);
        ys.push(y - by);
      }
    }
  }
  if (xs.length < 40) return 0;
  const diag = Math.ceil(Math.hypot(bw, bh)) + 2;
  const bins = new Float64Array(diag * 2);
  let best = 0;
  let bestScore = -1;
  for (let a = -maxAngle; a <= maxAngle; a += 0.5) {
    const t = (a * Math.PI) / 180;
    const sin = Math.sin(t);
    const cos = Math.cos(t);
    bins.fill(0);
    for (let i = 0; i < xs.length; i++) {
      const v = Math.round(-xs[i] * sin + ys[i] * cos) + diag;
      bins[v]++;
    }
    // Sharp rows (all the ink of a line in few bins) give a high sum of squares.
    let score = 0;
    for (let i = 0; i < bins.length; i++) score += bins[i] * bins[i];
    if (score > bestScore + 1e-9 || (Math.abs(score - bestScore) < 1e-9 && Math.abs(a) < Math.abs(best))) {
      bestScore = score;
      best = a;
    }
  }
  return best;
}

/**
 * Letter edges of a box (strong horizontal steps of brightness), whatever
 * the colours of the letters: points of the strokes of dark, light or
 * outlined lettering drawn on the artwork.
 */
function strokePoints(px: Pixels, box: Box, across = false): { xs: number[]; ys: number[] } {
  const { data, width: W, height: H } = px;
  const x0 = Math.max(0, Math.round(box.x));
  const y0 = Math.max(0, Math.round(box.y));
  const x1 = Math.min(W - 1, Math.round(box.x + box.w));
  const y1 = Math.min(H, Math.round(box.y + box.h));
  const step = Math.max(1, Math.round(Math.sqrt(((x1 - x0) * (y1 - y0)) / 30000)));
  const xs: number[] = [];
  const ys: number[] = [];
  // `across`: steps between a pixel and the one below (the tops and feet of
  // letters, which line up along the lines), else the one beside (the sides
  // of strokes, which lean with italic letters).
  const next = across ? W * 4 : 4;
  for (let y = y0; y < y1 - (across ? 1 : 0); y += step) {
    const row: number[] = [];
    for (let x = x0; x < x1 - 1; x += step) {
      const i = (y * W + x) * 4;
      if (Math.abs(luminance(data, i) - luminance(data, i + next)) > 60) row.push(x - x0);
    }
    // A straight line across the box (the border of a panel) is no letter.
    if (across && row.length * step > (x1 - x0) * 0.5) continue;
    for (const x of row) {
      xs.push(x);
      ys.push(y - y0);
    }
  }
  return { xs, ys };
}

/**
 * Tilt of lettering drawn on the artwork (degrees, clockwise), from the
 * angle at which its strokes line up best in rows. 0 when unsure.
 */
export function boxSkew(px: Pixels, box: Box, maxAngle = 20): number {
  const { xs, ys } = strokePoints(px, box, true);
  if (xs.length < 60) return 0;
  const diag = Math.ceil(Math.hypot(box.w, box.h)) + 2;
  const bins = new Float64Array(diag * 2);
  const scoreAt = (a: number) => {
    const t = (a * Math.PI) / 180;
    const sin = Math.sin(t);
    const cos = Math.cos(t);
    bins.fill(0);
    for (let i = 0; i < xs.length; i++) bins[Math.round(-xs[i] * sin + ys[i] * cos) + diag]++;
    let score = 0;
    for (let i = 0; i < bins.length; i++) score += bins[i] * bins[i];
    return score;
  };
  const flat = scoreAt(0);
  let best = 0;
  let bestScore = flat;
  for (let a = -maxAngle; a <= maxAngle; a += 1) {
    const sc = scoreAt(a);
    if (sc > bestScore) {
      bestScore = sc;
      best = a;
    }
  }
  // Only a clear tilt: lettering set level stays level.
  return Math.abs(best) >= 3 && bestScore > flat * 1.12 ? best : 0;
}

/**
 * Slant of lettering drawn on the artwork (italic, handwriting): how far a
 * stroke leans right per pixel of height, from the shear that stands its
 * strokes up straightest. 0 when the letters stand upright.
 */
export function boxSlant(px: Pixels, box: Box, rotation = 0): number {
  const { xs, ys } = strokePoints(px, box);
  if (xs.length < 60) return 0;
  // In the frame of the tilted lines.
  const t = (-rotation * Math.PI) / 180;
  const cos = Math.cos(t);
  const sin = Math.sin(t);
  const cx = box.w / 2;
  const cy = box.h / 2;
  const u = xs.map((x, i) => (x - cx) * cos - (ys[i] - cy) * sin);
  const v = xs.map((x, i) => (x - cx) * sin + (ys[i] - cy) * cos);
  const span = Math.ceil(Math.hypot(box.w, box.h)) + 2;
  const bins = new Float64Array(span * 2);
  const scoreAt = (k: number) => {
    bins.fill(0);
    // Leaning right: the top of a stroke sits further right; undone by x + k·y.
    for (let i = 0; i < u.length; i++) bins[Math.round(u[i] + k * v[i]) + span]++;
    let score = 0;
    for (let i = 0; i < bins.length; i++) score += bins[i] * bins[i];
    return score;
  };
  const upright = scoreAt(0);
  let best = 0;
  let bestScore = upright;
  for (let k = -0.2; k <= 0.5001; k += 0.025) {
    const sc = scoreAt(k);
    if (sc > bestScore) {
      bestScore = sc;
      best = k;
    }
  }
  return Math.abs(best) >= 0.12 && bestScore > upright * 1.03 ? Math.round(best * 100) / 100 : 0;
}

/**
 * Colour inside a bubble, away from its rim and its text: the median of the
 * region's own pixels. Sampling around the text box instead picked the grey
 * of a grainy rim whenever the text came close to it.
 */
export function regionFill(px: Pixels, region: BubbleRegion): string {
  const { data, width: W } = px;
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  const step = Math.max(1, Math.round(Math.sqrt(region.area / 4000)));
  const band = Math.max(3, Math.round(Math.min(region.w, region.h) * 0.1));
  for (let r = band; r < region.h - band; r += step) {
    const minX = region.spans[r * 2];
    const maxX = region.spans[r * 2 + 1];
    if (minX < 0) continue;
    for (let x = minX + band; x <= maxX - band; x += step) {
      const i = ((region.y + r) * W + x) * 4;
      // Bright pixels only: the bubble itself, not its lettering.
      if (luminance(data, i) < 150) continue;
      rs.push(data[i]);
      gs.push(data[i + 1]);
      bs.push(data[i + 2]);
    }
  }
  if (rs.length === 0) return '#ffffff';
  return toHex([medianOf(rs), medianOf(gs), medianOf(bs)]);
}

/**
 * Grows a text box over the lines of lettering just above or below it. A
 * model's box over text drawn on the artwork (white letters with a black
 * outline on a grey drawing) sometimes holds only its first lines: the
 * last ones stayed visible under the translation. A row next to the box
 * belongs to the text when it has about as many letter edges as the rows
 * inside; a gap of more than a line ends it. At most the box's height
 * is added on each side. `box` is in the pixels of `px`.
 */
export function growToText(px: Pixels, box: Box, sideways = true): Box {
  const { data, width: W, height: H } = px;
  const x0 = Math.max(0, Math.round(box.x));
  const x1 = Math.min(W - 1, Math.round(box.x + box.w));
  const y0 = Math.max(0, Math.round(box.y));
  const y1 = Math.min(H, Math.round(box.y + box.h));
  if (x1 - x0 < 4 || y1 - y0 < 4) return box;
  const rowEdges = (y: number) => {
    let n = 0;
    for (let x = x0; x < x1; x++) {
      const i = (y * W + x) * 4;
      if (Math.abs(luminance(data, i) - luminance(data, i + 4)) > 48) n++;
    }
    return n;
  };
  const inside: number[] = [];
  for (let y = y0; y < y1; y++) inside.push(rowEdges(y));
  const lettered = inside.filter((n) => n > 0).sort((a, b) => a - b);
  if (lettered.length < 3) return box;
  // Rows of letters inside: the upper half of the rows that have edges.
  const typical = lettered[Math.floor(lettered.length * 0.6)];
  const min = Math.max(2, typical * 0.35);
  // The largest gap between lines inside the box: a line spacing.
  let gapIn = 0;
  let run = 0;
  let lines = 0;
  let letterRows = 0;
  let prev = false;
  for (const n of inside) {
    const on = n >= min;
    if (on) letterRows++;
    if (on && !prev) lines++;
    prev = on;
    run = on ? 0 : run + 1;
    gapIn = Math.max(gapIn, run);
  }
  // A box over one line tells no spacing: about a letter's height then.
  const lineH = letterRows / Math.max(1, lines);
  const maxGap = Math.max(4, Math.round(lines > 1 ? Math.min(gapIn * 1.5 + 2, box.h * 0.3) : lineH));
  // Up to the box's height, or about three more lines for a box over one line.
  const reach = Math.round(Math.max(box.h, lineH * 4));
  const extend = (from: number, step: number, limit: number) => {
    let last = from - step;
    let gap = 0;
    for (let y = from, k = 0; y >= 0 && y < H && k < limit; y += step, k++) {
      if (rowEdges(y) >= min) {
        last = y;
        gap = 0;
      } else if (++gap > maxGap) break;
    }
    return last;
  };
  const bottom = extend(y1, 1, reach) + 1;
  const top = extend(y0 - 1, -1, reach);
  const ny0 = Math.min(y0, top);
  const ny1 = Math.max(y1, bottom);
  // Then sideways: the ends of lines longer than the box ("US… ALL" left
  // visible on both sides of the translation). A column belongs to the text
  // while it holds letter edges; a gap wider than about a letter ends it.
  const colEdges = (x: number) => {
    let n = 0;
    for (let y = ny0; y < ny1; y++) {
      const i = (y * W + x) * 4;
      if (Math.abs(luminance(data, i) - luminance(data, i + 4)) > 70) n++;
    }
    return n;
  };
  const cols: number[] = [];
  for (let x = x0; x < x1; x++) cols.push(colEdges(x));
  const litCols = cols.filter((n) => n > 0).sort((a, b) => a - b);
  let nx0 = x0;
  let nx1 = x1;
  // Only on a plain background: on bricks, foliage or hatching the drawing
  // itself is full of edges like letters, and the box spread over it (and
  // over a sound effect beside the text).
  const band = Math.max(4, Math.round(Math.min((ny1 - ny0) * 0.5, lineH * 1.2)));
  let around = 0;
  let aroundRows = 0;
  for (const [a, b] of [
    [Math.max(0, ny0 - band), ny0],
    [ny1, Math.min(H - 1, ny1 + band)],
  ]) {
    for (let y = a; y < b; y++) {
      aroundRows++;
      for (let x = x0; x < x1; x++) {
        const i = (y * W + x) * 4;
        if (Math.abs(luminance(data, i) - luminance(data, i + 4)) > 70) around++;
      }
    }
  }
  const insideDensity = cols.reduce((a, n) => a + n, 0) / Math.max(1, (ny1 - ny0) * (x1 - x0));
  const aroundDensity = around / Math.max(1, aroundRows * (x1 - x0));
  // Lines not told apart (tilted lines overlapping rows): their ends neither.
  const plain = aroundRows > 0 && aroundDensity < insideDensity * 0.12 && (lines >= 2 || y1 - y0 < (x1 - x0) * 0.4);
  // Rows of the box between its lines (letters on none of them).
  const offRow: boolean[] = [];
  for (let y = ny0; y < ny1; y++) offRow.push(y < y0 || y >= y1 ? false : inside[y - y0] < min * 0.5);
  const offRows = offRow.filter(Boolean).length;
  const between = (x: number) => {
    let n = 0;
    for (let y = ny0; y < ny1; y++) {
      if (!offRow[y - ny0]) continue;
      const i = (y * W + x) * 4;
      if (Math.abs(luminance(data, i) - luminance(data, i + 4)) > 70) n++;
    }
    return n;
  };
  const beyond = (x: number) => {
    let n = 0;
    for (const [a, b] of [
      [Math.max(0, ny0 - band), ny0],
      [ny1, Math.min(H, ny1 + band)],
    ]) {
      for (let y = a; y < b; y++) {
        const i = (y * W + x) * 4;
        if (Math.abs(luminance(data, i) - luminance(data, i + 4)) > 70) n++;
      }
    }
    return n;
  };
  // A column of the text: its ink stays on the lines, not above or below
  // them (a sound effect, hair, a drawn edge) nor as much between them
  // (foliage, bricks, hatching).
  const textLike = (x: number, n: number) =>
    beyond(x) <= Math.max(4, n * 0.8) && !(offRows >= 3 && between(x) >= 3 && between(x) > n * 0.5 * (offRows / (ny1 - ny0)));
  if (sideways && plain && litCols.length > 3) {
    const colMin = Math.max(2, litCols[Math.floor(litCols.length * 0.5)] * 0.3);
    const colMax = Math.max(colMin * 2, litCols[Math.floor(litCols.length * 0.9)] * 2.5);
    const gapX = Math.max(4, Math.round(lineH * 1.4));
    // The model's box sometimes holds only the first half of the lines.
    const reachX = Math.round(Math.max(box.w * 1.2, lineH * 10));
    const side = (from: number, step: number) => {
      let last = from - step;
      let gap = 0;
      for (let x = from, k = 0; x >= 0 && x < W - 1 && k < reachX; x += step, k++) {
        const n = colEdges(x);
        // Far more edges than a column of the text: a big drawn sound effect next to it.
        if (n > colMax) break;
        // Ink that goes on above or below the lines (a sound effect, hair, a
        // drawn edge beside the text): not the end of a line of it.
        if (n >= colMin && !textLike(x, n)) break;
        if (n >= colMin) {
          last = x;
          gap = 0;
        } else if (++gap > gapX) break;
      }
      return last;
    };
    nx0 = Math.min(x0, side(x0 - 1, -1));
    nx1 = Math.max(x1, side(x1, 1) + 1);
  }
  // The model's box also over something else beside the text (a sound
  // effect): its edge columns that are not text are left out, as long as
  // most of the box stays.
  if (sideways && plain && litCols.length > 3 && nx0 === x0 && nx1 === x1) {
    const colMin = Math.max(2, litCols[Math.floor(litCols.length * 0.5)] * 0.3);
    const strayCol = (x: number) => {
      const n = cols[x - x0];
      return n >= colMin && !textLike(x, n);
    };
    const keep = Math.round((x1 - x0) * 0.5);
    const trim = (from: number, step: number) => {
      let last = from;
      let quiet = 0;
      for (let x = from, k = 0; k < x1 - x0 - keep; x += step, k++) {
        if (strayCol(x)) {
          last = x + step;
          quiet = 0;
        } else if (cols[x - x0] >= colMin && ++quiet > 3) break;
      }
      return last;
    };
    nx0 = trim(x0, 1);
    nx1 = trim(x1 - 1, -1) + 1;
    if (nx1 - nx0 < keep) {
      nx0 = x0;
      nx1 = x1;
    }
  }
  if (ny0 === y0 && ny1 === y1 && nx0 === x0 && nx1 === x1) return box;
  return { x: nx0, y: ny0, w: nx1 - nx0, h: ny1 - ny0 };
}

/**
 * Moves a text box onto the lettering it is meant to cover. Vision models
 * often place boxes of signs, screens and game chats a line too high or
 * too low: the translation then sat next to the original, which stayed
 * visible. The box keeps its size and slides (by up to about its height)
 * to where the most letter edges are; it stays put when nothing clearly
 * better is found. `box` is in the pixels of `px`.
 */
export function snapToText(
  px: Pixels,
  box: Box,
  /** How far to look: in box heights vertically, in box widths sideways. */
  reach: { y?: number; x?: number; minY?: number } = {},
): Box & { found: boolean } {
  const { data, width: W, height: H } = px;
  const bw = Math.max(2, Math.round(box.w));
  const bh = Math.max(2, Math.round(box.h));
  if (bw >= W || bh >= H) return { ...box, found: false };
  const reachY = Math.round(Math.max(4, reach.minY ?? 0, box.h * (reach.y ?? 1.2)));
  const reachX = Math.round(box.w * (reach.x ?? 0.3));
  // Strong horizontal steps of brightness: the strokes of letters.
  const edge = (x: number, y: number) => {
    const i = (y * W + x) * 4;
    return Math.abs(luminance(data, i) - luminance(data, i + 4)) > 48 ? 1 : 0;
  };
  /** Best start of a window of `len` along one axis (`limit` long, `cross` wide), and its share of letter edges. */
  const slide = (
    from: number,
    to: number,
    len: number,
    start: number,
    limit: number,
    cross: number,
    count: (pos: number) => number,
    gain: number,
  ): { pos: number; density: number } => {
    const lo = Math.max(0, from);
    const hi = Math.min(to, limit - 1);
    const n = hi - lo + 1;
    if (n <= len) return { pos: start, density: 0 };
    const sums = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) sums[i + 1] = sums[i] + count(lo + i);
    const at = (pos: number) => sums[Math.min(n, pos - lo + len)] - sums[Math.max(0, pos - lo)];
    const here = at(Math.min(Math.max(start, lo), hi - len + 1));
    let best = start;
    let bestScore = here;
    for (let pos = lo; pos + len - 1 <= hi; pos++) {
      // A small preference for staying close: two lines of a chat keep their own box.
      const score = at(pos) * (1 - (0.12 * Math.abs(pos - start)) / Math.max(len, reachY / 2));
      if (score > bestScore) {
        bestScore = score;
        best = pos;
      }
    }
    // Only a clearly better place, with real lettering in it.
    const density = at(best) / (len * cross);
    if (bestScore > here * gain && density > 0.03) return { pos: best, density };
    return { pos: start, density: here / (len * cross) };
  };
  const x0 = Math.max(0, Math.round(box.x));
  const x1 = Math.min(W - 2, Math.round(box.x + box.w));
  const v = slide(Math.round(box.y) - reachY, Math.round(box.y + box.h) + reachY, bh, Math.round(box.y), H, bw, (y) => {
    let c = 0;
    for (let x = x0; x <= x1; x++) c += edge(x, y);
    return c;
  }, 1.3);
  const y0 = Math.max(0, v.pos);
  const y1 = Math.min(H - 1, v.pos + bh - 1);
  const h = slide(Math.round(box.x) - reachX, Math.round(box.x + box.w) + reachX, bw, Math.round(box.x), W, bh, (x) => {
    if (x >= W - 1) return 0;
    let c = 0;
    for (let y = y0; y <= y1; y++) c += edge(x, y);
    return c;
  }, 1.08);
  return { x: h.pos, y: v.pos, w: box.w, h: box.h, found: Math.max(v.density, h.density) > 0.03 };
}

/**
 * The shift that brings a model's boxes onto the letters, as a function of
 * the position: `measured` pairs (where the box was, how far the letters
 * really are). A straight line is fitted so that both a constant offset and
 * a scale error (boxes drifting more and more down the image) are fixed;
 * readings that disagree with the others are left out.
 */
export function fitShift(measured: { at: number; shift: number }[]): (at: number) => number {
  if (measured.length === 0) return () => 0;
  const median = (v: number[]) => {
    const s = v.slice().sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  };
  if (measured.length < 3) {
    const m = median(measured.map((p) => p.shift));
    return () => m;
  }
  const line = (pts: typeof measured) => {
    const n = pts.length;
    const mx = pts.reduce((a, p) => a + p.at, 0) / n;
    const my = pts.reduce((a, p) => a + p.shift, 0) / n;
    let num = 0;
    let den = 0;
    for (const p of pts) {
      num += (p.at - mx) * (p.shift - my);
      den += (p.at - mx) ** 2;
    }
    // A scale error of more than 30 % is not a model's habit: keep the offset only.
    const slope = den > 0 && Math.abs(num / den) < 0.3 ? num / den : 0;
    return { slope, base: my - slope * mx };
  };
  // Readings far from the others (a box snapped onto the wrong text) are dropped first.
  const mid = median(measured.map((p) => p.shift));
  const spread = median(measured.map((p) => Math.abs(p.shift - mid)));
  const kept = measured.filter((p) => Math.abs(p.shift - mid) <= Math.max(6, spread * 3));
  // Too few agreeing readings: the median offset is safer than a line.
  if (kept.length < 3) return () => mid;
  const fit = line(kept);
  return (at) => fit.base + fit.slope * at;
}

/**
 * Blocks of lettering on the page, found without the AI: small dark marks
 * (letters) on light paper, side by side on lines, lines stacked into a
 * block. Works whether or not the bubble around them was recognised (a
 * bubble touching the white margin of the page is not) and ignores drawn
 * sound effects (letters far too big) and the artwork (no light paper
 * around). Boxes in the pixels of `px`.
 */
export function findTextBlocks(px: Pixels): Box[] {
  return blocksOfMarks(letterMarks(px, false, 185), px.width * 0.045);
}

/**
 * Blocks of lettering that `findTextBlocks` does not see: light letters on
 * something dark (a black box, a night sky, a black outline around white
 * letters), and big ones (a shout across a panel). The drawing holds many
 * light specks: only rows of marks of one height, side by side on a line, are
 * taken.
 */
export function findBareText(px: Pixels): { light: TextBlock[]; big: TextBlock[] } {
  const W = px.width;
  const light = letterMarks(px, true, 150);
  const dark = letterMarks(px, false, 165);
  return { light: blocksOfMarks(light, W * 0.045, true), big: [...blocksOfMarks(light, W * 0.09, true, W * 0.03), ...blocksOfMarks(dark, W * 0.09, true, W * 0.03)] };
}

/**
 * Short cries on an even ground ("RUN!!" on a black panel), which the finders
 * above leave out: three marks in a row are too little to be told from the
 * drawing, unless there is nothing around them.
 */
export function findCries(px: Pixels): TextBlock[] {
  const W = px.width;
  const out: TextBlock[] = [];
  for (const light of [false, true]) {
    const marks = letterMarks(px, light, 165);
    for (const b of blocksOfMarks(marks, W * 0.09)) {
      if (b.lines !== 1 || b.h < W * 0.02 || b.marks > 14) continue;
      const on = marks.filter((m) => m.x >= b.x && m.y >= b.y && m.x + m.w <= b.x + b.w && m.y + m.h <= b.y + b.h);
      // The letters, and the strokes of "!" and "?" beside them: from one line at the top.
      const tall = on.filter((m) => m.h >= b.h * 0.55);
      const letters = tall.filter((m) => m.h >= b.h * 0.85 && m.w >= m.h * 0.3 && m.w <= m.h * 1.5);
      if (letters.length < 2 || tall.length < 3 || tall.some((m) => m.y - b.y > b.h * 0.15)) continue;
      // Nothing right around them, nor half a letter away.
      if (sampleBackground(px, b, 3).uniformity < 0.97 || sampleBackground(px, b, Math.round(b.h * 0.5)).uniformity < 0.97) continue;
      out.push(b);
    }
  }
  return out;
}

export interface TextBlock extends Box {
  /** Marks it is made of (letters, more or less). */
  marks: number;
  lines: number;
}

/** The letters of a text alone, black on white (see lettersAlone). */
export interface LettersAlone {
  pixels: Pixels;
  /** Where these pixels are on the page. */
  x: number;
  y: number;
  /** The box of the letters themselves, on the page. */
  box: Box;
  /** Marks the size of a letter. */
  letters: number;
  /** Height of the capitals. */
  letter: number;
  /** Tilt of the lines in degrees, clockwise; 0 when they are level. */
  angle: number;
}

/** A mark, the pixels it is made of, how thick its strokes are and how dark it is at its darkest. */
type Mark = Box & { path: Int32Array; stroke: number; tone: number };

/**
 * The letters of the text seen at `block`, alone, black on white: what a
 * reader of printed pages wants. White letters on a drawing, on someone's
 * clothes or on a sign were skipped, or read with bits of what is behind.
 * The rows are followed to both ends (a letter that touches the drawing cut
 * them), level or not, and only what stands on them is taken. Null when there
 * is no row. Boxes in the pixels of `px`.
 */
export function lettersAlone(px: Pixels, block: TextBlock, light: boolean): LettersAlone | null {
  const line = block.h / block.lines;
  const x0 = Math.max(0, Math.floor(block.x - line * 14));
  const y0 = Math.max(0, Math.floor(block.y - line * 4));
  const w = Math.min(px.width, Math.ceil(block.x + block.w + line * 14)) - x0;
  const h = Math.min(px.height, Math.ceil(block.y + block.h + line * 4)) - y0;
  if (w < 8 || h < 8) return null;
  const crop = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) crop.set(px.data.subarray(((y0 + y) * px.width + x0) * 4, ((y0 + y) * px.width + x0 + w) * 4), y * w * 4);
  const lum = (p: number) => (light ? 255 - luminance(crop, p * 4) : luminance(crop, p * 4));
  const all: Mark[] = [];
  letterMarks({ data: crop, width: w, height: h }, light, 120, px.width, (m, pixels, n) => {
    const path = pixels.slice(0, n);
    let edge = 0;
    let tone = 255;
    for (const p of path) {
      if (p < w || p >= w * (h - 1) || [p - 1, p + 1, p - w, p + w].some((q) => lum(q) >= 110)) edge++;
      tone = Math.min(tone, lum(p));
    }
    all.push({ ...m, path, stroke: (2 * n) / Math.max(1, edge), tone });
  });

  // The letters seen: their height, their colour and how thick they are drawn.
  const within = (m: Box) => {
    const cx = x0 + m.x + m.w / 2;
    const cy = y0 + m.y + m.h / 2;
    return cx >= block.x && cx <= block.x + block.w && cy >= block.y && cy <= block.y + block.h;
  };
  const middle = (values: number[]) => [...values].sort((p, q) => p - q)[values.length >> 1];
  const seen = all.filter((m) => within(m) && m.h >= line * 0.35);
  if (seen.length < 3) return null;
  const letter = middle(seen.map((m) => m.h));
  const thick = middle(seen.map((m) => m.stroke));
  const tone = middle(seen.map((m) => m.tone)) + 40;
  // (The strokes of the drawing are thinner, thicker or of another colour.)
  const inked = all.filter((m) => m.tone <= tone && m.stroke <= thick * 2);
  const letters = inked.filter((m) => m.h >= letter * 0.7 && m.h <= letter * 1.35 && m.stroke >= thick * 0.5);
  const start = letters.filter(within);
  if (start.length < 3) return null;

  // The line they are on, letter by letter to both ends: level, or tilted.
  const slope = slopeOfRow(letters, start, letter);
  const foot = (m: Box) => m.y + m.h - slope * (m.x + m.w / 2);
  const rows: { feet: number[]; from: number; to: number }[] = [];
  const rowOf = (m: Box) => rows.find((r) => Math.abs(middle(r.feet) - foot(m)) <= letter * 0.4);
  for (const m of [...start].sort((p, q) => foot(p) - foot(q))) {
    const row = rowOf(m);
    if (row) {
      row.feet.push(foot(m));
      row.from = Math.min(row.from, m.x);
      row.to = Math.max(row.to, m.x + m.w);
    } else rows.push({ feet: [foot(m)], from: m.x, to: m.x + m.w });
  }
  // Tilted lines are only seen in pieces: the ones above and below with them.
  if (slope) {
    for (let k = 0; k < rows.length && rows.length < 12; k++) {
      const r = rows[k];
      if (r.feet.length < 2) continue;
      const base = middle(r.feet);
      const middleX = (r.from + r.to) / 2;
      for (const side of [-1, 1]) {
        const near = letters.filter((m) => {
          const d = (foot(m) - base) * side;
          return d > letter * 1.05 && d < letter * 2.1 && m.x + m.w > r.from - letter && m.x < r.to + letter && !rowOf(m);
        });
        if (near.length < 2) continue;
        const next = near.reduce((p, q) => (Math.abs(q.x - middleX) < Math.abs(p.x - middleX) ? q : p));
        const same = near.filter((m) => Math.abs(foot(m) - foot(next)) <= letter * 0.4);
        if (same.length >= 2) rows.push({ feet: same.map(foot), from: next.x, to: next.x + next.w });
      }
    }
  }
  const taken = new Set<Mark>();
  for (const r of rows) {
    if (r.feet.length < 2) continue;
    const base = middle(r.feet);
    const on = letters.filter((m) => Math.abs(foot(m) - base) <= letter * 0.4);
    // A space, not more, between two letters.
    for (let grew = true; grew; ) {
      grew = false;
      for (const m of on) {
        if (m.x < r.from && m.x + m.w >= r.from - letter * 1.1) (r.from = m.x), (grew = true);
        if (m.x + m.w > r.to && m.x <= r.to + letter * 1.1) (r.to = m.x + m.w), (grew = true);
      }
    }
    for (const m of on) if (m.x >= r.from && m.x + m.w <= r.to) taken.add(m);
    // The points, commas and dots beside them.
    for (const m of inked) {
      if (m.h >= letter * 0.7) continue;
      if (m.x + m.w < r.from - letter * 0.5 || m.x > r.to + letter * 0.9) continue;
      const above = base - foot(m);
      if (above >= -letter * 0.4 && above + m.h <= letter * 1.35) taken.add(m);
    }
  }
  const count = letters.filter((m) => taken.has(m)).length;
  if (count < 3) return null;
  const marks = [...taken];
  const bx0 = Math.min(...marks.map((m) => m.x));
  const by0 = Math.min(...marks.map((m) => m.y));
  const bx1 = Math.max(...marks.map((m) => m.x + m.w));
  const by1 = Math.max(...marks.map((m) => m.y + m.h));

  const pad = Math.max(6, Math.round(letter * 0.7));
  const ow = bx1 - bx0 + pad * 2;
  const oh = by1 - by0 + pad * 2;
  const out = new Uint8ClampedArray(ow * oh * 4).fill(255);
  const put = (p: number, value: number) => {
    const x = (p % w) - bx0 + pad;
    const y = Math.floor(p / w) - by0 + pad;
    if (x < 0 || y < 0 || x >= ow || y >= oh) return;
    const i = (y * ow + x) * 4;
    out[i] = out[i + 1] = out[i + 2] = Math.min(out[i], value);
  };
  for (const m of marks)
    for (const p of m.path) {
      put(p, Math.max(0, lum(p) - 40));
      // Its soft edge.
      for (const q of [p - 1, p + 1, p - w, p + w]) if (q >= 0 && q < w * h) put(q, Math.max(110, lum(q)));
    }
  return {
    pixels: { data: out, width: ow, height: oh },
    x: x0 + bx0 - pad,
    y: y0 + by0 - pad,
    box: { x: x0 + bx0, y: y0 + by0, w: bx1 - bx0, h: by1 - by0 },
    letters: count,
    letter,
    angle: Math.round(((Math.atan(slope) * 180) / Math.PI) * 10) / 10,
  };
}

/** The letter that comes after `m` on its line (before it for `side` -1), level or tilted. */
function nextLetter(letters: Box[], m: Box, side: 1 | -1, letter: number): Box | undefined {
  let next: Box | undefined;
  let least = Infinity;
  for (const c of letters) {
    const dx = (c.x + c.w / 2 - (m.x + m.w / 2)) * side;
    if (dx <= 0 || dx > letter * 4) continue;
    const gap = side > 0 ? c.x - (m.x + m.w) : m.x - (c.x + c.w);
    const dy = Math.abs(c.y + c.h - (m.y + m.h));
    if (gap > letter * 1.1 || gap < -letter * 0.3 || dy > dx * 0.4 + letter * 0.12) continue;
    const d = dx + dy * 2;
    if (d < least) {
      least = d;
      next = c;
    }
  }
  return next;
}

/** Slope of the line the feet of these letters are on; undefined when they are not on one line. */
function slopeOf(row: Box[], letter: number): number | undefined {
  const n = row.length;
  const xs = row.map((m) => m.x + m.w / 2);
  const ys = row.map((m) => m.y + m.h);
  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
  }
  const slope = sxx > 0 ? sxy / sxx : 0;
  const off = Math.sqrt(xs.reduce((s, x, i) => s + (ys[i] - my - slope * (x - mx)) ** 2, 0) / n);
  return off <= letter * 0.15 ? slope : undefined;
}

/** Slope from which a line is tilted: under it, letters of uneven feet. */
const TILTED = 0.044;

/**
 * Slope of the line the letters of `start` are on, followed from letter to
 * letter: the feet of the letters of a tilted line go down (or up) evenly.
 * 0 when they are level, or do not make one line.
 */
function slopeOfRow(letters: Box[], start: Box[], letter: number): number {
  let best: Box[] = [];
  for (const first of start) {
    if (best.includes(first)) continue;
    const chain = [first];
    for (const side of [1, -1] as const) {
      for (let m: Box | undefined = first; chain.length < 80; chain.push(m)) {
        m = nextLetter(letters, m, side, letter);
        if (!m || chain.includes(m)) break;
      }
    }
    if (chain.length > best.length) best = chain;
  }
  const slope = best.length >= 5 ? (slopeOf(best, letter) ?? 0) : 0;
  return Math.abs(slope) >= TILTED ? slope : 0;
}

/**
 * Tilted lines of letters (a sign seen from the side, the cover of a book, a
 * shout), of which the finders of level rows see nothing: the middle of each,
 * from which `lettersAlone` finds the rest.
 */
export function findTiltedText(px: Pixels): TextBlock[] {
  const out: TextBlock[] = [];
  for (const light of [false, true]) {
    const marks = letterMarks(px, light, 120).filter((m) => m.h >= 9 && m.w <= m.h * 1.8);
    marks.sort((a, b) => a.x - b.x);
    const used = new Set<Box>();
    for (let i = 0; i < marks.length; i++) {
      if (used.has(marks[i])) continue;
      const chain = [marks[i]];
      for (let j = i; chain.length < 80; ) {
        const m = marks[j];
        // Those just after it, from left to right.
        const after: Box[] = [];
        for (let k = j + 1; k < marks.length && marks[k].x <= m.x + m.w + m.h * 1.3; k++) if (marks[k].h >= m.h * 0.72 && marks[k].h <= m.h * 1.4) after.push(marks[k]);
        const next = nextLetter(after, m, 1, m.h);
        if (!next || used.has(next)) break;
        chain.push(next);
        j = marks.indexOf(next, j + 1);
      }
      if (chain.length < 6) continue;
      const letter = [...chain].sort((a, b) => a.h - b.h)[chain.length >> 1].h;
      const slope = slopeOf(chain, letter);
      if (slope === undefined || Math.abs(slope) < TILTED) continue;
      // Letters are of different widths; windows, teeth and scales are not.
      const widths = chain.map((m) => m.w).sort((a, b) => a - b);
      if (widths[widths.length - 1] < widths[0] * 1.25) continue;
      for (const m of chain) used.add(m);
      const from = Math.max(0, (chain.length >> 1) - 2);
      const piece = chain.slice(from, from + 4);
      const x = Math.min(...piece.map((m) => m.x));
      const y = Math.min(...piece.map((m) => m.y));
      out.push({ x, y, w: Math.max(...piece.map((m) => m.x + m.w)) - x, h: Math.max(...piece.map((m) => m.y + m.h)) - y, marks: piece.length, lines: 1 });
    }
  }
  return out;
}

/**
 * Marks the size of letters, dark on light or (`light`) light on dark, with
 * what is around them at least `ring` light (or dark). `pageW`: the width of
 * the page the pixels are cut from. `onMark` is given the pixels of each.
 */
function letterMarks(px: Pixels, light: boolean, ringMin: number, pageW = px.width, onMark?: (box: Box, path: Int32Array, n: number) => void): Box[] {
  const { data, width: W, height: H } = px;
  const path = onMark ? new Int32Array(W * H) : undefined;
  const lum = new Uint8Array(W * H);
  for (let p = 0, i = 0; p < lum.length; p++, i += 4) lum[p] = light ? 255 - luminance(data, i) : luminance(data, i);
  const seen = new Uint8Array(W * H);
  const stack = new Int32Array(W * H);
  const minH = Math.max(3, Math.round(pageW * 0.006));
  const maxH = Math.max(12, Math.round(pageW * 0.09));
  const marks: Box[] = [];
  for (let start = 0; start < lum.length; start++) {
    if (seen[start] || lum[start] >= 110) continue;
    let sp = 0;
    stack[sp++] = start;
    seen[start] = 1;
    let x0 = W, y0 = H, x1 = 0, y1 = 0, n = 0;
    let big = false;
    while (sp > 0) {
      const p = stack[--sp];
      const x = p % W;
      const y = (p - x) / W;
      if (path) path[n] = p;
      n++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (x1 - x0 > maxH * 3 || y1 - y0 > maxH * 2) big = true; // artwork: keep flooding, then drop
      if (x > 0 && !seen[p - 1] && lum[p - 1] < 110) { seen[p - 1] = 1; stack[sp++] = p - 1; }
      if (x < W - 1 && !seen[p + 1] && lum[p + 1] < 110) { seen[p + 1] = 1; stack[sp++] = p + 1; }
      if (y > 0 && !seen[p - W] && lum[p - W] < 110) { seen[p - W] = 1; stack[sp++] = p - W; }
      if (y < H - 1 && !seen[p + W] && lum[p + W] < 110) { seen[p + W] = 1; stack[sp++] = p + W; }
    }
    const h = y1 - y0 + 1;
    const w = x1 - x0 + 1;
    // Dots ("...") are kept: small but square.
    if (big || h > maxH || w > maxH * 1.6 || (h < minH && !(h >= 2 && w >= 2 && w <= h * 2))) continue;
    // Letters sit on paper: the ring around the mark is light.
    let ring = 0;
    let ringN = 0;
    const rx0 = Math.max(0, x0 - 2), rx1 = Math.min(W - 1, x1 + 2), ry0 = Math.max(0, y0 - 2), ry1 = Math.min(H - 1, y1 + 2);
    for (let x = rx0; x <= rx1; x++) {
      ring += lum[ry0 * W + x] + lum[ry1 * W + x];
      ringN += 2;
    }
    for (let y = ry0; y <= ry1; y++) {
      ring += lum[y * W + rx0] + lum[y * W + rx1];
      ringN += 2;
    }
    if (ring / ringN < ringMin || n < 3) continue;
    marks.push({ x: x0, y: y0, w, h });
    onMark?.(marks[marks.length - 1], path!, n);
  }
  return marks.sort((a, b) => a.y - b.y || a.x - b.x);
}

/**
 * Marks put together into lines, and lines into blocks. `strict` keeps only
 * lines that can be nothing but lettering: four letters or more of one height,
 * on one line. `minH`: the smallest letters looked for.
 */
function blocksOfMarks(all: Box[], maxH: number, strict = false, minH = 0): TextBlock[] {
  maxH = Math.max(12, Math.round(maxH));
  const marks = all.filter((m) => m.h <= maxH && m.w <= maxH * 1.6);
  // A row told by its letters is read from left to right: from the top down,
  // the letters a pixel taller than the others began rows of their own.
  if (strict) marks.sort((a, b) => a.x - b.x);
  // Marks into lines: overlapping heights, small horizontal gap.
  const lines: (Box & { count: number; marks: Box[] })[] = [];
  const joined = (l: Box, m: Box) => {
    const overlap = Math.min(l.y + l.h, m.y + m.h) - Math.max(l.y, m.y);
    const gap = Math.max(m.x - (l.x + l.w), l.x - (m.x + m.w));
    const tall = Math.max(l.h, m.h);
    if (overlap < Math.min(l.h, m.h) * 0.4 || gap > tall * 1.4) return false;
    // Wider apart than words are: only on the very same row. The lines of two
    // bubbles drawn joined face each other a little higher or lower, and the
    // last letter of one went to the text of the other.
    return strict || gap <= tall * 0.8 || Math.abs(l.y - m.y) <= tall * 0.2 || Math.abs(l.y + l.h - m.y - m.h) <= tall * 0.2;
  };
  for (const m of marks) {
    const joins = (l: Box) => joined(l, m);
    let line = strict ? undefined : lines.find(joins);
    if (strict) {
      // Of the rows it may belong to, the one whose last letter it stands next to.
      let least = Infinity;
      for (const l of lines) {
        if (!joins(l)) continue;
        const last = l.marks[l.marks.length - 1];
        const d = Math.abs(last.y + last.h / 2 - (m.y + m.h / 2)) * 2 + Math.max(0, m.x - (last.x + last.w));
        if (d < least) {
          least = d;
          line = l;
        }
      }
    }
    if (line) {
      const x1 = Math.max(line.x + line.w, m.x + m.w);
      const y1 = Math.max(line.y + line.h, m.y + m.h);
      line.x = Math.min(line.x, m.x);
      line.y = Math.min(line.y, m.y);
      line.w = x1 - line.x;
      line.h = y1 - line.y;
      line.count++;
      line.marks.push(m);
    } else lines.push({ ...m, count: 1, marks: [m] });
  }
  if (strict) {
    const sure = lines.filter((l) => isRowOfLetters(l.marks, minH));
    lines.splice(0, lines.length, ...sure);
  } else {
    // A row begun twice: a letter a pixel higher than the others was met
    // before those that link it to the row, and stayed alone.
    for (let i = 0; i < lines.length; i++) {
      for (let j = i + 1; j < lines.length; j++) {
        const [a, b] = [lines[i], lines[j]];
        if (!joined(a, b)) continue;
        const x1 = Math.max(a.x + a.w, b.x + b.w);
        const y1 = Math.max(a.y + a.h, b.y + b.h);
        a.x = Math.min(a.x, b.x);
        a.y = Math.min(a.y, b.y);
        a.w = x1 - a.x;
        a.h = y1 - a.y;
        a.count += b.count;
        a.marks.push(...b.marks);
        lines.splice(j, 1);
        j = i;
      }
    }
  }
  // Lines into blocks: stacked closely, overlapping horizontally.
  const blocks: (Box & { count: number; lines: number; tall: number[] })[] = [];
  for (const l of lines.filter((x) => x.count >= 2).sort((a, b) => a.y - b.y)) {
    const block = blocks.find((b) => {
      const gap = l.y - (b.y + b.h);
      const overlap = Math.min(b.x + b.w, l.x + l.w) - Math.max(b.x, l.x);
      return gap <= l.h * 1.2 && gap >= -l.h && overlap > Math.min(b.w, l.w) * 0.3;
    });
    if (block) {
      const x1 = Math.max(block.x + block.w, l.x + l.w);
      const y1 = Math.max(block.y + block.h, l.y + l.h);
      block.x = Math.min(block.x, l.x);
      block.y = Math.min(block.y, l.y);
      block.w = x1 - block.x;
      block.h = y1 - block.y;
      block.count += l.count;
      block.lines++;
      block.tall.push(l.h);
    } else blocks.push({ ...l, lines: 1, tall: [l.h] });
  }
  if (!strict) {
    // A letter alone on its row ("I", "?") or a row of dots, right above or
    // below a text: a line of it. Left out, it stayed in English beside the
    // translation.
    // (Three dots were taken for a text of their own.)
    const itself = (l: Box) => blocks.find((b) => b.lines === 1 && b.x === l.x && b.y === l.y && b.w === l.w && b.h === l.h);
    const loose = lines.filter((l) => itself(l) || !blocks.some((b) => l.x >= b.x && l.x + l.w <= b.x + b.w && l.y >= b.y && l.y + l.h <= b.y + b.h));
    for (let round = 0; round < 2; round++) {
      for (const l of loose) {
        const mid = l.x + l.w / 2;
        const own = itself(l);
        const near = blocks.find((b) => {
          if (b === own || b.count < 3 || (l.y >= b.y && l.y + l.h <= b.y + b.h) || mid < b.x || mid > b.x + b.w) return false;
          const letter = [...b.tall].sort((p, q) => p - q)[b.tall.length >> 1];
          const gap = Math.max(l.y - (b.y + b.h), b.y - (l.y + l.h));
          const dots = l.count >= 2 && l.count <= 6 && l.h <= letter * 0.4 && l.w <= letter * 3;
          const alone = l.count === 1 && l.h >= letter * 0.65 && l.h <= letter * 1.4 && l.w <= letter * 1.2;
          // (Dots lie at the foot of their row: further from the line above it.)
          return gap >= -letter * 0.2 && ((alone && gap <= letter * 1.1) || (dots && gap <= letter * (l.y > b.y ? 1.7 : 1.1)));
        });
        if (!near) continue;
        const x1 = Math.max(near.x + near.w, l.x + l.w);
        const y1 = Math.max(near.y + near.h, l.y + l.h);
        near.x = Math.min(near.x, l.x);
        near.y = Math.min(near.y, l.y);
        near.w = x1 - near.x;
        near.h = y1 - near.y;
        near.count += l.count;
        near.lines++;
        if (own) blocks.splice(blocks.indexOf(own), 1);
      }
    }
  }
  // A word at least: three marks ("I…" included).
  return blocks.filter((b) => b.count >= 3).map(({ x, y, w, h, count, lines: n }) => ({ x, y, w, h, marks: count, lines: n }));
}

/** Marks that can only be a row of letters: most of one height, standing on one line, close to one another. */
function isRowOfLetters(marks: Box[], minH: number): boolean {
  if (marks.length < 4) return false;
  const heights = marks.map((m) => m.h).sort((a, b) => a - b);
  // The height of the letters: small marks (dots, commas) aside.
  const tall = heights.filter((h) => h >= heights[heights.length - 1] * 0.45);
  const typical = tall[tall.length >> 1];
  if (typical < Math.max(6, minH)) return false;
  const letters = marks.filter((m) => m.h >= typical * 0.8 && m.h <= typical * 1.25).sort((a, b) => a.x - b.x);
  if (letters.length < 4 || letters.length < marks.length * 0.5) return false;
  const feet = letters.map((m) => m.y + m.h).sort((a, b) => a - b);
  const foot = feet[feet.length >> 1];
  if (letters.filter((m) => Math.abs(m.y + m.h - foot) <= typical * 0.16).length < letters.length * 0.75) return false;
  // Letters are about as wide as they are tall, and their widths differ (not a fence, nor windows).
  const widths = letters.map((m) => m.w / m.h);
  const wide = widths.filter((w) => w >= 0.12 && w <= 1.5).length;
  if (wide < letters.length * 0.8) return false;
  let gaps = 0;
  for (let k = 1; k < letters.length; k++) if (letters[k].x - (letters[k - 1].x + letters[k - 1].w) <= typical * 1.1) gaps++;
  return gaps >= (letters.length - 1) * 0.75;
}

/**
 * Height of the letters of the lines of text inside `box`, in pixels of
 * `px`: the rows that hold ink are grouped into lines and a low quartile of
 * their heights is taken (two lines that touch count as one tall line).
 * 0 when no line is found. `tinted`: coloured lettering instead of dark.
 */
export function letterHeight(px: Pixels, box: Box, tinted = false): number {
  const { data, width: W, height: H } = px;
  const x0 = Math.max(0, Math.round(box.x));
  const x1 = Math.min(W, Math.round(box.x + box.w));
  const y0 = Math.max(0, Math.round(box.y));
  const y1 = Math.min(H, Math.round(box.y + box.h));
  const runs: number[] = [];
  const edgeRuns: boolean[] = [];
  let start = -1;
  for (let y = y0; y <= y1; y++) {
    let ink = false;
    if (y < y1) {
      for (let x = x0; x < x1 && !ink; x++) {
        const i = (y * W + x) * 4;
        ink = tinted ? isTint(data, i) : luminance(data, i) < 128;
      }
    }
    if (ink && start < 0) start = y;
    if (!ink && start >= 0) {
      if (y - start >= 4) {
        runs.push(y - start);
        // Cut by the box and short: shading or a line half in it, not a line of letters.
        edgeRuns.push(start === y0 || y === y1);
      }
      start = -1;
    }
  }
  if (runs.length === 0) return 0;
  const longest = Math.max(...runs);
  const whole = runs.filter((r, k) => !edgeRuns[k] || r >= longest * 0.6);
  let pool = whole.length > 0 ? whole : runs;
  // Bits of punctuation alone on their rows (an apostrophe, the dot of an
  // italic "!") are not lines of letters.
  const median = [...pool].sort((a, b) => a - b)[Math.floor(pool.length / 2)];
  if (pool.some((r) => r >= median * 0.5)) pool = pool.filter((r) => r >= median * 0.5);
  pool.sort((a, b) => a - b);
  return pool[Math.floor((pool.length - 1) * 0.25)];
}

/**
 * Height of the letters of lettering drawn over the artwork, where nearly
 * every row of the box holds some dark pixel (the drawing, a bubble's rim)
 * and `letterHeight` only sees one tall run: the bands of rows rich in
 * letter edges, the lines being separated by rows with far fewer. 0 when no
 * such bands are found.
 */
export function letterHeightByEdges(px: Pixels, box: Box): number {
  const { data, width: W, height: H } = px;
  const x0 = Math.max(0, Math.round(box.x));
  const x1 = Math.min(W - 1, Math.round(box.x + box.w));
  const y0 = Math.max(0, Math.round(box.y));
  const y1 = Math.min(H, Math.round(box.y + box.h));
  if (x1 - x0 < 4 || y1 - y0 < 6) return 0;
  const rows: number[] = [];
  for (let y = y0; y < y1; y++) {
    let n = 0;
    for (let x = x0; x < x1; x++) {
      const i = (y * W + x) * 4;
      if (Math.abs(luminance(data, i) - luminance(data, i + 4)) > 48) n++;
    }
    rows.push(n);
  }
  const sorted = [...rows].sort((a, b) => a - b);
  const high = sorted[Math.floor(sorted.length * 0.8)];
  if (high < 4) return 0;
  const min = high * 0.4;
  const runs: number[] = [];
  let start = -1;
  for (let k = 0; k <= rows.length; k++) {
    const on = k < rows.length && rows[k] >= min;
    if (on && start < 0) start = k;
    if (!on && start >= 0) {
      if (k - start >= 3) runs.push(k - start);
      start = -1;
    }
  }
  // One band over the whole box: no lines told apart.
  if (runs.length === 0 || (runs.length === 1 && runs[0] > rows.length * 0.8)) return 0;
  runs.sort((a, b) => a - b);
  return runs[Math.floor((runs.length - 1) * 0.5)];
}

/** Whether the band around a box is plain (no drawing): its edges are few. */
export function plainAround(px: Pixels, box: Box): boolean {
  const { data, width: W, height: H } = px;
  const band = Math.max(6, Math.round(Math.min(box.w, box.h) * 0.5));
  const x0 = Math.max(0, Math.round(box.x - band));
  const x1 = Math.min(W - 1, Math.round(box.x + box.w + band));
  const y0 = Math.max(0, Math.round(box.y - band));
  const y1 = Math.min(H, Math.round(box.y + box.h + band));
  let edges = 0;
  let n = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      if (x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) continue;
      n++;
      const i = (y * W + x) * 4;
      if (Math.abs(luminance(data, i) - luminance(data, i + 4)) > 24) edges++;
    }
  return n > 0 && edges / n < 0.02;
}

/**
 * Lettering on plain paper: the rings around its box, close to it and a
 * little further, are one flat colour (the white of a bubble open on one
 * side, the paper under a panel). It is then erased with that colour alone:
 * the artwork rebuilt around it left grey ghosts of the English letters.
 * The paper's colour, or null. `box` and `letter` (the size of its
 * letters) in the pixels of `px`.
 */
export function plainPaper(px: Pixels, box: Box, letter: number): [number, number, number] | null {
  const { data, width: W, height: H } = px;
  const ring = (d: number) => {
    const x0 = Math.max(0, Math.round(box.x - d));
    const y0 = Math.max(0, Math.round(box.y - d));
    const x1 = Math.min(W - 1, Math.round(box.x + box.w + d));
    const y1 = Math.min(H - 1, Math.round(box.y + box.h + d));
    const out: number[] = [];
    const push = (x: number, y: number) => out.push((y * W + x) * 4);
    for (let x = x0; x <= x1; x += 2) {
      push(x, y0);
      push(x, y1);
    }
    for (let y = y0; y <= y1; y += 2) {
      push(x0, y);
      push(x1, y);
    }
    return out;
  };
  const near = ring(Math.max(3, Math.round(letter * 0.35)));
  const mid = ring(Math.max(5, Math.round(letter * 0.6)));
  const all = [...near, ...mid];
  const median = (k: number) => {
    const v = all.map((i) => data[i + k]).sort((a, b) => a - b);
    return v[Math.floor(v.length / 2)];
  };
  const m: [number, number, number] = [median(0), median(1), median(2)];
  const flat = (list: number[]) => list.filter((i) => Math.abs(data[i] - m[0]) + Math.abs(data[i + 1] - m[1]) + Math.abs(data[i + 2] - m[2]) < 24).length / Math.max(1, list.length);
  // A bubble's thin outline may cross the rings (it is kept when erasing).
  return flat(near) >= 0.9 && flat(mid) >= 0.85 ? m : null;
}

/**
 * Erases lettering on plain paper: inside `rect`, whatever differs from the
 * paper takes its colour, with the soft edges of the letters, except the
 * marks that go on out of `rect` (the outline of a bubble open on one side,
 * crossing a corner of the box: it was cut, a white gap left in the rim)
 * and long strokes (`maxGlyph`).
 */
export function cleanPaper(px: Pixels, rect: Box, fill: string, maxGlyph: number): { pixels: Pixels; x: number; y: number } {
  const color = parseHex(fill);
  const x0 = Math.max(0, Math.floor(rect.x));
  const y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(px.width, Math.ceil(rect.x + rect.w));
  const y1 = Math.min(px.height, Math.ceil(rect.y + rect.h));
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);
  const out = new Uint8ClampedArray(w * h * 4);
  const mask = new Uint8Array(w * h);
  // On paper, a smaller difference than in a bubble is already a letter's edge.
  const offAt = (x: number, y: number) => colorDistance(px.data, (y * px.width + x) * 4, color) > 30;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const si = ((y0 + y) * px.width + (x0 + x)) * 4;
      const di = (y * w + x) * 4;
      out[di] = px.data[si];
      out[di + 1] = px.data[si + 1];
      out[di + 2] = px.data[si + 2];
      out[di + 3] = 255;
      if (offAt(x0 + x, y0 + y)) mask[y * w + x] = 1;
    }
  // Marks touching the border of the box that go on past it are kept.
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    const comp: number[] = [];
    let leaves = false;
    stack.push(start);
    seen[start] = 1;
    while (stack.length) {
      const p = stack.pop()!;
      comp.push(p);
      const x = p % w;
      const y = (p - x) / w;
      // Past the box: the same mark outside it.
      if (!leaves) {
        if (x === 0 && x0 > 0 && offAt(x0 - 1, y0 + y)) leaves = true;
        else if (x === w - 1 && x1 < px.width && offAt(x1, y0 + y)) leaves = true;
        else if (y === 0 && y0 > 0 && offAt(x0 + x, y0 - 1)) leaves = true;
        else if (y === h - 1 && y1 < px.height && offAt(x0 + x, y1)) leaves = true;
      }
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const q = yy * w + xx;
          if (mask[q] && !seen[q]) {
            seen[q] = 1;
            stack.push(q);
          }
        }
    }
    if (leaves) for (const p of comp) mask[p] = 3;
  }
  // Long strokes inside the box stay too.
  const letters = mask.map((v) => (v === 1 ? 1 : 0));
  keepLines(letters, w, h, maxGlyph);
  // What stays: the marks that go on past the box and the long strokes,
  // with their soft edge. The paper around the letters is painted over
  // whole, not letter by letter (the faint grey edges of the letters,
  // spread by the page's compression, stayed as a ghost of the English).
  const keep = new Uint8Array(w * h);
  for (let p = 0; p < mask.length; p++) if (mask[p] === 3 || (mask[p] === 1 && !letters[p])) keep[p] = 1;
  for (let pass = 0; pass < 2; pass++) {
    const was = keep.slice();
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (was[p]) continue;
        if ((x > 0 && was[p - 1]) || (x < w - 1 && was[p + 1]) || (y > 0 && was[p - w]) || (y < h - 1 && was[p + w])) keep[p] = 1;
      }
  }
  // Only around the letters (half a letter): the paper further away, its
  // grain and its marks, stays as it is.
  const near = letters.slice();
  for (let pass = 0; pass < Math.max(3, Math.round(maxGlyph / 3.6)); pass++) {
    const was = near.slice();
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (was[p]) continue;
        if ((x > 0 && was[p - 1]) || (x < w - 1 && was[p + 1]) || (y > 0 && was[p - w]) || (y < h - 1 && was[p + w])) near[p] = 1;
      }
  }
  // One flat colour when it is all around the letters: rebuilt from the sides
  // of the box, a bubble's outline running along one of them left grey stains
  // on white paper.
  const around: number[] = [];
  for (let p = 0; p < keep.length; p += 2) if (!keep[p] && !near[p]) around.push(p * 4);
  const mid = [0, 1, 2].map((k) => around.map((i) => out[i + k]).sort((a, b) => a - b)[around.length >> 1] ?? color[k]) as [number, number, number];
  const plain = around.length < 30 || around.filter((i) => colorDistance(out, i, mid) < 18).length >= around.length * 0.96;
  // Else the paper as it is around the box (a light gradient, a tint).
  const paper = plain ? null : smoothFill(px, { x: x0, y: y0, w, h });
  const smooth = paper && paper.width === w && paper.height === h ? paper.data : null;
  for (let p = 0; p < keep.length; p++) {
    if (keep[p] || !near[p]) continue;
    for (let k = 0; k < 3; k++) out[p * 4 + k] = smooth ? smooth[p * 4 + k] : mid[k];
  }
  return { pixels: { data: out, width: w, height: h }, x: x0, y: y0 };
}

/**
 * The plain paper around lettering, row by row: how far the paper goes on
 * each side of the text before the first mark (a bubble's rim), the same
 * on both sides of its centre, and how far up and down it goes. A bubble
 * that was not found (open on one side, a thin broken rim) still gives its
 * translation the room and the rounded shape its inside has: "T'ES
 * COMPLÈTEMENT TARÉE" was written tiny in the box of three short English
 * lines. Rows `step` apart, in the pixels of `px`; null without room.
 */
export function paperShape(
  px: Pixels,
  box: Box,
  paper: [number, number, number],
  limit: number,
): { y: number; step: number; spans: [number, number][] } | null {
  const { data, width: W, height: H } = px;
  const off = (x: number, y: number) => {
    const i = (y * W + x) * 4;
    return Math.abs(data[i] - paper[0]) + Math.abs(data[i + 1] - paper[1]) + Math.abs(data[i + 2] - paper[2]) >= 45;
  };
  // A mark: two pixels in a row off the paper (not one speck of the scan).
  const mark = (x: number, y: number, dx: number) => off(x, y) && x + dx >= 0 && x + dx < W && off(x + dx, y);
  const pad = Math.max(2, Math.round(Math.min(box.w, box.h) * 0.08));
  const bx0 = Math.max(0, Math.round(box.x) - pad);
  const bx1 = Math.min(W - 1, Math.round(box.x + box.w) + pad);
  const by0 = Math.max(0, Math.round(box.y) - pad);
  const by1 = Math.min(H - 1, Math.round(box.y + box.h) + pad);
  const cx = Math.round((bx0 + bx1) / 2);
  const reachX = Math.round(limit);
  const span = (y: number): [number, number] | null => {
    const inBox = y >= by0 && y <= by1;
    if (!inBox && mark(cx, y, 1)) return null;
    let l = inBox ? bx0 : cx;
    while (l - 1 >= Math.max(0, bx0 - reachX) && !mark(l - 1, y, -1)) l--;
    let r = inBox ? bx1 : cx;
    while (r + 1 <= Math.min(W - 1, bx1 + reachX) && !mark(r + 1, y, 1)) r++;
    // As much on both sides of the text's centre.
    const half = Math.min(cx - l, r - cx);
    return [cx - half, cx + half];
  };
  const step = 2;
  const minW = Math.max(8, (bx1 - bx0) * 0.25);
  const rows = new Map<number, [number, number]>();
  for (let y = by0; y <= by1; y += step) {
    const s = span(y);
    if (!s) return null;
    rows.set(y, s);
  }
  let top = by0;
  for (let y = by0 - step; y >= Math.max(0, by0 - reachX); y -= step) {
    const s = span(y);
    if (!s || s[1] - s[0] < minW) break;
    rows.set(y, s);
    top = y;
  }
  let bottom = by1 - ((by1 - by0) % step);
  for (let y = bottom + step; y <= Math.min(H - 1, by1 + reachX); y += step) {
    const s = span(y);
    if (!s || s[1] - s[0] < minW) break;
    rows.set(y, s);
    bottom = y;
  }
  const spans: [number, number][] = [];
  for (let y = top; y <= bottom; y += step) spans.push(rows.get(y) ?? [cx, cx]);
  return { y: top, step, spans };
}

/**
 * A box over lettering drawn on the artwork, grown to the whole letters it
 * cuts and to the letters right beside them: the marks of ink about the size
 * of a letter (their dark outline) that cross the box or lie within about
 * half a letter of those taken. A tilted shout ("OWW, MY BACK…") kept the
 * first "O", the "Y" and the dots outside the model's box, beside the
 * translation. Long marks (hair, the drawing's lines) are not letters and
 * stop it. `box` and `letter` in the pixels of `px`.
 */
export function growToLetters(px: Pixels, box: Box, letter: number): Box {
  const { data, width: W, height: H } = px;
  const reach = Math.max(3, Math.round(letter * 0.5));
  const wx0 = Math.max(0, Math.floor(box.x - reach * 3));
  const wy0 = Math.max(0, Math.floor(box.y - reach * 2));
  const wx1 = Math.min(W, Math.ceil(box.x + box.w + reach * 3));
  const wy1 = Math.min(H, Math.ceil(box.y + box.h + reach * 2));
  const w = wx1 - wx0;
  const h = wy1 - wy0;
  if (w < 4 || h < 4) return box;
  const dark = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = ((wy0 + y) * W + (wx0 + x)) * 4;
      if (luminance(data, i) < 70) dark[y * w + x] = 1;
    }
  const seen = new Uint8Array(w * h);
  const marks: Box[] = [];
  const stack: number[] = [];
  for (let start = 0; start < dark.length; start++) {
    if (!dark[start] || seen[start]) continue;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    stack.push(start);
    seen[start] = 1;
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % w;
      const y = (p - x) / w;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const q = yy * w + xx;
          if (dark[q] && !seen[q]) {
            seen[q] = 1;
            stack.push(q);
          }
        }
    }
    // Letter-sized, and not cut by the window (it would go on: the drawing).
    const mw = x1 - x0 + 1;
    const mh = y1 - y0 + 1;
    if (x0 === 0 || y0 === 0 || x1 === w - 1 || y1 === h - 1) continue;
    if (mh > letter * 1.8 || mw > letter * 3 || (mw < 2 && mh < 2)) continue;
    marks.push({ x: wx0 + x0, y: wy0 + y0, w: mw, h: mh });
  }
  const gap = (a: Box, b: Box) => Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w), Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h));
  let u = { ...box };
  const taken = new Set<number>();
  for (let grew = true; grew; ) {
    grew = false;
    for (const [k, m] of marks.entries()) {
      if (taken.has(k)) continue;
      // Crossing the box, or right beside the letters already taken.
      if (gap(m, box) > 0 && gap(m, u) > reach) continue;
      taken.add(k);
      const nx0 = Math.min(u.x, m.x);
      const ny0 = Math.min(u.y, m.y);
      u = { x: nx0, y: ny0, w: Math.max(u.x + u.w, m.x + m.w) - nx0, h: Math.max(u.y + u.h, m.y + m.h) - ny0 };
      grew = true;
    }
  }
  // Never far past the box: a row of small marks (a pattern) is not a text.
  const x0 = Math.max(u.x, box.x - reach * 3);
  const y0 = Math.max(u.y, box.y - reach * 2);
  const x1 = Math.min(u.x + u.w, box.x + box.w + reach * 3);
  const y1 = Math.min(u.y + u.h, box.y + box.h + reach * 2);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * The rows of a letter alone on its line ("I", "A", "?") or of a line of
 * dots, among the rows `from` to `to` of a text whose letters are `tall`
 * pixels high. Null when they hold only strokes going on elsewhere (the tail
 * of the bubble, its rim).
 */
function shortLine(px: Pixels, x0: number, x1: number, from: number, to: number, tall: number): [number, number] | null {
  const { data, width: W, height: H } = px;
  const dark = (p: number) => luminance(data, p * 4) < 128;
  const seen = new Set<number>();
  const letters: Box[] = [];
  const dots: Box[] = [];
  for (let y = from; y <= to; y++) {
    for (let x = x0; x <= x1; x++) {
      const start = y * W + x;
      if (seen.has(start) || !dark(start)) continue;
      // The whole mark, wherever it goes: a tail joins the rim of its bubble.
      const m = { x0: x, y0: y, x1: x, y1: y, n: 0 };
      const stack = [start];
      seen.add(start);
      while (stack.length > 0) {
        const p = stack.pop()!;
        const px0 = p % W;
        const py0 = (p - px0) / W;
        m.n++;
        m.x0 = Math.min(m.x0, px0);
        m.x1 = Math.max(m.x1, px0);
        m.y0 = Math.min(m.y0, py0);
        m.y1 = Math.max(m.y1, py0);
        if (m.y1 - m.y0 > tall * 1.6 || m.x1 - m.x0 > tall * 1.6) break;
        for (const [qx, qy] of [[px0 - 1, py0], [px0 + 1, py0], [px0, py0 - 1], [px0, py0 + 1]]) {
          const q = qy * W + qx;
          if (qx < 0 || qy < 0 || qx >= W || qy >= H || seen.has(q) || !dark(q)) continue;
          seen.add(q);
          stack.push(q);
        }
      }
      const w = m.x1 - m.x0 + 1;
      const h = m.y1 - m.y0 + 1;
      const box = { x: m.x0, y: m.y0, w, h };
      if (h >= tall * 0.65 && h <= tall * 1.4 && w <= tall * 1.2 && m.n >= w * h * 0.3) letters.push(box);
      else if (h >= 2 && w >= 2 && h <= tall * 0.4 && w <= h * 2.2 && h <= w * 2.2) dots.push(box);
    }
  }
  // Two dots or more in a row; one under a stroke is that of its "!" or "?".
  const row = dots.filter((d) =>
    dots.some((o) => o !== d && Math.abs(o.y + o.h / 2 - d.y - d.h / 2) <= Math.max(2, tall * 0.15) && Math.abs(o.x - d.x) <= tall * 1.3) ||
    letters.some((l) => d.x < l.x + l.w && d.x + d.w > l.x),
  );
  const all = [...letters, ...row];
  return all.length > 0 ? [Math.min(...all.map((b) => b.y)), Math.max(...all.map((b) => b.y + b.h - 1))] : null;
}

/**
 * A box of lettering without the strokes taken with the letters (the tail
 * of the bubble, the curve of its rim, a line of the drawing): rows at its
 * top or bottom, past a blank row, that cross fewer than four strokes are
 * left out. The translation
 * was centred low and lettered small, the tail counted as text.
 */
export function trimStrokes(px: Pixels, box: Box): Box {
  const { data, width: W } = px;
  const x0 = Math.max(0, Math.round(box.x));
  const x1 = Math.min(W - 1, Math.round(box.x + box.w));
  const top = Math.max(0, Math.round(box.y));
  const bottom = Math.min(px.height - 1, Math.round(box.y + box.h) - 1);
  // A row of letters crosses several separate strokes; the tail, the curve
  // of the bubble's rim or a line of the drawing only one or two.
  const runsAt = (y: number) => {
    let runs = 0;
    let inRun = false;
    for (let x = x0; x <= x1; x++) {
      const dark = luminance(data, (y * W + x) * 4) < 128;
      if (dark && !inRun) runs++;
      inRun = dark;
    }
    return runs;
  };
  const limit = (bottom - top) * 0.75;
  // From an edge inward, up to the first row of letters: cut at the blank
  // rows nearest to it, only when there are some (the "I" of "I…" crosses
  // one stroke too, but nothing parts it from its dots).
  const cutFrom = (from: number, step: number): number => {
    let nearestGap = -1;
    let blank = 0;
    for (let y = from, k = 0; k <= limit; y += step, k++) {
      const runs = runsAt(y);
      if (runs >= 4) return nearestGap >= 0 ? nearestGap + step : from;
      if (runs === 0) {
        blank++;
        if (blank >= 2) nearestGap = y;
      } else blank = 0;
    }
    return from;
  };
  let y1 = cutFrom(bottom, -1);
  let y0 = cutFrom(top, 1);
  if (y0 === top && y1 === bottom) return box;
  // Not a letter alone on its line ("I") nor a line of dots: they cross as
  // few strokes, and stayed above the translation.
  const tall = y1 > y0 ? letterHeight(px, { x: box.x, y: y0, w: box.w, h: y1 - y0 + 1 }) : 0;
  if (tall) {
    const above = y0 > top ? shortLine(px, x0, x1, top, y0 - 1, tall) : null;
    const under = y1 < bottom ? shortLine(px, x0, x1, y1 + 1, bottom, tall) : null;
    if (above && y0 - above[1] <= tall * 1.3) y0 = above[0];
    if (under && under[0] - y1 <= tall * 1.8) y1 = under[1];
  }
  if (y1 <= y0) return box;
  return { x: box.x, y: y0, w: box.w, h: y1 - y0 + 1 };
}

/** Average brightness of a box of `px` (0 dark – 255 white). */
export function meanLuminance(px: Pixels, box: Box): number {
  const x0 = Math.max(0, Math.round(box.x));
  const y0 = Math.max(0, Math.round(box.y));
  const x1 = Math.min(px.width - 1, Math.round(box.x + box.w));
  const y1 = Math.min(px.height - 1, Math.round(box.y + box.h));
  let sum = 0;
  let n = 0;
  const step = Math.max(1, Math.round(Math.sqrt(((x1 - x0 + 1) * (y1 - y0 + 1)) / 2000)));
  for (let y = y0; y <= y1; y += step)
    for (let x = x0; x <= x1; x += step) {
      sum += luminance(px.data, (y * px.width + x) * 4);
      n++;
    }
  return n ? sum / n : 255;
}
