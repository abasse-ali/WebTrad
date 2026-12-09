import { describe, expect, it } from 'vitest';
import type { DetectedText } from '../src/lib/ocr';
import type { BubbleRegion } from '../src/lib/imageproc';
import { spokenFrom } from '../src/lib/pipeline';
import { bubbleShape, bubbleTails } from '../src/lib/tails';
import { stretch } from '../src/lib/tempo';
import { withoutWatermark } from '../src/lib/text';
import { spokenText } from '../src/lib/voices';

describe('a line said faster or slower', () => {
  const rate = 22050;
  const tone = new Float32Array(rate).map((_, i) => Math.sin((2 * Math.PI * 220 * i) / rate));
  /** Times the signal goes up through zero, per second. */
  const pitch = (x: Float32Array) => {
    let n = 0;
    for (let i = 1; i < x.length; i++) if (x[i - 1] < 0 && x[i] >= 0) n++;
    return (n * rate) / x.length;
  };

  it('changes its length, not its pitch', () => {
    for (const speed of [0.85, 1.25]) {
      const out = stretch(tone, speed, rate);
      expect(Math.abs(out.length - rate / speed)).toBeLessThanOrEqual(1);
      expect(Math.abs(pitch(out) - 220)).toBeLessThan(6);
    }
    expect(stretch(tone, 1, rate)).toBe(tone);
  });
});

describe('the site’s address lettered over a bubble', () => {
  it('is taken out, the bubble kept', () => {
    expect(withoutWatermark('TOUT CE QUE NOblossom-scans.com DÉSIRONS EN RETOUR EST QUE TU NOUS PRÉSENTES')).toBe(
      'TOUT CE QUE NO DÉSIRONS EN RETOUR EST QUE TU NOUS PRÉSENTES',
    );
    expect(withoutWatermark('COMBIEN DÉSIRES-TU ? 10 MILLIARDS ? blossom-scans.com 20 MILLIARDS ?')).toBe('COMBIEN DÉSIRES-TU ? 10 MILLIARDS ? 20 MILLIARDS ?');
    expect(withoutWatermark('blossom-scans.com')).toBeNull();
    expect(withoutWatermark('Lisez sur blossom-scans.com')).toBeNull();
    expect(withoutWatermark('TOOMICS.COM')).toBeNull();
    expect(withoutWatermark('JE SUIS PRÊT.')).toBe('JE SUIS PRÊT.');
  });
});

describe('what the voice says', () => {
  it('leaves out the brackets of a skill, stars, tildes and addresses', () => {
    expect(spokenText('<LANCE FRÉNÉTIQUE> !!!')).toBe('Lance frénétique !!!');
    expect(spokenText('‹VAGUE› !!!')).toBe('Vague !!!');
    expect(spokenText('C’EST UNE COMPÉTENCE DE CC*.')).toBe('C’est une compétence de cc.');
    expect(spokenText('AAH~ TON JEU D’ACTEUR ÉTAIT STUPÉFIANT.')).toBe('Aah ton jeu d’acteur était stupéfiant.');
    expect(spokenText('NOUS LE SAVONS BIEN blossom-scans.com ET C’EST ÉGALEMENT LA RAISON')).toBe('Nous le savons bien et c’est également la raison');
  });
});

describe('a page read as it is', () => {
  const text = (t: string, y: number, inBubble: boolean): DetectedText => ({
    box: { x: 100, y, w: 200, h: 40 },
    ...(inBubble ? { area: { x: 90, y: y - 10, w: 220, h: 60 } } : {}),
    text: t,
    confidence: 90,
    vertical: false,
    fontSize: 20,
    fill: '#ffffff',
    outline: false,
  });

  it('does not read out the sounds drawn on the artwork, but reads a growl in a bubble', () => {
    const said = spokenFrom(
      [
        text('PAN PAN PAN', 0, false),
        text('BZZZ', 300, false),
        text('GRRRRR !!!', 600, true),
        text('MON CORPS BOUGE TOUT SEUL...', 900, false),
        text('TOUT CE QUE NOblossom-scans.com DÉSIRONS EN RETOUR', 1200, true),
        text('blossom-scans.com', 1500, false),
      ],
      'fr',
    ).map((b) => b.original);
    expect(said).toEqual(['GRRRRR !!!', 'MON CORPS BOUGE TOUT SEUL...', 'TOUT CE QUE NO DÉSIRONS EN RETOUR']);
  });
});

/** A bubble region from a test of its inside, row by row. */
function region(inside: (x: number, y: number) => boolean, W = 400, H = 400): BubbleRegion {
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (inside(x, y)) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
  const h = y1 - y0 + 1;
  const spans = new Int32Array(h * 2).fill(-1);
  for (let r = 0; r < h; r++) {
    for (let x = x0; x <= x1; x++) {
      if (!inside(x, y0 + r)) continue;
      if (spans[r * 2] < 0) spans[r * 2] = x;
      spans[r * 2 + 1] = x;
    }
  }
  return { x: x0, y: y0, w: x1 - x0 + 1, h, spans, area: 0, inkBox: { x: 0, y: 0, w: 0, h: 0 }, ink: 0 };
}

/** A shout: a box with uneven sides, short spikes at its corners. */
const ragged = (x: number, y: number) => {
  if (y < 90 || y > 230) {
    // Corner spikes, 12 px past the body.
    const spike = (cx: number, top: boolean) => Math.abs(x - cx) <= (top ? 90 - y : y - 230) * -0.5 + 6 && (top ? y >= 78 : y <= 242);
    return spike(80, y < 90) || spike(320, y < 90);
  }
  const wobble = 12 * Math.sin(y / 9);
  return x >= 60 + wobble && x <= 340 - wobble * 0.7;
};
const oval = (x: number, y: number) => ((x - 200) / 120) ** 2 + ((y - 150) / 70) ** 2 <= 1;

describe('the tails of shouts and of sides', () => {
  it('takes a shout’s spiky corners for corners, and its long tail for a tail', () => {
    expect(bubbleShape(region(ragged), 400, 400)?.shape).not.toBe('oval');
    expect(bubbleTails(region(ragged), 400, 400)).toEqual([]);
    const tail = (x: number, y: number) => y > 230 && y <= 300 && Math.abs(x - (200 + (y - 230) * 0.4)) <= 16 * (1 - (y - 230) / 70) + 1;
    const tails = bubbleTails(region((x, y) => ragged(x, y) || tail(x, y)), 400, 400);
    expect(tails).toHaveLength(1);
    expect(tails[0].dy).toBeGreaterThan(0.5);
  });

  it('takes a tail on the lower side of an oval, not something light running into its upper side', () => {
    const low = (x: number, y: number) => y >= 175 && y <= 200 && x >= 300 && x <= 300 + (200 - y) * 1.6 + 10;
    const lowTails = bubbleTails(region((x, y) => oval(x, y) || low(x, y)), 400, 400);
    expect(lowTails).toHaveLength(1);
    expect(lowTails[0].dx).toBeGreaterThan(0.5);
    const high = (x: number, y: number) => y >= 95 && y <= 125 && x >= 60 && x <= 120;
    expect(bubbleTails(region((x, y) => oval(x, y) || high(x, y)), 400, 400)).toEqual([]);
  });
});
