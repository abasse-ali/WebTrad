/**
 * The chapters being worked on, noted: if the app is closed meanwhile, their
 * pages alone are looked at when it opens again. Every page of the library
 * was read at each start, images included, while the first screen was drawn.
 */
const KEY = 'webtrad.jobs';

/** Those noted; null when nothing ever was: a version that did not note them was there. */
export function underWay(): string[] | null {
  try {
    const raw = localStorage.getItem(KEY);
    const list: unknown = raw === null ? null : JSON.parse(raw);
    return Array.isArray(list) ? list.filter((id) => typeof id === 'string') : null;
  } catch {
    return null;
  }
}

/** Notes that chapters are being worked on, or no longer are. */
export function noteUnderWay(ids: string[], on: boolean): void {
  try {
    const others = (underWay() ?? []).filter((id) => !ids.includes(id));
    localStorage.setItem(KEY, JSON.stringify(on ? [...others, ...ids] : others));
  } catch {
    /* no storage: the chapter keeps its "Resume" button */
  }
}
