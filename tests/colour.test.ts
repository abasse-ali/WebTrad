import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { inColour, paintAll, paintOrder, samples, setInColour, TINT_V } from '../src/lib/colour';
import type { Pixels } from '../src/lib/imageproc';
import { erasedOf, type Erased } from '../src/lib/layout';
import { updateSettings } from '../src/lib/settings';
import { canRunNets, SHADES, STEP, TintNet, type Told } from '../src/lib/smallnets';
import { paint } from '../src/lib/tint';
import { isGrey, plan } from '../src/lib/tintpage';
import type { Bubble, Page } from '../src/lib/types';

const NEVER = new AbortController().signal;

/** A picture, its colour given place by place. */
function picture(width: number, height: number, at: (x: number, y: number) => [number, number, number]): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i += 4) data.set([...at(x, y), 255], i);
  return { data, width, height };
}

/** A page of a manga: a paper, black lines, a grey dress. */
const manga = (tint: (v: number) => [number, number, number]) => picture(160, 230, (x, y) => tint(x % 40 < 3 || y % 60 < 2 ? 20 : x > 60 && x < 110 && y > 80 ? 140 : 250));

describe('a page in black and white', () => {
  it('is told from a page in colour', () => {
    expect(isGrey(manga((v) => [v, v, v]))).toBe(true);
    expect(isGrey(picture(160, 230, (x, y) => (y < 100 ? [240, 205, 180] : x < 80 ? [60, 110, 190] : [250, 250, 250])))).toBe(false);
    // Few colours, but an artist's: skins and a red scarf on white.
    expect(isGrey(picture(160, 230, (x, y) => (x > 50 && x < 90 && y < 60 ? [250, 214, 190] : x > 100 && x < 130 && y > 150 ? [200, 30, 40] : [255, 255, 255])))).toBe(false);
  });

  it('may be a yellowed scan, a bluish one, or bear a small stamp', () => {
    expect(isGrey(manga((v) => [v, v * 0.95, v * 0.82]))).toBe(true);
    expect(isGrey(manga((v) => [v * 0.93, v * 0.96, v]))).toBe(true);
    const page = manga((v) => [v, v, v]);
    for (let y = 200; y < 212; y++) for (let x = 10; x < 34; x++) page.data.set([220, 40, 40], (y * 160 + x) * 4);
    expect(isGrey(page)).toBe(true);
  });

  it('is told from the pages after the first ones, often in colour', () => {
    expect(samples(20)).toEqual([7, 12, 17]);
    expect(samples(3)).toEqual([1, 2]);
    expect(samples(1)).toEqual([0]);
    expect(samples(0)).toEqual([]);
  });
});

describe('the pieces a page is coloured by', () => {
  it('are one for a page, whatever its size', () => {
    for (const [w, h] of [[1080, 1536], [800, 1200], [2000, 2900]]) {
      const p = plan(w, h);
      expect(p.w).toBe(640);
      expect(p.pieces).toHaveLength(1);
      expect(p.pieces[0].h % STEP).toBe(0);
      expect(p.pieces[0].h).toBeGreaterThanOrEqual(p.h);
    }
  });

  it('are as wide as two pages when two are side by side, and never bigger than the image', () => {
    expect(plan(2160, 1536).w).toBeGreaterThan(1200);
    expect(plan(320, 460).w).toBe(320);
  });

  it('share some rows in a long strip, and leave none out', () => {
    const { h, pieces } = plan(800, 12_000);
    expect(pieces.length).toBeGreaterThan(8);
    for (const [i, p] of pieces.entries()) {
      expect(p.h % STEP).toBe(0);
      if (i > 0) expect(p.at).toBeLessThan(pieces[i - 1].at + pieces[i - 1].h);
    }
    expect(pieces.at(-1)!.at + pieces.at(-1)!.h).toBeGreaterThanOrEqual(h);
  });
});

/** Shades for the tests: white, a blue, an orange, a blond; all the others grey, and never told. */
const shadesOf = () => {
  const s = new Float32Array(SHADES * 3);
  s.set([1, 0, 0, 0.6, -0.05, -0.15, 0.75, 0.07, 0.13, 0.9, 0.005, 0.08]);
  for (let k = 4; k < SHADES; k++) s[k * 3] = 0.5;
  return s;
};

/** What the network says of a page, one shade a place (-1: it does not know). */
function told(w: number, h: number, at: (x: number, y: number) => number): Told {
  const likely = new Float32Array((w / 2) * (h / 2) * SHADES);
  for (let y = 0, i = 0; y < h / 2; y++) for (let x = 0; x < w / 2; x++, i += SHADES) {
    const k = at(x * 2, y * 2);
    likely.fill(-20, i, i + SHADES);
    if (k < 0) likely.fill(0, i, i + 3);
    else likely[i + k] = 0;
  }
  return { w: w / 2, h: h / 2, likely };
}

