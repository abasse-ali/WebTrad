/** Runs the small networks away from the screen: a page takes them a second or two (see nets.ts). */
import { FillNet, LetterNet } from './smallnets';

const scope = self as unknown as { onmessage: ((e: MessageEvent) => void) | null; postMessage: (message: unknown, transfer?: Transferable[]) => void };
let eye: LetterNet | undefined;
let hand: FillNet | undefined;

export interface Asked {
  id: number;
  /** The numbers of a network, before it is used. */
  file?: ArrayBuffer;
  use: 'eye' | 'hand';
  rgba?: Uint8ClampedArray;
  sure?: Uint8Array;
  hole?: Uint8Array;
  w?: number;
  h?: number;
}

scope.onmessage = (e: MessageEvent<Asked>) => {
  const { id, use, file, rgba, sure, hole, w = 0, h = 0 } = e.data;
  try {
    if (file && use === 'eye') eye = new LetterNet(file);
    if (file && use === 'hand') hand = new FillNet(file);
    let maps: (Uint8Array | Uint8ClampedArray)[] = [];
    if (rgba && use === 'eye') maps = eye!.run(rgba, w, h);
    else if (rgba && sure && hole) maps = [hand!.run(rgba, sure, hole, w, h)];
    scope.postMessage({ id, maps }, maps.map((m) => m.buffer as ArrayBuffer));
  } catch (err) {
    scope.postMessage({ id, error: String(err) });
  }
};
