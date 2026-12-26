import { beforeAll, describe, expect, it } from 'vitest';
import { CAP, LETTERS, PICTURES, SHAPES } from '../src/lib/faceshapes';
import { bytesOf } from '../src/lib/bytes';
import { SIZES } from '../src/lib/facesizes';
import type { BubbleRegion, Pixels } from '../src/lib/imageproc';
import { findLetters } from '../src/lib/letters';
import { FACE_IDS, lookAt, plainSigns, settle, wordsOnLines, type Look } from '../src/lib/style';
import type { Box } from '../src/lib/text';
import type { FaceId } from '../src/lib/types';

type RGB = [number, number, number];
let bytes: Uint8Array;
beforeAll(() => {
  bytes = bytesOf(PICTURES);
});

function paper(w: number, h: number, c: RGB = [255, 255, 255]): Pixels {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) data.set([...c, 255], i);
  return { data, width: w, height: h };
}

/** Lines written with the letters of a face, their capitals `cap` pixels high, `wide` times as wide; gives their boxes. */
function print(px: Pixels, id: FaceId, lines: string[], cx: number, y0: number, cap: number, o: { heavy?: boolean; wide?: number; step?: number; color?: RGB } = {}): Box[] {
  const { heavy = true, wide = 1, step = 1.6, color = [10, 10, 10] } = o;
  const shapes = SHAPES[id];
  const s = shapes[heavy ? shapes.length - 1 : 0];
  let at = s.at;
  const glyphs = [...LETTERS].map((_, g) => {
    const [adv, left, top, w, h] = s.glyphs.slice(g * 5, g * 5 + 5);
    const from = at;
    at += (w * h + 1) >> 1;
    return { adv: (adv / 100) * CAP, left, top, w, h, on: (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : ((y * w + x) % 2 ? bytes[from + ((y * w + x) >> 1)] & 15 : bytes[from + ((y * w + x) >> 1)] >> 4) / 15) };
  });
  const k = cap / CAP;
  return lines.map((line, i) => {
    const glyph = (c: string) => glyphs[LETTERS.indexOf(c)];
    const long = [...line].reduce((a, c) => a + (c === ' ' ? 0.45 * CAP : glyph(c).adv), 0) * k * wide;
    const foot = y0 + cap + i * cap * step;
    let pen = cx - long / 2;
    const start = pen;
    for (const c of line) {
      if (c === ' ') {
        pen += 0.45 * cap * wide;
        continue;
      }
      const g = glyph(c);
      const [x0, y] = [pen + g.left * k * wide, foot + g.top * k];
      for (let r = Math.floor(y); r <= y + g.h * k; r++)
        for (let q = Math.floor(x0); q <= x0 + g.w * k * wide; q++) {
          // (Between the four dots around.)
          const [u, v] = [(q + 0.5 - x0) / (k * wide) - 0.5, (r + 0.5 - y) / k - 0.5];
          const [a, b] = [Math.floor(u), Math.floor(v)];
          const [s1, t1] = [u - a, v - b];
          const on = (g.on(a, b) * (1 - s1) + g.on(a + 1, b) * s1) * (1 - t1) + (g.on(a, b + 1) * (1 - s1) + g.on(a + 1, b + 1) * s1) * t1;
          if (on <= 0 || q < 0 || r < 0 || q >= px.width || r >= px.height) continue;
          for (let n = 0; n < 3; n++) px.data[(r * px.width + q) * 4 + n] += (color[n] - px.data[(r * px.width + q) * 4 + n]) * on;
        }
      pen += g.adv * k * wide;
    }
    return { x: start, y: foot - cap, w: pen - start, h: cap };
  });
}
const around = (all: Box[]): Box => {
  const [x, y] = [Math.min(...all.map((b) => b.x)), Math.min(...all.map((b) => b.y))];
  return { x: x - 8, y: y - 8, w: Math.max(...all.map((b) => b.x + b.w)) - x + 16, h: Math.max(...all.map((b) => b.y + b.h)) - y + 18 };
};
/** Printed on a page of its own, then measured. */
function measured(id: FaceId, lines: string[], cap = 24, o: Parameters<typeof print>[6] & { ground?: RGB } = {}): Look {
  const px = paper(760, 80 + lines.length * cap * 2.4, o.ground);
  const boxes = print(px, id, lines, 380, 36, cap, o);
  const l = findLetters(px, around(boxes), lines.join('\n'));
  expect(l).not.toBeNull();
  return lookAt(px, l!, lines.join('\n'));
}
const WORDS = ['HOW LONG HAS IT BEEN', 'SINCE WE LAST MET BY', 'THE RIVER, MY FRIEND?'];
const closest = (l: Look) => FACE_IDS[l.faces!.indexOf(Math.max(...l.faces!))];

