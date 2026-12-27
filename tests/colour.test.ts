import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { choosePalette, inColour, luckOf, LUCKS, otherColours, paintAll, paintOrder, samples, setInColour, TINT_V, wayOf } from '../src/lib/colour';
import type { Pixels } from '../src/lib/imageproc';
import { erasedOf, type Erased } from '../src/lib/layout';
import { updateSettings } from '../src/lib/settings';
import { canRunNets, LINKS, SAID, SHADES, STEP, TintNet, TRAITS, type Told } from '../src/lib/smallnets';
import { Cut, paint as painted, type Known } from '../src/lib/tint';
import { hides, NETS } from '../src/lib/smallnets.worker';
import { huesOf, toLab } from '../src/lib/tinthues';
import { trueOnes } from '../src/lib/tintluck';
import { paletteOf, PALETTES } from '../src/lib/tintpalettes';
import { study } from '../src/lib/tintstudy';
import { waysOf } from '../src/lib/tintthings';
import { isGrey, plan } from '../src/lib/tintpage';
import type { Bubble, Page } from '../src/lib/types';

const NEVER = new AbortController().signal;
/** A series, and its luck. */
const TITLE = 'Kage - Chapitre 3';
const LUCK = luckOf(TITLE);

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
    for (const [w, h] of [[1080, 1536], [832, 1248], [2000, 2900], [1000, 1700]]) {
      const p = plan(w, h);
      // (Near enough for a collar to be told from the neck.)
      expect(p.w).toBe(832);
      expect(p.pieces).toHaveLength(1);
      expect(p.pieces[0].h % STEP).toBe(0);
      expect(p.pieces[0].h).toBeGreaterThanOrEqual(p.h);
    }
  });

  it('are as wide as two pages when two are side by side, and never bigger than the image', () => {
    const { w, h, pieces } = plan(2160, 1536);
    expect(w).toBeGreaterThan(1280);
    expect(pieces).toHaveLength(1);
    // More places than that take a phone too much memory.
    expect(w * h).toBeLessThan(1.36e6);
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

/** The layer of a page, with a luck and nothing known of its series. */
const paint = (grey: Uint8Array, w: number, h: number, said: Told, shades: Float32Array, luck = 1, known: Known = new Float32Array(0)) => painted(grey, w, h, said, shades, { luck, known }).layer;

/** Shades for the tests: white, a blue, an orange, a skin, a green, a red, a purple; all the others grey, and never told. */
const [WHITE, BLUE, ORANGE, SKIN, GREEN, RED, PURPLE] = [0, 1, 2, 3, 4, 5, 6];
const shadesOf = () => {
  const s = new Float32Array(SHADES * 3);
  s.set([1, 0, 0, 0.6, -0.05, -0.15, 0.75, 0.07, 0.13, 0.92, 0.02, 0.035, 0.7, -0.13, 0.1, 0.6, 0.2, 0.1, 0.55, 0.12, -0.15]);
  for (let k = 7; k < SHADES; k++) s[k * 3] = 0.5;
  return s;
};

/** What the network says of a page: the shades it hesitates between at each place, what kind of thing is there (one kind when not said), and which one of them. */
function told(w: number, h: number, at: (x: number, y: number) => readonly number[], kind: (x: number, y: number) => number = () => 0, one: (x: number, y: number) => number = kind): Told {
  const said = new Float32Array((w / 2) * (h / 2) * SAID);
  for (let y = 0, i = 0; y < h / 2; y++) for (let x = 0; x < w / 2; x++, i += SAID) {
    said.fill(-20, i, i + SHADES);
    for (const k of at(x * 2, y * 2)) said[i + k] = 0;
    said[i + SHADES + kind(x * 2, y * 2)] = 1;
    for (const [l, [dy, dx]] of LINKS.entries()) {
      const there = y + dy < h / 2 && x + dx < w / 2 && x + dx >= 0;
      said[i + SHADES + TRAITS + l] = there && one(x * 2, y * 2) === one((x + dx) * 2, (y + dy) * 2) ? 6 : -6;
    }
  }
  return { w: w / 2, h: h / 2, said };
}

/** The colour of a place alone, of one tone, when these are the shades it may be of. */
const place = (tone: number, likely: [shade: number, much: number][], shades: Float32Array, luck = 1) => {
  const said = told(32, 32, () => []);
  for (let i = 0; i < said.said.length; i += SAID) for (const [k, v] of likely) said.said[i + k] = Math.log(v);
  return [...paint(new Uint8Array(32 * 32).fill(tone), 32, 32, said, shades, luck).subarray(16 * 33 * 4, 16 * 33 * 4 + 3)];
};

describe('the colours of a page', () => {
  const W = 96, H = 96;
  // Two areas parted by a line, and a bubble in the first one.
  const line = (x: number) => x >= 47 && x < 50;
  const rim = (x: number, y: number) => Math.abs(Math.hypot(x - 22, y - 24) - 14) < 1.6;
  const grey = new Uint8Array(W * H).map((_, i) => (line(i % W) || rim(i % W, Math.floor(i / W)) ? 0 : 255));
  // The network only knows a few places of each.
  const knows = (x: number, y: number) => (Math.hypot(x - 22, y - 24) < 8 ? [WHITE] : x < 20 && y > 60 ? [BLUE] : x > 70 && y > 60 ? [ORANGE] : [WHITE, BLUE, ORANGE]);
  const layer = paint(grey, W, H, told(W, H, knows, (x) => (x < 48 ? 0 : 1), (x, y) => (Math.hypot(x - 22, y - 24) < 14 ? 2 : x < 48 ? 0 : 1)), shadesOf());
  const at = (x: number, y: number) => [...layer.subarray((y * W + x) * 4, (y * W + x) * 4 + 3)];
  const apart = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));

  it('fill what the lines close, up to them, and do not cross them', () => {
    for (const y of [70, 80, 90]) {
      const [blue, orange] = [at(4, y), at(90, y)];
      expect(blue[2] - blue[0]).toBeGreaterThan(20);
      expect(orange[0] - orange[2]).toBeGreaterThan(20);
      // One colour on each side, as far as the line (a little softer where the network was less sure).
      for (const x of [20, 30, 44]) expect(apart(at(x, y), blue), `${x}, ${y}`).toBeLessThan(36);
      for (const x of [53, 62, 75]) expect(apart(at(x, y), orange), `${x}, ${y}`).toBeLessThan(36);
      expect(at(44, y)[2] - at(44, y)[0]).toBeGreaterThan(20);
      expect(at(53, y)[0] - at(53, y)[2]).toBeGreaterThan(20);
    }
  });

  it('are its own for a small thing in a big one, through a thin line', () => {
    // A face in a field, that could be of a skin or white; the field is surely green.
    const S = 320;
    const face = (x: number, y: number) => Math.hypot(x - 160, y - 160);
    const thin = new Uint8Array(S * S).map((_, i) => (Math.abs(face(i % S, Math.floor(i / S)) - 16) < 0.6 ? 120 : face(i % S, Math.floor(i / S)) < 16 ? 245 : 215));
    const field = paint(thin, S, S, told(S, S, (x, y) => (face(x, y) < 16 ? [WHITE, SKIN] : [GREEN]), (x, y) => (face(x, y) < 16 ? 0 : 1)), shadesOf());
    const [r, g] = field.subarray((160 * S + 160) * 4);
    expect(r).toBeGreaterThan(g);
    const [r2, g2] = field.subarray((160 * S + 60) * 4);
    expect(g2 - r2).toBeGreaterThan(20);
  });

  it('leave the paper of a bubble white', () => {
    for (const [x, y] of [[22, 24], [16, 20], [30, 28]]) expect(Math.min(...at(x, y)), `${x}, ${y}`).toBeGreaterThan(246);
  });
});

