import { describe, expect, it } from 'vitest';
import { findBareText, findTextBlocks, negative, opposite, enclosingBubble, type Pixels } from '../src/lib/imageproc';
import { eraseLetters, findLetters } from '../src/lib/letters';
import type { Box } from '../src/lib/text';

/** Letters of 5 × 7 dots, enough to letter a few words on a page without a canvas. */
const DOTS: Record<string, string[]> = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '11110', '10001', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '11110', '10000', '10000', '10000', '11111'],
  F: ['11111', '10000', '11110', '10000', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10011', '10001', '10001', '01111'],
  H: ['10001', '10001', '11111', '10001', '10001', '10001', '10001'],
  I: ['111', '010', '010', '010', '010', '010', '111'],
  K: ['10001', '10010', '11100', '10100', '10010', '10001', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10101', '10011', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
};
type RGB = [number, number, number];

/** A drawing: soft colours going from one side to the other, with a few thick strokes. */
function drawing(w: number, h: number, from: RGB = [40, 60, 90], to: RGB = [150, 110, 140]): Pixels {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const t = (x / w) * 0.7 + (y / h) * 0.3;
      const stroke = (x + y * 2) % 97 < 7 ? 26 : 0;
      for (let k = 0; k < 3; k++) data[(y * w + x) * 4 + k] = from[k] + (to[k] - from[k]) * t + stroke;
      data[(y * w + x) * 4 + 3] = 255;
    }
  return { data, width: w, height: h };
}

const paint = (px: Pixels, x: number, y: number, c: RGB) => {
  if (x < 0 || y < 0 || x >= px.width || y >= px.height) return;
  const i = (y * px.width + x) * 4;
  px.data[i] = c[0];
  px.data[i + 1] = c[1];
  px.data[i + 2] = c[2];
};

/** Letters lines on a page, each dot `k` pixels wide; gives the box of the letters. */
function letter(px: Pixels, lines: string[], cx: number, y0: number, k: number, color: RGB, outline?: RGB): Box {
  const width = (line: string) => [...line].reduce((a, ch) => a + (ch === ' ' ? 4 : DOTS[ch][0].length + 1) * k, -k);
  const dots: [number, number][] = [];
  lines.forEach((line, i) => {
    let x = Math.round(cx - width(line) / 2);
    const y = y0 + i * 10 * k;
    for (const ch of line) {
      if (ch === ' ') {
        x += 4 * k;
        continue;
      }
      DOTS[ch].forEach((row, r) => [...row].forEach((on, c) => on === '1' && dots.push([x + c * k, y + r * k])));
      x += (DOTS[ch][0].length + 1) * k;
    }
  });
  const o = Math.max(2, k);
  if (outline) for (const [x, y] of dots) for (let dy = -o; dy < k + o; dy++) for (let dx = -o; dx < k + o; dx++) paint(px, x + dx, y + dy, outline);
  // Dots a pixel wider than their step: strokes going aslant hold together.
  for (const [x, y] of dots) for (let dy = 0; dy <= k; dy++) for (let dx = 0; dx <= k; dx++) paint(px, x + dx, y + dy, color);
  const xs = dots.map((d) => d[0]);
  const ys = dots.map((d) => d[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) + k + 1 - x, h: Math.max(...ys) + k + 1 - y };
}

const near = (a: Box, b: Box, by: number) => {
  for (const k of ['x', 'y', 'w', 'h'] as const) expect(Math.abs(a[k] - b[k])).toBeLessThanOrEqual(by);
};
const loose = (b: Box): Box => ({ x: b.x - 9, y: b.y - 7, w: b.w + 24, h: b.h + 12 });

