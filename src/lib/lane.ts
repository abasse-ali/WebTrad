import { aborted } from './wait';

/** The place of a request among those waiting for the same service; its rank may change while it waits. */
export interface Turn {
  /** The lowest goes first (0: waited for now). */
  rank: number;
  /** A sound, a music: never takes the last free place, kept for the lines. */
  side?: boolean;
}

interface Waiting {
  turn: Turn;
  start: () => void;
}

/**
 * The requests to one service: so many at once, the most awaited first. One
 * line for all the services had the hero's line wait behind the ones made
 * ahead by another service, and behind a music that takes half a minute.
 */
export class Lane {
  private running = 0;
  private sides = 0;
  private readonly queue: Waiting[] = [];

  constructor(readonly max: number) {}

  /** Runs `job` when its turn comes; `signal` takes it out of the queue (once started, it goes on). */
  run<T>(job: () => Promise<T>, turn: Turn = { rank: 0 }, signal?: AbortSignal): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (signal?.aborted) return reject(aborted());
      const drop = () => {
        const i = this.queue.indexOf(entry);
        if (i < 0) return;
        this.queue.splice(i, 1);
        reject(aborted());
      };
      const entry: Waiting = {
        turn,
        start: () => {
          signal?.removeEventListener('abort', drop);
          // (Its place is given back as it was taken, whatever its turn becomes meanwhile.)
          const side = Boolean(turn.side);
          this.running++;
          if (side) this.sides++;
          void (async () => job())()
            .then(resolve, reject)
            .finally(() => {
              this.running--;
              if (side) this.sides--;
              this.next();
            });
        },
      };
      signal?.addEventListener('abort', drop, { once: true });
      this.queue.push(entry);
      this.next();
    });
  }

  private next(): void {
    while (this.running < this.max) {
      let first: Waiting | undefined;
      for (const w of this.queue) {
        if (w.turn.side && this.sides >= Math.max(1, this.max - 1)) continue;
        if (!first || w.turn.rank < first.turn.rank) first = w;
      }
      if (!first) return;
      this.queue.splice(this.queue.indexOf(first), 1);
      first.start();
    }
  }
}
