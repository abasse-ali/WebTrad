import { describe, expect, it, vi } from 'vitest';
import type { Bubble, FaceId } from '../src/lib/types';

// Every letter half as wide as its size, spaces a quarter.
const measuring = {
  font: '',
  measureText: (s: string) => ({ width: [...s].reduce((a, c) => a + (/\s/.test(c) ? 0.25 : 0.5), 0) * Number(/([\d.]+)px/.exec(measuring.font)?.[1] ?? 10) }),
};
vi.stubGlobal('document', { createElement: () => ({ getContext: () => measuring }) });
const { facesOf, usualLettering } = await import('../src/lib/chapterfaces');
const { faceOf, facesNeeded, setLetters } = await import('../src/lib/faces');
const { clearLayoutCache, layoutBubble, piecesOf } = await import('../src/lib/layout');
const { holding, placeOf } = await import('../src/lib/vision');
const { SIZES } = await import('../src/lib/facesizes');

const bubble = (o: Partial<Bubble> = {}): Bubble => ({ id: 'b', x: 200, y: 200, w: 200, h: 60, original: 'WHERE ARE YOU GOING?', translation: 'OÙ EST-CE QUE TU VAS ?', area: { x: 170, y: 170, w: 260, h: 120 }, ...o });
const lettering = (face: FaceId, cap = 20) => ({ face, cap, wide: SIZES[face][0].wide, ink: 1, lead: 1.5, rows: 2 });

describe('the face of a text', () => {
  it('is that of its original, unless another is chosen or it lacks its letters', () => {
    const b = bubble({ lettering: lettering('serif') });
    expect(faceOf(b, 'auto')).toBe('serif');
    expect(faceOf(b, 'comic')).toBe('comic');
    expect(faceOf(bubble(), 'auto')).toBe('comic');
    expect(faceOf({ ...b, translation: 'КУДА ТЫ?' }, 'auto')).toBe('comic');
    expect(faceOf({ ...b, translation: 'À L’ŒUVRE, ÇA Y EST… « OÙ ? »' }, 'auto')).toBe('serif');
  });

  it('is asked for before the page is shown, only when a text is written in it', () => {
    const texts = [bubble({ lettering: lettering('serif') }), bubble({ lettering: lettering('typed'), hidden: true }), bubble({ lettering: lettering('heavy'), translation: '' }), bubble()];
    expect([...facesNeeded(texts, 'auto')]).toEqual(['serif']);
    expect(facesNeeded(texts, 'sans').size).toBe(0);
    // Thin letters: the light Comic Neue is a file of its own.
    expect([...facesNeeded([bubble({ lettering: { face: 'comic', cap: 20, ink: 0.6 } })], 'auto')]).toEqual(['comic']);
  });

  it('is set as wide and as heavy as the original', () => {
    const own = SIZES.sans[0];
    const at = (wide: number, ink: number) => setLetters(bubble({ lettering: { face: 'sans', cap: 20, wide, ink } }), 'auto');
    expect(at(own.wide, own.ink).weight).toBeLessThan(at(own.wide, own.ink * 1.5).weight);
    expect(at(own.wide * 0.8, own.ink).stretch).toBeLessThan(1);
    expect(at(own.wide * 1.2, own.ink).stretch).toBeGreaterThan(1.1);
    // Never squashed nor stretched out of shape.
    expect(at(0.2, 1).stretch).toBeGreaterThanOrEqual(0.66);
    expect(at(4, 1).stretch).toBeLessThanOrEqual(1.4);
  });

  it('of a chapter: that of its conversation, by how much is written in it', () => {
    const texts = [
      bubble({ lettering: lettering('comic', 20) }),
      bubble({ lettering: lettering('comic', 22) }),
      bubble({ lettering: lettering('serif'), original: 'NO.' }),
      bubble({ lettering: lettering('heavy'), original: 'A CRY MUCH LONGER THAN ALL THE OTHERS TOGETHER ON THIS PAGE OF THE CHAPTER' }),
      bubble({ lettering: lettering('serif'), color: '#ffffff', original: 'A MONSTER IN WHITE ON BLACK THAT TALKS MORE THAN ALL THE OTHERS TOGETHER' }),
    ];
    const faces = facesOf(texts);
    expect(faces).toEqual({ comic: 32, serif: 2 });
    expect(usualLettering(texts)).toMatchObject({ face: 'comic', cap: 22 });
    expect(usualLettering([bubble()])).toBeUndefined();
  });
});