describe('texts lettered on the drawing, with no bubble', () => {
  it('finds the letters of a text around the rough place the model gave, with their look', () => {
    const px = drawing(420, 260);
    const truth = letter(px, ['THE KING', 'HAS FALLEN'], 210, 90, 3, [255, 255, 255], [15, 15, 15]);
    const l = findLetters(px, loose(truth), 'THE KING HAS FALLEN')!;
    expect(l).not.toBeNull();
    near(l.box, truth, 2);
    expect(l.lines).toHaveLength(2);
    expect(Math.abs(l.height - 22)).toBeLessThanOrEqual(1);
    expect(l.angle).toBe(0);
    expect(Math.min(...l.color)).toBeGreaterThan(240);
    expect(Math.max(...l.outline!.color)).toBeLessThan(40);
  });

  it('finds black letters on a face and coloured ones on dark clothes', () => {
    const skin = drawing(300, 160, [250, 220, 205], [255, 228, 214]);
    const a = letter(skin, ['HUH'], 150, 60, 3, [17, 17, 17]);
    expect(findLetters(skin, loose(a), 'HUH?')?.box).toBeDefined();
    const cape = drawing(420, 160, [20, 16, 30], [28, 22, 40]);
    const b = letter(cape, ['HE IS STRONG'], 210, 60, 3, [255, 223, 138]);
    const l = findLetters(cape, loose(b), 'HE IS STRONG...')!;
    near(l.box, b, 2);
    expect(l.color[0]).toBeGreaterThan(l.color[2] + 60);
  });

  it('keeps a letter alone on its line', () => {
    const px = drawing(200, 260, [255, 255, 255], [255, 255, 255]);
    const truth = letter(px, ['I', 'WANT', 'TO LIVE'], 100, 60, 3, [10, 10, 10]);
    const l = findLetters(px, { x: truth.x, y: truth.y + 26, w: truth.w, h: truth.h - 26 }, 'I WANT TO LIVE')!;
    near(l.box, truth, 2);
  });

  it('gives two texts close to each other their own letters', () => {
    const px = drawing(420, 220);
    const a = letter(px, ['TOO SLOW'], 210, 60, 3, [255, 255, 255], [15, 15, 15]);
    const b = letter(px, ['WAY TOO SLOW'], 210, 96, 3, [255, 255, 255], [15, 15, 15]);
    const first = findLetters(px, a, 'TOO SLOW')!;
    near(first.box, a, 2);
    const second = findLetters(px, b, 'WAY TOO SLOW', first.lines)!;
    near(second.box, b, 2);
  });

  it('finds nothing where there is only the drawing, nor in scripts whose letters cannot be counted', () => {
    const px = drawing(420, 260);
    expect(findLetters(px, { x: 80, y: 80, w: 200, h: 50 }, 'THE KING HAS FALLEN')).toBeNull();
    expect(findLetters(px, { x: 80, y: 80, w: 200, h: 50 }, '王は倒れた')).toBeNull();
  });

  it('takes the letters off and carries the drawing on in their place', () => {
    const clean = drawing(420, 260);
    const px = { ...clean, data: clean.data.slice() };
    const truth = letter(px, ['THE KING', 'HAS FALLEN'], 210, 90, 3, [255, 255, 255], [15, 15, 15]);
    const l = findLetters(px, loose(truth), 'THE KING HAS FALLEN')!;
    const e = eraseLetters(px, l)!;
    let sum = 0;
    let far = 0;
    for (let y = 0; y < e.pixels.height; y++)
      for (let x = 0; x < e.pixels.width; x++) {
        const i = ((e.y + y) * px.width + e.x + x) * 4;
        const o = (y * e.pixels.width + x) * 4;
        const d = Math.abs(e.pixels.data[o] - clean.data[i]) + Math.abs(e.pixels.data[o + 1] - clean.data[i + 1]) + Math.abs(e.pixels.data[o + 2] - clean.data[i + 2]);
        sum += d / 3;
        if (d > 200) far++;
      }
    const n = e.pixels.width * e.pixels.height;
    expect(sum / n).toBeLessThan(8);
    // No white of a letter, no black of an outline left.
    expect(far / n).toBeLessThan(0.002);
  });

  it('takes off the letters of a text close by, and leaves a bubble as it is', () => {
    const px = drawing(420, 220);
    const a = letter(px, ['TOO SLOW'], 210, 60, 3, [255, 255, 255], [15, 15, 15]);
    const b = letter(px, ['WAY TOO SLOW'], 210, 88, 3, [255, 255, 255], [15, 15, 15]);
    const la = findLetters(px, a, 'TOO SLOW')!;
    const lb = findLetters(px, b, 'WAY TOO SLOW', la.lines)!;
    const e = eraseLetters(px, la, { others: [la, lb] })!;
    let white = 0;
    for (let i = 0; i < e.pixels.data.length; i += 4) if (e.pixels.data[i] > 235 && e.pixels.data[i + 1] > 235 && e.pixels.data[i + 2] > 235) white++;
    expect(white).toBe(0);
    // A white bubble over the end of the text's place: left as it is, away from the letters.
    const spans = new Int32Array(a.h * 2);
    const from = a.x + a.w + 4;
    for (let r = 0; r < a.h; r++) spans.set([from, from + 60], r * 2);
    for (let r = 0; r < a.h; r++) for (let x = from; x <= from + 60; x++) paint(px, x, a.y + r, [255, 255, 255]);
    const bubble = { x: from, y: a.y, w: 61, h: a.h, spans, area: 61 * a.h, inkBox: { x: 0, y: 0, w: 1, h: 1 }, ink: 1 };
    const far = la.far.map((d) => (d <= la.reach ? 1 : 0));
    const kept = eraseLetters(px, la, { bubbles: [bubble] })!;
    let checked = 0;
    for (let y = 0; y < kept.pixels.height; y++)
      for (let x = 0; x < kept.pixels.width; x++) {
        const X = kept.x + x;
        const Y = kept.y + y;
        if (X < from || Y < a.y || Y >= a.y + a.h || far[(Y - la.area.y) * la.area.w + X - la.area.x]) continue;
        expect(kept.pixels.data[(y * kept.pixels.width + x) * 4]).toBe(255);
        checked++;
      }
    expect(checked).toBeGreaterThan(5);
  });
});

