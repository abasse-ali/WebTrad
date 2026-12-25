/**
 * What is being read aloud, told to the system: the lock screen, the
 * headphones and the car show the chapter, and their buttons pause it or go
 * to the next line. Best effort: a browser without it reads the same.
 */

export interface PlayingButtons {
  play: () => void;
  pause: () => void;
  next: () => void;
  previous: () => void;
  /** The progress bar moved to so many seconds. */
  seek: (seconds: number) => void;
}

function session(): MediaSession | undefined {
  return typeof navigator !== 'undefined' && 'mediaSession' in navigator ? navigator.mediaSession : undefined;
}

/** Shows the chapter and listens to the system's buttons, until the function returned is called. */
export function showPlaying(what: { title: string; series: string; cover?: string }, buttons: PlayingButtons): () => void {
  const ms = session();
  if (!ms) return () => undefined;
  const on = (action: MediaSessionAction, run: (() => void) | null) => {
    try {
      ms.setActionHandler(action, run);
    } catch {
      /* a button this browser does not have */
    }
  };
  try {
    ms.metadata = new MediaMetadata({ title: what.title, artist: what.series, album: 'WebTrad', artwork: what.cover ? [{ src: what.cover }] : [] });
  } catch {
    /* shown without its artwork, or not at all */
  }
  on('play', buttons.play);
  on('pause', buttons.pause);
  on('nexttrack', buttons.next);
  on('previoustrack', buttons.previous);
  try {
    ms.setActionHandler('seekto', (e) => e.seekTime !== undefined && buttons.seek(e.seekTime));
  } catch {
    /* no progress bar to move in this browser */
  }
  return () => {
    for (const action of ['play', 'pause', 'nexttrack', 'previoustrack', 'seekto'] as const) on(action, null);
    try {
      ms.setPositionState?.();
      ms.metadata = null;
      ms.playbackState = 'none';
    } catch {
      /* nothing was shown */
    }
  };
}

/** About how long a text takes to say at the usual speed, with the silence after it (seconds). */
export function sayingTime(text: string): number {
  return 0.7 + text.length / 15;
}

/** How far the reading is, for the progress bar of the lock screen (seconds, estimated). */
export function playingAt(position: number, duration: number, rate: number): void {
  const ms = session();
  if (!(duration > 0)) return;
  try {
    ms?.setPositionState?.({ duration, position: Math.min(Math.max(0, position), duration), playbackRate: rate > 0 ? rate : 1 });
  } catch {
    /* no progress bar in this browser */
  }
}

export function playingState(playing: boolean): void {
  const ms = session();
  if (ms) ms.playbackState = playing ? 'playing' : 'paused';
}
