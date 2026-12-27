/**
 * The palettes a series may be coloured with: what may have any colour — a
 * jacket, hair, a wall — takes one of theirs; a face, a sky, a tree keep their own.
 */
import { apart, HUES, lean, toLab, type Hues } from './tinthues';

export interface Palette {
  name: 'natural' | 'vivid' | 'pastel' | 'warm' | 'cool' | 'autumn' | 'sakura' | 'ocean' | 'forest' | 'dusk' | 'neon' | 'retro' | 'royal' | 'sepia';
  /** Its colours, as they are on white paper; none: those the network finds likely. */
  colours: string[];
  /** How bright colours are, beside what is likely. */
  vivid: number;
  /** How much of a page may be left white: less and less of what is drawn in light greys is, under 0.7. */
  blank: number;
  /** What the greys of the drawing lean to (a, b in OKLab, for black). */
  shade: [number, number];
}

export const PALETTES: Palette[] = [
  { name: 'natural', colours: [], vivid: 1.25, blank: 0.6, shade: [0.004, -0.02] },
  { name: 'vivid', colours: ['#e8433a', '#ff9a2e', '#ffd43b', '#4cb944', '#1fb5a8', '#3b8eea', '#5a55d6', '#b04fd0', '#f2689a', '#f4e9d4', '#9fd4f5'], vivid: 1.7, blank: 0.5, shade: [0.012, -0.045] },
  { name: 'pastel', colours: ['#f9b8c4', '#fbd0a8', '#fdeeb0', '#c3e6b4', '#a9e0d6', '#b3d4f5', '#c9c0f2', '#ecc0e6', '#f7ddd0', '#d8ecf2'], vivid: 1, blank: 0.45, shade: [0.02, -0.03] },
  { name: 'warm', colours: ['#c8402f', '#e8743b', '#f2a541', '#f6cf73', '#a8623a', '#8c3b3b', '#e39a8b', '#f3dfbd', '#7d6b4f', '#d9b48a'], vivid: 1.3, blank: 0.5, shade: [0.03, 0.02] },
  { name: 'cool', colours: ['#2f6fb5', '#5aa9e0', '#8fd0e8', '#2f9e9a', '#7fcfb8', '#5b5fc0', '#9a8fd8', '#c5d8ea', '#3f7f9a', '#b8c0dc'], vivid: 1.3, blank: 0.5, shade: [-0.012, -0.05] },
  { name: 'autumn', colours: ['#a63d2f', '#c9662c', '#dd9a35', '#8a7a34', '#6b7d45', '#7a4a34', '#b98a5a', '#ead8b4', '#5f6f72', '#8f4f56'], vivid: 1.2, blank: 0.5, shade: [0.018, 0.012] },
  { name: 'sakura', colours: ['#f08fa8', '#f8c0cc', '#d94f70', '#fbe3dc', '#a9cf9a', '#e8a0c8', '#b7a3e0', '#f6d6a0', '#8fb8d8', '#c06a80'], vivid: 1.2, blank: 0.5, shade: [0.03, -0.02] },
  { name: 'ocean', colours: ['#1f6fa8', '#3fa7c9', '#7fd3d1', '#bfe8e4', '#f1dfb6', '#f08a6a', '#2d8f86', '#5b78c0', '#e9c37c', '#9cc3e6'], vivid: 1.35, blank: 0.45, shade: [-0.02, -0.04] },
  { name: 'forest', colours: ['#4f8a4a', '#8bb45c', '#2f6f5c', '#c9b45a', '#8a6238', '#b5533c', '#e3d6a8', '#6f9a86', '#a8773f', '#d7dfb8'], vivid: 1.2, blank: 0.5, shade: [-0.012, 0.004] },
  { name: 'dusk', colours: ['#6a4fb0', '#a45cc0', '#e0608f', '#f28a5a', '#f8b96a', '#3f4fa0', '#c99ae0', '#f2a7a0', '#5c7fd0', '#fbd9b0'], vivid: 1.4, blank: 0.4, shade: [0.035, -0.06] },
  { name: 'neon', colours: ['#ff2e88', '#22d3ee', '#a855f7', '#39e67a', '#ffe600', '#3b6bff', '#ff7a1a', '#f0abfc', '#67e8f9', '#7c3aed'], vivid: 2, blank: 0.4, shade: [0.03, -0.09] },
  { name: 'retro', colours: ['#c4553b', '#e0a03c', '#e9d8a6', '#4f8f86', '#7fae9a', '#355f78', '#b8763e', '#d98a6a', '#8c8a4a', '#a8b8a8'], vivid: 1.1, blank: 0.4, shade: [0.012, 0.03] },
  { name: 'royal', colours: ['#a3222f', '#d9a72e', '#24468c', '#1f7a5c', '#6a2f7a', '#f0e0b8', '#8c4a2a', '#4f86c0', '#c96a7a', '#b8c4d0'], vivid: 1.4, blank: 0.5, shade: [0.012, -0.035] },
  { name: 'sepia', colours: ['#b98a56', '#d9b88a', '#8f6238', '#ecdcc0', '#a67c52', '#c8a274'], vivid: 1, blank: 0.4, shade: [0.02, 0.045] },
];

/** The palette of this name; the first one when it has none, or one there is no more. */
export const paletteOf = (name: string | undefined): Palette => PALETTES.find((p) => p.name === name) ?? PALETTES[0];

/** A palette as the painter looks at it. */
export interface Swatches {
  count: number;
  /** L, a, b of each. */
  lab: Float32Array;
  /** Where each stands among the hues. */
  at: [number, number, number][];
  /** For each, how near each hue of the network is to it (`HUES`). */
  near: Float32Array;
}

/** How near a hue is to a colour for one to speak for the other. */
const NEAR = 0.07;

export function swatchesOf({ colours }: Palette, { count, at }: Hues): Swatches {
  const lab = new Float32Array(colours.length * 3);
  colours.forEach((c, j) => toLab(...([1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255) as [number, number, number]), lab, j * 3));
  const stands = colours.map((_, j) => lean(lab, j));
  const near = new Float32Array(colours.length * HUES);
  stands.forEach((s, j) => {
    for (let f = 0; f < count; f++) near[j * HUES + f] = Math.exp(-((apart(at[f], s) / NEAR) ** 2) / 2);
  });
  return { count: colours.length, lab, at: stands, near };
}
