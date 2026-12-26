import { describe, expect, it } from 'vitest';
import { findBareText, findCries, findTextBlocks, lettersAlone, negative, opposite, enclosingBubble, type Pixels } from '../src/lib/imageproc';
import { letteringSeen } from '../src/lib/ocr';
import { eraseLetters, findLetters, lettersKept, underLetters } from '../src/lib/letters';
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
  '!': ['1', '1', '1', '1', '1', '0', '1'],
  '?': ['01110', '10001', '00001', '00010', '00100', '00000', '00100'],
  '.': ['0', '0', '0', '0', '0', '0', '1'],
  '[': ['11', '10', '10', '10', '10', '10', '11'],
  ']': ['11', '01', '01', '01', '01', '01', '11'],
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

/** Letters lines on a page, each dot `k` pixels wide, leaning right by `lean`; gives the box of the letters. */
function letter(px: Pixels, lines: string[], cx: number, y0: number, k: number, color: RGB, outline?: RGB, lean = 0): Box {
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
  const at = (y: number) => Math.round((7 * k - ((y - y0) % (10 * k))) * lean);
  if (outline) for (const [x, y] of dots) for (let dy = -o; dy < k + o; dy++) for (let dx = -o; dx < k + o; dx++) paint(px, x + dx + at(y + dy), y + dy, outline);
  // Dots a pixel wider than their step: strokes going aslant hold together.
  for (const [x, y] of dots) for (let dy = 0; dy <= k; dy++) for (let dx = 0; dx <= k; dx++) paint(px, x + dx + at(y + dy), y + dy, color);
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
const white = (v: number): RGB => [v, v, v];

/** A page of dots (a screen tone) or of slanting strokes (hatching). */
function printed(w: number, h: number, kind: 'tone' | 'hatching'): Pixels {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const on = kind === 'tone' ? ((x % 6) - 2.5) ** 2 + ((y % 6) - 2.5) ** 2 < 4 : (x * 2 + y) % 14 < 3;
      const i = (y * w + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = on ? 90 : 244;
      data[i + 3] = 255;
    }
  return { data, width: w, height: h };
}

/** How many of the pixels given back show a trace: far from the drawing without the letters. */
function traces(px: Pixels, clean: Pixels, e: { pixels: Pixels; x: number; y: number }, box: Box): number {
  let n = 0;
  let off = 0;
  for (let y = box.y; y < box.y + box.h; y++)
    for (let x = box.x; x < box.x + box.w; x++) {
      const gx = x - e.x;
      const gy = y - e.y;
      const i = (y * px.width + x) * 4;
      const inside = gx >= 0 && gy >= 0 && gx < e.pixels.width && gy < e.pixels.height;
      const now = inside ? e.pixels.data : px.data;
      const o = inside ? (gy * e.pixels.width + gx) * 4 : i;
      n++;
      if (Math.abs(now[o] - clean.data[i]) + Math.abs(now[o + 1] - clean.data[i + 1]) + Math.abs(now[o + 2] - clean.data[i + 2]) > 150) off++;
    }
  return off / n;
}

describe('how the letters are drawn', () => {
  const white: RGB = [255, 255, 255];
  const ink: RGB = [15, 15, 15];

  it('tells italic letters from upright ones', () => {
    const upright = drawing(420, 160);
    const a = letter(upright, ['THE HERO FLED'], 210, 60, 3, white, ink);
    expect(findLetters(upright, loose(a), 'THE HERO FLED')!.slant).toBe(0);
    const leaning = drawing(420, 160);
    const b = letter(leaning, ['THE HERO FLED'], 210, 60, 3, white, ink, 0.28);
    const { slant } = findLetters(leaning, loose(b), 'THE HERO FLED')!;
    expect(slant).toBeGreaterThan(0.15);
    expect(slant).toBeLessThan(0.42);
  });

  it('tells a glow from an outline, and says how far it fades', () => {
    const hard = drawing(420, 160, [30, 40, 70], [40, 50, 90]);
    const a = letter(hard, ['STATUS'], 210, 60, 3, white, [30, 120, 230]);
    const outline = findLetters(hard, loose(a), 'STATUS')!.outline!;
    expect(outline.glow).toBeUndefined();
    // The same letters with a light that fades over 12 pixels.
    const px = drawing(420, 160, [10, 16, 34], [14, 20, 42]);
    const lit = letter({ ...px, data: px.data.slice() }, ['STATUS'], 210, 60, 3, white);
    const only = { data: new Uint8ClampedArray(px.data.length), width: px.width, height: px.height };
    letter(only, ['STATUS'], 210, 60, 3, white);
    for (let y = 0; y < px.height; y++)
      for (let x = 0; x < px.width; x++) {
        let far = 99;
        for (let dy = -12; dy <= 12; dy++) for (let dx = -12; dx <= 12; dx++) if (only.data[((y + dy) * px.width + x + dx) * 4]) far = Math.min(far, Math.hypot(dx, dy));
        if (far >= 12) continue;
        const i = (y * px.width + x) * 4;
        const share = far === 0 ? 0 : 1 - far / 12;
        for (let k = 0; k < 3; k++) px.data[i + k] = far === 0 ? 255 : px.data[i + k] + ([70, 170, 255][k] - px.data[i + k]) * share;
      }
    const seen = findLetters(px, loose(lit), 'STATUS')!;
    const glow = seen.outline!;
    expect(glow.glow).toBeGreaterThan(5);
    // It is taken off to where it ends.
    expect(seen.reach).toBeGreaterThanOrEqual(10);
    expect(glow.color[2]).toBeGreaterThan(glow.color[0] + 60);
  });

  it('does not take the shading around letters for an outline', () => {
    // Black letters on a light that gets darker away from them.
    const px = drawing(420, 200, white, white);
    for (let y = 0; y < 200; y++)
      for (let x = 0; x < 420; x++) {
        const v = 250 - Math.min(110, Math.hypot(x - 210, (y - 80) * 2) * 0.45);
        paint(px, x, y, [v, v, v]);
      }
    const a = letter(px, ['ANGER'], 210, 70, 3, ink);
    const l = findLetters(px, loose(a), 'ANGER')!;
    near(l.box, a, 2);
    expect(l.outline).toBeUndefined();
    expect(l.reach).toBeLessThanOrEqual(4);
  });

  it('sees a black outline on dark hair, and none where the ground only gets darker', () => {
    const hair = drawing(420, 160, [40, 30, 48], [48, 36, 56]);
    const a = letter(hair, ['NEVER AGAIN'], 210, 60, 3, white, [4, 4, 6]);
    const { outline } = findLetters(hair, loose(a), 'NEVER AGAIN')!;
    expect(outline).toBeDefined();
    expect(Math.max(...outline!.color)).toBeLessThan(26);
    const dusk = drawing(420, 160, [20, 24, 60], [120, 60, 110]);
    const b = letter(dusk, ['NEVER AGAIN'], 210, 60, 3, white);
    expect(findLetters(dusk, loose(b), 'NEVER AGAIN')!.outline).toBeUndefined();
  });

  it('takes the brackets of a window with its letters', () => {
    const px = drawing(420, 160, [16, 24, 60], [20, 30, 74]);
    const truth = letter(px, ['[ LEVEL UP ]'], 210, 60, 3, [190, 225, 255]);
    near(findLetters(px, loose(truth), '[LEVEL UP]')!.box, truth, 2);
  });

  it('takes the marks at the end of the lines with the letters', () => {
    const px = drawing(420, 220);
    const truth = letter(px, ['WHO IS HE...', 'RUN!!'], 210, 80, 3, white, ink);
    const l = findLetters(px, loose(truth), 'WHO IS HE... RUN!!')!;
    near(l.box, truth, 2);
    const again = findLetters(px, { x: truth.x, y: truth.y, w: truth.w - 30, h: truth.h }, 'WHO IS HE... RUN!!')!;
    near(again.box, truth, 2);
  });
});

describe('letters taken off what is printed under them', () => {
  for (const kind of ['tone', 'hatching'] as const)
    it(`leaves the ${kind} whole`, () => {
      const clean = printed(420, 220, kind);
      const px = { ...clean, data: clean.data.slice() };
      const truth = letter(px, ['HE KNOWS', 'MY NAME'], 210, 70, 3, [12, 12, 12], [255, 255, 255]);
      const l = findLetters(px, loose(truth), 'HE KNOWS MY NAME')!;
      near(l.box, truth, 2);
      expect(underLetters(px, l).drawn).toBeGreaterThan(0.1);
      expect(lettersKept(px, l, { pixels: px, x: 0, y: 0 })).toBe(1);
      const e = eraseLetters(px, l)!;
      expect(lettersKept(px, l, e)).toBeLessThan(0.05);
      expect(traces(px, clean, e, truth)).toBeLessThan(0.08);
    });

  it('leaves the dots of a tone where the letters have no outline, dots of the text or not', () => {
    const clean = printed(420, 220, 'tone');
    const px = { ...clean, data: clean.data.slice() };
    const truth = letter(px, ['HE KNOWS', 'MY NAME...'], 210, 70, 3, [12, 12, 12]);
    const l = findLetters(px, loose(truth), 'HE KNOWS MY NAME...')!;
    expect(l.lines).toHaveLength(2);
    near(l.lines[0], { ...truth, h: 22 }, 2);
    // Hardly more than the letters: not one dot of the tone after the other.
    expect(l.box.w * l.box.h).toBeLessThan(truth.w * truth.h * 1.35);
    const e = eraseLetters(px, l)!;
    expect(lettersKept(px, l, e)).toBeLessThan(0.05);
    expect(traces(px, clean, e, truth)).toBeLessThan(0.08);
  });

  it('knows plain paper and a shaded bubble', () => {
    const paper = drawing(420, 160, [255, 255, 255], [255, 255, 255]);
    const a = letter(paper, ['GOOD'], 210, 60, 3, [12, 12, 12]);
    const plain = underLetters(paper, findLetters(paper, loose(a), 'GOOD')!);
    expect(plain.drawn).toBe(0);
    expect(plain.shaded).toBe(0);
    const shaded = drawing(420, 160, white(250), white(250));
    for (let y = 0; y < 160; y++) for (let x = 0; x < 420; x++) paint(shaded, x, y, white(250 - y * 0.6));
    const b = letter(shaded, ['GOOD'], 210, 60, 3, [12, 12, 12]);
    const under = underLetters(shaded, findLetters(shaded, loose(b), 'GOOD')!);
    expect(under.shaded).toBeGreaterThan(20);
    expect(under.drawn).toBeLessThan(0.05);
  });
});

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

describe('what goes away with the letters, as the network sees it', () => {
  type On = (x: number, y: number, c: RGB) => boolean;
  /** What a network that sees all this would say of the page: the strokes of the letters, and all that is drawn with them. */
  const shown = (px: Pixels, strokes: On, all: On) => {
    const map = { letters: new Uint8Array(px.width * px.height), all: new Uint8Array(px.width * px.height) };
    for (let p = 0; p < map.all.length; p++) {
      const c: RGB = [px.data[p * 4], px.data[p * 4 + 1], px.data[p * 4 + 2]];
      const [x, y] = [p % px.width, Math.floor(p / px.width)];
      if (strokes(x, y, c)) map.letters[p] = 255;
      if (strokes(x, y, c) || all(x, y, c)) map.all[p] = 255;
    }
    return map;
  };
  const isWhite: On = (_x, _y, c) => Math.min(...c) > 240;
  const clean = drawing(420, 220, [70, 110, 150], [150, 170, 180]);
  const lettered = () => ({ ...clean, data: clean.data.slice() }) as Pixels;

  it('takes a shadow off as far as it goes', () => {
    const px = lettered();
    const lines = ['THE KING', 'HAS FALLEN'];
    letter(px, lines, 210 + 6, 70 + 6, 3, [30, 34, 60]);
    const truth = letter(px, lines, 210, 70, 3, [255, 255, 255]);
    const isShadow: On = (_x, _y, c) => c[0] === 30 && c[2] === 60;
    px.marks = shown(px, isWhite, isShadow);
    const l = findLetters(px, loose(truth), 'THE KING HAS FALLEN')!;
    let left = 0;
    for (let p = 0; p < px.marks.all.length; p++) {
      const [x, y] = [(p % px.width) - l.area.x, Math.floor(p / px.width) - l.area.y];
      if (px.marks.all[p] && l.cover[y * l.area.w + x] > 0) left++;
    }
    expect(left).toBe(0);
    expect(traces(px, clean, eraseLetters(px, l)!, truth)).toBeLessThan(0.02);
  });

  it('leaves a line of the drawing that it takes for a letter', () => {
    const px = { ...drawing(300, 160, [250, 220, 205], [255, 228, 214]) } as Pixels;
    const truth = letter(px, ['HUH'], 150, 70, 3, [17, 17, 17]);
    // A mouth right over the letters, nearly their colour.
    const isMouth: On = (x, y) => x >= truth.x + 4 && x < truth.x + truth.w - 4 && y >= truth.y - 9 && y < truth.y - 3;
    for (let y = 0; y < px.height; y++) for (let x = 0; x < px.width; x++) if (isMouth(x, y, [0, 0, 0])) paint(px, x, y, [128, 62, 50]);
    px.marks = shown(px, (x, y, c) => Math.max(...c) < 40 || isMouth(x, y, c), () => false);
    const l = findLetters(px, loose(truth), 'HUH')!;
    let kept = 0;
    let all = 0;
    for (let y = 0; y < px.height; y++)
      for (let x = 0; x < px.width; x++) {
        if (!isMouth(x, y, [0, 0, 0])) continue;
        all++;
        if (l.cover[(y - l.area.y) * l.area.w + x - l.area.x] > 0) kept++;
      }
    expect(kept / all).toBeGreaterThan(0.6);
    expect(traces(px, px, { pixels: px, x: 0, y: 0 }, truth)).toBe(0);
  });

  it('has as much around a letter it does not see as around the others', () => {
    const px = lettered();
    const truth = letter(px, ['THE KING'], 210, 70, 3, [255, 255, 255], [15, 15, 15]);
    // Nothing seen of the last one.
    const end = truth.x + truth.w - 17;
    px.marks = shown(px, (x, y, c) => x < end && isWhite(x, y, c), (x, _y, c) => x < end && Math.max(...c) < 20);
    const l = findLetters(px, loose(truth), 'THE KING')!;
    expect(traces(px, clean, eraseLetters(px, l)!, { ...truth, x: end, w: truth.x + truth.w - end })).toBeLessThan(0.03);
  });

  it('takes the dots it hardly sees off with the letters', () => {
    const px = lettered();
    const truth = letter(px, ['YOU...!'], 210, 70, 3, [255, 255, 255], [15, 15, 15]);
    // Sure of the letters, not of the smallest marks: the three dots, and the one of the "!".
    const isDot: On = (x, y) => x > truth.x + truth.w - 31 && y > truth.y + 16;
    px.marks = shown(px, (x, y, c) => isWhite(x, y, c) && !isDot(x, y, c), (x, y, c) => Math.max(...c) < 20 && !isDot(x, y, c));
    for (let p = 0; p < px.marks.all.length; p++) {
      const [x, y] = [p % px.width, Math.floor(p / px.width)];
      if (isDot(x, y, [0, 0, 0]) && px.data[p * 4] > 240) px.marks.all[p] = 25;
    }
    expect(traces(px, clean, eraseLetters(px, findLetters(px, loose(truth), 'YOU...!')!)!, truth)).toBeLessThan(0.03);
  });

  it('takes the rest of an outline that it does not tell from the paper, and nothing of the paper', () => {
    const px = lettered();
    // Paper above, right over the letters.
    for (let y = 0; y < 72; y++) for (let x = 0; x < px.width; x++) paint(px, x, y, [255, 255, 255]);
    const paper = { ...px, data: px.data.slice() };
    const truth = letter(px, ['THE KING', 'HAS FALLEN'], 210, 74, 3, [12, 12, 12], [255, 255, 255]);
    // The outline of the second line is seen, of the first one only half of it.
    px.marks = shown(px, (_x, _y, c) => Math.max(...c) < 30, (x, y, c) => isWhite(x, y, c) && (y > truth.y + 24 || (y > 78 && x < 210)));
    const l = findLetters(px, loose(truth), 'THE KING HAS FALLEN')!;
    expect(traces(px, paper, eraseLetters(px, l)!, { ...truth, y: 78, h: truth.y + truth.h - 78 })).toBeLessThan(0.03);
    // (Far above the letters.)
    for (let x = 0; x < l.area.w; x++) if (l.area.y < 60) expect(l.cover[(60 - l.area.y) * l.area.w + x]).toBeGreaterThan(0);
  });

  it('takes off the shadow of the last dots, all there is to see of them on white paper', () => {
    const px = { ...drawing(420, 160, [255, 255, 255], [255, 255, 255]) } as Pixels;
    for (let p = 0; p < px.data.length; p++) px.data[p] = 255;
    const blank = { ...px, data: px.data.slice() };
    letter(px, ['WHO IS IT...'], 210 + 3, 60 + 3, 3, [20, 20, 24]);
    const truth = letter(px, ['WHO IS IT...'], 210, 60, 3, [255, 255, 255]);
    const dots = truth.x + truth.w - 6 * 3 - 4;
    const dark: On = (_x, _y, c) => Math.max(...c) < 60;
    const inLetters: On = (x, y) => x < dots && x >= truth.x && y >= truth.y && y < truth.y + truth.h;
    // (White on white: it knows of the letters by what is around them.)
    const strokes = { ...blank, data: blank.data.slice().fill(0) };
    letter(strokes, ['WHO IS IT...'], 210, 60, 3, [255, 255, 255]);
    px.marks = shown(px, (x, y) => inLetters(x, y, [0, 0, 0]) && strokes.data[(y * px.width + x) * 4] === 255, dark);
    const l = findLetters(px, loose(truth), 'WHO IS IT...')!;
    expect(l).not.toBeNull();
    expect(traces(px, blank, eraseLetters(px, l)!, { ...truth, w: truth.w + 4, h: truth.h + 4 })).toBeLessThan(0.02);
  });

  it('goes by the colours around them where it sees nothing', () => {
    const px = lettered();
    const truth = letter(px, ['THE KING', 'HAS FALLEN'], 210, 70, 3, [255, 255, 255], [15, 15, 15]);
    const alone = findLetters(px, loose(truth), 'THE KING HAS FALLEN')!;
    px.marks = shown(px, () => false, () => false);
    expect(findLetters(px, loose(truth), 'THE KING HAS FALLEN')!.cover).toEqual(alone.cover);
  });
});

describe('the rows of a text in its bubble', () => {
  const paper = () => drawing(800, 400, [255, 255, 255], [255, 255, 255]);
  const ink: RGB = [15, 15, 15];

  it('keeps a letter alone on its row, and a row of dots', () => {
    const px = paper();
    const truth = letter(px, ['I', 'WANT TO', 'LIVE'], 400, 100, 3, ink);
    const [block, ...more] = findTextBlocks(px);
    expect(more).toHaveLength(0);
    near(block, truth, 2);
    const dots = paper();
    const all = letter(dots, ['WANT TO', 'LIVE', '...'], 400, 100, 3, ink);
    const seen = findTextBlocks(dots);
    expect(seen).toHaveLength(1);
    near(seen[0], all, 2);
  });

  it('does not take a mark of the drawing further away for one', () => {
    const px = paper();
    const truth = letter(px, ['WANT TO', 'LIVE'], 400, 160, 3, ink);
    letter(px, ['I'], 400, 60, 3, ink);
    letter(px, ['O'], 620, 160, 3, ink);
    near(findTextBlocks(px)[0], truth, 2);
  });

  it('leaves each its letters to two bubbles drawn joined, their rows not quite level', () => {
    const px = paper();
    const a = letter(px, ['LEAVE', 'ME HERE'], 300, 100, 3, ink);
    const b = letter(px, ['NEVER', 'BROTHER'], 300 + a.w / 2 + 27 + 62, 109, 3, ink);
    const found = findTextBlocks(px).sort((p, q) => p.x - q.x);
    expect(found).toHaveLength(2);
    near(found[0], a, 2);
    near(found[1], b, 2);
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

describe('short cries with no bubble', () => {
  it('sees one on an even ground, white on black or black on white', () => {
    for (const [ground, ink] of [[[12, 12, 14], [255, 255, 255]], [[250, 250, 250], [15, 15, 15]]] as [RGB, RGB][]) {
      const px = drawing(800, 300, ground, ground);
      // (The drawing's thick strokes off: an even ground.)
      for (let i = 0; i < px.data.length; i += 4) px.data.set([...ground, 255], i);
      const truth = letter(px, ['RUN'], 400, 120, 6, ink);
      const seen = findCries(px);
      expect(seen).toHaveLength(1);
      near(seen[0], truth, 2);
      expect(letteringSeen(px)).toHaveLength(1);
    }
  });

  it('takes no marks of a drawing for one', () => {
    const px = drawing(800, 300);
    letter(px, ['RUN'], 400, 120, 6, [255, 255, 255]);
    expect(findCries(px)).toHaveLength(0);
    expect(findCries(drawing(800, 300))).toHaveLength(0);
    // Two dots and a line are no word.
    const face = drawing(800, 300);
    for (let i = 0; i < face.data.length; i += 4) face.data.set([250, 220, 205, 255], i);
    for (const x of [360, 440]) for (let dy = 0; dy < 24; dy++) for (let dx = 0; dx < 24; dx++) paint(face, x + dx, 100 + dy, [20, 20, 20]);
    for (let dx = 0; dx < 50; dx++) for (let dy = 0; dy < 5; dy++) paint(face, 385 + dx, 160 + dy, [20, 20, 20]);
    expect(findCries(face)).toHaveLength(0);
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

/** A page turned clockwise around its centre; what comes in from outside is `ground`. */
function turned(px: Pixels, degrees: number, ground: RGB): Pixels {
  const t = (degrees * Math.PI) / 180;
  const [cx, cy] = [px.width / 2, px.height / 2];
  const out: Pixels = { data: new Uint8ClampedArray(px.data.length), width: px.width, height: px.height };
  for (let y = 0; y < px.height; y++)
    for (let x = 0; x < px.width; x++) {
      const sx = Math.round(cx + (x - cx) * Math.cos(t) + (y - cy) * Math.sin(t));
      const sy = Math.round(cy - (x - cx) * Math.sin(t) + (y - cy) * Math.cos(t));
      const i = (y * px.width + x) * 4;
      const j = (sy * px.width + sx) * 4;
      const inside = sx >= 0 && sy >= 0 && sx < px.width && sy < px.height;
      for (let k = 0; k < 3; k++) out.data[i + k] = inside ? px.data[j + k] : ground[k];
      out.data[i + 3] = 255;
    }
  return out;
}

/** Dark pixels of a picture. */
const inkOf = (px: Pixels) => {
  let n = 0;
  for (let i = 0; i < px.data.length; i += 4) if (px.data[i] < 110) n++;
  return n;
};

describe('the letters of a text alone, for a second reading', () => {
  it('takes white letters off a drawing: black on white, nothing of what is behind', () => {
    const px = drawing(420, 260);
    const truth = letter(px, ['THE KING', 'HAS FALLEN'], 210, 90, 3, [255, 255, 255], [15, 15, 15]);
    const seen = letteringSeen(px);
    expect(seen).toHaveLength(1);
    const alone = lettersAlone(px, seen[0], true)!;
    near(alone.box, truth, 2);
    expect(alone.letters).toBe(16);
    expect(alone.angle).toBe(0);
    // The same letters drawn on a white page have as much ink.
    const page = drawing(420, 260, [255, 255, 255], [255, 255, 255]);
    letter(page, ['THE KING', 'HAS FALLEN'], 210, 90, 3, [0, 0, 0]);
    let white = 0;
    for (let i = 0; i < page.data.length; i += 4) if (page.data[i] < 110) white++;
    expect(Math.abs(inkOf(alone.pixels) - white) / white).toBeLessThan(0.05);
  });

  it('follows the line to its ends from the piece that was seen', () => {
    const px = drawing(520, 160, [250, 220, 205], [255, 228, 214]);
    const truth = letter(px, ['MY BODY WONT MOVE'], 260, 60, 3, [17, 17, 17]);
    const piece = { x: truth.x + truth.w * 0.4, y: truth.y, w: truth.w * 0.25, h: truth.h, marks: 4, lines: 1 };
    near(lettersAlone(px, piece, false)!.box, truth, 2);
  });

  it('tells the tilt of a line, and takes the lines above and below with it', () => {
    const ground: RGB = [250, 250, 250];
    const level = drawing(460, 320, ground, ground);
    letter(level, ['TODAY I WILL', 'SURPASS YOU'], 230, 130, 3, [20, 20, 20]);
    for (const degrees of [-9, 12]) {
      const px = turned(level, degrees, ground);
      const pieces = letteringSeen(px);
      expect(pieces.length).toBeGreaterThan(0);
      const alone = pieces.map((b) => lettersAlone(px, b, false)).find((a) => a && a.letters === 20)!;
      expect(alone).toBeDefined();
      expect(Math.abs(alone.angle - degrees)).toBeLessThan(1.5);
    }
  });

  it('leaves out the specks and strokes of the drawing beside the letters', () => {
    const px = drawing(420, 160, [40, 60, 90], [60, 70, 100]);
    const truth = letter(px, ['TOO SLOW'], 210, 60, 3, [255, 255, 255], [15, 15, 15]);
    // A grey speck against the last letter, and a thick white band just after it.
    for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) paint(px, truth.x + truth.w + 5 + x, truth.y + 8 + y, [188, 188, 188]);
    for (let y = 0; y < 22; y++) for (let x = 0; x < 22; x++) paint(px, truth.x + truth.w + 16 + x, truth.y + y, [255, 255, 255]);
    const alone = lettersAlone(px, { ...truth, marks: 7, lines: 1 }, true)!;
    near(alone.box, truth, 2);
    expect(alone.letters).toBe(7);
  });

  it('gives nothing where there is no row of letters', () => {
    const px = drawing(420, 260);
    expect(lettersAlone(px, { x: 80, y: 80, w: 200, h: 24, marks: 5, lines: 1 }, true)).toBeNull();
    expect(lettersAlone(px, { x: 80, y: 80, w: 200, h: 24, marks: 5, lines: 1 }, false)).toBeNull();
  });
});
