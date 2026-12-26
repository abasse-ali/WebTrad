/**
 * Two small networks that run on the device, with nothing sent anywhere: one
 * tells which pixels of a picture are letters, trained on texts drawn over
 * real drawings (see tools/letternet); the other what colours a page in black
 * and white would have (see tools/colour).
 *
 * Only convolutions, halvings and doublings: the one heavy loop is a hundred
 * lines of WebAssembly (tools/letternet/conv.ts, compiled below), the rest is
 * here. Their numbers come in files of their own, one byte each.
 */
const LOOP =
  'AGFzbQEAAAABHQJgB39/f39/f38AYA9/f39/f39/f39/f39/f38AAg8BA2VudgZtZW1vcnkCAAADAwIAAQcRAgRjb252AAEGc3ByZWFkAAAKjwoCqQECBn8BeyAEQQJ0IQkDQCAIIAZBAXRIBEAgAC' +
  'AIQQF1IAFsaiEHIAIgAyAIbGohBEEAIQoDQCAFIApKBEAgByAJaiELA0AgByALSQRAIAQgBP0ABAAgB/0ABAAiDf3kAf0LBAAgBCAJaiIMIAz9AAQAIA395AH9CwQAIAdBEGohByAEQRBqIQQMAQsL' +
  'IAQgCWohBCAKQQFqIQoMAQsLIAhBAWohCAwBCwsL4QgCDXsPfyAIQQJ0ISQgBCAFbEEFdCEoA0AgCiAnSgRAQQAhJQNAIAggJUoEQCALICVBA3UgKGxqIR0gJUECdCIeIAxqIhz9AAQAIRIgHP0ABB' +
  'AhEyAAIAIgJ2xqISIgBiAHICdsaiAeaiEqQQAhIwNAICNBBGogCUwEQCASIhAhFiATIg8hFyAQIhQhGyAPIhEhGiAdIRxBACEpA0AgBCApSgRAICIgAyApQQJ0aigCAGoiJiABaiIfIAFqIiAgAWoh' +
  'ISAmIAVBAnRqIR4DQCAeICZLBEAgECAm/QkCACIVIBz9AAQAIhj95gH95AEhECAPIBUgHP0ABBAiGf3mAf3kASEPIBYgH/0JAgAiFSAY/eYB/eQBIRYgFyAVIBn95gH95AEhFyAUICD9CQIAIhUgGP' +
  '3mAf3kASEUIBEgFSAZ/eYB/eQBIREgGyAh/QkCACIVIBj95gH95AEhGyAaIBUgGf3mAf3kASEaIBxBIGohHCAmQQRqISYgH0EEaiEfICBBBGohICAhQQRqISEMAQsLIClBAWohKQwBCwsgJCAqaiIf' +
  'ICRqIh4gJGohHCANBEAgFiAf/QAEAP3kASEWIBcgH/0ABBD95AEhFyAUIB79AAQA/eQBIRQgGyAc/QAEAP3kASEbIBogHP0ABBD95AEhGiAPICr9AAQQ/eQBIQ8gECAq/QAEAP3kASEQIBEgHv0ABB' +
  'D95AEhEQsgKiAOBHsgFv0MAAAAAAAAAAAAAAAAAAAAAP3pASEWIBf9DAAAAAAAAAAAAAAAAAAAAAD96QEhFyAU/QwAAAAAAAAAAAAAAAAAAAAA/ekBIRQgG/0MAAAAAAAAAAAAAAAAAAAAAP3pASEb' +
  'IBr9DAAAAAAAAAAAAAAAAAAAAAD96QEhGiAP/QwAAAAAAAAAAAAAAAAAAAAA/ekBIQ8gEf0MAAAAAAAAAAAAAAAAAAAAAP3pASERIBD9DAAAAAAAAAAAAAAAAAAAAAD96QEFIBAL/QsEACAqIA/9Cw' +
  'QQIB8gFv0LBAAgHyAX/QsEECAeIBT9CwQAIB4gEf0LBBAgHCAb/QsEACAcIBr9CwQQIBwgJGohKiAiIAFBAnRqISIgI0EEaiEjDAELCwNAIAkgI0oEQCASIRAgEyEPIB0hHEEAISEDQCAEICFKBEAg' +
  'IiADICFBAnRqKAIAaiIgIAVBAnRqIR4DQCAeICBLBEAgECAg/QkCACIRIBz9AAQA/eYB/eQBIRAgDyARIBz9AAQQ/eYB/eQBIQ8gHEEgaiEcICBBBGohIAwBCwsgIUEBaiEhDAELCyANBEAgECAq/Q' +
  'AEAP3kASEQIA8gKv0ABBD95AEhDwsgDgRAIBD9DAAAAAAAAAAAAAAAAAAAAAD96QEhECAP/QwAAAAAAAAAAAAAAAAAAAAA/ekBIQ8LICogEP0LBAAgKiAP/QsEECAkICpqISogASAiaiEiICNBAWoh' +
  'IwwBCwsgJUEIaiElDAELCyAnQQFqIScMAQsLCw==';

