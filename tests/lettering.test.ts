import { describe, expect, it } from 'vitest';
import { balanceLines, fitToShape, growable, isAllCaps, ovalOf, syllables, wrapText } from '../src/lib/layout';

describe('lettering', () => {
  const measure = (s: string) => s.length * 10;

  it('balances lines instead of leaving an orphan word', () => {
    const text = 'Qu’est-ce que tu fais ici si tard ?';
    const greedy = wrapText(text, 290, measure, 'fr', false);
    // The wrapper ties « ? » to its word with a no-break space.
    expect(greedy).toEqual(['Qu’est-ce que tu fais ici si', 'tard\u00a0?']);
    const balanced = balanceLines(text, greedy, 290, measure, 'fr', false);
    expect(balanced).toHaveLength(2);
    expect(balanced.join(' ')).toBe(greedy.join(' '));
    const widths = balanced.map(measure);
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(80);
    expect(Math.max(...widths)).toBeLessThanOrEqual(290);
  });

  it('leaves single lines and unbreakable text alone', () => {
    expect(balanceLines('Salut', ['Salut'], 100, measure, 'fr', false)).toEqual(['Salut']);
    const split = wrapText('Anticonstitutionnellement oui', 100, measure, 'fr', false);
    expect(balanceLines('Anticonstitutionnellement oui', split, 100, measure, 'fr', false)).toEqual(split);
  });

  it('recognises capitals-only lettering', () => {
    expect(isAllCaps('WHAT ARE YOU DOING HERE?')).toBe(true);
    expect(isAllCaps('R-REALLY?!')).toBe(true);
    expect(isAllCaps('What are you doing?')).toBe(false);
    expect(isAllCaps('안녕하세요')).toBe(false);
    expect(isAllCaps('OK')).toBe(false);
  });
});

describe('long words cut at the end of a line', () => {
  it('are cut by syllables, three letters or more on each side', () => {
    expect(syllables('LENDEMAIN')).toEqual(['LEN', 'DEMAIN']);
    expect(syllables('extraordinaire').join('')).toBe('extraordinaire');
    for (const word of ['extraordinaire', 'IMMÉDIATEMENT', 'probablement', 'chuchoter', 'ENTRAÎNEMENT']) {
      const cut = syllables(word);
      expect(cut.length).toBeGreaterThan(1);
      expect(cut.join('')).toBe(word);
      for (const piece of cut) expect(piece.length).toBeGreaterThanOrEqual(3);
    }
    // Letters that go together stay so.
    expect(syllables('probablement')).not.toContain('probab');
  });

  it('never when they are short, nor when they have a hyphen of their own', () => {
    for (const word of ['MAISON', 'JAMAIS', 'VRAIMENT'.slice(0, 7), 'PEUT-ÊTRE', 'QU’EST-CE']) expect(syllables(word)).toEqual([word]);
  });

  it('only where the text asks for it', () => {
    // Forty pixels at ten a letter: "MAGNIFIQUE" does not go in one piece.
    const rows: number[] = [];
    for (let i = 0; i < 20; i++) rows.push(100, 170);
    const shape = { y: 100, step: 10, x: rows };
    const measure = (s: string) => s.length * 10;
    expect(fitToShape('MAGNIFIQUE', shape, 20, measure, 'fr', false, 200)).toBeNull();
    const cut = fitToShape('MAGNIFIQUE', shape, 20, measure, 'fr', false, 200, 0, true)!;
    expect(cut.lines.length).toBeGreaterThan(1);
    expect(cut.lines[0].endsWith('-')).toBe(true);
    expect(cut.lines.map((l) => l.replace(/-$/, '')).join('')).toBe('MAGNIFIQUE');
  });
});

