/**
 * The faces the translations are lettered in (made by tools/faces): loaded
 * when a text needs one, and set as tall, as wide and as heavy as the original
 * lettering was measured on the page (style.ts).
 */
import { useSyncExternalStore } from 'react';
import { SIZES, type FaceSize } from './facesizes';
import type { Bubble, FaceId, FontId, Lettering } from './types';

const FILES = import.meta.glob<string>('../assets/faces/*.woff2', { eager: true, query: '?url', import: 'default' });
/** What draws the letters a face does not have. */
const COMIC = '"Comic Neue", "Comic Sans MS", "Chalkboard SE", "Noto Sans", sans-serif';

/** The faces of the settings, for those who want one and the same everywhere. */
const CHOSEN: Record<Exclude<FontId, 'auto' | 'comic'>, { family: string; weight: number; cap: number }> = {
  sans: { family: 'system-ui, "Segoe UI", Roboto, "Noto Sans", Arial, sans-serif', weight: 600, cap: 0.705 },
  serif: { family: 'Georgia, "Times New Roman", "Noto Serif", serif', weight: 600, cap: 0.692 },
};

/** Those there; the others are asked for, or could not be had. */
const there = new Set<FaceId>();
const asked = new Map<FaceId, Promise<void>>();
const lost = new Set<FaceId>();
let version = 0;
const listeners = new Set<() => void>();

async function load(id: FaceId): Promise<void> {
  try {
    const light = id === 'comic';
    const [first, last = first] = SIZES[id] as readonly FaceSize[];
    // (The heavy letters of Comic Neue are the app's own: fonts.ts.)
    const face = new FontFace(light ? 'Comic Neue' : `Lettered ${id}`, `url("${FILES[`../assets/faces/${light ? 'comic-400' : id}.woff2`]}")`, {
      weight: light ? '400' : first === last ? 'normal' : `${first.weight} ${last.weight}`,
    });
    await face.load();
    document.fonts.add(face);
    there.add(id);
  } catch {
    // Written in Comic Neue then.
    lost.add(id);
  }
  version++;
  listeners.forEach((l) => l());
}

/** Loads these faces; done once they are there. */
export async function loadFaces(ids: Iterable<FaceId>): Promise<void> {
  if (typeof FontFace === 'undefined' || typeof document === 'undefined') return;
  await Promise.all(
    [...new Set(ids)].map((id) => {
      let one = asked.get(id);
      if (!one) asked.set(id, (one = load(id)));
      return one;
    }),
  );
}

/** A number that changes when a face comes: the texts waiting for it can be laid out. */
export const facesVersion = (): number => version;
export function useFaces(): number {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    facesVersion,
    facesVersion,
  );
}

/** Whether the faces have all the letters of a text (they are cut down to the Latin ones). */
const covers = (text: string): boolean => !/[^\P{L}\u0000-\u017f\u0192\u0218-\u021b\u1e9e]/u.test(text);

const LIGHT = 0.82;

/** The face of a text: that of its original, when it is there in its letters. */
export function faceOf(b: Bubble, font: FontId): FaceId {
  if (font !== 'auto' || !b.lettering?.face || !covers(b.translation)) return 'comic';
  return b.lettering.face;
}

/** The faces that have to be there before these texts are laid out. */
export function facesNeeded(bubbles: readonly Bubble[], font: FontId): Set<FaceId> {
  const out = new Set<FaceId>();
  if (font === 'sans' || font === 'serif') return out;
  for (const b of bubbles) {
    if (!b.translation || b.hidden || b.asDrawn) continue;
    const id = faceOf(b, font);
    if (id !== 'comic' || (b.lettering?.ink ?? 1) < LIGHT) out.add(id);
  }
  return out;
}

/** Whether a text can be laid out now; if not, its face is on its way. */
export function faceReady(b: Bubble, font: FontId): boolean {
  for (const id of facesNeeded([b], font))
    if (!there.has(id) && !lost.has(id) && typeof FontFace !== 'undefined' && typeof document !== 'undefined') {
      void loadFaces([id]);
      return false;
    }
  return true;
}

/** The letters of a text, as a canvas and a drawing take them. */
export interface Lettered {
  family: string;
  weight: number;
  /** How much wider than drawn they are set. */
  stretch: number;
  /** A line of their own colour around them, which makes them heavier (share of the size of the font). */
  bold: number;
  /** Added between two words, before they are set wider (a share of the size). */
  apart: number;
  /** How far right they lean already, for one of height. */
  lean: number;
  /** Height of the capitals, as a share of the size of the font. */
  cap: number;
}

const between = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** A face made as wide and as heavy as the original letters. */
function dress(id: FaceId, { wide, ink, space }: Pick<Lettering, 'wide' | 'ink' | 'space'>): Lettered {
  const [light, heavy = light] = SIZES[id] as readonly FaceSize[];
  const at = (t: number, key: keyof FaceSize) => light[key] + (heavy[key] - light[key]) * t;
  const stretch = (t: number) => (wide === undefined ? 1 : between(wide / at(t, 'wide'), 0.66, 1.4));
  // Letters set wider have more ink for the same strokes.
  const inked = (t: number) => at(t, 'ink') * stretch(t);
  const want = ink ?? 1;
  let t = 1;
  if (id === 'comic') t = want < LIGHT ? 0 : 1;
  else if (heavy !== light) {
    let [lo, hi] = [0, 1];
    for (let i = 0; i < 12; i++) {
      t = (lo + hi) / 2;
      if (inked(t) < want) lo = t;
      else hi = t;
    }
  }
  const missing = want / inked(t) - 1;
  const cap = at(t, 'cap');
  return {
    family: id === 'comic' ? COMIC : `"Lettered ${id}", ${COMIC}`,
    weight: Math.round(at(t, 'weight') / 10) * 10,
    stretch: Math.round(stretch(t) * 100) / 100,
    bold: missing > 0.08 ? Math.min(0.1, at(t, 'thick') * missing) * cap : 0,
    // As far from each other as on the page, about.
    apart: space === undefined ? 0 : between(space / stretch(t) - at(t, 'gap'), -0.12, 0.3) * cap,
    lean: at(t, 'lean'),
    cap,
  };
}

/** How the letters of a text are set, in the face chosen in the settings or that of the original. */
export function setLetters(b: Bubble, font: FontId): Lettered {
  if (font === 'sans' || font === 'serif') return { ...CHOSEN[font], stretch: 1, bold: 0, apart: 0, lean: 0 };
  const id = faceOf(b, font);
  // (A face that could not be had: Comic Neue, as wide and as heavy.)
  return dress(lost.has(id) ? 'comic' : id, b.lettering ?? {});
}
