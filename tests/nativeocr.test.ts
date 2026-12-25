import { describe, expect, it } from 'vitest';
import { asTesseract, closedBracket, confidenceOf, inkRows, latinLetters } from '../src/lib/nativeocr';

/** A white ground with black rows from `top` to `bottom`, between x 10 and 90. */
const paper = (top: number, bottom: number) => (x: number, y: number) => (y >= top && y < bottom && x >= 10 && x < 90 && x % 4 < 2 ? 20 : 250);

describe('the iPhone’s text recogniser', () => {
  it('puts its three marks on the scale of the thresholds', () => {
    expect(confidenceOf(1)).toBeGreaterThan(90);
    // "HEIN ?!" and "NIV. 250" are read right and marked 0.5: they can stand alone.
    expect(confidenceOf(0.5)).toBeGreaterThanOrEqual(80);
    expect(confidenceOf(0.3)).toBeLessThan(60);
    expect(confidenceOf(0.4)).toBeGreaterThan(confidenceOf(0.3));
  });

  it('closes the bracket of a game’s window', () => {
    expect(closedBracket('[ ÉPÉE DU ROI (LÉGENDAIRE) 1')).toBe('[ ÉPÉE DU ROI (LÉGENDAIRE) ]');
    expect(closedBracket('[NIV. 250] PV 1')).toBe('[NIV. 250] PV 1');
    expect(closedBracket('IL EN RESTE 1')).toBe('IL EN RESTE 1');
  });

  it('gives back our letters to a word read in another alphabet', () => {
    // Cyrillic letters that look like ours.
    expect(latinLetters('\u041e\u041a\u0410\u0423?')).toBe('OKAY?');
    expect(latinLetters('\u041c\u0423 BROTHER')).toBe('MY BROTHER');
    expect(latinLetters('\u041d\u0415\u0423!')).toBe('HEY!');
    // Really Russian, or already ours: as it is.
    expect(latinLetters('\u041f\u0440\u0438\u0432\u0435\u0442')).toBe('\u041f\u0440\u0438\u0432\u0435\u0442');
    expect(latinLetters('ÉPÉE DU ROI, Zoé')).toBe('ÉPÉE DU ROI, Zoé');
  });

  it('reads a page of our letters so, not a Russian one', () => {
    const line = { text: '\u041e\u041a\u0410\u0423?', confidence: 0.3, box: [8, 102, 92, 132], height: 30, angle: 0, words: [{ text: '\u041e\u041a\u0410\u0423?', box: [8, 102, 92, 132] }] };
    const of = (latin: boolean) => asTesseract([line], paper(105, 126), latin).data.blocks![0].paragraphs[0].lines[0];
    expect(of(true).text).toBe('OKAY?');
    expect(of(true).words[0].symbols.map((s) => s.text).join('')).toBe('OKAY?');
    // Its shapes were read well: sure enough to stand alone.
    expect(of(true).confidence).toBeGreaterThanOrEqual(80);
    expect(of(false).text).toBe(line.text);
    expect(of(false).confidence).toBeLessThan(60);
  });

  it('measures the letters, not the room around them', () => {
    expect(inkRows(paper(105, 126), [8, 102, 92, 132])).toEqual([105, 126]);
    // White letters on a dark window.
    const dark = (x: number, y: number) => 255 - paper(105, 126)(x, y);
    expect(inkRows(dark, [8, 102, 92, 132])).toEqual([105, 126]);
    // On a drawing (no even ground): the usual room taken off.
    const noise = (x: number, y: number) => (x * 37 + y * 91) % 256;
    const [top, bottom] = inkRows(noise, [8, 100, 92, 130]);
    expect(top).toBeCloseTo(102.1);
    expect(bottom).toBeCloseTo(125.5);
  });

  it('gives lines the shape of Tesseract’s, tilted ones with the height of their letters', () => {
    const out = asTesseract(
      [
        { text: 'LE FORGERON', confidence: 1, box: [8, 102, 92, 132], height: 30, angle: 0, words: [{ text: 'LE', box: [8, 102, 24, 132] }, { text: 'FORGERON', box: [28, 102, 92, 132] }] },
        { text: 'TU VAS', confidence: 1, box: [320, 1218, 508, 1286], height: 50, angle: -5.7, words: [{ text: 'TU', box: [320, 1228, 404, 1286] }, { text: 'VAS', box: [405, 1218, 508, 1277] }] },
      ],
      paper(105, 126),
    );
    const [flat, tilted] = out.data.blocks![0].paragraphs[0].lines;
    expect(flat.bbox).toEqual({ x0: 8, y0: 105, x1: 92, y1: 126 });
    expect(flat.size).toBeUndefined();
    expect(flat.words[1].symbols).toHaveLength(8);
    expect(tilted.bbox).toEqual({ x0: 320, y0: 1218, x1: 508, y1: 1286 });
    expect(tilted.size).toBeCloseTo(40);
    // Going up to the right.
    expect(tilted.baseline!.y0).toBeGreaterThan(tilted.baseline!.y1);
  });
});
