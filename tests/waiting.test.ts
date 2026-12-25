import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Lane } from '../src/lib/lane';
import { share, within, type Shared } from '../src/lib/wait';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** A job ended by hand. */
function handled<T>() {
  let end!: (v: T) => void;
  const job = new Promise<T>((r) => (end = r));
  return { job, end };
}

describe('a job several callers wait for', () => {
  it('goes on for the others when the one who asked first gives up', async () => {
    const jobs = new Map<string, Shared<string>>();
    const { job, end } = handled<string>();
    const first = new AbortController();
    const start = vi.fn(async () => job);
    const a = share(jobs, 'line', start).wait(first.signal);
    const b = share(jobs, 'line', start).wait(new AbortController().signal);
    first.abort();
    await expect(a).rejects.toMatchObject({ name: 'AbortError' });
    end('said');
    await expect(b).resolves.toBe('said');
    expect(start).toHaveBeenCalledTimes(1);
    expect(jobs.size).toBe(0);
  });

  it('is still there for a voice paused then resumed, and stops once nobody waits for a while', async () => {
    const jobs = new Map<string, Shared<string>>();
    let stopped = false;
    const start = vi.fn((signal: AbortSignal) => {
      signal.addEventListener('abort', () => (stopped = true));
      return handled<string>().job;
    });
    const pause = new AbortController();
    share(jobs, 'page', start, 20_000).wait(pause.signal).catch(() => undefined);
    pause.abort();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(stopped).toBe(false);
    const again = new AbortController();
    share(jobs, 'page', start, 20_000).wait(again.signal).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(stopped).toBe(false);
    expect(start).toHaveBeenCalledTimes(1);
    again.abort();
    await vi.advanceTimersByTimeAsync(20_001);
    expect(stopped).toBe(true);
    // Asked again after that: started again.
    void share(jobs, 'page', start, 20_000).wait().catch(() => undefined);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('is waited for so long, no longer', async () => {
    const late = within(handled<string>().job, 5000, () => 'the page as it is');
    await vi.advanceTimersByTimeAsync(5000);
    await expect(late).resolves.toBe('the page as it is');
    await expect(within(Promise.resolve('done'), 5000, () => 'late')).resolves.toBe('done');
  });
});

describe('the requests to one service', () => {
  it('serves the line waited for now before the ones made ahead', async () => {
    const lane = new Lane(1);
    const order: string[] = [];
    const jobs = new Map<string, ReturnType<typeof handled<void>>>();
    const ask = (name: string, rank: number) => {
      const h = handled<void>();
      jobs.set(name, h);
      const turn = { rank };
      return { turn, done: lane.run(async () => (order.push(name), h.job), turn) };
    };
    const running = ask('ahead 1', 1);
    ask('ahead 2', 2);
    const third = ask('ahead 3', 3);
    ask('now', 0);
    // Asked for again, now waited for: it goes up.
    third.turn.rank = 0;
    jobs.get('ahead 1')!.end();
    await running.done;
    jobs.get('ahead 3')?.end();
    await third.done;
    jobs.get('now')!.end();
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual(['ahead 1', 'ahead 3', 'now', 'ahead 2']);
  });

  it('keeps a place for the lines while a music is made', async () => {
    const lane = new Lane(2);
    const order: string[] = [];
    const run = (name: string, side: boolean) => void lane.run(async () => (order.push(name), handled<void>().job), { rank: side ? 0 : 5, side });
    run('music', true);
    run('sound', true);
    run('line', false);
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual(['music', 'line']);
  });

  it('drops what nobody waits for any more, unless it has begun', async () => {
    const lane = new Lane(1);
    const first = handled<string>();
    const stop = new AbortController();
    const begun = lane.run(async () => first.job, { rank: 0 }, stop.signal);
    const made = vi.fn(async () => 'x');
    const queued = lane.run(made, { rank: 1 }, stop.signal);
    stop.abort();
    await expect(queued).rejects.toMatchObject({ name: 'AbortError' });
    first.end('kept');
    await expect(begun).resolves.toBe('kept');
    expect(made).not.toHaveBeenCalled();
  });
});
