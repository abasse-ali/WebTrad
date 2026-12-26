import { describe, expect, it } from 'vitest';
import { joinStrokes } from '../src/lib/fill';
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

  it('takes more off a tone than off a soft drawing, when told how much may go', () => {
    const wider = (hole: Uint8Array, w: number) => hole.map((v, p) => (v || [-1, 1].some((d) => hole[p + d] || hole[p + d * w]) ? 1 : 0));
    const tone: Paint = (x, y) => (((x % 6) - 2.5) ** 2 + ((y % 6) - 2.5) ** 2 < 5 ? 40 : 245);
    const sky: Paint = (x, y) => [60 + x * 0.5 + (y % 40 < 6 ? 14 : 0), 90 + y * 0.6, 190];
    for (const [at, all] of [[tone, true], [sky, false]] as const) {
      const clean = page(220, 120, at);
      const hole = word(220, 120, 6);
      const wide = wider(hole, 220);
      const px = { ...clean, data: clean.data.slice() };
      // White letters, with a white outline that was not said to go away.
      for (let p = 0; p < wide.length; p++) if (wide[p]) for (let k = 0; k < 3; k++) px.data[p * 4 + k] = 255;
      const out = heal(px, { x: 0, y: 0, w: 220, h: 120 }, hole, wide)!;
      let left = 0;
      let n = 0;
      for (let p = 0; p < wide.length; p++) {
        if (!wide[p] || hole[p]) continue;
        n++;
        if (out.data[p * 4] === 255 && clean.data[p * 4] < 200) left++;
      }
      if (all) expect(left / n).toBeLessThan(0.02);
      else expect(left / n).toBe(1);
    }
  });

  it('keeps the border of a panel straight under the letters, whatever is on both sides of it', () => {
    const inside: Paint = (x, y) => [70 + ((x * 7 + y * 3) % 23), 90 + ((x + y * 5) % 19), 140 + ((x * 3) % 17)];
    // The paper between two panels, above, below or beside; and where one of
    // them runs into the other.
    const level: Paint = (x, y) => (y >= 58 && y < 72 ? 255 : inside(x, y));
    const upright: Paint = (x, y) => (x >= 98 && x < 110 ? 255 : inside(x, y));
    const meeting: Paint = (x, y) => (y >= 62 && y < 76 ? 255 : y < 62 && x >= 98 && x < 110 ? 255 : inside(x, y));
    for (const at of [level, upright, meeting]) {
      const { out, hole } = left(at);
      let wrong = 0;
      let n = 0;
      for (let p = 0; p < hole.length; p++) {
        if (!hole[p]) continue;
        const paper = at(p % 220, Math.floor(p / 220)) === 255;
        n++;
        if (paper !== Math.min(out.data[p * 4], out.data[p * 4 + 1]) > 200) wrong++;
      }
      expect(wrong / n).toBeLessThan(0.01);
    }
  });

  it('knows what is left of a white outline past the border of the paper', () => {
    const inside: Paint = (x, y) => [30 + ((x * 7 + y * 3) % 23), 90 + ((x + y * 5) % 19), 110 + ((x * 3) % 17)];
    const at: Paint = (x, y) => (y < 48 ? 255 : inside(x, y));
    const clean = page(220, 120, at);
    const hole = word(220, 120);
    // White all around the letters: right under the paper it was not told from it.
    const wide = hole.map((_, p) => {
      for (let dy = -5; dy <= 5; dy++) for (let dx = -5; dx <= 5; dx++) if (hole[p + dy * 220 + dx]) return 1;
      return 0;
    });
    const px = { ...clean, data: clean.data.slice() };
    for (let p = 0; p < wide.length; p++) if (wide[p]) for (let k = 0; k < 3; k++) px.data[p * 4 + k] = hole[p] ? 10 : 255;
    const known = wide.map((v, p) => (v && (hole[p] || p >= 60 * 220) ? 1 : 0));
    const out = heal(px, { x: 0, y: 0, w: 220, h: 120 }, known, wide)!;
    let left = 0;
    for (let p = 49 * 220; p < 60 * 220; p++) if (wide[p] && !known[p] && out.data[p * 4] > 200) left++;
    expect(left).toBe(0);
  });

  it('says so when nothing around is known', () => {
    const px = page(30, 20, () => 200);
    expect(heal(px, { x: 0, y: 0, w: 30, h: 20 }, new Uint8Array(600).fill(1))).toBeNull();
    expect(heal(px, { x: 0, y: 0, w: 30, h: 20 }, new Uint8Array(600))).toBeNull();
  });
});

