import { describe, expect, it } from 'vitest';
import type { Pixels } from '../src/lib/imageproc';
import { describe as told, lookAt, placed, relation, Strip, type Look, type Placed } from '../src/lib/looks';
import type { Box } from '../src/lib/text';
import type { Bubble } from '../src/lib/types';

const W = 640;
const H = 700;
type Rgb = [number, number, number];
const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

/** A page painted by a function of the place (undefined: what was there). */
function paint(px: Pixels, at: (x: number, y: number) => Rgb | undefined): Pixels {
  for (let y = 0; y < px.height; y++)
    for (let x = 0; x < px.width; x++) {
      const c = at(x, y);
      if (!c) continue;
      const i = (y * px.width + x) * 4;
      for (let k = 0; k < 3; k++) px.data[i + k] = c[k];
      px.data[i + 3] = 255;
    }
  return px;
}
const blank = (): Pixels => paint({ data: new Uint8ClampedArray(W * H * 4), width: W, height: H }, () => WHITE);
/** A drawing: nothing plain anywhere. */
const drawing = (): Pixels => paint(blank(), (x, y) => [120 + 70 * Math.sin(x / 9) * Math.cos(y / 13), 90 + 60 * Math.sin((x + y) / 17), 110 + 50 * Math.cos(x / 23)]);

/** Letters: thin black (or white) bars, three lines of them. */
const TEXT: Box = { x: 260, y: 300, w: 120, h: 60 };
const letters = (px: Pixels, color: Rgb = BLACK, box = TEXT) =>
  paint(px, (x, y) => (x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h && (x - box.x) % 9 < 3 && (y - box.y) % 22 < 14 ? color : undefined));

const [CX, CY] = [320, 330];
/** A bubble with a black outline, whose edge is `far(angle)` times an oval of `a` × `b`; `more`: painted with it. */
function bubble(px: Pixels, a: number, b: number, far: (t: number) => number, fill: Rgb = WHITE, line: Rgb = BLACK, more?: (x: number, y: number, by: number) => boolean) {
  const inside = (x: number, y: number, by: number) => {
    const [dx, dy] = [x - CX, y - CY];
    return Math.hypot(dx / (a - by), dy / (b - by)) <= far(Math.atan2(dy / b, dx / a)) || (more?.(x, y, by) ?? false);
  };
  return paint(px, (x, y) => (inside(x, y, 3) ? fill : inside(x, y, 0) ? line : undefined));
}
const wave = (t: number, n: number) => Math.abs(((((t / (Math.PI * 2)) * n) % 1) + 1) % 1 - 0.5) * 2;

describe('what is around a text', () => {
  it('a round bubble, and where its tail leads', () => {
    // A tail going down to the right.
    const tail = (x: number, y: number, by: number) => y > CY + 60 && y < CY + 150 - by && Math.abs(x - (CX + 20 + (y - CY - 60) * 0.35)) < (CY + 150 - by - y) * 0.16 - by * 0.4;
    const look = lookAt(new Strip(letters(bubble(drawing(), 130, 85, () => 1, WHITE, BLACK, tail))), TEXT);
    expect(look.form).toBe('round');
    expect(look.dark).toBeUndefined();
    expect(look.tails).toHaveLength(1);
    expect(look.tails[0].y).toBeGreaterThan(CY + 110);
    expect(look.tails[0].dy).toBeGreaterThan(0.8);
    expect(look.bubble!.w).toBeGreaterThan(240);
  });

  it('a shout, a thought', () => {
    const spiky = lookAt(new Strip(letters(bubble(drawing(), 120, 90, (t) => 0.95 + 0.4 * Math.max(0, 1 - 3 * wave(t, 14))))), TEXT);
    expect(spiky.form).toBe('spiky');
    expect(spiky.tails).toHaveLength(0);
    expect(lookAt(new Strip(letters(bubble(drawing(), 140, 100, (t) => 0.9 + 0.14 * Math.sqrt(1 - wave(t, 11) ** 2)))), TEXT).form).toBe('cloud');
  });

  it('a box, a window of a game in white on black', () => {
    const box = (px: Pixels, fill: Rgb, line: Rgb) =>
      paint(px, (x, y) => (x >= 220 && x < 420 && y >= 280 && y < 380 ? (x < 223 || x >= 417 || y < 283 || y >= 377 ? line : fill) : undefined));
    expect(lookAt(new Strip(letters(box(drawing(), WHITE, BLACK))), TEXT)).toMatchObject({ form: 'box', tails: [] });
    expect(lookAt(new Strip(letters(box(drawing(), BLACK, WHITE), WHITE)), TEXT)).toMatchObject({ form: 'box', dark: true });
  });

  it('no bubble: on the empty page, or on the drawing', () => {
    expect(lookAt(new Strip(letters(blank())), TEXT).form).toBe('blank');
    expect(lookAt(new Strip(letters(drawing(), WHITE)), TEXT).form).toBe('art');
    // A plain shirt with folds is no bubble.
    const shirt = paint(drawing(), (x, y) => (x > 180 && x < 470 && y > 220 && y < 470 ? (Math.abs(((x + y) % 60) - 30) < 2 && !(x > 250 && x < 390 && y > 290 && y < 370) ? BLACK : WHITE) : undefined));
    expect(lookAt(new Strip(letters(shirt)), TEXT).form).toBe('art');
  });
});

