/** Runs the network that finds letters away from the screen: a page takes it a second or two (see nets.ts). */
import { LetterNet } from './smallnets';

const scope = self as unknown as { onmessage: ((e: MessageEvent) => void) | null; postMessage: (message: unknown, transfer?: Transferable[]) => void };
let net: LetterNet | undefined;

export interface Asked {
  id: number;
  /** The numbers of the network, before it is used. */
  file?: ArrayBuffer;
  rgba?: Uint8ClampedArray;
  w?: number;
  h?: number;
}

scope.onmessage = (e: MessageEvent<Asked>) => {
  const { id, file, rgba, w = 0, h = 0 } = e.data;
  try {
    if (file) net = new LetterNet(file);
    const maps = rgba ? net!.run(rgba, w, h) : [];
    scope.postMessage({ id, maps }, maps.map((m) => m.buffer));
  } catch (err) {
    scope.postMessage({ id, error: String(err) });
  }
};
