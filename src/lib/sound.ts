/**
 * The sound of a line as a voice gave it: where the words are in it (each
 * service leaves its own silence before and after), and how loud they are
 * (NVIDIA's narrator and Google's characters are not as loud as each other).
 */

export interface Voiced {
  /** Where the voice starts and ends (samples), a breath left around it. */
  from: number;
  to: number;
  /** How loud the words are (0–1, their pauses left out), 0 for silence. */
  loud: number;
  /** The loudest sample. */
  peak: number;
}

/** Silence kept before the first word and after the last one (seconds): a consonant starts softly, a breath ends. */
const LEAD = 0.05;
const TRAIL = 0.12;

export function voiced(samples: Float32Array, sampleRate: number): Voiced {
  const step = Math.max(1, Math.round(sampleRate / 100));
  const frames = Math.ceil(samples.length / step);
  const energy = new Float32Array(frames);
  let peak = 0;
  let most = 0;
  for (let f = 0; f < frames; f++) {
    const end = Math.min(samples.length, (f + 1) * step);
    let sum = 0;
    for (let i = f * step; i < end; i++) {
      const v = Math.abs(samples[i]);
      if (v > peak) peak = v;
      sum += v * v;
    }
    energy[f] = Math.sqrt(sum / Math.max(1, end - f * step));
    if (energy[f] > most) most = energy[f];
  }
  const whole: Voiced = { from: 0, to: samples.length, loud: 0, peak };
  if (most < 0.002) return whole;
  const floor = Math.max(0.0015, most * 0.02);
  let first = 0;
  while (energy[first] < floor) first++;
  let last = frames - 1;
  while (energy[last] < floor) last--;
  let sum = 0;
  let n = 0;
  for (let f = first; f <= last; f++) {
    if (energy[f] < most * 0.1) continue;
    sum += energy[f] * energy[f];
    n++;
  }
  return {
    from: Math.max(0, first * step - Math.round(LEAD * sampleRate)),
    to: Math.min(samples.length, (last + 1) * step + Math.round(TRAIL * sampleRate)),
    loud: Math.sqrt(sum / Math.max(1, n)),
    peak,
  };
}

/** How loud every voice is brought to. */
const LEVEL = 0.1;

/** What to multiply a line by to hear it `wanted` times as loud as the others, without it ever breaking up. */
export function levelGain({ loud, peak }: Pick<Voiced, 'loud' | 'peak'>, wanted = 1): number {
  if (loud <= 0 || peak <= 0) return wanted;
  const even = Math.min(3, Math.max(0.35, LEVEL / loud));
  return Math.min(even * wanted, 0.97 / peak);
}

/**
 * The echo of a small room, to be mixed faintly with an inner voice: what
 * comes back after a click, softer and duller as it dies away.
 */
export function echo(sampleRate: number, seconds = 0.6): Float32Array {
  const out = new Float32Array(Math.round(sampleRate * seconds));
  const start = Math.round(sampleRate * 0.018);
  let seed = 20_261;
  let dull = 0;
  let sum = 0;
  for (let i = start; i < out.length; i++) {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    const noise = seed / 1_073_741_824 - 1;
    const t = (i - start) / sampleRate;
    dull += (noise - dull) * (0.45 * Math.exp(-t / 0.25) + 0.08);
    out[i] = dull * Math.exp(-t / 0.13);
    sum += out[i] * out[i];
  }
  const k = 1 / Math.sqrt(sum || 1);
  for (let i = start; i < out.length; i++) out[i] *= k;
  return out;
}
