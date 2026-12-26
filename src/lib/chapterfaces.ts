/** What the lettering of a chapter has in common, from one page to the next (light: the app needs it, not only the pages' thread). */
import type { Bubble, FaceId, Lettering } from './types';

/** Faces a whole conversation reads well in; the others are for a cry, a title. */
export const TALK: ReadonlySet<FaceId> = new Set(['comic', 'marker', 'chunky', 'round', 'sans', 'serif', 'typed', 'neat', 'leaning']);

/** The faces the texts of a chapter were given so far, by how many letters. */
export type FacesSoFar = Partial<Record<FaceId, number>>;

/** Whether a colour (`#rrggbb`) is a light one. */
const isLight = (hex?: string): boolean => {
  const v = parseInt((hex ?? '').slice(1), 16);
  return ((v >> 16) & 255) * 299 + ((v >> 8) & 255) * 587 + (v & 255) * 114 > 140_000;
};

/** Those the conversation of these texts was given. */
export function facesOf(texts: readonly Bubble[]): FacesSoFar {
  const inside = texts.filter((b) => b.area || b.shape);
  // (White letters on black are a narrator's, a monster's: not those of the conversation.)
  const dark = inside.filter((b) => !isLight(b.color));
  const out: FacesSoFar = {};
  for (const { lettering, original } of dark.length > 0 ? dark : inside.length > 0 ? inside : texts) {
    if (!lettering?.face || !lettering.cap || !TALK.has(lettering.face)) continue;
    out[lettering.face] = (out[lettering.face] ?? 0) + original.replace(/[^\p{L}\p{N}]/gu, '').length;
  }
  return out;
}

/** How the conversation of a page is lettered, for a text of it that was not measured. */
export function usualLettering(texts: readonly Bubble[]): Lettering | undefined {
  const [face] = Object.entries(facesOf(texts)).sort((a, b) => b[1] - a[1])[0] ?? [];
  if (!face) return undefined;
  const own = texts.flatMap((b) => (b.lettering?.face === face && b.lettering.cap ? [b.lettering] : []));
  const usual = (key: 'cap' | 'wide' | 'ink' | 'space' | 'lead'): number | undefined => {
    const each = own.flatMap((l) => (l[key] === undefined ? [] : [l[key]]));
    return each.length > 0 ? [...each].sort((a, b) => a - b)[each.length >> 1] : undefined;
  };
  return { face: face as FaceId, cap: usual('cap'), wide: usual('wide'), ink: usual('ink'), space: usual('space'), lead: usual('lead') };
}