describe('the colours of a page', () => {
  const W = 96, H = 96;
  // Two areas parted by a line, and a bubble in the first one.
  const line = (x: number) => x >= 47 && x < 50;
  const rim = (x: number, y: number) => Math.abs(Math.hypot(x - 22, y - 24) - 14) < 1.6;
  const grey = new Uint8Array(W * H).map((_, i) => (line(i % W) || rim(i % W, Math.floor(i / W)) ? 0 : 255));
  // The network only knows a few places of each.
  const layer = paint(grey, W, H, told(W, H, (x, y) => (Math.hypot(x - 22, y - 24) < 8 ? 0 : x < 20 && y > 60 ? 1 : x > 70 && y > 60 ? 2 : -1)), shadesOf());
  const at = (x: number, y: number) => [...layer.subarray((y * W + x) * 4, (y * W + x) * 4 + 3)];
  const apart = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));

  it('fill what the lines close, up to them, and do not cross them', () => {
    for (const y of [70, 80, 90]) {
      const [blue, orange] = [at(4, y), at(90, y)];
      expect(blue[2] - blue[0]).toBeGreaterThan(20);
      expect(orange[0] - orange[2]).toBeGreaterThan(20);
      // One flat colour on each side, as far as the line.
      for (const x of [20, 30, 44]) expect(apart(at(x, y), blue), `${x}, ${y}`).toBeLessThan(16);
      for (const x of [53, 62, 75]) expect(apart(at(x, y), orange), `${x}, ${y}`).toBeLessThan(16);
    }
  });

  it('leave the paper of a bubble white', () => {
    for (const [x, y] of [[22, 24], [16, 20], [30, 28]]) expect(Math.min(...at(x, y)), `${x}, ${y}`).toBeGreaterThan(246);
  });
});

describe('hair', () => {
  /** A head of hair told blond on a white page, drawn with strands of ink that wide, every ten places. */
  const hair = (strand: number) => {
    const [w, h] = [128, 128];
    const inside = (x: number, y: number) => Math.hypot(x - 64, y - 64) < 40;
    const grey = new Uint8Array(w * h).map((_, i) => (inside(i % w, Math.floor(i / w)) && (i % w) % 10 < strand ? 0 : 255));
    const layer = paint(grey, w, h, told(w, h, (x, y) => (inside(x, y) ? 3 : 0)), shadesOf());
    // The middle of the light between two strands.
    const at = (64 * w + 67) * 4;
    return layer[at] - layer[at + 2];
  };

  it('drawn with lines is blond, and black with white shines when much of it is black', () => {
    expect(hair(1)).toBeGreaterThan(40);
    expect(hair(4)).toBeLessThan(0);
  });
});

describe('the network that colours', () => {
  const file = readFileSync(new URL('../src/assets/tint.bin', import.meta.url));
  const net = canRunNets() ? new TintNet(file.buffer.slice(file.byteOffset, file.byteOffset + file.length) as ArrayBuffer) : null;

  it.runIf(net)('leaves an empty paper white, and its first shade is that white', () => {
    expect([...net!.shades.slice(0, 3)].map((v) => Math.round(v * 100) / 100)).toEqual([1, 0, 0]);
    const grey = new Uint8Array(128 * 128).fill(255);
    const layer = paint(grey, 128, 128, net!.run(grey, 128, 128), net!.shades);
    let dark = 0;
    for (let i = 0; i < layer.length; i += 4) if (Math.min(layer[i], layer[i + 1], layer[i + 2]) < 240) dark++;
    expect(dark).toBeLessThan(128 * 128 * 0.01);
  });

  it.runIf(net)('leaves a page of text white, and one with a title alone', () => {
    const [w, h] = [320, 448];
    // Letters of a few strokes, in words, in lines that end where they want.
    const letters = (from: number, to: number, size: number) => {
      const page = new Uint8Array(w * h).fill(255);
      let seed = 5;
      const chance = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      const stroke = (x: number, y: number, long: number, tall: number) => {
        for (let b = Math.floor(y); b < y + tall; b++) for (let a = Math.floor(x); a < Math.min(w, x + long); a++) page[b * w + a] = 0;
      };
      for (let y = from; y + size < to; y += size * 1.7) {
        const end = w - 40 - chance() * w * 0.35;
        for (let x = 40; x < end; x += size * 0.45)
          for (let k = chance() * 7; k > 0 && x < end; k--) {
            const wide = size * (0.35 + chance() * 0.3);
            if (chance() < 0.8) stroke(x, y, 1, size);
            for (const at of [0, 0.5, 0.9]) if (chance() < 0.5) stroke(x, y + size * at, wide, 1);
            if (chance() < 0.4) stroke(x + wide, y, 1, size);
            x += wide + size * 0.2;
          }
      }
      return page;
    };
    for (const page of [letters(40, 400, 9), letters(120, 170, 24)]) {
      const layer = paint(page, w, h, net!.run(page, w, h), net!.shades);
      let tinted = 0;
      for (let p = 0; p < w * h; p++) if (page[p] === 255 && Math.min(layer[p * 4], layer[p * 4 + 1], layer[p * 4 + 2]) < 235) tinted++;
      expect(tinted).toBeLessThan(w * h * 0.03);
    }
  });

  it.runIf(net)('says the same thing twice, whatever was looked at in between', () => {
    const page = (n: number) => new Uint8Array(64 * 96).map((_, i) => (i % n < 3 ? 10 : 230));
    const first = net!.run(page(17), 64, 96);
    net!.run(page(23), 96, 64);
    expect(net!.run(page(17), 64, 96)).toEqual(first);
  });
});