describe('how the original lettering looks', () => {
  it('is told letter by letter: its face, its height, its width, its lines', () => {
    for (const id of ['comic', 'serif', 'typed', 'heavy', 'sans'] as const) {
      const look = measured(id, WORDS);
      expect(closest(look), id).toBe(id);
      expect(Math.abs(look.cap - 24), id).toBeLessThan(2);
      const own = SIZES[id][SIZES[id].length - 1];
      expect(Math.abs(look.wide! / own.wide - 1), id).toBeLessThan(0.12);
      expect(Math.abs(look.ink! / own.ink - 1), id).toBeLessThan(0.25);
      expect(Math.abs(look.lead! - 1.6), id).toBeLessThan(0.08);
      expect(look.rows).toBe(3);
      expect(look.caps).toBe(true);
    }
  });

  it('tells narrow letters from wide ones, light ones from heavy ones', () => {
    const usual = measured('sans', WORDS);
    expect(measured('sans', WORDS, 24, { wide: 0.8 }).wide! / usual.wide!).toBeCloseTo(0.8, 1);
    expect(measured('sans', WORDS, 24, { wide: 1.2 }).wide! / usual.wide!).toBeCloseTo(1.2, 1);
    expect(measured('sans', WORDS, 24, { heavy: false }).ink!).toBeLessThan(usual.ink! * 0.85);
  });

  it('knows white letters on black, and small letters', () => {
    const look = measured('serif', ['Nobody has come back', 'from there alive.'], 26, { color: [245, 245, 245], ground: [8, 8, 10] });
    expect(look.light).toBe(true);
    expect(look.caps).toBe(false);
    expect(closest(look)).toBe('serif');
  });

  it('puts the words on the lines they are on, with or without line breaks', () => {
    const lines = [{ w: 90 }, { w: 200 }, { w: 60 }];
    expect(wordsOnLines('YOU\nSHOULD NOT BE\nHERE', lines)).toEqual([['YOU'], ['SHOULD', 'NOT', 'BE'], ['HERE']]);
    expect(wordsOnLines('YOUR SWORD IS NOT BIG ENOUGH', [{ w: 100 }, { w: 60 }, { w: 90 }])).toHaveLength(3);
    expect(wordsOnLines('TWO WORDS', lines)).toBeNull();
    expect(plainSigns('“It’s…” – 【OK】！')).toBe('"It\'s..." - [OK]!');
  });
});