/** The strokes joined under a word: how much of them came back, and how far what was drawn is from the drawing. */
function joined(at: Paint, hole = word(220, 120), w = 220, h = 120): { back: number; off: number; drawn: Uint8Array | null } {
  const clean = page(w, h, at);
  const rgb = new Float32Array(w * h * 3);
  for (let p = 0; p < hole.length; p++) for (let k = 0; k < 3; k++) rgb[p * 3 + k] = hole[p] ? 0 : clean.data[p * 4 + k];
  const drawn = joinStrokes({ w, h, rgb, hole });
  if (!drawn) return { back: 0, off: 0, drawn };
  let ink = 0;
  let back = 0;
  let off = 0;
  let n = 0;
  for (let p = 0; p < hole.length; p++) {
    if (!hole[p]) {
      // Only under the letters.
      expect(drawn[p]).toBe(0);
      continue;
    }
    const dark = clean.data[p * 4] < 120;
    if (dark) ink++;
    if (!drawn[p]) continue;
    n++;
    off += Math.abs(rgb[p * 3] - clean.data[p * 4]);
    if (dark && rgb[p * 3] < 150) back++;
  }
  return { back: ink > 0 ? back / ink : 1, off: off / Math.max(1, n), drawn };
}

/** A stroke `t` pixels thick from one side of the page to the other, its middle at `y0` on the left, `slope` down each pixel: how much of a pixel it covers. */
const stroke = (y0: number, slope: number, t = 2) => (x: number, y: number) => Math.max(0, Math.min(1, t / 2 + 0.5 - Math.abs(y - y0 - slope * x) / Math.hypot(1, slope)));

/** Strokes of ink on paper. */
const inked = (...lines: ((x: number, y: number) => number)[]): Paint => (x, y) => 238 - 208 * Math.max(...lines.map((l) => l(x, y)));

describe('strokes joined under the letters', () => {
  it('goes on with speed lines, each with itself', () => {
    const { back, off } = joined(inked(stroke(28, 0.12), stroke(39, 0.13, 3), stroke(45, 0.115), stroke(58, 0.12, 2.4), stroke(66, 0.105)));
    expect(back).toBeGreaterThan(0.75);
    expect(off).toBeLessThan(20);
  });

  it('goes on with two strokes that cross under them', () => {
    const block = new Uint8Array(220 * 120).map((_, p) => (Math.abs((p % 220) - 110) < 36 && Math.abs(Math.floor(p / 220) - 60) < 20 ? 1 : 0));
    const { back, off } = joined(inked(stroke(16, 0.4, 3), stroke(106, -0.42, 3)), block);
    expect(back).toBeGreaterThan(0.85);
    // (Where they cross, one goes over the other.)
    expect(off).toBeLessThan(34);
  });

  it('follows a hair that bends', () => {
    const hair = (x: number, y: number) => Math.max(0, Math.min(1, 1.9 - Math.abs(y - 52 - ((x - 110) / 34) ** 2 * 2)));
    const { back, off } = joined(inked(hair));
    expect(back).toBeGreaterThan(0.6);
    expect(off).toBeLessThan(20);
  });

  it('draws nothing where nothing goes under them', () => {
    expect(joined(() => 240).drawn).toBeNull();
    expect(joined((x, y) => [60 + x * 0.5, 90 + y * 0.6, 190]).drawn).toBeNull();
    // A stroke that stops beside the word leads nowhere.
    const short = stroke(56, 0);
    expect(joined(inked((x, y) => (x < 44 ? short(x, y) : 0))).drawn).toBeNull();
  });
});