const pageOf = (index: number, more: Partial<Page> = {}): Page => ({ id: `p${index}`, chapterId: 'c', index, name: '', width: 10, height: 10, blob: new Blob([]), status: 'done', bubbles: [], ...more });

describe('the painter', () => {
  it('starts with the page being read, then those that come next', () => {
    expect(paintOrder(8, 3)).toEqual([3, 4, 5, 6, 2, 7, 1, 0]);
    expect(paintOrder(3, 0)).toEqual([0, 1, 2]);
    expect(paintOrder(3, 2)).toEqual([2, 1, 0]);
    expect([...paintOrder(40, 17)].sort((a, b) => a - b)).toEqual([...Array(40).keys()]);
  });

  it('follows the reader, and leaves out the pages that have their colours', async () => {
    const pages = [0, 1, 2, 3, 4, 5].map((i) => pageOf(i, i === 1 ? { tint: { v: TINT_V } } : i === 4 ? { tint: { v: TINT_V - 1, layer: 'old' } } : {}));
    let current = 0;
    const done: number[] = [];
    const able = await paintAll(() => pages, () => current, NEVER, async (p) => {
      done.push(p.index);
      if (done.length === 1) current = 4;
      return { v: TINT_V };
    });
    expect(able).toBe(true);
    expect(done).toEqual([0, 4, 5, 3, 2]);
  });

  it('gives up on a device that cannot, not for one page', async () => {
    const pages = [...Array(9).keys()].map((i) => pageOf(i));
    const tried = vi.fn(async (p: Page) => (p.index === 1 ? undefined : { v: TINT_V }));
    expect(await paintAll(() => pages, () => 0, NEVER, tried)).toBe(true);
    expect(tried).toHaveBeenCalledTimes(9);
    const never = vi.fn(async () => {
      throw new Error('no memory');
    });
    expect(await paintAll(() => pages, () => 0, NEVER, never)).toBe(false);
    expect(never).toHaveBeenCalledTimes(3);
  });

  it('gives up once the app died twice in a row at it, then may be asked again', async () => {
    const kept = new Map([['webtrad.colour.busy', '2']]);
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) });
    vi.resetModules();
    const again = await import('../src/lib/colour');
    const marks: (string | undefined)[] = [];
    const paint = async () => {
      marks.push(kept.get('webtrad.colour.busy'));
      return { v: TINT_V };
    };
    expect(await again.paintAll(() => [pageOf(0), pageOf(1)], () => 0, NEVER, paint)).toBe(false);
    expect(marks).toEqual([]);
    expect(await again.paintAll(() => [pageOf(0), pageOf(1)], () => 0, NEVER, paint)).toBe(true);
    // Kept only while a page is being coloured.
    expect(marks).toEqual(['1', '1']);
    expect(kept.size).toBe(0);
    vi.unstubAllGlobals();
  });

  it('stops when the chapter is left', async () => {
    const stop = new AbortController();
    const seen: number[] = [];
    await paintAll(() => [pageOf(0), pageOf(1)], () => 0, stop.signal, async (p) => {
      seen.push(p.index);
      stop.abort();
      return undefined;
    });
    expect(seen).toEqual([0]);
  });
});