describe('the colours nothing on a page tells', () => {
  // Two panels. In each a face, sure, and the same jacket, that could be of many colours; in the second one, another jacket too.
  const [W, H] = [192, 128];
  const panel = (x: number) => (x < 94 ? 0 : x < 98 ? -1 : 1);
  const rows = (y: number) => (y < 40 ? 'face' : y < 44 ? 'line' : y < 84 ? 'jacket' : y < 88 ? 'line' : 'other');
  const grey = new Uint8Array(W * H).map((_, i) => (panel(i % W) < 0 || rows(Math.floor(i / W)) === 'line' ? 0 : 230));
  const ANY = [BLUE, ORANGE, GREEN, RED, PURPLE];
  const coloured = (luck: number) => {
    const said = told(W, H, (_, y) => (rows(y) === 'face' ? [SKIN] : ANY), (x, y) => (rows(y) === 'face' ? 0 : rows(y) === 'jacket' ? 1 : panel(x) === 0 ? 1 : 2));
    const layer = paint(grey, W, H, said, shadesOf(), luck);
    const at = (x: number, y: number) => [...layer.subarray((y * W + x) * 4, (y * W + x) * 4 + 3)];
    return { faces: [at(40, 20), at(150, 20)], jackets: [at(40, 64), at(150, 64)], other: at(150, 108) };
  };
  const lucks = Array.from({ length: 16 }, (_, i) => coloured(i * 7919 + 1));
  const apart = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));

  it('are drawn once for a garment, wherever it is', () => {
    for (const { jackets: [a, b] } of lucks) expect(apart(a, b)).toBeLessThan(6);
  });

  it('are others with another luck, but those it is sure of', () => {
    const looks = new Set(lucks.map(({ jackets: [a] }) => a.map((v) => Math.round(v / 40)).join()));
    expect(looks.size).toBeGreaterThanOrEqual(3);
    for (const { faces } of lucks) for (const face of faces) expect(apart(face, lucks[0].faces[0])).toBeLessThan(6);
  });

  it('are not those of every garment', () => {
    expect(lucks.filter(({ jackets: [a], other }) => apart(a, other) > 60).length).toBeGreaterThanOrEqual(5);
  });

  it('are the same each time the page is made', () => {
    expect(coloured(5)).toEqual(coloured(5));
  });

  const CREAM = 7;
  const shades = shadesOf();
  shades.set([0.96, 0.006, 0.054], CREAM * 3);
  shades.set([0.8, 0.055, 0.075], SKIN * 3);

  it('are those of a skin where there may be a hand; a wall is no cream', () => {
    for (let luck = 1; luck < 9; luck++) {
      // Left blank by its artist, it is more likely white than anything else: it is no white hand.
      const hand = place(255, [[WHITE, 0.45], [CREAM, 0.3], [SKIN, 0.25]], shades, luck);
      expect(hand[0] - hand[2]).toBeGreaterThan(20);
      // Nearly white is no colour for what was made grey: it has the other one.
      const wall = place(160, [[WHITE, 0.3], [CREAM, 0.4], [GREEN, 0.3]], shades, luck);
      expect(wall[1] - wall[0]).toBeGreaterThan(20);
    }
  });

  it('are browner in the shade when they are yellowish, not khaki', () => {
    const [light, shade] = [250, 140].map((tone) => place(tone, [[CREAM, 1]], shades));
    // From red to blue, where green stands: high for a yellow, half way for a brown.
    const yellow = ([r, g, b]: number[]) => (g - b) / (r - b);
    expect(yellow(light)).toBeGreaterThan(0.6);
    expect(yellow(shade)).toBeLessThan(0.55);
    // Any other colour stays what it is.
    const [blue, shaded] = [250, 140].map((tone) => place(tone, [[BLUE, 1]], shades));
    expect(apart(blue, shaded)).toBeLessThan(6);
  });

  it('stay those they were on the pages before', () => {
    // The same jacket on three pages; on the next ones the network leans a little to another shade.
    const page = (luck: number, known: Known, more?: number) => {
      const said = told(W, H, (_, y) => (rows(y) === 'face' ? [SKIN] : ANY), (_, y) => (rows(y) === 'face' ? 0 : 1));
      if (more !== undefined) for (let i = 0; i < said.said.length; i += SAID) if (said.said[i + BLUE] === 0) said.said[i + more] += 1.5;
      const made = painted(grey, W, H, said, shadesOf(), { luck, known });
      const at = (64 * W + 40) * 4;
      return { jacket: [...made.layer.subarray(at, at + 3)], known: made.known };
    };
    let changed = 0;
    for (let luck = 1; luck < 9; luck++) {
      const first = page(luck, new Float32Array(0));
      expect(first.known.length).toBeGreaterThan(0);
      for (const more of ANY) {
        const next = page(luck, first.known, more);
        expect(apart(next.jacket, first.jacket)).toBeLessThan(18);
        // Known already: nothing more to remember.
        expect(next.known.length).toBe(first.known.length);
        if (apart(page(luck, new Float32Array(0), more).jacket, first.jacket) > 40) changed++;
      }
    }
    expect(changed).toBeGreaterThan(3);
  });

  it('are those a picture in colour shows, whatever the luck', () => {
    // On the cover the first jacket is red, in the light then in the shade; the other one is blue.
    const cover = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      const [x, y] = [i % W, Math.floor(i / W)];
      const light = y < 64 ? 1 : 0.6;
      cover.set(panel(x) < 0 ? [0, 0, 0, 255] : panel(x) === 0 ? [215 * light, 60 * light, 70 * light, 255] : [70 * light, 130 * light, 225 * light, 255], i * 4);
    }
    const greys = new Uint8Array(W * H).map((_, i) => cover[i * 4] * 0.299 + cover[i * 4 + 1] * 0.587 + cover[i * 4 + 2] * 0.114);
    const known = study(new Cut(greys, W, H, told(W, H, () => ANY, (x) => (panel(x) === 0 ? 1 : 2)), shadesOf()), cover, W, new Float32Array(0));
    expect(known.length).toBeGreaterThan(0);
    expect(trueOnes(known)).toEqual(known);
    let changed = 0;
    for (let luck = 1; luck < 9; luck++) {
      // The network finds green much likelier there: the cover knows better.
      const page = (k: Known) => {
        const said = told(W, H, () => ANY, (x) => (panel(x) === 0 ? 1 : 2));
        for (let i = 0; i < said.said.length; i += SAID) said.said[i + GREEN] += 1.5;
        const { layer, known: after } = painted(grey, W, H, said, shadesOf(), { luck, known: k });
        return { red: [...layer.subarray((64 * W + 40) * 4, (64 * W + 40) * 4 + 3)], blue: [...layer.subarray((64 * W + 150) * 4, (64 * W + 150) * 4 + 3)], after };
      };
      const { red, blue, after } = page(known);
      expect(red[0] - red[2]).toBeGreaterThan(40);
      expect(red[0] - red[1]).toBeGreaterThan(40);
      expect(blue[2] - blue[0]).toBeGreaterThan(40);
      expect(trueOnes(after).length).toBe(known.length);
      if (apart(page(new Float32Array(0)).red, red) > 40) changed++;
    }
    expect(changed).toBeGreaterThan(3);
  });

  it('are remembered for so many things and no more', () => {
    let known: Known = new Float32Array(0);
    const blank = new Uint8Array(32 * 32).fill(230);
    // Ninety small pages, on each of them another thing.
    for (let p = 0; p < 90; p++) {
      const said = told(32, 32, () => ANY);
      const [a, b] = [(p * 2.39996) % (2 * Math.PI), ((p * 0.7548) % 1) * Math.PI];
      for (let i = 0; i < said.said.length; i += SAID) said.said.set([Math.cos(a), Math.sin(a) * Math.cos(b), Math.sin(a) * Math.sin(b), Math.cos(p), Math.sin(p * 1.7), Math.cos(p * 2.3), Math.sin(p * 3.1), Math.cos(p * 5.3)], i + SHADES);
      known = painted(blank, 32, 32, said, shadesOf(), { luck: 3, known }).known;
    }
    expect(known.length / (TRAITS + 4)).toBeGreaterThan(20);
    expect(known.length / (TRAITS + 4)).toBeLessThanOrEqual(64);
  });
});

