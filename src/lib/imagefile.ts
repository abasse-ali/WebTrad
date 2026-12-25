/**
 * What the bytes of an image file say without decoding it: its kind, its size
 * and whether the file is whole. A chapter has up to a hundred big images:
 * decoding each of them only to know its size took the phone's memory, and an
 * image it then failed to decode was left out of the chapter without a word.
 * No DOM here, so the logic can be unit tested.
 */

export interface ImageFile {
  type: string;
  width: number;
  height: number;
  /** False when the download stopped before the end of the file. */
  whole: boolean;
}

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
const u16 = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const u32 = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const le16 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const le24 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
const le32 = (b: Uint8Array, at: number) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;

/** Do these bytes appear in the last `within` bytes of the file? (Some servers add padding after its end.) */
function endsWith(b: Uint8Array, mark: number[], within: number): boolean {
  for (let i = b.length - mark.length; i >= Math.max(0, b.length - within); i--) {
    if (mark.every((v, k) => b[i + k] === v)) return true;
  }
  return false;
}

/** The orientation written by a camera (1 when there is none): 5 to 8 swap width and height. */
function orientation(b: Uint8Array, at: number, end: number): number {
  if (ascii(b, at, 4) !== 'Exif') return 1;
  const tiff = at + 6;
  const little = ascii(b, tiff, 2) === 'II';
  const r16 = (o: number) => (little ? le16(b, o) : u16(b, o));
  const r32 = (o: number) => (little ? le32(b, o) : u32(b, o));
  const ifd = tiff + r32(tiff + 4);
  if (ifd + 2 > end) return 1;
  for (let i = 0, n = r16(ifd); i < n && ifd + 14 + i * 12 <= end; i++) {
    const entry = ifd + 2 + i * 12;
    if (r16(entry) === 0x0112) return r16(entry + 8);
  }
  return 1;
}

function jpeg(b: Uint8Array): ImageFile | null {
  let at = 2;
  let turn = 1;
  while (at + 9 < b.length) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1];
    if (marker === 0xff) {
      at++;
      continue;
    }
    const size = u16(b, at + 2);
    if (marker === 0xe1) turn = orientation(b, at + 4, Math.min(b.length, at + 2 + size));
    // Start of frame, whatever its kind (C4, C8 and CC are tables).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = u16(b, at + 5);
      const width = u16(b, at + 7);
      if (!width || !height) return null;
      const whole = endsWith(b, [0xff, 0xd9], 4096);
      return turn >= 5 ? { type: 'image/jpeg', width: height, height: width, whole } : { type: 'image/jpeg', width, height, whole };
    }
    if (size < 2) return null;
    at += 2 + size;
  }
  return null;
}

function webp(b: Uint8Array): ImageFile | null {
  const kind = ascii(b, 12, 4);
  const whole = b.length >= le32(b, 4) + 8;
  const as = (width: number, height: number) => (width > 0 && height > 0 ? { type: 'image/webp', width, height, whole } : null);
  if (kind === 'VP8X') return as(le24(b, 24) + 1, le24(b, 27) + 1);
  if (kind === 'VP8L') return as((le16(b, 21) & 0x3fff) + 1, ((le32(b, 21) >>> 14) & 0x3fff) + 1);
  if (kind === 'VP8 ') return as(le16(b, 26) & 0x3fff, le16(b, 28) & 0x3fff);
  return null;
}

/** AVIF and HEIC: boxes one after the other; the size is in the biggest "ispe" (the others are thumbnails or tiles). */
function heif(b: Uint8Array): ImageFile | null {
  const brand = ascii(b, 8, 4);
  const type = /^avi/.test(brand) ? 'image/avif' : /^(hei|hev|mif|msf)/.test(brand) ? 'image/heic' : '';
  if (!type) return null;
  let width = 0;
  let height = 0;
  let whole = true;
  for (let at = 0; at + 8 <= b.length; ) {
    let size = u32(b, at);
    if (size === 1) size = u32(b, at + 8) * 2 ** 32 + u32(b, at + 12);
    if (size === 0) break; // to the end of the file
    if (size < 8) break;
    if (ascii(b, at + 4, 4) === 'meta') {
      for (let i = at + 8; i + 16 <= Math.min(b.length, at + size); i++) {
        if (b[i] !== 0x69 || ascii(b, i, 4) !== 'ispe') continue;
        const w = u32(b, i + 8);
        const h = u32(b, i + 12);
        if (w * h > width * height) [width, height] = [w, h];
      }
    }
    if (at + size > b.length) whole = false;
    at += size;
  }
  return width > 0 && height > 0 ? { type, width, height, whole } : null;
}

/** Reads the start (and the end) of an image file; null for what is not an image, or of a kind not known here. */
export function readImageFile(b: Uint8Array): ImageFile | null {
  if (b.length < 32) return null;
  if (b[0] === 0xff && b[1] === 0xd8) return jpeg(b);
  if (b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') {
    return { type: 'image/png', width: u32(b, 16), height: u32(b, 20), whole: endsWith(b, [0x49, 0x45, 0x4e, 0x44], 1024) };
  }
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return webp(b);
  if (ascii(b, 0, 4) === 'GIF8') return { type: 'image/gif', width: le16(b, 6), height: le16(b, 8), whole: endsWith(b, [0x3b], 64) };
  if (ascii(b, 4, 4) === 'ftyp') return heif(b);
  if (ascii(b, 0, 2) === 'BM') return { type: 'image/bmp', width: le32(b, 18), height: Math.abs(le32(b, 22) | 0), whole: b.length >= le32(b, 2) };
  return null;
}
