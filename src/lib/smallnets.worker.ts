/** Runs a small network away from the screen: a page takes it a second or two (see nets.ts, tintpage.ts). */
import { LetterNet, TintNet } from './smallnets';
import { Cut, type Drawn } from './tint';
import { study } from './tintstudy';

const scope = globalThis as unknown as { onmessage: ((e: MessageEvent) => void) | null; postMessage: (message: unknown, transfer?: Transferable[]) => void };

/** Whether a layer hides its page instead of colouring it: whatever the colour, what is drawn light stays light. */
export function hides(layer: ArrayLike<number>, grey: ArrayLike<number>): boolean {
  let [light, hidden] = [0, 0];
  for (let p = 0; p < grey.length; p += 97) {
    if (grey[p] < 128) continue;
    light++;
    if (layer[p * 4] + layer[p * 4 + 1] + layer[p * 4 + 2] < 120) hidden++;
  }
  return hidden > light / 4;
}

/** The networks, and what each makes of a picture whose sides are multiples of `STEP`. */
export const NETS = {
  /** RGBA → where the letters are, where anything drawn with them is. */
  letters(file: ArrayBuffer) {
    const net = new LetterNet(file);
    return (rgba: Uint8ClampedArray, w: number, h: number): Uint8Array[] => net.run(rgba, w, h);
  },
  /** Greys → the layer of colour, RGBA (none for a picture that has its own), then what is known of the series; or the page in small in each palette `tried`. */
  tint(file: ArrayBuffer) {
    const net = new TintNet(file);
    /** The last page, cut into its things: seen in other colours, it is not looked at again. */
    let last: { grey: Uint8Array; w: number; page: Cut } | undefined;
    const pageOf = (grey: Uint8Array, w: number, h: number): Cut => {
      if (last?.w === w && last.grey.length === grey.length && last.grey.every((v, i) => v === grey[i])) return last.page;
      last = undefined;
      const page = new Cut(grey, w, h, net.run(grey, w, h), net.shades);
      last = { grey, w, page };
      return page;
    };
    return (pixels: Uint8ClampedArray, w: number, h: number, drawn: Drawn = { luck: 1, known: new Float32Array(0) }): Uint8Array[] => {
      const page = pageOf(new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.length), w, h);
      if (drawn.own) return [new Uint8Array(0), new Uint8Array(study(page, drawn.own, w, drawn.known).buffer)];
      if (drawn.tried) return drawn.tried.map((palette) => new Uint8Array(page.small({ ...drawn, palette }).buffer));
      const { layer, known } = page.paint(drawn);
      // (Said to have failed, the page stays in black and white.)
      if (hides(layer, new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.length))) throw new Error('painter: a layer that hides its page');
      return [new Uint8Array(layer.buffer), new Uint8Array(known.buffer)];
    };
  },
};
export type NetName = keyof typeof NETS;

let run: ((pixels: Uint8ClampedArray, w: number, h: number, drawn?: Drawn) => Uint8Array[]) | undefined;

export interface Asked {
  id: number;
  /** The network and its numbers, before it is used. */
  net?: NetName;
  file?: ArrayBuffer;
  pixels?: Uint8ClampedArray;
  w?: number;
  h?: number;
  /** What the series being coloured is coloured with. */
  drawn?: Drawn;
}

// (Where there is no thread this file is read by the app itself, for its networks.)
if (typeof document === 'undefined' && typeof self !== 'undefined')
  scope.onmessage = (e: MessageEvent<Asked>) => {
    const { id, net, file, pixels, w = 0, h = 0, drawn } = e.data;
    try {
      if (net && file) run = NETS[net](file);
      const maps = pixels ? run!(pixels, w, h, drawn) : [];
      scope.postMessage({ id, maps }, maps.map((m) => m.buffer));
    } catch (err) {
      scope.postMessage({ id, error: String(err) });
    }
  };