describe('the letters a page is lettered in', () => {
  const face = (best: FaceId, by: number, others = 0.8) => Float32Array.from(FACE_IDS, (id) => (id === best ? others + by : others));
  const look = (faces: Float32Array | undefined, o: Partial<Look> = {}): Look => ({ faces, compared: 20, letters: 24, words: 6, caps: true, light: false, lean: 0, cap: 20, wide: 1, ink: 1, space: 0.5, lead: 1.5, rows: 2, ...o });

  it('are the same in all the conversation, whatever one bubble alone looks like', () => {
    const got = settle([
      { id: 'a', look: look(face('comic', 0.1)), inside: true },
      { id: 'b', look: look(face('comic', 0.08)), inside: true },
      { id: 'c', look: look(face('sans', 0.03)), inside: true },
    ]);
    expect(['a', 'b', 'c'].map((id) => got.get(id)!.lettering.face)).toEqual(['comic', 'comic', 'comic']);
  });

  it('but for a text clearly lettered otherwise: a cry, a letter', () => {
    const got = settle([
      { id: 'a', look: look(face('comic', 0.1)), inside: true },
      { id: 'b', look: look(face('comic', 0.1)), inside: true },
      { id: 'letter', look: look(face('typed', 0.25)), inside: true },
      { id: 'cry', look: look(face('heavy', 0.2), { cap: 52, words: 2, letters: 8, compared: 8, wide: SIZES.heavy[0].wide, ink: SIZES.heavy[0].ink }), inside: false },
    ]);
    expect(got.get('letter')!.lettering.face).toBe('typed');
    expect(got.get('cry')!.lettering.face).toBe('heavy');
    expect(got.get('a')!.lettering.face).toBe('comic');
  });

  it('stay those of the pages before, and are given to what could not be measured', () => {
    const got = settle([{ id: 'a', look: look(face('sans', 0.01)), inside: true }, { id: 'b', inside: true }], { serif: 400 });
    expect(got.get('a')!.lettering.face).toBe('serif');
    expect(got.get('b')!.lettering.face).toBe('serif');
    expect(settle([{ id: 'b', inside: true }]).size).toBe(0);
  });

  it('of a voice in white on black are not given to the others', () => {
    const got = settle([
      { id: 'a', look: look(face('comic', 0.1)), inside: true },
      { id: 'd1', look: look(face('serif', 0.2), { light: true, compared: 40 }), inside: true },
      { id: 'd2', look: look(face('serif', 0.2), { light: true, compared: 40 }), inside: true },
    ]);
    expect(got.get('a')!.lettering.face).toBe('comic');
    expect(got.get('d1')!.lettering.face).toBe('serif');
  });

  it('lean a little when all of them do', () => {
    const texts = (lean: number[]) => lean.map((v, i) => ({ id: String(i), look: look(face('comic', 0.1), { lean: v }), inside: true }));
    expect(settle(texts([0.07, 0.08, 0.06])).get('0')!.slant).toBeCloseTo(0.07, 2);
    expect(settle(texts([0.07, 0, -0.06])).get('0')!.slant).toBeUndefined();
    expect(settle(texts([0.01, 0.02, 0.01])).get('0')!.slant).toBeUndefined();
  });

  it('are measured in the pixels of the page, not of the picture looked at', () => {
    expect(settle([{ id: 'a', look: look(face('comic', 0.1), { cap: 40 }), inside: true }], {}, 2).get('a')!.lettering.cap).toBe(20);
  });
});

describe('letters looked for in their bubble', () => {
  it('are not mixed up with the drawing outside of it', () => {
    const px = paper(400, 200, [90, 70, 60]);
    // A white bubble, letters as dark as the drawing around it.
    const region: BubbleRegion = { x: 100, y: 40, w: 200, h: 100, spans: new Int32Array(200) } as unknown as BubbleRegion;
    for (let r = 0; r < 100; r++) {
      const half = Math.round(100 * Math.sqrt(Math.max(0, 1 - ((r - 50) / 50) ** 2)));
      region.spans[r * 2] = half > 2 ? 200 - half : -1;
      region.spans[r * 2 + 1] = half > 2 ? 200 + half : -1;
      if (half > 2) for (let x = 200 - half; x <= 200 + half; x++) px.data.set([255, 255, 255, 255], ((40 + r) * 400 + x) * 4);
    }
    const boxes = print(px, 'comic', ['COME', 'WITH ME'], 200, 66, 18, { color: [60, 40, 30], step: 1.7 });
    const l = findLetters(px, around(boxes), 'COME\nWITH ME', [], region)!;
    expect(l).not.toBeNull();
    expect(l.lines).toHaveLength(2);
    expect(l.whole).toBe(true);
    for (const line of l.lines) {
      expect(line.x).toBeGreaterThan(100);
      expect(line.x + line.w).toBeLessThan(300);
    }
  });
});