describe('a page whose texts are translated', () => {
  const text = (more: Partial<Bubble> = {}): Bubble => ({ id: 'b', x: 100, y: 200, w: 80, h: 30, original: 'RUN!', translation: 'COURS !', fontSize: 24, ...more });
  /** A text on the drawing, repaired under it. */
  const onArt = { patch: 'data:image/jpeg;base64,AAAA', patchBox: { x: 90, y: 190, w: 100, h: 50 } };
  const inBubble = { area: { x: 80, y: 180, w: 120, h: 70 }, fill: '#fdfefd' };
  const translated = (index: number, bubble: Bubble, more: Partial<Page> = {}) => pageOf(index, { width: 800, height: 1200, bubbles: [bubble], tint: { v: TINT_V, layer: 'old' }, ...more });

  it('is looked at as it is shown, without its original letters', () => {
    const page = { width: 800, height: 1200 };
    expect(erasedOf(text(onArt), page)).toMatchObject({ ...onArt.patchBox, patch: onArt.patch });
    // A plain band goes past the letters on every side, turned like them.
    for (const b of [text(), text(inBubble), text({ rotation: 12 })]) {
      const band = erasedOf(b, page)!;
      expect(band.patch).toBeUndefined();
      expect(band.turn).toBe(b.rotation);
      expect(band.x + band.w / 2).toBeCloseTo(140, 3);
      expect(band.y + band.h / 2).toBeCloseTo(215, 3);
      if (!b.rotation) expect(band.w > 80 && band.h > 30).toBe(true);
    }
    for (const kept of [{ translation: ' ' }, { hidden: true }, { asDrawn: true }]) expect(erasedOf(text({ ...onArt, ...kept }), page)).toBeNull();
  });

  it('is coloured again, once, when letters were taken off its drawing since', async () => {
    const pages = [
      translated(0, text(onArt)),
      // Nothing to colour under a text in the white of a bubble.
      translated(1, text(inBubble)),
      // Still being read; left as it was drawn; in colour already.
      translated(2, text(onArt), { status: 'translating' }),
      translated(3, text({ ...onArt, hidden: true })),
      translated(4, text(onArt), { tint: { v: TINT_V } }),
      translated(5, text({ ...inBubble, fill: '#202020' })),
      translated(6, text()),
    ];
    const done: number[] = [];
    await paintAll(() => pages, () => 0, NEVER, async (p) => (done.push(p.index), { v: TINT_V }));
    expect(done).toEqual([0, 5, 6]);
  });

  it('keeps with its colours which letters were off it', async () => {
    const looked: Erased[][] = [];
    const kept: Partial<Page>[] = [];
    vi.resetModules();
    vi.doMock('../src/lib/pagework', () => ({ greyPage: async () => true, tintPage: async (_: Page, erased: Erased[]) => (looked.push(erased), 'new') }));
    vi.doMock('../src/lib/db', async (original) => ({ ...(await original<object>()), patchPage: async (_: string, patch: Partial<Page>) => void kept.push(patch) }));
    const { coloursOf } = await import('../src/lib/colour');
    const page = translated(0, text(onArt));
    const tint = await coloursOf(page);
    expect(tint).toMatchObject({ v: TINT_V, layer: 'new', of: expect.any(Number) });
    expect(kept).toEqual([{ tint }]);
    expect(looked).toEqual([[expect.objectContaining({ patch: onArt.patch })]]);
    // Not made again, for the same page nor for its record read again.
    await coloursOf(page);
    await coloursOf({ ...page, tint });
    expect(looked).toHaveLength(1);
    // The text was read again, elsewhere: they are.
    await coloursOf({ ...page, tint, bubbles: [text({ ...onArt, patchBox: { ...onArt.patchBox, y: 240 } })] });
    expect(looked).toHaveLength(2);
    // A page with no text on its drawing says nothing.
    expect(await coloursOf(pageOf(3))).toEqual({ v: TINT_V, layer: 'new' });
    vi.doUnmock('../src/lib/pagework');
    vi.doUnmock('../src/lib/db');
    vi.resetModules();
  });
});

describe('the series read in colour', () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) });
    updateSettings({ colour: undefined });
  });

  it('are chosen one by one, for all their chapters', () => {
    expect(inColour('Kage - Chapitre 3')).toBe(false);
    setInColour('Kage - Chapitre 3', true);
    expect(inColour('Kage - Chapitre 4')).toBe(true);
    expect(inColour('Autre - Chapitre 4')).toBe(false);
  });

  it('are all of them with the setting, but those put back in black and white', () => {
    setInColour('Kage - Chapitre 3', false);
    updateSettings({ colour: true });
    expect(inColour('Autre - Chapitre 1')).toBe(true);
    expect(inColour('Kage - Chapitre 4')).toBe(false);
  });
});