describe('a page in a palette', () => {
  // A face and a tree, sure; a jacket and a wall that could be of any colour; a bubble, less surely white than that; a line between them.
  const [W, H] = [160, 160];
  const rows = ['face', 'tree', 'jacket', 'wall', 'bubble'] as const;
  const row = (y: number) => rows[Math.floor(y / 32)];
  const line = (y: number) => y % 32 > 28;
  const grey = new Uint8Array(W * H).map((_, i) => (line(Math.floor(i / W)) ? 0 : row(Math.floor(i / W)) === 'bubble' ? 255 : 225));
  const ANY = [BLUE, ORANGE, GREEN, RED, PURPLE];
  const kind = (_: number, y: number) => rows.indexOf(row(y));
  const says = () => {
    const said = told(W, H, (_, y) => ({ face: [SKIN], tree: [GREEN], jacket: ANY, wall: ANY, bubble: [WHITE, BLUE, ORANGE] })[row(y)], kind);
    for (let i = 0; i < said.said.length; i += SAID) if (said.said[i + WHITE] === 0) said.said[i + WHITE] = 1.4;
    return said;
  };
  const none: Known = new Float32Array(0);
  const cut = () => new Cut(grey, W, H, says(), shadesOf());
  const at = (rgba: Uint8ClampedArray, what: (typeof rows)[number], w = W) => {
    const i = ((rows.indexOf(what) * 32 + 14) * (w / W) * w + w / 2) * 4;
    return [...rgba.subarray(i, i + 3)];
  };
  const apart = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
  /** Which way a colour leans, and how far it is from grey. */
  const lean = (rgb: number[]) => {
    const lab = new Float32Array(3);
    toLab(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, lab, 0);
    return { way: Math.atan2(lab[2], lab[1]), much: Math.hypot(lab[1], lab[2]) };
  };
  const natural = cut().paint({ luck: 3, known: none }).layer;

  it('takes its colours for what may have any, never for a face, a tree, a bubble', () => {
    for (const { name, colours } of PALETTES.slice(1)) {
      const ways = colours.map((c) => lean([1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16))));
      for (const luck of [1, 2, 3]) {
        const page = cut().paint({ luck, known: none, palette: name }).layer;
        for (const what of ['face', 'tree', 'bubble'] as const) expect(apart(at(page, what), at(natural, what)), `${name} ${what}`).toBeLessThan(name === 'neon' ? 36 : 24);
        for (const what of ['jacket', 'wall'] as const) {
          const { way, much } = lean(at(page, what));
          // (One of its own colours, or none: it has some that are nearly grey.)
          const near = Math.min(...ways.map((w) => Math.abs(Math.atan2(Math.sin(way - w.way), Math.cos(way - w.way)))));
          expect(near < 0.35 || much < 0.04, `${name} ${what} ${at(page, what)}`).toBe(true);
        }
      }
    }
  });

  it('is not the same in all of them', () => {
    const looks = new Set(PALETTES.map(({ name }) => at(cut().paint({ luck: 3, known: none, palette: name }).layer, 'jacket').map((v) => Math.round(v / 24)).join()));
    expect(looks.size).toBeGreaterThan(8);
  });

  it('can be painted in one after the other, each as if it were alone', () => {
    const page = cut();
    for (const palette of ['sakura', 'natural', 'neon', 'sakura']) expect(page.paint({ luck: 3, known: none, palette }).layer).toEqual(cut().paint({ luck: 3, known: none, palette }).layer);
  });

  it('is shown in small as it will be: its lines black, its paper white', () => {
    const page = cut();
    const small = page.small({ luck: 3, known: none, palette: 'ocean' });
    expect(small.length).toBe((W / 2) * (H / 2) * 4);
    const { layer } = page.paint({ luck: 3, known: none, palette: 'ocean' });
    for (const what of rows) expect(apart(at(small, what, W / 2), at(layer, what).map((v) => (v * (what === 'bubble' ? 255 : 225)) / 255)), what).toBeLessThan(8);
    expect(Math.max(...small.subarray((15 * (W / 2) + 40) * 4, (15 * (W / 2) + 40) * 4 + 3))).toBeLessThan(20);
  });

  it('has natural colours when it has no such name', () => {
    expect(paletteOf(undefined).name).toBe('natural');
    expect(paletteOf('no more').name).toBe('natural');
    expect(new Set(PALETTES.map((p) => p.name)).size).toBe(PALETTES.length);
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

  it.runIf(net)('makes a face left light a fair one, whichever skin it leans to: it is that of the panel before', () => {
    const hues = huesOf(net!.shades);
    const ways = waysOf(hues);
    const most = (n: number, v: (i: number) => number) => [...Array(n).keys()].reduce((a, b) => (v(b) > v(a) ? b : a));
    /** The shade that is the most of the hue that is the most so. */
    const shade = (v: (f: number) => number) => {
      const f = most(hues.count, v);
      return most(SHADES, (k) => [0, 1].reduce((sum, i) => sum + (hues.of[k * 2 + i] === f ? hues.much[k * 2 + i] : 0), 0));
    };
    const [fair, tan, cream] = [shade((f) => ways.clear[f]), shade((f) => ways.skin[f] * (1 - ways.rosy[f])), shade((f) => ways.fair[f] * (1 - ways.skin[f]))];
    const face = (tone: number, much: number[]) => place(tone, [fair, tan, cream, 0].map((k, i) => [k, much[i]]), net!.shades);
    const [one, other] = [face(245, [0.4, 0.2, 0.25, 0.15]), face(245, [0.25, 0.4, 0.2, 0.15])];
    expect(one[0]).toBeGreaterThan(235);
    expect(Math.max(...one.map((v, i) => Math.abs(v - other[i])))).toBeLessThan(16);
    // Blond hair is not one: it stays cream.
    expect(face(245, [0, 0, 1, 0])[1]).toBeGreaterThan(one[1] + 30);
    // Drawn in greys, it is what is likely.
    expect(face(130, [0.25, 0.4, 0.2, 0.15])[0]).toBeLessThan(other[0] - 16);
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

  it.runIf(net)('looks once at a page seen in several palettes', () => {
    const run = vi.spyOn(TintNet.prototype, 'run');
    const paint = NETS.tint(file.buffer.slice(file.byteOffset, file.byteOffset + file.length) as ArrayBuffer);
    const [w, h] = [128, 160];
    const page = (n: number) => new Uint8ClampedArray(w * h).map((_, i) => (i % n < 3 ? 10 : 200));
    const known = new Float32Array(0);
    const first = paint(page(17), w, h, { luck: 3, known, tried: ['natural', 'neon', 'sepia'] });
    expect(first.map((m) => m.length)).toEqual([1, 2, 3].map(() => (w / 2) * (h / 2) * 4));
    const [layer] = paint(page(17), w, h, { luck: 3, known, palette: 'neon' });
    expect(layer.length).toBe(w * h * 4);
    expect(run).toHaveBeenCalledTimes(1);
    // Another one is looked at, then the first one again; its colours are the same.
    paint(page(23), w, h, { luck: 3, known });
    expect(paint(page(17), w, h, { luck: 3, known, palette: 'neon' })[0]).toEqual(layer);
    expect(run).toHaveBeenCalledTimes(3);
    // As in the reader: a page, its palettes, then the next page.
    paint(page(23), w, h, { luck: 3, known });
    paint(page(23), w, h, { luck: 3, known, tried: ['natural', 'neon'] });
    expect(paint(page(17), w, h, { luck: 3, known, palette: 'neon' })[0]).toEqual(layer);
    run.mockRestore();
  });

  it.runIf(net)('gives no layer that would hide the page: it stays in black and white', () => {
    const [w, h] = [128, 160];
    const page = new Uint8ClampedArray(w * h).map((_, i) => (i % 17 < 3 ? 10 : 200));
    const paint = NETS.tint(file.buffer.slice(file.byteOffset, file.byteOffset + file.length) as ArrayBuffer);
    const known = new Float32Array(0);
    const wrong = vi.spyOn(Cut.prototype, 'paint').mockReturnValueOnce({ layer: new Uint8ClampedArray(w * h * 4), known });
    expect(() => paint(page.slice(), w, h, { luck: 3, known })).toThrow('hides its page');
    wrong.mockRestore();
    expect(hides(paint(page.slice(), w, h, { luck: 3, known })[0], page)).toBe(false);
    // What is drawn black may well be black.
    expect(hides(new Uint8Array(w * h * 4), new Uint8Array(w * h).fill(20))).toBe(false);
  });

  it.runIf(net)('says the same thing twice, whatever was looked at, or painted where it works, in between', () => {
    const page = (n: number) => new Uint8Array(64 * 96).map((_, i) => (i % n < 3 ? 10 : 230));
    const says = () => net!.run(page(17), 64, 96);
    const first = says().said.slice();
    const layer = paint(page(17), 64, 96, says(), net!.shades);
    expect(says().said).toEqual(first);
    net!.run(page(23), 96, 64);
    expect(says().said).toEqual(first);
    // (Seen in small once it is painted, it takes less room than before: all it ever took is to be cleared.)
    const cut = new Cut(page(17), 64, 96, says(), net!.shades);
    cut.paint({ luck: 1, known: new Float32Array(0) });
    cut.small({ luck: 1, known: new Float32Array(0) });
    expect(says().said).toEqual(first);
    // The painter does the same in a memory of its own.
    expect(paint(page(17), 64, 96, { w: 32, h: 48, said: first }, net!.shades)).toEqual(layer);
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
    const pages = [0, 1, 2, 3, 4, 5].map((i) => pageOf(i, i === 1 ? { tint: { v: TINT_V } } : i === 4 ? { tint: { v: TINT_V - 1, layer: 'old', luck: LUCK } } : {}));
    let current = 0;
    const done: number[] = [];
    const able = await paintAll(() => pages, () => current, TITLE, NEVER, async (p) => {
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
    expect(await paintAll(() => pages, () => 0, TITLE, NEVER, tried)).toBe(true);
    expect(tried).toHaveBeenCalledTimes(9);
    const never = vi.fn(async () => {
      throw new Error('no memory');
    });
    expect(await paintAll(() => pages, () => 0, TITLE, NEVER, never)).toBe(false);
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
    expect(await again.paintAll(() => [pageOf(0), pageOf(1)], () => 0, TITLE, NEVER, paint)).toBe(false);
    expect(marks).toEqual([]);
    expect(await again.paintAll(() => [pageOf(0), pageOf(1)], () => 0, TITLE, NEVER, paint)).toBe(true);
    // Kept only while a page is being coloured.
    expect(marks).toEqual(['1', '1']);
    expect(kept.size).toBe(0);
    vi.unstubAllGlobals();
  });

  it('leaves the other pages alone while a palette is being chosen', async () => {
    const pages = [0, 1, 2, 3].map((i) => pageOf(i));
    const done: number[] = [];
    let choosing = true;
    const paint = async (p: Page) => (done.push(p.index), { v: TINT_V });
    const tried = new Map<string, string>();
    await paintAll(() => pages, () => 2, TITLE, NEVER, paint, tried, () => choosing);
    expect(done).toEqual([2]);
    choosing = false;
    await paintAll(() => pages, () => 2, TITLE, NEVER, paint, tried, () => choosing);
    expect(done).toEqual([2, 3, 1, 0]);
  });

  it('stops when the chapter is left', async () => {
    const stop = new AbortController();
    const seen: number[] = [];
    await paintAll(() => [pageOf(0), pageOf(1)], () => 0, TITLE, stop.signal, async (p) => {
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
  const translated = (index: number, bubble: Bubble, more: Partial<Page> = {}) => pageOf(index, { width: 800, height: 1200, bubbles: [bubble], tint: { v: TINT_V, layer: 'old', luck: LUCK }, ...more });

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
    await paintAll(() => pages, () => 0, TITLE, NEVER, async (p) => (done.push(p.index), { v: TINT_V }));
    expect(done).toEqual([0, 5, 6]);
  });

  it('keeps with its colours which letters were off it', async () => {
    const looked: Erased[][] = [];
    const kept: Partial<Page>[] = [];
    vi.resetModules();
    vi.doMock('../src/lib/pagework', () => ({ greyPage: async () => true, tintPage: async (_: Page, erased: Erased[]) => (looked.push(erased), { layer: 'new', known: new Float32Array(0) }) }));
    vi.doMock('../src/lib/db', async (original) => ({ ...(await original<object>()), patchPage: async (_: string, patch: Partial<Page>) => void kept.push(patch) }));
    const { coloursOf } = await import('../src/lib/colour');
    const page = translated(0, text(onArt));
    const tint = await coloursOf(page, TITLE);
    expect(tint).toMatchObject({ v: TINT_V, layer: 'new', luck: LUCK, of: expect.any(Number) });
    expect(kept).toEqual([{ tint }]);
    expect(looked).toEqual([[expect.objectContaining({ patch: onArt.patch })]]);
    // Not made again, for the same page nor for its record read again.
    await coloursOf(page, TITLE);
    await coloursOf({ ...page, tint }, TITLE);
    expect(looked).toHaveLength(1);
    // The text was read again, elsewhere: they are.
    await coloursOf({ ...page, tint, bubbles: [text({ ...onArt, patchBox: { ...onArt.patchBox, y: 240 } })] }, TITLE);
    expect(looked).toHaveLength(2);
    // A page with no text on its drawing says nothing.
    expect(await coloursOf(pageOf(3), TITLE)).toEqual({ v: TINT_V, layer: 'new', luck: LUCK, palette: 'natural' });
    vi.doUnmock('../src/lib/pagework');
    vi.doUnmock('../src/lib/db');
    vi.resetModules();
  });
});

describe('the luck of a series', () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) });
  });

  it('is that of all its chapters, and changes when other colours are asked', () => {
    const tried = LUCKS.map(() => {
      const luck = luckOf('Kage - Chapitre 3');
      expect(luckOf('Kage - Chapitre 41')).toBe(luck);
      otherColours('Kage - Chapitre 3');
      return luck;
    });
    // (All of them, before the first one comes back.)
    expect(new Set(tried)).toEqual(new Set(LUCKS));
    expect(luckOf('Kage - Chapitre 3')).toBe(tried[0]);
  });

  it('is not that of the other series', () => {
    const many = new Set(Array.from({ length: 40 }, (_, i) => luckOf(`Essai ${String.fromCharCode(65 + (i % 26))}${i} - Chapitre 1`)));
    expect(many.size).toBeGreaterThan(LUCKS.length / 2);
  });

  it('goes with what is known of its colours, forgotten when others are asked', async () => {
    const given: Known[] = [];
    vi.resetModules();
    vi.doMock('../src/lib/pagework', () => ({
      greyPage: async () => true,
      tintPage: async (_: Page, __: Erased[], { known }: { known: Known }) => (given.push(known), { layer: 'new', known: Float32Array.from([...known, 0.12345]) }),
    }));
    vi.doMock('../src/lib/db', async (original) => ({ ...(await original<object>()), patchPage: async () => undefined }));
    const colour = await import('../src/lib/colour');
    await colour.coloursOf(pageOf(0), TITLE);
    await colour.coloursOf(pageOf(1), 'Kage - Chapitre 4');
    await colour.coloursOf(pageOf(2), 'Autre - Chapitre 1');
    colour.otherColours(TITLE);
    await colour.coloursOf(pageOf(3), TITLE);
    await colour.coloursOf(pageOf(4), TITLE);
    colour.choosePalette(TITLE, 'neon');
    await colour.coloursOf(pageOf(5), TITLE);
    expect(given.map((k) => [...k].map((v) => Math.round(v * 1000) / 1000))).toEqual([[], [0.123], [], [], [0.123], []]);
    vi.doUnmock('../src/lib/pagework');
    vi.doUnmock('../src/lib/db');
    vi.resetModules();
  });

  it('is that of the colours of its pages, or they are made again', async () => {
    const pages = [pageOf(0, { tint: { v: TINT_V, layer: 'old', luck: LUCK } }), pageOf(1, { tint: { v: TINT_V, layer: 'old', luck: LUCK + 1 } }), pageOf(2, { tint: { v: TINT_V } })];
    const done: number[] = [];
    await paintAll(() => pages, () => 0, TITLE, NEVER, async (p) => (done.push(p.index), { v: TINT_V }));
    expect(done).toEqual([1]);
  });
});

describe('the palette of a series', () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) });
    updateSettings({ colour: undefined, palette: undefined });
  });

  it('is chosen for all its chapters, which are then in colour', () => {
    expect(wayOf('Kage - Chapitre 3').palette).toBe('natural');
    choosePalette('Kage - Chapitre 3', 'sakura');
    expect(wayOf('Kage - Chapitre 41')).toEqual({ palette: 'sakura', luck: luckOf('Kage - Chapitre 3') });
    expect(inColour('Kage - Chapitre 41')).toBe(true);
    expect(wayOf('Autre - Chapitre 1').palette).toBe('natural');
    expect(inColour('Autre - Chapitre 1')).toBe(false);
  });

  it('is that of the settings where none was chosen', () => {
    choosePalette('Kage - Chapitre 3', 'natural');
    updateSettings({ palette: 'ocean' });
    expect(wayOf('Autre - Chapitre 1').palette).toBe('ocean');
    expect(wayOf('Kage - Chapitre 3').palette).toBe('natural');
    updateSettings({ palette: 'one there is no more' });
    expect(wayOf('Autre - Chapitre 1').palette).toBe('natural');
  });

  it('is that of its pages, or they are made again', async () => {
    const luck = luckOf(TITLE);
    const pages = [undefined, 'natural', 'sakura', 'ocean'].map((palette, i) => pageOf(i, { tint: { v: TINT_V, layer: 'old', luck, ...(palette ? { palette } : {}) } }));
    const done: number[] = [];
    const paint = async (p: Page) => (done.push(p.index), { v: TINT_V });
    // (Those that say nothing of it are in natural colours.)
    await paintAll(() => pages, () => 0, TITLE, NEVER, paint);
    expect(done.splice(0)).toEqual([2, 3]);
    choosePalette(TITLE, 'sakura');
    await paintAll(() => pages, () => 0, TITLE, NEVER, paint);
    expect(done).toEqual([0, 1, 3]);
  });

  it('may be one it had before: its pages are made again, once', async () => {
    const pages = [pageOf(0)];
    const made: string[] = [];
    const paint = async () => {
      made.push(wayOf(TITLE).palette);
      return (pages[0] = { ...pages[0], tint: { v: TINT_V, layer: 'new', ...wayOf(TITLE) } });
    };
    const tried = new Map<string, string>();
    for (const name of ['natural', 'sakura', 'natural', 'natural', 'sakura']) {
      choosePalette(TITLE, name);
      await paintAll(() => pages, () => 0, TITLE, NEVER, paint, tried);
    }
    expect(made).toEqual(['natural', 'sakura', 'natural', 'sakura']);
    // (What the reader knows of its pages comes a little later: that is no reason to make them twice.)
    const late = vi.fn(async () => ({ v: TINT_V }));
    choosePalette(TITLE, 'ocean');
    await paintAll(() => pages, () => 0, TITLE, NEVER, late, tried);
    expect(late).toHaveBeenCalledTimes(1);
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