const text = (over: Partial<Bubble> = {}): Bubble => ({ id: 'b', x: 100, y: 100, w: 200, h: 100, original: '', translation: '', ...over });
const at = (x: number, y: number, dx: number, dy: number) => ({ x, y, dx: dx / Math.hypot(dx, dy), dy: dy / Math.hypot(dx, dy) });
/** A round bubble 200 × 100 at a place, its tail from its middle to a point. */
const speech = (x: number, y: number, to?: [number, number], over: Partial<Placed> = {}): Placed => {
  const look: Look = { form: 'round', tails: to ? [at(to[0], to[1], to[0] - x - 100, to[1] - y - 50)] : [], bubble: { x, y, w: 200, h: 100 } };
  return { box: { x: x + 30, y: y + 25, w: 140, h: 50 }, look, page: 0, letters: 20, ...over };
};

describe('texts beside each other', () => {
  it('are put in one drawing, in thousandths of its width', () => {
    const look: Look = { form: 'round', tails: [at(400, 300, 1, 1)], bubble: { x: 80, y: 80, w: 240, h: 140 } };
    const [a, b] = placed([{ width: 800, height: 1000 }, { width: 400, height: 900 }], [
      { page: 0, b: text({ fontSize: 24 }), look },
      { page: 1, b: text({ x: 40, y: 60, w: 100, h: 50 }), look },
    ]);
    expect(a.box).toEqual({ x: 125, y: 125, w: 250, h: 125 });
    expect(a.letters).toBe(30);
    expect(a.look!.tails[0]).toMatchObject({ x: 500, y: 375 });
    // Under the first page (1250 high), twice as large as it is.
    expect(b.box).toEqual({ x: 100, y: 1400, w: 250, h: 125 });
    expect(b.look!.bubble).toEqual({ x: 200, y: 1450, w: 600, h: 350 });
  });

  it('two tails leading to one place are one mouth; to two places, two', () => {
    // Both towards (500, 400).
    const left = speech(100, 100, [270, 220]);
    const right = speech(700, 100, [735, 220]);
    expect(relation(left, right)).toBe('same');
    // One to the left, the other to the right.
    expect(relation(speech(100, 100, [120, 260]), speech(700, 100, [900, 260]))).toBe('other');
    // In the same bubble.
    expect(relation(speech(100, 100), speech(104, 97))).toBe('joined');
    // No tail tells nothing.
    expect(relation(speech(100, 100), speech(700, 100, [735, 220]))).toBeUndefined();
  });

  it('what is written of each beside its words', () => {
    const list = [
      speech(100, 100, [270, 220]),
      speech(700, 100, [735, 220], { letters: 34 }),
      speech(300, 1400, undefined, { letters: 12, look: { form: 'box', dark: true, tails: [] } }),
      speech(300, 1600, undefined, { look: undefined }),
    ];
    const seen = told(list, true);
    expect(seen.notes).toEqual(['[round bubble] ', '[round bubble; big letters; same mouth as 1] ', '[black box; small letters] ', '']);
    expect(seen.apart).toEqual(['', '', 'far', '']);
    expect(seen.same).toEqual([{ a: 0, b: 1, joined: false }]);
    // Pages of a manga: each is a drawing of its own.
    const pages = told([list[0], { ...list[1], page: 1 }], false);
    expect(pages.apart).toEqual(['', 'page']);
    expect(pages.same).toEqual([]);
  });
});
