/** Parts of an image drawn with a browser as strict as the iPhone's: asked past the edges of the image, however little, it draws nothing. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { AppSide } from '../src/lib/appside';
import type { DecodedImage } from '../src/lib/image';

const { fround } = Math;
const past = (at: number, size: number, most: number) => at < 0 || fround(fround(at) + fround(size)) > most;

/** A canvas that is only told where something is drawn on it, all of one grey. */
class Canvas {
  data: Uint8ClampedArray;
  imageSmoothingQuality = 'low';
  constructor(
    public width: number,
    public height: number,
  ) {
    this.data = new Uint8ClampedArray(width * height * 4);
  }
  getContext = () => this;
  setTransform(): void {}
  drawImage(source: { width: number; height: number }, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number): void {
    if (past(sx, sw, source.width) || past(sy, sh, source.height)) return;
    for (let y = Math.floor(dy); y < Math.min(this.height, Math.ceil(dy + dh)); y++)
      for (let x = Math.floor(dx); x < Math.min(this.width, Math.ceil(dx + dw)); x++) this.data.fill(200, (y * this.width + x) * 4, (y * this.width + x) * 4 + 4);
  }
  getImageData = (_x: number, _y: number, w: number, h: number) => ({ data: this.data.slice(0, w * h * 4), width: w, height: h });
}

const picture = (width: number, height: number): DecodedImage => ({ source: { width, height } as unknown as CanvasImageSource, width, height, close: () => undefined });

describe('a part of an image, on the iPhone', () => {
  let image: typeof import('../src/lib/image');
  let tintpage: typeof import('../src/lib/tintpage');
  let setAppSide: (side: AppSide) => void;
  beforeAll(async () => {
    vi.stubGlobal('OffscreenCanvas', Canvas);
    [image, tintpage, { setAppSide }] = await Promise.all([import('../src/lib/image'), import('../src/lib/tintpage'), import('../src/lib/appside')]);
  });

  it('is never asked past its edges, and goes where it should', () => {
    let seed = 7;
    const some = (most: number) => ((seed = (seed * 16807) % 2147483647) / 2147483647) * most;
    for (let n = 0; n < 20_000; n++) {
      const [W, H] = [1 + Math.floor(some(3000)), 1 + Math.floor(some(30_000))];
      const from = { x: some(W) - some(20), y: some(H) - some(20), w: some(W) + 0.01, h: some(H) + 0.01 };
      const to = { x: 3, y: 5, w: from.w / 1.7, h: from.h / 1.7 };
      const drawImage = vi.fn();
      image.drawPart({ drawImage } as unknown as CanvasRenderingContext2D, picture(W, H), from, to);
      if (drawImage.mock.calls.length === 0) continue;
      const [, x, y, w, h, dx, dy, dw, dh] = drawImage.mock.calls[0] as number[];
      expect(past(x, w, W) || past(y, h, H)).toBe(false);
      // What is left out of the part is left out of where it goes.
      expect(Math.abs(dx - 3 - (x - from.x) / 1.7) + Math.abs(dy - 5 - (y - from.y) / 1.7)).toBeLessThan(1e-6);
      expect(Math.abs(dw - w / 1.7) + Math.abs(dh - h / 1.7)).toBeLessThan(1e-6);
      expect(Math.min(W, from.x + from.w) - x - w + (Math.min(H, from.y + from.h) - y - h)).toBeLessThan(0.05);
    }
  });

  it('is looked at to be coloured, whatever the size of the page', async () => {
    const seen: { grey: Uint8ClampedArray; w: number; h: number }[] = [];
    setAppSide({ seeColours: async (grey: Uint8ClampedArray, w: number, h: number) => (seen.push({ grey, w, h }), null) } as unknown as AppSide);
    const sizes = [[1200, 1680], [1080, 1536], [1115, 1600], [844, 1200], [800, 1133], [1350, 1921], [2160, 1537], [690, 1013], [720, 8191], [420, 588]];
    for (const [w, h] of sizes) await tintpage.tintPage(picture(w, h), new AbortController().signal, [], { luck: 1, known: new Float32Array(0) });
    expect(seen).toHaveLength(sizes.length);
    // (A page read as black came out without any colour.)
    for (const { grey, w, h } of seen) expect([w, h, Math.min(...[0, 0.5, 0.999].map((at) => grey[Math.floor(at * grey.length)]))]).toEqual([w, h, 200]);
  });

  it('is drawn by `drawPart` alone', () => {
    const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : /\.tsx?$/.test(f) ? [join(dir, f)] : []));
    const found = files('src').flatMap((file) => {
      const code = readFileSync(file, 'utf8');
      return [...code.matchAll(/\.drawImage\(/g)].flatMap(({ index }) => {
        let [depth, commas, i] = [1, 0, index + 11];
        for (; depth > 0; i++) {
          if ('([{'.includes(code[i])) depth++;
          else if (')]}'.includes(code[i])) depth--;
          else if (code[i] === ',' && depth === 1) commas++;
        }
        return commas === 8 ? [file.replace(/\\/g, '/')] : [];
      });
    });
    expect(found).toEqual(['src/lib/image.ts']);
  });
});