describe('a translation set like the original', () => {
  const opts = { font: 'auto', letterCase: 'original', target: 'fr' } as const;
  const page = { width: 800, height: 1000 };

  it('is as big as the original letters, and as far apart', () => {
    clearLayoutCache();
    const b = bubble({ lettering: { ...lettering('comic', 20), lead: 1.8 }, area: { x: 100, y: 120, w: 400, h: 240 } });
    const l = layoutBubble(b, page, opts)!;
    expect(l.fontSize * l.cap).toBeGreaterThan(19);
    expect(l.fontSize * l.cap).toBeLessThan(21);
    expect(l.pitch / l.cap).toBeCloseTo(1.8, 1);
  });

  it('keeps about the width and the number of lines of the original in a bubble with room to spare', () => {
    clearLayoutCache();
    const original = 'I NEVER THOUGHT THAT\nWE WOULD COME BACK\nTO THIS OLD VILLAGE';
    const b = bubble({ original, translation: 'JE N’AURAIS JAMAIS CRU QUE NOUS REVIENDRIONS DANS CE VILLAGE', lettering: { ...lettering('comic', 14), rows: 3 }, x: 250, y: 220, w: 200, h: 60, area: { x: 60, y: 100, w: 600, h: 300 } });
    const l = layoutBubble(b, page, opts)!;
    expect(l.lines.length).toBeGreaterThanOrEqual(3);
    expect(l.lines.length).toBeLessThanOrEqual(4);
    // Not one line across the whole bubble.
    expect(Math.max(...l.lines.map((s) => s.length))).toBeLessThan(28);
  });

  it('brings its lines closer, then gets narrower, before it gets smaller', () => {
    const size = (h: number, w = 210) => {
      clearLayoutCache();
      const b = bubble({ original: 'GET OUT OF HERE\nRIGHT NOW', translation: 'SORS D’ICI TOUT DE SUITE ET NE REVIENS PAS', lettering: { ...lettering('comic', 20), lead: 2 }, area: { x: 200, y: 200, w, h } });
      return layoutBubble(b, page, opts)!;
    };
    const free = size(260);
    const tight = size(155);
    expect(free.fontSize).toBe(tight.fontSize);
    expect(tight.pitch).toBeLessThan(free.pitch);
  });

  it('writes the French signs closer to their word than a whole space', () => {
    expect(piecesOf('OÙ ES-TU\u00a0?!')).toEqual(['OÙ ES-TU', '\u00a0?!']);
    expect(piecesOf('«\u00a0NON\u00a0»')).toEqual(['«', '\u00a0NON', '\u00a0»']);
    expect(piecesOf('RIEN DU TOUT.')).toEqual(['RIEN DU TOUT.']);
    clearLayoutCache();
    expect(layoutBubble(bubble({ lettering: lettering('comic') }), page, opts)!.thin).toBeGreaterThan(0);
  });
});

describe('the place of a text', () => {
  const letters = { box: { x: 100, y: 100, w: 150, h: 60 }, height: 16 };
  it('is that of its letters: the tail of the bubble is no part of it', () => {
    expect(placeOf(letters, { x: 100, y: 84, w: 172, h: 76 }, 'THAT IS WHAT\nWE TRAINED FOR.')).toEqual(letters.box);
  });
  it('holds the signs left out at the ends of its lines', () => {
    expect(placeOf(letters, { x: 80, y: 100, w: 194, h: 62 }, '…VERY…')).toEqual({ x: 80, y: 100, w: 194, h: 62 });
    // A quote, a comma: a little room only.
    expect(placeOf(letters, { x: 94, y: 100, w: 161, h: 60 }, '“NEVER”')).toEqual({ x: 94, y: 100, w: 161, h: 60 });
  });
  it('is held whole by the shape of its bubble', () => {
    const shape = { y: 100, step: 10, x: [120, 180, 110, 190, 100, 200, 110, 190, 120, 180], inset: 5 };
    const held = holding(shape, [{ x: 90, y: 90, w: 100, h: 16 }, { x: 104, y: 126, w: 90, h: 16 }], 16);
    const row = (y: number) => {
      const i = Math.round((y - held.y) / held.step);
      return [held.x[i * 2], held.x[i * 2 + 1]];
    };
    for (const y of [92, 104]) expect(row(y)[0]).toBeLessThanOrEqual(90);
    expect(row(134)[0]).toBeLessThanOrEqual(104);
    expect(row(134)[1]).toBeGreaterThanOrEqual(194);
    expect(held.y).toBeLessThan(90);
  });
});
