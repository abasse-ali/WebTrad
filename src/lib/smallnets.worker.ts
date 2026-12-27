/** Runs a small network away from the screen: a page takes it a second or two (see nets.ts, tintpage.ts). */
import { LetterNet, TintNet } from './smallnets';
import { paint, type Drawn } from './tint';
import { study } from './tintstudy';

const scope = self as unknown as { onmessage: ((e: MessageEvent) => void) | null; postMessage: (message: unknown, transfer?: Transferable[]) => void };

/** The networks, and what each makes of a picture whose sides are multiples of `STEP`. */
export const NETS = {
  /** RGBA → where the letters are, where anything drawn with them is. */
  letters(file: ArrayBuffer) {
    const net = new LetterNet(file);
    return (rgba: Uint8ClampedArray, w: number, h: number): Uint8Array[] => net.run(rgba, w, h);
  },
  /** Greys → the layer of colour, RGBA (none for a picture that has its own), then what is known of the series. */
  tint(file: ArrayBuffer) {
    const net = new TintNet(file);
    return (grey: Uint8ClampedArray, w: number, h: number, drawn: Drawn = { luck: 1, known: new Float32Array(0) }): Uint8Array[] => {
      const bytes = new Uint8Array(grey.buffer, grey.byteOffset, grey.length);
      const told = net.run(bytes, w, h);
      if (drawn.own) return [new Uint8Array(0), new Uint8Array(study(drawn.own, w, told, net.shades, drawn.known).buffer)];
      const { layer, known } = paint(bytes, w, h, told, net.shades, drawn);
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
