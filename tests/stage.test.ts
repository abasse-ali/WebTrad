import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** A sound card of paper: its clock runs with the timers, unless the system holds it. */
class FakeContext {
  state = 'running';
  sampleRate = 48_000;
  destination = {};
  held = 0;
  heldAt = 0;
  born = Date.now();
  resumes = 0;
  sources: FakeSource[] = [];
  get currentTime() {
    const now = this.state === 'running' ? Date.now() : this.heldAt;
    return (now - this.born - this.held) / 1000;
  }
  hold() {
    this.heldAt = Date.now();
    this.state = 'interrupted';
  }
  release() {
    this.held += Date.now() - this.heldAt;
    this.state = 'running';
  }
  async resume() {
    this.resumes++;
  }
  createGain() {
    return { gain: { value: 1, cancelScheduledValues() {}, setTargetAtTime() {} }, connect() {}, disconnect() {} };
  }
  createBuffer(_c: number, length: number, rate: number) {
    return { duration: length / rate, numberOfChannels: 1, length, sampleRate: rate };
  }
  createBufferSource() {
    const s = new FakeSource();
    this.sources.push(s);
    return s;
  }
}
class FakeSource extends EventTarget {
  buffer: unknown;
  stopped = false;
  connect() {}
  start() {}
  stop() {
    this.stopped = true;
  }
}

let ctx: FakeContext;
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal('window', {
    AudioContext: class {
      constructor() {
        return (ctx = new FakeContext()) as never;
      }
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function open() {
  const stage = await import('../src/lib/stage');
  stage.unlockStage();
  return stage;
}
const line = { duration: 2, numberOfChannels: 1, sampleRate: 48_000 } as AudioBuffer;

describe('a line said', () => {
  it('ends when its sound does, or shortly after if the end is never told', async () => {
    const stage = await open();
    let said = false;
    void stage.playTogether([{ buffer: line }], new AbortController().signal).then(() => (said = true));
    await vi.advanceTimersByTimeAsync(2000);
    expect(said).toBe(false);
    ctx.sources.at(-1)!.dispatchEvent(new Event('ended'));
    await vi.advanceTimersByTimeAsync(0);
    expect(said).toBe(true);

    said = false;
    void stage.playTogether([{ buffer: line }], new AbortController().signal).then(() => (said = true));
    await vi.advanceTimersByTimeAsync(3600);
    expect(said).toBe(true);
  });

  it('waits while the system holds the sound, then goes on', async () => {
    const stage = await open();
    let said = false;
    void stage.playTogether([{ buffer: line }], new AbortController().signal).then(() => (said = true));
    await vi.advanceTimersByTimeAsync(1000);
    // A call: nothing is heard for a minute.
    ctx.hold();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(said).toBe(false);
    expect(ctx.resumes).toBeGreaterThan(10);
    ctx.release();
    await vi.advanceTimersByTimeAsync(4000);
    expect(said).toBe(true);
  });

  it('stops at once when the reader stops it, even held', async () => {
    const stage = await open();
    const stop = new AbortController();
    let said = false;
    void stage.playTogether([{ buffer: line }], stop.signal).then(() => (said = true));
    ctx.hold();
    await vi.advanceTimersByTimeAsync(10_000);
    stop.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(said).toBe(true);
    expect(ctx.sources.at(-1)!.stopped).toBe(true);
  });

  it('does not wait forever for a clock that stands still', async () => {
    const stage = await open();
    Object.defineProperty(ctx, 'currentTime', { value: 5 });
    let said = false;
    void stage.playTogether([{ buffer: line }], new AbortController().signal).then(() => (said = true));
    await vi.advanceTimersByTimeAsync(3600);
    expect(said).toBe(true);
  });
});