describe('a bubble that may be drawn again bigger', () => {
  /** Rows of a shape every 4 px, 8 px in from its rim, with its body. */
  const shaped = (half: (y: number) => number) => {
    const x: number[] = [];
    const body: number[] = [];
    for (let y = 104; y <= 296; y += 4) {
      const w = half(y);
      body.push(Math.round(300 - w), Math.round(300 + w));
      x.push(...(w > 12 ? [Math.round(300 - w + 8), Math.round(300 + w - 8)] : [0, -1]));
    }
    const first = x.findIndex((v, i) => i % 2 === 1 && v >= 0) >> 1;
    const last = x.length / 2 - 1 - ([...x].reverse().findIndex((v, i) => i % 2 === 0 && v >= 0) >> 1);
    return { y: 104 + first * 4, step: 4, x: x.slice(first * 2, last * 2 + 2), inset: 8, whole: true, body, bodyY: 104 };
  };
  const round = (y: number) => 140 * Math.sqrt(Math.max(0, 1 - ((y - 200) / 100) ** 2));
  const text = { x: 220, y: 160, w: 160, h: 80 };

  it('is an oval, found as one', () => {
    const oval = shaped(round);
    const o = ovalOf(oval)!;
    expect(o.cx).toBeCloseTo(300, 0);
    expect(o.cy).toBeCloseTo(200, 0);
    expect(Math.abs(o.rx - 140)).toBeLessThan(2);
    expect(Math.abs(o.ry - 100)).toBeLessThan(2);
    expect(growable(oval, text)).toBe(true);
  });

  it('is no box, no burst and no bubble cut by its panel', () => {
    expect(growable(shaped(() => 140), text)).toBe(false);
    expect(growable(shaped((y) => round(y) * (Math.floor(y / 12) % 2 ? 1 : 0.7)), text)).toBe(false);
    const cut = shaped(round);
    for (let i = 1; i < cut.body.length; i += 2) cut.body[i] = Math.min(cut.body[i], 340);
    expect(ovalOf(cut)).toBeNull();
    // The lettering goes past what was found of the bubble.
    expect(growable(shaped(round), { x: 220, y: 20, w: 160, h: 200 })).toBe(false);
  });
});

describe('fitToShape', () => {
  it('wraps the lines to the width a round bubble has at their height', () => {
    // A circle of radius 100 centred on (200, 200), rows every 4 px.
    const x: number[] = [];
    for (let y = 100; y <= 300; y += 4) {
      const half = Math.sqrt(Math.max(0, 100 * 100 - (y - 200) ** 2));
      x.push(Math.round(200 - half), Math.round(200 + half));
    }
    const shape = { y: 100, step: 4, x };
    const measure = (s: string) => s.length * 8;
    const text = 'TU N’AS PAS COURS CE MATIN ? LÈVE-TOI SI TU NE VEUX PAS EN ÊTRE POUR TES FRAIS !';
    const fit = fitToShape(text, shape, 14, measure, 'fr', false, 200)!;
    expect(fit).not.toBeNull();
    const flat = (s: string) => s.replace(/\s+/gu, ' ');
    expect(flat(fit.lines.join(' '))).toBe(flat(text));
    fit.lines.forEach((line, i) => {
      // Every line within the circle at the top and the bottom of its own row.
      for (const y of [fit.top + i * fit.lineH, fit.top + (i + 1) * fit.lineH]) {
        const half = Math.sqrt(Math.max(0, 100 * 100 - (y - 200) ** 2));
        expect(measure(line)).toBeLessThanOrEqual(half * 2 + 8);
      }
    });
    // Middle lines are longer than the first one.
    expect(Math.max(...fit.lines.map((l) => l.length))).toBeGreaterThan(fit.lines[0].length);
    // Too big a size does not fit at all.
    expect(fitToShape(text, shape, 60, (s) => s.length * 34, 'fr', false, 200)).toBeNull();
  });
});

describe('grownShape', () => {
  it('draws a bubble a little bigger around its centre, keeping the margin to its rim', async () => {
    const { grownShape } = await import('../src/lib/layout');
    // A rectangle-like bubble: rows 100…200, inside 50…250 with a margin of 10.
    const x: number[] = [];
    for (let y = 100; y <= 200; y += 10) x.push(50, 250);
    const shape = { y: 100, step: 10, x, inset: 10, whole: true };
    const g = grownShape(shape, { cx: 150, cy: 150, rx: 110, ry: 60 }, 1.2, { width: 1000, height: 1000 });
    // The rim went from 40…260 to 18…282 (centre 150, ×1.2); the text room keeps 10 px off it.
    expect(g.shape.x[0]).toBe(28);
    expect(g.shape.x[1]).toBe(272);
    expect(g.shape.step).toBeCloseTo(12);
    // The rim drawn is the oval itself, smooth.
    const xs = g.outline.filter((_, i) => i % 2 === 0);
    const ys = g.outline.filter((_, i) => i % 2 === 1);
    expect(Math.min(...xs)).toBe(18);
    expect(Math.max(...xs)).toBe(282);
    expect(Math.min(...ys)).toBe(78);
    expect(Math.max(...ys)).toBe(222);
  });
});
