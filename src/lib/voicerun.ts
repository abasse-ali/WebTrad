/**
 * Reading aloud from one chapter to the next, and its sleep timer. Kept apart
 * from the reader: each chapter opens a reader of its own, and the voice goes
 * on from one to the other.
 */
import { useSyncExternalStore } from 'react';

// --- on to the next chapter ------------------------------------------------------

/**
 * Chapters read in a row without a touch before the voice asks: someone asleep
 * would have the phone read (and use up the month's free characters) all night.
 */
export const UNATTENDED_MAX = 12;

let following: string | null = null;
let inRow = 0;

/** The chapter `id` is about to be opened by the voice: it starts reading it by itself. */
export function readOn(id: string): void {
  following = id;
  inRow++;
}

/** Was this chapter opened by the voice (not by the reader)? */
export function openedByVoice(id: string): boolean {
  return following === id;
}

/** The chapter is open: opened again later, it waits for the reader as usual. */
export function arrived(id: string): void {
  if (following === id) following = null;
}

/** The reader touched the screen: they are listening. */
export function noteTouch(): void {
  inRow = 0;
}

/** Too many chapters in a row without a touch. */
export function unattended(): boolean {
  return inRow >= UNATTENDED_MAX;
}

// --- sleep timer --------------------------------------------------------------------

/** When the voice stops by itself: at a time, or at the end of the chapter. */
export type Sleep = { until: number; minutes: number } | 'chapter' | null;

let sleep: Sleep = null;
const listeners = new Set<() => void>();

export function getSleep(): Sleep {
  return sleep;
}

export function setSleep(next: Sleep): void {
  sleep = next;
  listeners.forEach((l) => l());
}

/** Stops in so many minutes from now. */
export function sleepIn(minutes: number, now = Date.now()): void {
  setSleep({ until: now + minutes * 60_000, minutes });
}

export function useSleep(): Sleep {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getSleep,
    getSleep,
  );
}

/** The time set is over. */
export function sleepDue(now = Date.now()): boolean {
  return sleep !== null && sleep !== 'chapter' && now >= sleep.until;
}
