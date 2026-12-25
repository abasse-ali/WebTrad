/**
 * Keeps a running job alive: translating a chapter takes minutes, long enough
 * for a phone to dim, lock and suspend the page half-way. Reading aloud goes
 * on the same way, with the phone locked or another app on screen.
 *  - a screen wake lock is held while pages are being processed;
 *  - a shared Web Lock tells the other tabs that a job is alive here, so they
 *    do not mistake its in-flight pages for leftovers of a dead session.
 */

import { logInfo } from './log';
import { isNativeApp, nativeKeepAlive, otherAudioPlaying } from './native';
import { keepScreenOn } from './screen';
import { getSettings } from './settings';

const JOB_LOCK = 'webtrad-job';

// --- working in the background (iPhone app) ---------------------------------
//
// iOS suspends an app a few seconds after it leaves the screen, and the
// translation stops with it. While a chapter is processed the app plays
// silence: natively (keeps the app running, mixed with other sounds) and in
// the page itself (keeps the web view's JavaScript running). On iOS 17 and
// later the page's sound is made "ambient" (mixed with other apps' sound);
// on older ones WebKit takes the audio for it and would stop a video
// playing in Safari or YouTube, so it is only played while nothing else
// plays. While the voice reads, the sound is the reader's: "ambient" would
// have it cut by the ring switch and by the lock.

