/**
 * The screen kept on while something goes on without a touch: a chapter being
 * translated, automatic scrolling, reading aloud (the phone went to sleep in
 * the middle of a chapter, and the voice stopped with it). The browser drops
 * its lock when the page is hidden: it is asked again when the page comes back.
 */

const holders = new Set<symbol>();
let sentinel: WakeLockSentinel | null = null;
let asking = false;
let listening = false;

async function acquire(): Promise<void> {
  if (holders.size === 0 || sentinel || asking || typeof document === 'undefined' || document.visibilityState !== 'visible') return;
  asking = true;
  try {
    const lock = await navigator.wakeLock?.request('screen');
    if (!lock) return;
    if (holders.size === 0) {
      void lock.release().catch(() => undefined);
      return;
    }
    sentinel = lock;
    lock.addEventListener('release', () => {
      if (sentinel === lock) sentinel = null;
    });
  } catch {
    /* unsupported, battery saver…: everything still works, the screen may just sleep */
  } finally {
    asking = false;
  }
}

/** Keeps the screen on until the function it returns is called (several can hold it at once). */
export function keepScreenOn(): () => void {
  const holder = Symbol('screen');
  holders.add(holder);
  if (!listening && typeof document !== 'undefined') {
    listening = true;
    document.addEventListener('visibilitychange', () => void acquire());
  }
  void acquire();
  return () => {
    if (!holders.delete(holder) || holders.size > 0) return;
    const lock = sentinel;
    sentinel = null;
    void lock?.release().catch(() => undefined);
  };
}
