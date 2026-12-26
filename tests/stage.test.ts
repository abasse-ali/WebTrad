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
    this.onstatechange?.();
  }
  release() {
    this.held += Date.now() - this.heldAt;
    this.state = 'running';
    this.onstatechange?.();
  }
  async resume() {
    this.resumes++;
  }
  onstatechange: (() => void) | null = null;
  /** Where the mix goes: the loudspeaker, or an <audio> element. */
  out: unknown = null;
  gains = 0;
  createGain() {
    const first = this.gains++ === 0;
    return {
      gain: { value: 1, cancelScheduledValues() {}, setTargetAtTime() {} },
      connect: (to: unknown) => first && (this.out = to),
      disconnect: () => first && (this.out = null),
    };
  }
  createMediaStreamDestination() {
    return { stream: 'mix' };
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
  playbackRate = { value: 1 };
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

describe('a line made ready', () => {
  it('has nothing left to do when its turn comes', async () => {
    const stage = await open();
    const sound = Float32Array.from({ length: 48_000 }, (_, i) => (i > 4800 && i < 40_000 ? 0.2 * Math.sin(i / 20) : 0));
    const buffer = { duration: 1, length: sound.length, numberOfChannels: 1, sampleRate: 48_000, getChannelData: () => sound } as unknown as AudioBuffer;
    const made = vi.spyOn(ctx, 'createBuffer').mockImplementation(((_c: number, length: number, rate: number) => ({ duration: length / rate, length, sampleRate: rate, getChannelData: () => new Float32Array(length) })) as never);
    const spoken = { buffer, rate: 1.25, acting: { pitch: 1.05, gain: 1 } };
    stage.readyLine(spoken);
    expect(made).toHaveBeenCalledTimes(1);
    void stage.playTogether([spoken], new AbortController().signal);
    expect(made).toHaveBeenCalledTimes(1);
    // Played a little faster it is a little higher; the rest of its speed was made beforehand.
    expect(ctx.sources.at(-1)!.playbackRate.value).toBe(1.05);
  });
});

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

describe('the phone locked', () => {
  /** An <audio> element of paper; `refuse` as iOS does during a call. */
  class FakeAudio {
    static all: FakeAudio[] = [];
    static refuse = false;
    paused = true;
    srcObject: unknown = null;
    constructor() {
      FakeAudio.all.push(this);
    }
    setAttribute() {}
    async play() {
      if (FakeAudio.refuse) throw new Error('NotAllowedError');
      this.paused = false;
    }
    pause() {
      this.paused = true;
    }
  }
  const page = Object.assign(new EventTarget(), { hidden: false, documentElement: { dataset: {}, style: {} } });
  const lock = (hidden: boolean) => {
    page.hidden = hidden;
    page.dispatchEvent(new Event('visibilitychange'));
  };
  beforeEach(() => {
    FakeAudio.all = [];
    FakeAudio.refuse = false;
    page.hidden = false;
    vi.stubGlobal('document', page);
    vi.stubGlobal('Audio', FakeAudio);
  });

  it('leaves the sound as it is while iOS lets it go on', async () => {
    const stage = await open();
    void stage.playTogether([{ buffer: line }], new AbortController().signal);
    lock(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(ctx.out).toBe(ctx.destination);
    expect(FakeAudio.all).toHaveLength(0);
  });

  it('goes through an audio element when iOS holds it, and back on screen', async () => {
    const stage = await open();
    void stage.playTogether([{ buffer: line }], new AbortController().signal);
    lock(true);
    ctx.hold();
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.out).toEqual({ stream: 'mix' });
    expect(FakeAudio.all[0]).toMatchObject({ paused: false, srcObject: 'mix' });
    expect(ctx.resumes).toBeGreaterThan(0);
    ctx.release();
    // Stopped by a call, then given back: the element plays again.
    FakeAudio.all[0].paused = true;
    ctx.hold();
    ctx.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeAudio.all[0].paused).toBe(false);
    lock(false);
    expect(ctx.out).toBe(ctx.destination);
    expect(FakeAudio.all[0].paused).toBe(true);
    expect(FakeAudio.all).toHaveLength(1);
  });

  it('waits as on screen when the element is refused too', async () => {
    const stage = await open();
    FakeAudio.refuse = true;
    let said = false;
    void stage.playTogether([{ buffer: line }], new AbortController().signal).then(() => (said = true));
    lock(true);
    ctx.hold();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(said).toBe(false);
    expect(ctx.out).toBe(ctx.destination);
    ctx.release();
    await vi.advanceTimersByTimeAsync(4000);
    expect(said).toBe(true);
    expect(ctx.out).toBe(ctx.destination);
  });

  it('is not touched by a pause on screen', async () => {
    await open();
    ctx.hold();
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.out).toBe(ctx.destination);
  });
});
