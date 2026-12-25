import { describe, expect, it } from 'vitest';
import type { Pixels } from '../src/lib/imageproc';
import { awayFrom, openBetween } from '../src/lib/ocr';
import { cutInTwo, ownPart } from '../src/lib/pipeline';

describe('one text given for two bubbles', () => {
  it('is cut at the end of a sentence near the share, else where the sentence pauses', () => {
    expect(cutInTwo('WAIT! WHERE ARE YOU GOING?', 0.25)).toEqual(['WAIT!', 'WHERE ARE YOU GOING?']);
    expect(cutInTwo('I THOUGHT I WOULD NEVER SEE YOU AGAIN, BUT HERE YOU ARE', 0.62)).toEqual(['I THOUGHT I WOULD NEVER SEE YOU AGAIN,', 'BUT HERE YOU ARE']);
    expect(cutInTwo('JE SAVAIS QUE TU VIENDRAIS', 0.4)).toEqual(['JE SAVAIS', 'QUE TU VIENDRAIS']);
  });

  it('never in the middle of a word, nor before a mark that goes with the word before it', () => {
    expect(cutInTwo('INCROYABLE', 0.5)).toBeNull();
    const cut = cutInTwo('TU PARS DÉJÀ ?', 0.8);
    expect(cut?.[1]).not.toMatch(/^\?/);
  });
});

describe('two texts one above the other', () => {
  /** A page whose light at each place is given. */
  const page = (light: (x: number, y: number) => number): Pixels => {
    const data = new Uint8ClampedArray(200 * 160 * 4);
    for (let y = 0; y < 160; y++)
      for (let x = 0; x < 200; x++) data.set([light(x, y), light(x, y), light(x, y), 255], (y * 200 + x) * 4);
    return { data, width: 200, height: 160 };
  };
  const above = { x: 40, y: 20, w: 120, h: 30 };
  const under = { x: 50, y: 100, w: 100, h: 30 };

  it('are in the same bubble when paper goes from one to the other, shaded or dotted', () => {
    expect(openBetween(page(() => 250), above, under)).toBe(true);
    expect(openBetween(page((_, y) => 250 - y), above, under)).toBe(true);
    expect(openBetween(page((x, y) => ((x % 6) - 2.5) ** 2 + ((y % 6) - 2.5) ** 2 < 4 ? 90 : 244), above, under)).toBe(true);
  });

  it('are in two when a rim goes between them, or when they are not over one another', () => {
    expect(openBetween(page((x, y) => (Math.abs(y - 75 + (x - 100) * 0.1) < 2 ? 20 : 250)), above, under)).toBe(false);
    expect(openBetween(page(() => 250), above, { ...under, x: 170 })).toBe(false);
  });
});

describe('a white shape shared by two texts', () => {
  const left = { x: 100, y: 100, w: 80, h: 60 };
  const right = { x: 260, y: 100, w: 80, h: 60 };

  it('gives each the part nearer to it', () => {
    const [l, r] = ownPart(130, 60, 400, left, [right])!;
    expect(l).toBe(60);
    expect(Math.abs(r - 220)).toBeLessThanOrEqual(1);
    const [l2, r2] = ownPart(130, 60, 400, right, [left])!;
    expect(Math.abs(l2 - 220)).toBeLessThanOrEqual(1);
    expect(r2).toBe(400);
    // Alone, it has it all; on a row that is another's, nothing.
    expect(ownPart(130, 60, 400, left, [])).toEqual([60, 400]);
    expect(ownPart(400, 60, 400, { x: 100, y: 100, w: 80, h: 60 }, [{ x: 100, y: 380, w: 80, h: 60 }])).toBeNull();
  });

  it('keeps the room of a text half way to the other', () => {
    const area = { x: 60, y: 80, w: 340, h: 100 };
    expect(awayFrom(area, left, right)).toEqual({ x: 60, y: 80, w: 160, h: 100 });
    expect(awayFrom(area, right, left)).toEqual({ x: 220, y: 80, w: 180, h: 100 });
    const under = { x: 110, y: 240, w: 80, h: 60 };
    expect(awayFrom({ x: 60, y: 80, w: 200, h: 260 }, left, under)).toEqual({ x: 60, y: 80, w: 200, h: 120 });
    expect(awayFrom({ x: 60, y: 80, w: 200, h: 260 }, under, left)).toEqual({ x: 60, y: 200, w: 200, h: 140 });
  });
});