describe('lettering seen without the AI', () => {
  it('sees white lettering on black, that the search on paper does not', () => {
    const px = drawing(800, 400, [6, 6, 10], [6, 6, 10]);
    letter(px, ['TEN YEARS AGO', 'I LOST'], 400, 150, 3, [245, 245, 255]);
    expect(findTextBlocks(px)).toHaveLength(0);
    const { light } = findBareText(px);
    expect(light).toHaveLength(1);
    expect(light[0].lines).toBe(2);
    expect(light[0].marks).toBeGreaterThanOrEqual(12);
  });

  it('sees outlined lettering on a drawing, and nothing on the drawing alone', () => {
    const px = drawing(800, 400);
    expect(findBareText(px)).toEqual({ light: [], big: [] });
    letter(px, ['HOW LONG HAS', 'IT BEEN'], 400, 150, 3, [255, 255, 255], [15, 15, 15]);
    expect(findBareText(px).light.length).toBeGreaterThan(0);
  });
});

describe('dark bubbles', () => {
  it('reads a black bubble on the negative of the page as a white one', () => {
    const px = drawing(400, 300, [200, 170, 160], [230, 200, 190]);
    for (let y = 0; y < 300; y++)
      for (let x = 0; x < 400; x++) {
        const d = ((x - 200) / 130) ** 2 + ((y - 150) / 70) ** 2;
        if (d <= 1.06) paint(px, x, y, [225, 225, 235]);
        if (d <= 1) paint(px, x, y, [20, 20, 26]);
      }
    const ink = letter(px, ['KNEEL'], 200, 140, 3, [255, 255, 255]);
    expect(enclosingBubble(px, ink)).toBeNull();
    const found = enclosingBubble(negative(px), ink)!;
    near(found, { x: 70, y: 80, w: 261, h: 141 }, 3);
    expect(opposite('#ebebe5')).toBe('#14141a');
  });
});
