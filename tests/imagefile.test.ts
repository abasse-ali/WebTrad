import { describe, expect, it } from 'vitest';
import { readImageFile } from '../src/lib/imagefile';

const be = (n: number, size: number) => Array.from({ length: size }, (_, i) => (n >>> ((size - 1 - i) * 8)) & 255);
const le = (n: number, size: number) => be(n, size).reverse();
const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
const bytes = (...parts: number[][]) => new Uint8Array(parts.flat());

/** The start of a JPEG: an EXIF block (a turned photo when `turn`), then the frame. */
const jpeg = (width: number, height: number, { turn = 0, end = true } = {}) => {
  const exif = [...text('Exif'), 0, 0, ...text('II'), 42, 0, ...le(8, 4), ...le(1, 2), ...le(0x112, 2), ...le(3, 2), ...le(1, 4), ...le(turn, 2), 0, 0, ...le(0, 4)];
  return bytes(
    [0xff, 0xd8],
    turn ? [0xff, 0xe1, ...be(exif.length + 2, 2), ...exif] : [],
    [0xff, 0xdb, ...be(4, 2), 0, 0],
    [0xff, 0xc2, ...be(17, 2), 8, ...be(height, 2), ...be(width, 2), 3, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    new Array(40).fill(7),
    end ? [0xff, 0xd9] : [],
  );
};

describe('image files', () => {
  it('reads the size of a JPEG, and sees one cut short', () => {
    expect(readImageFile(jpeg(800, 1200))).toEqual({ type: 'image/jpeg', width: 800, height: 1200, whole: true });
    expect(readImageFile(jpeg(800, 1200, { end: false }))?.whole).toBe(false);
    // A photo taken upright: its pixels are lying down.
    expect(readImageFile(jpeg(4000, 3000, { turn: 6 }))).toMatchObject({ width: 3000, height: 4000 });
  });

  it('reads PNG and WebP', () => {
    const png = (end: boolean) => bytes([0x89], text('PNG'), [13, 10, 26, 10], be(13, 4), text('IHDR'), be(720, 4), be(9000, 4), new Array(20).fill(0), end ? text('IEND') : [], [1, 2, 3, 4]);
    expect(readImageFile(png(true))).toEqual({ type: 'image/png', width: 720, height: 9000, whole: true });
    expect(readImageFile(png(false))?.whole).toBe(false);
    const webp = (size: number) => bytes(text('RIFF'), le(size, 4), text('WEBPVP8X'), le(10, 4), [0, 0, 0, 0], le(799, 3), le(15999, 3), new Array(20).fill(0));
    expect(readImageFile(webp(42))).toEqual({ type: 'image/webp', width: 800, height: 16000, whole: true });
    expect(readImageFile(webp(4000))?.whole).toBe(false);
  });

  it('is not fooled by a page saying "error"', () => {
    expect(readImageFile(bytes(text('<!DOCTYPE html><html><head><title>403 Forbidden</title></head></html>')))).toBeNull();
    expect(readImageFile(bytes([0xff, 0xd8]))).toBeNull();
  });
});