/** The sides of the pictures given to it are multiples of this. */
export const STEP = 32;

/** A map: `channels` numbers for each of its places, with zeros kept all around it. */
interface Plane {
  /** Where its first number is, and how many bytes a row takes. */
  at: number;
  row: number;
  w: number;
  h: number;
  channels: number;
}

/** A convolution: channels in, channels out, taps (9: three by three, 1: the place itself). */
type Layer = readonly [number, number, 1 | 9];

const twice = (n: number, times = 1): Layer[] => Array.from({ length: times * 2 }, (): Layer => [n, n, 9]);

const bytesOf = (base64: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

/** How many bytes the file of a network's numbers holds (`fine`: see SmallNet). */
export const bytesFor = (layers: readonly Layer[], fine = false): number =>
  layers.reduce((n, [i, o, taps]) => n + (fine && taps === 9 ? o * 40 + i * o * 10 : o * 8 + ((i * o * taps + 3) & ~3)), 0);

/** Whether this device can run it (WebAssembly working on four numbers at a time: iOS 16.4 and later). */
export function canRunNets(): boolean {
  try {
    return typeof WebAssembly === 'object' && WebAssembly.validate(bytesOf(LOOP));
  } catch {
    return false;
  }
}

/** What such a network is made of. */
class SmallNet {
  protected readonly memory = new WebAssembly.Memory({ initial: 1 });
  private readonly loop: { conv: (...n: number[]) => void; spread: (...n: number[]) => void };
  private readonly numbers: { weights: number; bias: number }[] = [];
  /** Where the maps begin, after the numbers. */
  private readonly free: number;
  private at = 0;
  private size = '';
  private next = 0;

  /**
   * Its numbers take a byte each, and each channel out has its own step.
   * `fine`: each tap of the channel has one, and the middle tap takes two
   * bytes. It holds what a layer lets through as it is, far bigger than the
   * rest: sharing a step with it, one shade in five came out another.
   */
  constructor(file: ArrayBuffer, layers: readonly Layer[], fine = false) {
    if (file.byteLength !== bytesFor(layers, fine)) throw new Error(`network: ${file.byteLength} bytes instead of ${bytesFor(layers, fine)}`);
    this.loop = new WebAssembly.Instance(new WebAssembly.Module(bytesOf(LOOP)), { env: { memory: this.memory } }).exports as never;
    let at = 4096;
    this.room(at + layers.reduce((n, [i, o, taps]) => n + (o + i * o * taps) * 4, 0));
    const heap = this.heap();
    let from = 0;
    for (const [i, o, taps] of layers) {
      const n = i * o * taps;
      heap.set(new Float32Array(file, from, o), at / 4);
      from += o * 4;
      const each = fine && taps === 9;
      const unit = new Float32Array(file, from, each ? o * taps : o);
      from += unit.byteLength;
      const small = new Int8Array(file, from, each ? n - i * o : n);
      from += (small.length + 3) & ~3;
      const middle = each ? new Int16Array(file, from, i * o) : small;
      if (each) from += middle.byteLength;
      const w = at / 4 + o;
      // In blocks of eight channels out, for each tap, for each channel in.
      let p = w, s = 0, k = 0;
      for (let block = 0; block < o; block += 8)
        for (let tap = 0; tap < taps; tap++) {
          const u = (each ? tap * o : 0) + block;
          if (each && tap === 4) for (let m = 0; m < i; m++) for (let l = 0; l < 8; l++) heap[p++] = middle[k++] * unit[u + l];
          else for (let m = 0; m < i; m++) for (let l = 0; l < 8; l++) heap[p++] = small[s++] * unit[u + l];
        }
      this.numbers.push({ bias: at, weights: w * 4 });
      at += (o + n) * 4;
    }
    this.free = (at + 15) & ~15;
  }

  protected heap(): Float32Array {
    return new Float32Array(this.memory.buffer);
  }

  private room(bytes: number): void {
    const more = Math.ceil((bytes - this.memory.buffer.byteLength) / 65536);
    if (more > 0) this.memory.grow(more);
  }

  /** Makes room for the maps of a picture `w`×`h`, unless the last one was of that size. */
  protected lay(w: number, h: number, make: () => void): void {
    this.next = 0;
    if (this.size === `${w}x${h}`) return;
    this.at = this.free;
    make();
    this.room(this.at);
    new Uint8Array(this.memory.buffer, this.free, this.at - this.free).fill(0);
    this.size = `${w}x${h}`;
  }

  /** A map with `pad` places of zeros around it: as far as its convolutions reach. */
  protected plane(w: number, h: number, channels: number, pad = 1): Plane {
    const row = (w + 2 * pad) * channels * 4;
    const p = { at: this.at + pad * row + pad * channels * 4, row, w, h, channels };
    this.at = (this.at + row * (h + 2 * pad) + 15) & ~15;
    return p;
  }

  /** The next convolution of the file, from one map to another. */
  protected conv(s: Plane, d: Plane, { taps = 9, step = 1, apart = 1, add = 0, relu = 1 } = {}): void {
    const px = s.channels * 4;
    const at = new Int32Array(this.memory.buffer, 1024, 9);
    if (taps === 1) at[0] = 0;
    else for (let j = -1, t = 0; j <= 1; j++) for (let i = -1; i <= 1; i++) at[t++] = apart * (j * s.row + i * px);
    const l = this.numbers[this.next++];
    this.loop.conv(s.at, step * px, step * s.row, 1024, taps, s.channels, d.at, d.row, d.channels, d.w, d.h, l.weights, l.bias, add, relu);
  }

  /** Two convolutions, and what they were given added to what they give (`t`: a map to work in). */
  protected refine(x: Plane, t: Plane, apart = 1): void {
    this.conv(x, t, { apart });
    this.conv(t, x, { add: 1 });
  }

  /** The next convolution, one place to one, kept `aside` until it is spread. */
  protected apart(from: Plane, channels: number, aside: number): Plane {
    const side: Plane = { at: aside, row: from.w * channels * 4, w: from.w, h: from.h, channels };
    this.conv(from, side, { taps: 1 });
    return side;
  }

  /** A map added to the one twice its size. */
  protected spread(side: Plane, to: Plane): void {
    this.loop.spread(side.at, side.row, to.at, to.row, to.channels, side.w, side.h);
  }

  /** What a map says added to the one twice its size. */
  protected up(from: Plane, to: Plane, aside: number): void {
    this.spread(this.apart(from, to.channels, aside), to);
  }
}

/** Channels of its maps, each half the size of the one before (the first one: half the picture). */
const EYE = [16, 32, 56, 96, 128] as const;
/** What it says of each pixel: a letter; anything drawn with the letters (their outline, their shadow, their glow). */
const SAYS = 2;

function eyeLayers(): Layer[] {
  const [a, b, c, d, e] = EYE;
  return [
    [12, a, 9], ...twice(a), [a, b, 9], ...twice(b), [b, c, 9], ...twice(c, 2), [c, d, 9], ...twice(d, 2), [d, e, 9], ...twice(e, 2),
    [e, d, 1], ...twice(d), [d, c, 1], ...twice(c), [c, b, 1], ...twice(b), [b, a, 1], ...twice(a), [a, SAYS * 4, 9],
  ];
}

export class LetterNet extends SmallNet {
  private maps: { x: Plane; t: Plane }[] = [];
  private input!: Plane;
  private result!: Plane;
  private aside = 0;

  constructor(file: ArrayBuffer) {
    super(file, eyeLayers());
  }

  /** `rgba`: `w`×`h` pixels, both multiples of `STEP`. For each thing it says, how sure it is of each pixel (0 to 255). */
  run(rgba: Uint8ClampedArray, w: number, h: number): Uint8Array<ArrayBuffer>[] {
    this.lay(w, h, () => {
      this.input = this.plane(w / 2, h / 2, 12);
      this.maps = EYE.map((c, l) => ({ x: this.plane(w / (2 << l), h / (2 << l), c, 2), t: this.plane(w / (2 << l), h / (2 << l), c, 2) }));
      this.aside = this.plane(1, Math.max(...EYE.slice(0, 4).map((c, l) => (w / (4 << l)) * (h / (4 << l)) * c)), 1, 0).at;
      this.result = this.plane(w / 2, h / 2, SAYS * 4, 0);
    });
    const { input, result } = this;
    // The picture in squares of two pixels by two: half its size, four times the channels.
    let heap = this.heap();
    for (let y = 0; y < h; y++) {
      let o = (input.at + (y >> 1) * input.row) / 4 + (y & 1) * 2;
      for (let x = 0, i = y * w * 4; x < w; x += 2, i += 8, o += 12)
        for (let c = 0; c < 3; c++) {
          heap[o + c * 4] = rgba[i + c] / 255;
          heap[o + c * 4 + 1] = rgba[i + 4 + c] / 255;
        }
    }
    const [m1, m2, m3, m4, m5] = this.maps;
    this.conv(input, m1.x);
    this.refine(m1.x, m1.t);
    this.conv(m1.x, m2.x, { step: 2 });
    this.refine(m2.x, m2.t);
    this.conv(m2.x, m3.x, { step: 2 });
    this.refine(m3.x, m3.t);
    this.refine(m3.x, m3.t);
    this.conv(m3.x, m4.x, { step: 2 });
    this.refine(m4.x, m4.t);
    this.refine(m4.x, m4.t, 2);
    this.conv(m4.x, m5.x, { step: 2 });
    this.refine(m5.x, m5.t);
    this.refine(m5.x, m5.t, 2);
    for (let l = 3; l >= 0; l--) {
      this.up(this.maps[l + 1].x, this.maps[l].x, this.aside);
      this.refine(this.maps[l].x, this.maps[l].t);
    }
    this.conv(m1.x, result, { relu: 0 });
    heap = this.heap();
    const outs = Array.from({ length: SAYS }, () => new Uint8Array(w * h));
    for (let y = 0, p = 0; y < h; y++)
      for (let x = 0; x < w; x++, p++) {
        const o = (result.at + (y >> 1) * result.row) / 4 + (x >> 1) * SAYS * 4 + (y & 1) * 2 + (x & 1);
        for (let k = 0; k < SAYS; k++) outs[k][p] = 255 / (1 + Math.exp(-heap[o + k * 4])) + 0.5;
      }
    return outs;
  }
}

/** Channels of its maps, each half the size of the one before (the first one: half the page). */
const BRUSH = [48, 48, 96, 192, 192] as const;
/** Those on the way back to half the page. */
const BACK = [24, 48, 96, 128] as const;
/** How many convolutions make each of those maps. */
const DEEP = [1, 2, 4, 8] as const;
/** The colours it chooses from; the first one is white. */
export const SHADES = 48;

function tintLayers(): Layer[] {
  const [a, b, c, d] = BACK;
  const down = DEEP.flatMap((n, l) => Array.from({ length: n }, (_, k): Layer => [k > 0 ? BRUSH[l] : l > 0 ? BRUSH[l - 1] : 1, BRUSH[l], 9]));
  return [
    ...down, [BRUSH[3], BRUSH[4], 9], ...twice(BRUSH[4], 2),
    [BRUSH[4], d, 1], [BRUSH[3], d, 1], ...twice(d), [d, c, 1], ...twice(c), [c, b, 1], ...twice(b), [b, a, 1], [BRUSH[0], a, 1], ...twice(a), [a, SHADES, 9],
  ];
}

/** What it says of a page: for each square of two pixels by two, how likely each shade is (`SHADES` numbers, any size). */
export interface Told {
  w: number;
  h: number;
  likely: Float32Array;
}

export class TintNet extends SmallNet {
  /** Its shades, three numbers each (OKLab: equal steps look equal). */
  readonly shades: Float32Array;
  private maps: { x: Plane; t: Plane }[] = [];
  private back: { x: Plane; t: Plane }[] = [];
  private input!: Plane;
  private result!: Plane;
  private aside = 0;

  constructor(file: ArrayBuffer) {
    const layers = tintLayers();
    const own = bytesFor(layers, true);
    super(file.slice(0, own), layers, true);
    this.shades = new Float32Array(file.slice(own));
    if (this.shades.length !== SHADES * 3) throw new Error(`network: ${this.shades.length / 3} shades`);
  }

  /** `grey`: `w`×`h` pixels, both multiples of `STEP`. */
  run(grey: Uint8Array, w: number, h: number): Told {
    this.lay(w, h, () => {
      const pair = (c: number, l: number) => ({ x: this.plane(w / (2 << l), h / (2 << l), c, 2), t: this.plane(w / (2 << l), h / (2 << l), c, 2) });
      this.input = this.plane(w, h, 1);
      this.maps = BRUSH.map(pair);
      this.back = BACK.map(pair);
      this.aside = this.plane(1, Math.max(...BACK.map((c, l) => (w / (4 << l)) * (h / (4 << l)) * c)), 1, 0).at;
      this.result = this.plane(w / 2, h / 2, SHADES, 0);
    });
    const { input, maps, back, result } = this;
    const heap = this.heap();
    for (let y = 0, i = 0; y < h; y++) for (let x = 0, o = (input.at + y * input.row) / 4; x < w; x++) heap[o++] = grey[i++] / 255;
    let from = input;
    for (const [l, n] of DEEP.entries()) {
      const { x, t } = maps[l];
      // One into the other, the last one into `x`.
      for (let k = 0; k < n; k++) {
        const to = (n - k) % 2 ? x : t;
        this.conv(from, to, { step: k ? 1 : 2 });
        from = to;
      }
    }
    const deep = maps[4];
    this.conv(from, deep.x, { step: 2 });
    this.refine(deep.x, deep.t);
    this.refine(deep.x, deep.t, 2);
    // Back to half the page, with what was seen at each size on the way down.
    let up = deep.x;
    for (let l = 3; l >= 0; l--) {
      const { x, t } = back[l];
      const side = this.apart(up, x.channels, this.aside);
      if (x.channels === maps[l].x.channels) this.copy(maps[l].x, x);
      else this.conv(maps[l].x, x, { taps: 1 });
      this.spread(side, x);
      this.refine(x, t);
      up = x;
    }
    this.conv(up, result, { relu: 0 });
    return { w: w / 2, h: h / 2, likely: this.heap().slice(result.at / 4, result.at / 4 + (w / 2) * (h / 2) * SHADES) };
  }

  private copy(from: Plane, to: Plane): void {
    const heap = this.heap();
    for (let y = 0; y < from.h; y++) heap.copyWithin((to.at + y * to.row) / 4, (from.at + y * from.row) / 4, (from.at + y * from.row) / 4 + from.w * from.channels);
  }
}
