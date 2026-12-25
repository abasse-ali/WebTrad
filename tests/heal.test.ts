import { describe, expect, it } from 'vitest';
import { heal } from '../src/lib/heal';
import type { Pixels } from '../src/lib/imageproc';

type Paint = (x: number, y: number) => number | [number, number, number];

/** A page painted pixel by pixel. */
function page(w: number, h: number, at: Paint): Pixels {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = at(x, y);
      const i = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) data[i + k] = typeof c === 'number' ? c : c[k];
      data[i + 3] = 255;
    }
  return { data, width: w, height: h };
}

/** The strokes of a word: upright and level bars, `t` pixels thick, over the middle of the page. */
function word(w: number, h: number, t = 5): Uint8Array {
  const hole = new Uint8Array(w * h);
  const y0 = Math.round(h / 2 - 14);
  for (let n = 0; n < 5; n++) {
    const x0 = Math.round(w / 2 - 60 + n * 25);
    for (let y = y0; y < y0 + 28; y++)
      for (let x = x0; x < x0 + 18; x++) if (x < x0 + t || (n % 2 === 0 ? x >= x0 + 18 - t : y < y0 + t) || Math.abs(y - y0 - 14) <= t / 2) hole[y * w + x] = 1;
  }
  return hole;
}

/** What a word taken off a drawing leaves behind: how far each of its pixels is from the drawing, on average, and the share of those that show. */
function left(at: Paint, w = 220, h = 120): { off: number; seen: number; out: Pixels; hole: Uint8Array } {
  const clean = page(w, h, at);
  const hole = word(w, h);
  const px = { ...clean, data: clean.data.slice() };
  for (let p = 0; p < hole.length; p++) if (hole[p]) for (let k = 0; k < 3; k++) px.data[p * 4 + k] = 0;
  const out = heal(px, { x: 0, y: 0, w, h }, hole)!;
  expect(out).not.toBeNull();
  let sum = 0;
  let seen = 0;
  let n = 0;
  for (let p = 0; p < hole.length; p++) {
    const d = (Math.abs(out.data[p * 4] - clean.data[p * 4]) + Math.abs(out.data[p * 4 + 1] - clean.data[p * 4 + 1]) + Math.abs(out.data[p * 4 + 2] - clean.data[p * 4 + 2])) / 3;
    if (!hole[p]) {
      // Nothing moves beside the letters.
      expect(d).toBe(0);
      continue;
    }
    n++;
    sum += d;
    if (d > 40) seen++;
  }
  return { off: sum / n, seen: seen / n, out, hole };
}

describe('what is behind the letters, drawn again', () => {
  it('goes on with the dots of a screen tone, each in its place', () => {
    const tone: Paint = (x, y) => ((x % 6) - 2.5) ** 2 + ((y % 6) - 2.5) ** 2 < 5 ? 40 : 245;
    const { off, seen } = left(tone);
    expect(off).toBeLessThan(6);
    expect(seen).toBeLessThan(0.05);
  });

  it('goes on with hatching and hair', () => {
    const hatched: Paint = (x, y) => ((x * 2 + y) % 14 < 4 ? 30 : 235);
    const { seen } = left(hatched);
    expect(seen).toBeLessThan(0.08);
  });

  it('carries the edge of a face or of a cape straight through', () => {
    const edge: Paint = (x, y) => (x + y * 0.5 < 140 ? [250, 222, 206] : [40, 36, 60]);
    const { seen } = left(edge);
    expect(seen).toBeLessThan(0.02);
  });

  it('keeps the shade of a sky even', () => {
    const sky: Paint = (x, y) => [60 + x * 0.5, 90 + y * 0.6, 190];
    const { off, out, hole } = left(sky);
    expect(off).toBeLessThan(2);
    // No step where the letters were.
    let most = 0;
    for (let y = 1; y < 119; y++)
      for (let x = 1; x < 219; x++) {
        const p = y * 220 + x;
        if (hole[p]) most = Math.max(most, Math.abs(out.data[p * 4] - out.data[(p - 1) * 4]), Math.abs(out.data[p * 4 + 1] - out.data[(p - 220) * 4 + 1]));
      }
    expect(most).toBeLessThanOrEqual(6);
  });

  it('puts nothing of the drawing on plain paper', () => {
    // White paper, a dark drawing along the bottom.
    const paper: Paint = (x, y) => (y > 96 ? (x % 9 < 4 ? 20 : 120) : 252);
    const { off, seen } = left(paper);
    expect(off).toBeLessThan(1.5);
    expect(seen).toBe(0);
  });

  it('says so when nothing around is known', () => {
    const px = page(30, 20, () => 200);
    expect(heal(px, { x: 0, y: 0, w: 30, h: 20 }, new Uint8Array(600).fill(1))).toBeNull();
    expect(heal(px, { x: 0, y: 0, w: 30, h: 20 }, new Uint8Array(600))).toBeNull();
  });
});
