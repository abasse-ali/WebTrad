/** The small networks (smallnets.ts), each on a thread of its own: a page takes them a second or two. */
import { bytesOf } from './bytes';
import { logInfo, logWarn } from './log';
import { canRunNets } from './smallnets';
import type { Asked, NetName } from './smallnets.worker';
import type { Drawn } from './tint';

/** What a network makes of a picture whose sides are multiples of `STEP`. */
type Runner = (pixels: Uint8ClampedArray, w: number, h: number, drawn?: Drawn) => Promise<Uint8Array[]>;

/** The memory it takes is given back once no page has needed it for that long. */
const IDLE = 45_000;

class NetThread {
  private thread: Worker | null | undefined;
  private runner: Promise<Runner | null> | undefined;
  private readonly waiting = new Map<number, { done: (maps: Uint8Array[]) => void; failed: (err: Error) => void }>();
  private last = 0;
  private idle: ReturnType<typeof setTimeout> | undefined;
  private busy = 0;

  constructor(
    private readonly name: NetName,
    /** Its numbers, written as text (a data URL). */
    private readonly numbers: () => Promise<{ default: string }>,
    private readonly what: string,
  ) {}

  private stop(why: string): void {
    this.thread?.terminate();
    this.thread = undefined;
    this.runner = undefined;
    for (const w of this.waiting.values()) w.failed(new Error(why));
    this.waiting.clear();
  }

  private ask(worker: Worker, asked: Omit<Asked, 'id'>, transfer: Transferable[]): Promise<Uint8Array[]> {
    return new Promise((done, failed) => {
      const id = ++this.last;
      this.waiting.set(id, { done, failed });
      worker.postMessage({ id, ...asked }, transfer);
    });
  }

  private async start(): Promise<Runner | null> {
    if (!canRunNets()) {
      logInfo('ocr', `${this.what} indisponible sur cet appareil`);
      return null;
    }
    const { default: address } = await this.numbers();
    const file = bytesOf(address.slice(address.indexOf(',') + 1)).buffer;
    if (this.thread === undefined && typeof Worker === 'function') {
      try {
        const { default: NetsWorker } = await import('./smallnets.worker?worker&inline');
        const thread = (this.thread = new NetsWorker());
        thread.onmessage = (e: MessageEvent<{ id: number; maps?: Uint8Array[]; error?: string }>) => {
          const w = this.waiting.get(e.data.id);
          this.waiting.delete(e.data.id);
          if (e.data.error) w?.failed(new Error(e.data.error));
          else w?.done(e.data.maps ?? []);
        };
        thread.onerror = (e) => {
          for (const w of this.waiting.values()) w.failed(new Error(e.message || 'worker'));
          this.waiting.clear();
        };
      } catch (err) {
        this.thread = null;
        logWarn('ocr', `${this.what} : pas de fil à part (${(err as Error).message.slice(0, 120)})`);
      }
    }
    if (this.thread) {
      const worker = this.thread;
      await this.ask(worker, { net: this.name, file }, [file]);
      return (pixels, w, h, drawn) => this.ask(worker, { pixels, w, h, drawn }, [pixels.buffer as ArrayBuffer]);
    }
    const { NETS } = await import('./smallnets.worker');
    const run = NETS[this.name](file);
    return async (pixels, w, h, drawn) => {
      // (The screen first.)
      await new Promise((done) => setTimeout(done, 0));
      return run(pixels, w, h, drawn);
    };
  }

  /** What the network makes of a picture; null when the device cannot run it. */
  async see(pixels: Uint8ClampedArray, w: number, h: number, drawn?: Drawn): Promise<Uint8Array[] | null> {
    this.busy++;
    clearTimeout(this.idle);
    try {
      const run = await (this.runner ??= this.start());
      return run && (await run(pixels, w, h, drawn));
    } catch (err) {
      // Started again for the next page.
      this.stop('stopped');
      throw err;
    } finally {
      this.busy--;
      if (this.busy === 0) this.idle = setTimeout(() => this.stop('idle'), IDLE);
    }
  }
}

const letters = new NetThread('letters', () => import('../assets/eye.bin?url&inline'), 'Repérage fin des lettres');
const tint = new NetThread('tint', () => import('../assets/tint.bin?url&inline'), 'Mise en couleur');

/** Where the letters of a picture are, and all that is drawn with them (RGBA); null when the device cannot tell. */
export const seeLetters = (rgba: Uint8ClampedArray, w: number, h: number): Promise<Uint8Array[] | null> => letters.see(rgba, w, h);

/** The layer of colour of a picture in black and white (one number a pixel), RGBA, then what is known of its series (see tint.ts); null when the device cannot make them. */
export const seeColours = (grey: Uint8ClampedArray, w: number, h: number, drawn: Drawn): Promise<Uint8Array[] | null> => tint.see(grey, w, h, drawn);
