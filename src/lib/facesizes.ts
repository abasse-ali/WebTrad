/** How big the letters of each face are (made by tools/faces/build.py, not by hand). */
export interface FaceSize {
  weight: number;
  /** Height of its capitals, as a share of the size of the font. */
  cap: number;
  /** Width and ink of its words against those of Comic Neue in bold, with capitals of the same height. */
  wide: number;
  ink: number;
  /** Thickness of its strokes, how far they lean right, what is left between two words, how high "É" goes and how low "Ç" goes: in heights of its capitals. */
  thick: number;
  lean: number;
  gap: number;
  top: number;
  foot: number;
}
/** The lightest letters of each face, and the heaviest when it has several weights. */
export const SIZES = {
  comic: [
    { weight: 400, cap: 0.675, wide: 1.009, ink: 0.681, thick: 0.09, lean: 0, gap: 0.59, top: 1.34, foot: 0.32 },
    { weight: 700, cap: 0.675, wide: 1.000, ink: 1.000, thick: 0.139, lean: 0, gap: 0.6, top: 1.34, foot: 0.31 },
  ],
  marker: [
    { weight: 300, cap: 0.709, wide: 1.046, ink: 0.691, thick: 0.089, lean: 0, gap: 0.6, top: 1.4, foot: 0.3 },
    { weight: 800, cap: 0.709, wide: 1.118, ink: 1.616, thick: 0.227, lean: 0, gap: 0.55, top: 1.45, foot: 0.34 },
  ],
  chunky: [
    { weight: 400, cap: 0.653, wide: 0.936, ink: 0.964, thick: 0.137, lean: 0, gap: 0.61, top: 1.3, foot: 0.37 },
    { weight: 800, cap: 0.654, wide: 0.964, ink: 1.573, thick: 0.234, lean: 0, gap: 0.55, top: 1.33, foot: 0.4 },
  ],
  round: [
    { weight: 400, cap: 0.613, wide: 1.060, ink: 0.855, thick: 0.116, lean: 0, gap: 0.49, top: 1.34, foot: 0.31 },
    { weight: 800, cap: 0.617, wide: 1.103, ink: 1.622, thick: 0.235, lean: 0, gap: 0.43, top: 1.38, foot: 0.33 },
  ],
  sans: [
    { weight: 400, cap: 0.711, wide: 0.993, ink: 0.852, thick: 0.115, lean: 0, gap: 0.48, top: 1.28, foot: 0.3 },
    { weight: 900, cap: 0.711, wide: 1.021, ink: 1.430, thick: 0.2, lean: 0, gap: 0.44, top: 1.3, foot: 0.34 },
  ],
  serif: [
    { weight: 400, cap: 0.7, wide: 1.086, ink: 0.782, thick: 0.088, lean: 0, gap: 0.46, top: 1.34, foot: 0.38 },
    { weight: 700, cap: 0.7, wide: 1.119, ink: 1.252, thick: 0.146, lean: 0, gap: 0.46, top: 1.36, foot: 0.4 },
  ],
  roman: [
    { weight: 500, cap: 0.7, wide: 1.155, ink: 0.734, thick: 0.086, lean: 0, gap: 0.42, top: 1.3, foot: 0.29 },
    { weight: 800, cap: 0.7, wide: 1.225, ink: 1.237, thick: 0.143, lean: 0, gap: 0.38, top: 1.35, foot: 0.31 },
  ],
  typed: [
    { weight: 700, cap: 0.58, wide: 1.163, ink: 1.569, thick: 0.185, lean: 0, gap: 1.14, top: 1.45, foot: 0.4 },
  ],
  neat: [
    { weight: 400, cap: 0.662, wide: 0.819, ink: 0.731, thick: 0.113, lean: 0, gap: 0.41, top: 1.32, foot: 0.27 },
  ],
  pen: [
    { weight: 400, cap: 0.7, wide: 0.857, ink: 0.599, thick: 0.083, lean: 0.36, gap: 0.28, top: 1.23, foot: 0.37 },
    { weight: 700, cap: 0.723, wide: 0.851, ink: 0.804, thick: 0.114, lean: 0.36, gap: 0.23, top: 1.22, foot: 0.38 },
  ],
  leaning: [
    { weight: 700, cap: 0.745, wide: 0.903, ink: 1.023, thick: 0.163, lean: 0.23, gap: 0.55, top: 1.37, foot: 0.28 },
  ],
  felt: [
    { weight: 400, cap: 0.741, wide: 1.055, ink: 1.387, thick: 0.207, lean: 0.33, gap: 0.45, top: 1.45, foot: 0.43 },
  ],
  brush: [
    { weight: 400, cap: 0.786, wide: 0.858, ink: 1.425, thick: 0.241, lean: 0.33, gap: 0.3, top: 1.35, foot: 0.47 },
  ],
  shout: [
    { weight: 400, cap: 0.74, wide: 0.668, ink: 1.085, thick: 0.179, lean: 0.18, gap: 0.16, top: 1.52, foot: 0.23 },
  ],
  solid: [
    { weight: 900, cap: 0.712, wide: 0.754, ink: 1.320, thick: 0.221, lean: 0, gap: 0.29, top: 1.3, foot: 0.19 },
  ],
  heavy: [
    { weight: 700, cap: 0.621, wide: 0.990, ink: 1.826, thick: 0.277, lean: 0, gap: 0.35, top: 1.25, foot: 0.27 },
  ],
  poster: [
    { weight: 400, cap: 0.86, wide: 0.603, ink: 1.093, thick: 0.18, lean: 0, gap: 0.32, top: 1.29, foot: 0.36 },
  ],
} satisfies Record<string, FaceSize[]>;
