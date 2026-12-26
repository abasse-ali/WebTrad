import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Pixels } from '../src/lib/imageproc';
import { bangsAtEnd, isOnlyOutline, isWorthReading, matchSeen, textsSeen, tieTexts, type SeenText } from '../src/lib/lettering';
import { piecesOf } from '../src/lib/nets';
import { roomOf } from '../src/lib/ocr';
import { canRunNets, LetterNet, STEP } from '../src/lib/smallnets';
import { holdsSpokenWord, isLeftText } from '../src/lib/text';

/** Letters of 5 × 7 dots. */
const DOTS: Record<string, string[]> = {
  E: ['11111', '10000', '11110', '10000', '10000', '10000', '11111'],
  I: ['111', '010', '010', '010', '010', '010', '111'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  N: ['10001', '11001', '10101', '10101', '10011', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  '!': ['1', '1', '1', '1', '1', '0', '1'],
  '.': ['0', '0', '0', '0', '0', '0', '1'],
};

/** Which pixels of a map the letters of a text cover, `dot` pixels a dot, its rows going down by `slope`. */
function lettered(W: number, H: number, texts: { text: string; x: number; y: number; dot: number; slope?: number }[]): Uint8Array {
  const on = new Uint8Array(W * H);
  for (const { text, x, y, dot, slope = 0 } of texts)
    text.split('\n').forEach((line, r) => {
      let at = x;
      for (const ch of line) {
        const rows = DOTS[ch];
        if (!rows) {
          at += dot * 3;
          continue;
        }
        for (let v = 0; v < 7 * dot; v++)
          for (let u = 0; u < rows[0].length * dot; u++)
            if (rows[Math.floor(v / dot)][Math.floor(u / dot)] === '1') on[Math.round(y + r * dot * 10 + v + (at + u - x) * slope) * W + at + u] = 1;
        at += (rows[0].length + 1) * dot;
      }
    });
  return on;
}

const mapOf = (on: Uint8Array) => ({ letters: on.map((v) => v * 255), all: on.map((v) => v * 255) });

describe('texts seen on a page', () => {
  it('puts letters into lines, and lines into texts', () => {
    const on = lettered(400, 300, [
      { text: 'NO REST\nSTOP IT', x: 20, y: 20, dot: 3 },
      { text: 'STOP', x: 260, y: 200, dot: 3 },
    ]);
    const { texts } = textsSeen(mapOf(on), 400, 300);
    expect(texts.map((t) => [t.lines, t.marks])).toEqual([[2, 12], [1, 4]]);
    expect(texts[0]).toMatchObject({ x: 20, y: 20, letter: 21, angle: 0 });
  });

  it('follows a tilted line, and keeps two texts of different sizes apart', () => {
    const on = lettered(500, 300, [
      { text: 'STOP PEOPLE', x: 20, y: 40, dot: 3, slope: 0.2 },
      { text: 'NO', x: 60, y: 160, dot: 9 },
    ]);
    const { texts } = textsSeen(mapOf(on), 500, 300);
    expect(texts).toHaveLength(2);
    expect(texts[0].angle).toBeCloseTo(11.3, 0);
    expect(texts[1].letter).toBe(63);
  });

  it('sees no text on a page without letters', () => {
    expect(textsSeen(mapOf(new Uint8Array(100 * 100)), 100, 100).texts).toEqual([]);
  });

  it('leaves the jagged edge of a bubble out of the word beside it', () => {
    const on = lettered(400, 200, [{ text: 'STOP', x: 20, y: 60, dot: 3 }, { text: 'NOT IT', x: 110, y: 84, dot: 3 }]);
    // Low and wide, over the second word and right after the first one.
    for (let y = 56; y < 72; y++) for (let x = 105; x < 145; x++) if (y < 60 || (x - 105) % 8 < 72 - y) on[y * 400 + x] = 1;
    const { texts } = textsSeen(mapOf(on), 400, 200);
    const words = texts.filter((t) => t.marks >= 4);
    expect(words.map((t) => [t.x, t.y, t.marks])).toEqual([[20, 60, 4], [110, 84, 5]]);
  });

  it('cuts a text out up to the letters of the one beside it', () => {
    const on = lettered(400, 200, [{ text: 'STOP', x: 20, y: 60, dot: 3 }, { text: 'NOT', x: 96, y: 88, dot: 3 }]);
    const seen = textsSeen(mapOf(on), 400, 200);
    expect(roomOf(seen.texts[0], seen)).toMatchObject({ x: 3, y: 43 });
    for (const t of seen.texts) {
      const room = roomOf(t, seen);
      const others = new Set<number>();
      for (let y = room.y; y < room.y + room.h; y++) for (let x = room.x; x < room.x + room.w; x++) if (!t.which.includes(seen.ids[y * 400 + x])) others.add(seen.ids[y * 400 + x]);
      expect([...others]).toEqual([0]);
      expect(room.x <= t.x && room.y <= t.y && room.x + room.w >= t.x + t.w && room.y + room.h >= t.y + t.h).toBe(true);
    }
  });

  it('counts the "!" a text ends with, by their shape', () => {
    for (const [text, count] of [['STOP!!', 2], ['NO!', 1], ['STOP IT', 0], ['NO REST...', 0], ['STOP\nNOT!', 1]] as const)
      for (const slope of [0, -0.25]) {
        const map = mapOf(lettered(400, 260, [{ text, x: 30, y: 110, dot: 4, slope }]));
        const seen = textsSeen(map, 400, 260);
        const t = seen.texts.reduce((a, b) => (b.marks > a.marks ? b : a));
        const bangs = bangsAtEnd(seen, map, t);
        expect([text, slope, bangs.count]).toEqual([text, slope, count]);
        // (A stem and its dot.)
        expect(bangs.marks).toHaveLength(count * 2);
      }
  });

  it('keeps the dots of big letters with their text', () => {
    const { texts } = textsSeen(mapOf(lettered(500, 200, [{ text: 'NO REST...', x: 20, y: 60, dot: 6 }])), 500, 200);
    expect(texts).toHaveLength(1);
    expect(texts[0].marks).toBe(9);
  });

  it('leaves out what it is far less sure of under a text', () => {
    // A block of the drawing, as tall as a letter, right where a third line would be.
    const under = (sure: number) => {
      const map = mapOf(lettered(400, 300, [{ text: 'NO REST\nSTOP IT', x: 20, y: 20, dot: 3 }]));
      for (let y = 80; y < 101; y++) for (let x = 60; x < 84; x++) map.letters[y * 400 + x] = map.all[y * 400 + x] = sure;
      return textsSeen(map, 400, 300).texts[0].lines;
    };
    expect([under(255), under(160)]).toEqual([3, 2]);
  });

  it('tells the ones worth reading from specks', () => {
    const text = (marks: number, letter: number, w = marks * letter) => ({ marks, letter, w }) as SeenText;
    expect([text(1, 40), text(2, 8), text(3, 6), text(2, 20, 12)].map(isWorthReading)).toEqual([false, false, false, false]);
    expect([text(2, 20), text(3, 9), text(12, 14)].map(isWorthReading)).toEqual([true, true, true]);
  });

  it('knows the thick outline of a text from a bubble', () => {
    const W = 200;
    const shape = { x: 20, y: 20, w: 100, h: 40, spans: Int32Array.from({ length: 80 }, (_, i) => (i % 2 === 0 ? 20 : 119)) };
    const all = new Uint8Array(W * 100);
    for (let y = 20; y < 60; y++) for (let x = 20; x < 120; x++) all[y * W + x] = 255;
    expect(isOnlyOutline(shape, { letters: all, all }, W)).toBe(true);
    // Only its letters are lettering: a bubble.
    for (let y = 20; y < 60; y++) for (let x = 20; x < 120; x++) if (x < 40 || x > 100 || y < 30) all[y * W + x] = 0;
    expect(isOnlyOutline(shape, { letters: all, all }, W)).toBe(false);
  });
});

describe('which text seen each text read is', () => {
  const seen = (x: number, y: number, marks: number, letter = 20): SeenText => ({ x, y, w: marks * letter * 0.9, h: letter, marks, lines: 1, letter, angle: 0, ink: marks * 80, long: marks * letter * 0.9, which: [] });
  const read = (text: string, x: number, y: number) => ({ text, box: { x, y, w: text.length * 18, h: 24 } });

  it('goes by how many letters it has more than by the exact place said', () => {
    const long = seen(100, 100, 14);
    const short = seen(100, 150, 4);
    // Both boxes said a line too low.
    expect(matchSeen([read('YOU ARE LATE, KID', 100, 150), read('STOP', 100, 200)], [long, short], 800)).toEqual([long, short]);
  });

  it('gives a text to one only, and none to a text far from all', () => {
    const one = seen(100, 100, 6);
    const out = matchSeen([read('ENOUGH', 110, 104), read('ENOUGH', 110, 900)], [one], 800);
    expect(out).toEqual([one, undefined]);
  });

  const page = [seen(100, 100, 14), seen(400, 420, 6), seen(140, 760, 10), seen(420, 1100, 20)];
  const said = ['YOU ARE LATE, KID', 'ENOUGH', 'WHERE IS HE', 'NOBODY EVER CAME BACK FROM'];

  it('finds the way all the boxes of a model are off: shifted', () => {
    const boxes = page.map((s, i) => read(said[i], s.x - 30, s.y + 190));
    const tie = tieTexts(boxes, page, 800, { top: 0, bottom: 1400 });
    expect(tie.at).toEqual(page);
    expect(tie.a).toBe(1);
    expect(tie.b).toBeGreaterThan(-200);
    expect(tie.b).toBeLessThan(-180);
  });

  it('or squeezed, when it takes a tall image for a shorter one', () => {
    const boxes = page.map((s, i) => read(said[i], s.x, s.y * 0.7));
    const tie = tieTexts(boxes, page, 800, { top: 0, bottom: 1400 });
    expect(tie.at).toEqual(page);
    expect(tie.a).toBeCloseTo(1 / 0.7, 1);
  });

  it('leaves them where they are when they are right, and takes no specks for a text', () => {
    const specks = { ...seen(420, 430, 7, 8), marks: 7 };
    const boxes = page.map((s, i) => read(said[i], s.x + 4, s.y - 6));
    const tie = tieTexts(boxes, [...page, specks], 800, { top: 0, bottom: 1400 });
    expect(tie.at).toEqual(page);
    expect(tie.a).toBe(1);
    expect(Math.abs(tie.b)).toBeLessThan(10);
  });
});

describe('a text the AI said nothing of', () => {
  it('is translated when it is said, thought or told', () => {
    for (const t of ['RUN!!', 'LOOK OUT!', 'MEANWHILE...', 'I KNEW IT', 'THE ROYAL CAPITAL, WINSTON']) expect(isLeftText(t, false)).toBe(true);
    expect(isLeftText('HMPH', true)).toBe(true);
  });

  it('is left drawn when it is a noise, a site or the credits', () => {
    for (const t of ['SLAM!', 'Schil', 'CRACK!!!', 'Whoodsh', 'mangasite.com', 'Artist: Someone', 'Yeate']) expect(isLeftText(t, false)).toBe(false);
    expect(isLeftText('...', true)).toBe(false);
  });

  it('holds a word people say, or not', () => {
    for (const t of ['YOU…!', 'STOP IT!', 'NEVER!', 'GRAB THE SWORD']) expect(holdsSpokenWord(t)).toBe(true);
    for (const t of ['GRAB', 'LOOK', 'THUD THUD', 'VROOM']) expect(holdsSpokenWord(t)).toBe(false);
  });
});

describe('the pieces a page is cut in', () => {
  it.each([[800, 1130], [720, 9000], [1500, 2100], [300, 200]])('hold all of a %i × %i page, once', (W, H) => {
    const kept = new Uint8Array(W * H);
    for (const { x, y, w, h, keep } of piecesOf(W, H)) {
      expect(w % STEP).toBe(0);
      expect(h % STEP).toBe(0);
      expect(keep.x >= x && keep.y >= y && keep.x + keep.w <= x + w && keep.y + keep.h <= y + h).toBe(true);
      for (let v = keep.y; v < keep.y + keep.h; v++) for (let u = keep.x; u < keep.x + keep.w; u++) kept[v * W + u]++;
    }
    expect(kept.every((n) => n === 1)).toBe(true);
  });
});

describe('the network that finds letters', () => {
  const file = readFileSync('src/assets/eye.bin');
  const net = () => new LetterNet(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
  const W = 320;
  const H = 128;
  /** A drawing going from one colour to another, with white words outlined in black over it. */
  const page = (words: boolean): { px: Pixels; on: Uint8Array } => {
    const data = new Uint8ClampedArray(W * H * 4);
    const on = words ? lettered(W, H, [{ text: 'STOP IT NOT', x: 60, y: 50, dot: 3 }]) : new Uint8Array(W * H);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        let c = [70 + x * 0.3, 90 + y * 0.5, 160 - x * 0.2];
        let near = false;
        for (let v = Math.max(0, y - 2); v <= Math.min(H - 1, y + 2); v++) for (let u = Math.max(0, x - 2); u <= Math.min(W - 1, x + 2); u++) if (on[v * W + u]) near = true;
        if (on[y * W + x]) c = [250, 250, 250];
        else if (near) c = [15, 15, 15];
        data.set([...c, 255], (y * W + x) * 4);
      }
    return { px: { data, width: W, height: H }, on };
  };

  it('finds them, and what is drawn with them', () => {
    expect(canRunNets()).toBe(true);
    const { px, on } = page(true);
    const [letters, all] = net().run(px.data, W, H);
    let found = 0;
    let both = 0;
    let asked = 0;
    for (let p = 0; p < on.length; p++) {
      if (letters[p] > 128) found++;
      if (on[p]) asked++;
      if (on[p] && letters[p] > 128) both++;
    }
    expect(both / asked).toBeGreaterThan(0.75);
    expect(both / found).toBeGreaterThan(0.75);
    expect(all.reduce((n, v) => n + (v > 100 ? 1 : 0), 0)).toBeGreaterThan(asked);
    const blank = net().run(page(false).px.data, W, H);
    expect(Math.max(...blank[0])).toBeLessThan(100);
  });
});
