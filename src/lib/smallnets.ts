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
  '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' +
  'AgASAAIAFKG0ECdGpBwJICags=';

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

export const bytesOf = (base64: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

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

/** Memory lent to whoever works on what a network said: free from `at` on (moved as it is taken, or given back), up to `end`. `most`: how far it ever went. */
export interface Room {
  readonly memory: WebAssembly.Memory;
  at: number;
  readonly end: number;
  most: number;
}

/** What such a network is made of. */
class SmallNet {
  protected readonly memory = new WebAssembly.Memory({ initial: 1 });
  private readonly loop: { conv: (...n: number[]) => void; squares: (...n: number[]) => void; spread: (...n: number[]) => void; roomFor: (...n: number[]) => number };
  private readonly numbers: { weights: number; bias: number }[] = [];
  /** Room for the convolutions to work in, after the numbers. */
  private readonly work: number;
  /** Where the maps begin, after that. */
  private readonly free: number;
  private at = 0;
  private size = '';
  private next = 0;
  private lent?: Room;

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
    this.work = (at + 15) & ~15;
    this.free = this.work + Math.max(...layers.map(([i, o, taps]) => (taps === 9 ? (this.loop.roomFor(i, o) + 15) & ~15 : 0)));
    this.room(this.free);
  }

  protected heap(): Float32Array {
    return new Float32Array(this.memory.buffer);
  }

  private room(bytes: number): void {
    const more = Math.ceil((bytes - this.memory.buffer.byteLength) / 65536);
    if (more > 0) this.memory.grow(more);
  }

  /** Makes room for the maps of a picture `w`×`h`, unless the last one was of that size; with zeros around them. */
  protected lay(w: number, h: number, make: () => void): void {
    this.next = 0;
    // (All that was ever taken of it, even given back since: the zeros around the maps were there.)
    let end = this.lent?.most ?? this.free;
    this.lent = undefined;
    if (this.size !== `${w}x${h}`) {
      this.at = this.free;
      make();
      this.room(this.at);
      end = this.at;
      this.size = `${w}x${h}`;
    }
    new Uint8Array(this.memory.buffer, this.free, end - this.free).fill(0);
  }

  /** The maps are of no more use until the next picture, up to `end`. */
  protected lend(end: number): Room {
    return (this.lent = { memory: this.memory, at: this.free, end, most: this.free });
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
    const l = this.numbers[this.next++];
    if (taps === 9 && step === 1 && apart === 1) {
      this.loop.squares(s.at, s.row, s.channels, d.at, d.row, d.channels, d.w, d.h, l.weights, l.bias, add, relu, this.work);
      return;
    }
    const at = new Int32Array(this.memory.buffer, 1024, 9);
    if (taps === 1) at[0] = 0;
    else for (let j = -1, t = 0; j <= 1; j++) for (let i = -1; i <= 1; i++) at[t++] = apart * (j * s.row + i * px);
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
const BACK = [32, 48, 96, 128] as const;
/** How many convolutions make each of those maps. */
const DEEP = [1, 2, 4, 14] as const;
/** How far each pair of convolutions looks on the smallest one. */
const FAR = [1, 2, 4, 1] as const;
/** The colours it chooses from; the first one is white. */
export const SHADES = 96;
/** What a place is like, in a few numbers: those of a garment are the same in the next panel, those of another garment are not. */
export const TRAITS = 8;
/** Whether a place and the one so many rows, so many columns farther are of one thing: above 0, more likely than not. */
export const LINKS = [[0, 1], [1, 0], [0, 4], [4, 0], [0, 12], [12, 0], [8, 8], [8, -8]] as const;
/** All it says of a place. */
export const SAID = SHADES + TRAITS + LINKS.length;

function tintLayers(): Layer[] {
  const [a, b, c, d] = BACK;
  const down = DEEP.flatMap((n, l) => Array.from({ length: n }, (_, k): Layer => [k > 0 ? BRUSH[l] : l > 0 ? BRUSH[l - 1] : 1, BRUSH[l], 9]));
  return [
    ...down, [BRUSH[3], BRUSH[4], 9], ...twice(BRUSH[4], FAR.length),
    [BRUSH[4], d, 1], [BRUSH[3], d, 1], ...twice(d), [d, c, 1], ...twice(c), [c, b, 1], ...twice(b), [b, a, 1], [BRUSH[0], a, 1], ...twice(a), [a, SAID, 1],
  ];
}

/** What it says of a page: for each square of two pixels by two, how likely each shade is (`SHADES` numbers, any size), its traits, its links. */
export interface Told {
  w: number;
  h: number;
  said: Float32Array;
  /** Where to work on it, in the same memory. */
  room?: Room;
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

  /** `grey`: `w`×`h` pixels, both multiples of `STEP`. What it says is read where it wrote it: until it looks at something else. */
  run(grey: Uint8Array, w: number, h: number): Told {
    this.lay(w, h, () => {
      const plane = (c: number, l: number, pad = 1) => this.plane(w / (2 << l), h / (2 << l), c, pad);
      this.input = this.plane(w, h, 1);
      this.maps = BRUSH.map((c, l) => {
        const x = plane(c, l, l === 4 ? Math.max(...FAR) : 1);
        // (Made by one convolution, the biggest one needs no other to work in.)
        return { x, t: DEEP[l] === 1 ? x : plane(c, l, l === 4 ? Math.max(...FAR) : 1) };
      });
      this.back = BACK.map((c, l) => ({ x: plane(c, l), t: plane(c, l) }));
      this.aside = this.plane(1, Math.max(...BACK.map((c, l) => (w / (4 << l)) * (h / (4 << l)) * c)), 1, 0).at;
      this.result = plane(SAID, 0, 0);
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
    for (const apart of FAR) this.refine(deep.x, deep.t, apart);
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
    this.conv(up, result, { taps: 1, relu: 0 });
    return { w: w / 2, h: h / 2, said: this.heap().subarray(result.at / 4, result.at / 4 + (w / 2) * (h / 2) * SAID), room: this.lend(result.at) };
  }

  private copy(from: Plane, to: Plane): void {
    const heap = this.heap();
    for (let y = 0; y < from.h; y++) heap.copyWithin((to.at + y * to.row) / 4, (from.at + y * from.row) / 4, (from.at + y * from.row) / 4 + from.w * from.channels);
  }
}
