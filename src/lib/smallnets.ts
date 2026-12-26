/**
 * Two small networks that run on the device, with nothing sent anywhere:
 * one tells which pixels of a picture are letters, the other draws again what
 * was under them. They were trained on texts drawn over real drawings (see
 * tools/letternet).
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

/** The sides of the pictures given to them are multiples of this. */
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

/** How many bytes the file of a network's numbers holds. */
export const bytesFor = (layers: readonly Layer[]): number => layers.reduce((n, [i, o, taps]) => n + o * 8 + ((i * o * taps + 3) & ~3), 0);

/** Whether this device can run them (WebAssembly working on four numbers at a time: iOS 16.4 and later). */
export function canRunNets(): boolean {
  try {
    return typeof WebAssembly === 'object' && WebAssembly.validate(bytesOf(LOOP));
  } catch {
    return false;
  }
}

/** What both networks are made of. */
class SmallNet {
  protected readonly memory = new WebAssembly.Memory({ initial: 1 });
  private readonly loop: { conv: (...n: number[]) => void; spread: (...n: number[]) => void };
  private readonly numbers: { weights: number; bias: number }[] = [];
  /** Where the maps begin, after the numbers. */
  private readonly free: number;
  private at = 0;
  private size = '';
  private next = 0;

  constructor(
    file: ArrayBuffer,
    layers: readonly Layer[],
  ) {
    if (file.byteLength !== bytesFor(layers)) throw new Error(`network: ${file.byteLength} bytes instead of ${bytesFor(layers)}`);
    this.loop = new WebAssembly.Instance(new WebAssembly.Module(bytesOf(LOOP)), { env: { memory: this.memory } }).exports as never;
    let at = 4096;
    this.room(at + layers.reduce((n, [i, o, taps]) => n + (o + i * o * taps) * 4, 0));
    const heap = this.heap();
    let from = 0;
    for (const [i, o, taps] of layers) {
      const n = i * o * taps;
      const unit = new Float32Array(file, from + o * 4, o);
      const small = new Int8Array(file, from + o * 8, n);
      heap.set(new Float32Array(file, from, o), at / 4);
      from += o * 8 + ((n + 3) & ~3);
      const w = at / 4 + o;
      // In blocks of eight channels out, for each tap, for each channel in.
      for (let p = 0, block = 0; block < o; block += 8) for (let m = 0; m < i * taps; m++) for (let l = 0; l < 8; l++, p++) heap[w + p] = small[p] * unit[block + l];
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

  /** What a map says added to the one twice its size. */
  protected up(from: Plane, to: Plane, aside: number): void {
    const side: Plane = { at: aside, row: from.w * to.channels * 4, w: from.w, h: from.h, channels: to.channels };
    this.conv(from, side, { taps: 1 });
    this.loop.spread(side.at, side.row, to.at, to.row, to.channels, from.w, from.h);
  }
}

// ─── Which pixels are letters ───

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

// ─── What was under them ───

const HAND = [32, 64, 128] as const;
/** How far apart the taps of its middle convolutions are: the wider they are, the further it looks for what goes on under the letters. */
const REACH = [1, 2, 4, 8, 4, 2, 1] as const;
/** Its last map: three colours for each of four pixels, and four numbers for nothing (channels go by eights). */
const COLOURS = 16;

function handLayers(): Layer[] {
  const [a, b, c] = HAND;
  return [[32, a, 9], ...twice(a), [a, b, 9], ...twice(b), [b, c, 9], ...twice(c, REACH.length), [c, b, 1], ...twice(b), [b, a, 1], ...twice(a), [a, COLOURS, 9]];
}

/**
 * The hole of a picture filled softly with the colours around it: the mean of
 * what is known, in squares wider and wider (`hole`: 1 where nothing is known).
 * Three numbers a pixel, 0 to 1.
 */
export function softFill(rgba: Uint8ClampedArray, hole: Uint8Array, w: number, h: number): Float32Array {
  type Level = { c: Float32Array; k: Float32Array; w: number; h: number };
  const first: Level = { c: new Float32Array(w * h * 3), k: new Float32Array(w * h), w, h };
  for (let p = 0; p < w * h; p++) {
    if (hole[p]) continue;
    first.k[p] = 1;
    for (let c = 0; c < 3; c++) first.c[p * 3 + c] = rgba[p * 4 + c] / 255;
  }
  const levels = [first];
  for (let n = 0; n < 7; n++) {
    const s = levels[levels.length - 1];
    if (s.w % 2 || s.h % 2 || Math.min(s.w, s.h) < 4) break;
    const d: Level = { c: new Float32Array((s.w * s.h * 3) / 4), k: new Float32Array((s.w * s.h) / 4), w: s.w / 2, h: s.h / 2 };
    for (let y = 0; y < s.h; y++)
      for (let x = 0; x < s.w; x++) {
        const from = y * s.w + x;
        const to = (y >> 1) * d.w + (x >> 1);
        d.k[to] += s.k[from] / 4;
        for (let c = 0; c < 3; c++) d.c[to * 3 + c] += s.c[from * 3 + c] / 4;
      }
    levels.push(d);
  }
  const last = levels[levels.length - 1];
  const sum = [0, 0, 0];
  let known = 0;
  for (let p = 0; p < last.k.length; p++) {
    known += last.k[p];
    for (let c = 0; c < 3; c++) sum[c] += last.c[p * 3 + c];
  }
  let f = new Float32Array(last.c.length);
  for (let p = 0; p < last.k.length; p++) for (let c = 0; c < 3; c++) f[p * 3 + c] = last.k[p] < 1e-3 ? sum[c] / Math.max(known, 1e-4 * last.k.length) : last.c[p * 3 + c] / last.k[p];
  let fw = last.w;
  for (let n = levels.length - 2; n >= 0; n--) {
    const d = levels[n];
    const fh = f.length / 3 / fw;
    const out = new Float32Array(d.c.length);
    for (let y = 0; y < d.h; y++) {
      // Between the two nearest places of the smaller one, three quarters of one and a quarter of the other.
      const y0 = y >> 1;
      const y1 = Math.min(fh - 1, Math.max(0, y & 1 ? y0 + 1 : y0 - 1));
      for (let x = 0; x < d.w; x++) {
        const x0 = x >> 1;
        const x1 = Math.min(fw - 1, Math.max(0, x & 1 ? x0 + 1 : x0 - 1));
        const p = y * d.w + x;
        const rest = 1 - d.k[p];
        for (let c = 0; c < 3; c++) {
          const v = rest > 0 ? 0.5625 * f[(y0 * fw + x0) * 3 + c] + 0.1875 * (f[(y0 * fw + x1) * 3 + c] + f[(y1 * fw + x0) * 3 + c]) + 0.0625 * f[(y1 * fw + x1) * 3 + c] : 0;
          out[p * 3 + c] = d.c[p * 3 + c] + rest * v;
        }
      }
    }
    f = out;
    fw = d.w;
  }
  return f;
}

export class FillNet extends SmallNet {
  private input!: Plane;
  private maps: { x: Plane; t: Plane }[] = [];
  private result!: Plane;
  private aside = 0;

  constructor(file: ArrayBuffer) {
    super(file, handLayers());
  }

  /**
   * The picture (`rgba`, both sides multiples of `STEP`) with its hole drawn
   * anew. `sure`: how sure it is that each pixel was drawn with letters
   * (what LetterNet says); `hole`: what is drawn anew, a little wider.
   */
  run(rgba: Uint8ClampedArray, sure: Uint8Array, hole: Uint8Array, w: number, h: number): Uint8ClampedArray<ArrayBuffer> {
    const soft = softFill(rgba, hole, w, h);
    this.lay(w, h, () => {
      this.input = this.plane(w / 2, h / 2, 32);
      this.maps = HAND.map((c, l) => ({ x: this.plane(w / (2 << l), h / (2 << l), c, l === 2 ? 8 : 1), t: this.plane(w / (2 << l), h / (2 << l), c, l === 2 ? 8 : 1) }));
      this.aside = this.plane(1, Math.max((w / 4) * (h / 4) * HAND[0], (w / 8) * (h / 8) * HAND[1]), 1, 0).at;
      this.result = this.plane(w / 2, h / 2, COLOURS, 0);
    });
    const { input, result } = this;
    let heap = this.heap();
    for (let y = 0, p = 0; y < h; y++)
      for (let x = 0; x < w; x++, p++) {
        const o = (input.at + (y >> 1) * input.row) / 4 + (x >> 1) * 32 + (y & 1) * 2 + (x & 1);
        for (let c = 0; c < 3; c++) {
          heap[o + c * 4] = rgba[p * 4 + c] / 255;
          heap[o + 20 + c * 4] = soft[p * 3 + c];
        }
        heap[o + 12] = sure[p] / 255;
        heap[o + 16] = hole[p] ? 1 : 0;
      }
    const [m1, m2, m3] = this.maps;
    this.conv(input, m1.x);
    this.refine(m1.x, m1.t);
    this.conv(m1.x, m2.x, { step: 2 });
    this.refine(m2.x, m2.t);
    this.conv(m2.x, m3.x, { step: 2 });
    for (const apart of REACH) this.refine(m3.x, m3.t, apart);
    this.up(m3.x, m2.x, this.aside);
    this.refine(m2.x, m2.t);
    this.up(m2.x, m1.x, this.aside);
    this.refine(m1.x, m1.t);
    this.conv(m1.x, result, { relu: 0 });
    heap = this.heap();
    const out = new Uint8ClampedArray(w * h * 4);
    out.set(rgba.subarray(0, out.length));
    for (let y = 0, p = 0; y < h; y++)
      for (let x = 0; x < w; x++, p++) {
        if (!hole[p]) continue;
        const o = (result.at + (y >> 1) * result.row) / 4 + (x >> 1) * COLOURS + (y & 1) * 2 + (x & 1);
        for (let c = 0; c < 3; c++) out[p * 4 + c] = (soft[p * 3 + c] + heap[o + c * 4]) * 255;
      }
    return out;
  }
}
