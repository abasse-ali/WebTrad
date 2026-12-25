import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({ on: false, other: false }));
vi.mock('../src/lib/native', () => ({
  isNativeApp: () => true,
  nativeKeepAlive: async (on: boolean) => void (native.on = on),
  otherAudioPlaying: async () => native.other,
}));

const page = Object.assign(new EventTarget(), { hidden: false, visibilityState: 'visible', documentElement: { dataset: {}, style: {} } });
const session = { type: 'auto' };
class FakeAudio extends EventTarget {
  static last: FakeAudio | undefined;
  paused = true;
  loop = false;
  muted = false;
  volume = 1;
  constructor() {
    super();
    FakeAudio.last = this;
  }
  setAttribute() {}
  async play() {
    this.paused = false;
  }
  pause() {
    this.paused = true;
  }
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  native.on = false;
  session.type = 'auto';
  page.hidden = false;
  FakeAudio.last = undefined;
  vi.stubGlobal('document', page);
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('navigator', { audioSession: session, language: 'fr-FR' });
  vi.stubGlobal('Audio', FakeAudio);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const load = () => import('../src/lib/keepalive');
const settle = () => vi.advanceTimersByTimeAsync(0);

describe('reading aloud with the phone locked', () => {
  it('keeps the app running, its sound that of a player', async () => {
    const { keepVoice, isReadingAloud, isProcessing } = await load();
    const stop = keepVoice();
    await settle();
    expect(native.on).toBe(true);
    expect(FakeAudio.last?.paused).toBe(false);
    expect(session.type).toBe('playback');
    expect(isReadingAloud()).toBe(true);
    // Not a translation: the library does not show one.
    expect(isProcessing()).toBe(false);
    stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(native.on).toBe(false);
    expect(FakeAudio.last?.paused).toBe(true);
    expect(isReadingAloud()).toBe(false);
  });

  it('is not made silent by the next chapter being translated', async () => {
    const { keepVoice, setProcessing } = await load();
    const stop = keepVoice();
    await settle();
    setProcessing(true);
    await settle();
    // "ambient" is cut by the ring switch and by the lock.
    expect(session.type).toBe('playback');
    setProcessing(false);
    await settle();
    expect(session.type).toBe('playback');
    expect(native.on).toBe(true);
    // The voice stopped, a translation still going on: mixed with other apps again.
    setProcessing(true);
    stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(session.type).toBe('ambient');
    expect(native.on).toBe(true);
    setProcessing(false);
    await settle();
    expect(session.type).toBe('auto');
    expect(native.on).toBe(false);
  });

  it('is not let go between two chapters', async () => {
    const { keepVoice, isReadingAloud } = await load();
    const first = keepVoice();
    await settle();
    first();
    await vi.advanceTimersByTimeAsync(3000);
    expect(native.on).toBe(true);
    const second = keepVoice();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(native.on).toBe(true);
    expect(isReadingAloud()).toBe(true);
    second();
    // Called twice (React does in development): counted once.
    second();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(native.on).toBe(false);
  });

  it('still answers the play button of the lock screen a few minutes later', async () => {
    const { keepVoice } = await load();
    const stop = keepVoice();
    page.hidden = true;
    stop();
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(native.on).toBe(true);
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(native.on).toBe(false);
  });

  it('stays in the app when the setting says so', async () => {
    const { updateSettings } = await import('../src/lib/settings');
    updateSettings({ background: false });
    const { keepVoice } = await load();
    const stop = keepVoice();
    await settle();
    expect(native.on).toBe(false);
    expect(FakeAudio.last).toBeUndefined();
    stop();
  });
});
