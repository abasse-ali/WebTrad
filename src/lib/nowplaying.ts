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
  return () => {
    for (const action of ['play', 'pause', 'nexttrack', 'previoustrack'] as const) on(action, null);
    try {
      ms.metadata = null;
      ms.playbackState = 'none';
    } catch {
      /* nothing was shown */
    }
  };
}

export function playingState(playing: boolean): void {
  const ms = session();
  if (ms) ms.playbackState = playing ? 'playing' : 'paused';
}