/** One second of silence, as a WAV data URL. */
function silentWav(): string {
  const n = 8000;
  const bytes = new Uint8Array(44 + n);
  const view = new DataView(bytes.buffer);
  const text = (at: number, s: string) => [...s].forEach((c, i) => (bytes[at + i] = c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + n, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, 'data');
  view.setUint32(40, n, true);
  bytes.fill(128, 44);
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return `data:audio/wav;base64,${btoa(bin)}`;
}

let silence: HTMLAudioElement | null = null;

function silenceElement(): HTMLAudioElement {
  if (!silence) {
    silence = new Audio(silentWav());
    silence.loop = true;
    silence.volume = 0.01;
    silence.setAttribute('playsinline', '');
    // Paused by another app's video or music: played again while a chapter
    // is being translated (the native side keeps the app itself alive).
    silence.addEventListener('pause', () => {
      if (awake()) setTimeout(() => void playPageSilence(), 1500);
    });
  }
  return silence;
}

/** Does something keep the app running out of sight: a chapter being translated, the voice reading? */
function awake(): boolean {
  return (processing || voice) && getSettings().background !== false;
}

function audioSession(): { type: string } | undefined {
  return (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
}

/** Plays the page's silence, unless another app is playing sound (it would be cut). */
async function playPageSilence(): Promise<void> {
  if (!awake()) return;
  const session = audioSession();
  if (session) {
    // The Audio Session API (iOS 17): the page's silence is always mixed
    // with other sounds, so it never stops a video or music, and nothing
    // has to be guessed. Asking iOS whether "another app" plays was wrong:
    // the page's own sound, played by WebKit outside the app, counted as
    // one (a video was said to be playing when nothing was).
    // WebKit refuses the change while iOS holds the audio ("The object is
    // in an invalid state"): the silence plays anyway.
    const type = voice ? 'playback' : 'ambient';
    try {
      if (session.type !== type) session.type = type;
    } catch {
      /* kept as it is */
    }
  }
  // Already playing: nothing more to do.
  if (silence && !silence.paused) return;
  if (!session && !voice && (await otherAudioPlaying())) {
    // Older iOS: the page's sound would take the place of the other one.
    logInfo('app', 'Son d’une autre appli en cours : la traduction ne le coupe pas');
    return;
  }
  await silenceElement().play().catch(() => undefined);
}

// What happened while the app was out of sight, for the activity log.
let hiddenSince = 0;
if (typeof document !== 'undefined' && isNativeApp()) {
  document.addEventListener('visibilitychange', () => {
    if (!processing && !voice) return;
    if (document.hidden) {
      hiddenSince = Date.now();
      logInfo('app', voice ? 'Appli quittée pendant la lecture à voix haute : la voix continue' : 'Appli quittée pendant une traduction : le travail continue en arrière-plan');
    } else if (hiddenSince) {
      logInfo('app', `Retour dans l’appli après ${Math.round((Date.now() - hiddenSince) / 1000)} s en arrière-plan`);
      hiddenSince = 0;
      void playPageSilence();
    }
  });
}

// iOS only lets a page start a sound from a tap: the element is unlocked by
// the reader's first tap, so it can be started later by the job itself.
if (typeof window !== 'undefined' && isNativeApp()) {
  const unlock = () => {
    const audio = silenceElement();
    // Unlocked muted: a muted element takes no audio from other apps (a
    // video playing in Safari is not interrupted by a tap in WebTrad).
    audio.muted = true;
    void audio
      .play()
      .then(() => {
        audio.pause();
        audio.muted = false;
        void playPageSilence();
      })
      .catch(() => {
        audio.muted = false;
      });
    window.removeEventListener('pointerdown', unlock, true);
  };
  window.addEventListener('pointerdown', unlock, true);
}

let running = false;

/** Starts or stops what keeps the app running, after a change of what needs it. */
function backgroundWork(): void {
  if (!isNativeApp()) return;
  const wanted = awake();
  void nativeKeepAlive(wanted);
  if (wanted) {
    void playPageSilence();
    const why = [...holders].map((h) => (h === 'batch' ? 'téléchargement' : 'traduction'));
    if (!running) logInfo('app', 'Travail en arrière-plan activé (son silencieux)', { pour: (voice ? [...why, 'lecture à voix haute'] : why).join(', ') });
  } else {
    silence?.pause();
    // Back to the usual audio once the work is done (reading aloud is then
    // heard even with the ring switch on silent).
    const session = audioSession();
    try {
      if (session && session.type === 'ambient') session.type = 'auto';
    } catch {
      /* kept as it is */
    }
  }
  running = wanted;
}

let processing = false;
let letSleep: (() => void) | null = null;
let releaseJobLock: (() => void) | null = null;

function holdJobLock(): void {
  if (typeof navigator === 'undefined' || !navigator.locks || releaseJobLock) return;
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  releaseJobLock = release;
  navigator.locks.request(JOB_LOCK, { mode: 'shared' }, () => held).catch(() => undefined);
}

/** Is a chapter being processed right now? */
export function isProcessing(): boolean {
  return processing;
}

/** What needs the app running: the chapters being translated, the download of a series. */
const holders = new Set<string>();

/** Call whenever "is any chapter being processed?" changes. */
export function setProcessing(active: boolean): void {
  keepWorking('job', active);
}

/**
 * `owner` needs the app to keep working (on a locked phone, out of sight),
 * or no longer does. It stops once nothing needs it: a chapter translated
 * while the rest of the series downloads does not end the download's.
 */
export function keepWorking(owner: string, active: boolean): void {
  if (active) holders.add(owner);
  else holders.delete(owner);
  const next = holders.size > 0;
  if (next === processing) return;
  processing = next;
  if (next) {
    letSleep ??= keepScreenOn();
    holdJobLock();
    backgroundWork();
  } else {
    backgroundWork();
    letSleep?.();
    letSleep = null;
    releaseJobLock?.();
    releaseJobLock = null;
  }
}

// --- the voice ---------------------------------------------------------------------

/** Reading aloud, or stopped a moment ago. */
let voice = false;
let readers = 0;
let voiceEnds: ReturnType<typeof setTimeout> | undefined;
/** From one chapter to the next, a reader closes and another opens: the app is not let go in between. */
const BETWEEN_MS = 8_000;
/** Paused from the lock screen or the headphones: their play button is still answered for a while. */
const PAUSED_MS = 5 * 60_000;

/** The voice reads: the app goes on with the phone locked, until the function returned is called. */
export function keepVoice(): () => void {
  readers++;
  clearTimeout(voiceEnds);
  if (!voice) {
    voice = true;
    backgroundWork();
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--readers > 0) return;
    const hidden = typeof document !== 'undefined' && document.hidden;
    voiceEnds = setTimeout(() => {
      voice = false;
      backgroundWork();
    }, hidden ? PAUSED_MS : BETWEEN_MS);
  };
}

/** Is a chapter being read aloud (or was it, a moment ago)? */
export function isReadingAloud(): boolean {
  return voice;
}

/** True when another tab of the app is processing a chapter right now. */
export async function otherTabIsProcessing(): Promise<boolean> {
  try {
    const state = await navigator.locks?.query();
    return Boolean(state?.held?.some((l) => l.name === JOB_LOCK));
  } catch {
    return false;
  }
}
