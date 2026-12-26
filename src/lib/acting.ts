/**
 * How a line is acted. The AI says its tone ("[angry] [shouting]") and how
 * strong it is; Google's voices act from the words, and can only be asked
 * for a pace. What else makes a shout a shout and a whisper a whisper,
 * louder or softer, a little higher or lower, is done here on the sound
 * they give: it costs none of the month's free characters.
 */
import type { Bubble } from './types';

export interface Acting {
  /** How fast it is said (asked to the voice itself). */
  pace: number;
  /** How high, against the voice as it is. */
  pitch: number;
  /** How loud, against the other lines. */
  gain: number;
  /** An inner voice, heard with a faint echo as in an anime. */
  inner?: boolean;
}

/** What each tone does to a voice: how fast, how high, how loud. */
const TONES: Record<string, [pace: number, pitch: number, gain: number]> = {
  angry: [1.06, 0.985, 1.28],
  shouting: [1.07, 1.045, 1.5],
  whispers: [0.94, 0.985, 0.55],
  sighs: [0.91, 0.98, 0.82],
  laughs: [1.04, 1.02, 1.06],
  chuckles: [1, 1.01, 0.95],
  crying: [0.9, 1.025, 0.92],
  sad: [0.9, 0.975, 0.82],
  nervous: [1.07, 1.02, 0.95],
  scared: [1.1, 1.04, 1],
  excited: [1.1, 1.035, 1.2],
  happy: [1.04, 1.02, 1.06],
  sarcastic: [0.96, 0.99, 1],
  cold: [0.93, 0.965, 0.95],
  surprised: [1.06, 1.045, 1.14],
  panting: [1.04, 1.01, 0.95],
  softly: [0.94, 0.99, 0.74],
  hesitant: [0.91, 1, 0.88],
  serious: [0.96, 0.98, 1],
  confident: [1, 0.985, 1.1],
  teasing: [1, 1.015, 1],
  embarrassed: [0.97, 1.02, 0.84],
  pained: [0.9, 0.98, 0.95],
  desperate: [1.06, 1.035, 1.24],
  gasps: [1.04, 1.03, 1.02],
  determined: [1.02, 0.985, 1.16],
  curious: [1.02, 1.015, 1],
  mischievously: [1, 1.01, 0.95],
  tired: [0.88, 0.97, 0.8],
  frustrated: [1.05, 0.99, 1.16],
};

/** The first tone counts whole, the next ones less: together they are not twice as strong. */
const SHARES = [1, 0.5, 0.35];
/** How strong it is, as the AI says it: 1 a touch, 2 clearly, 3 as much as one can. */
const FORCES: Record<number, number> = { 1: 0.55, 2: 1, 3: 1.4 };

const within = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const hundredths = (v: number) => Math.round(v * 100) / 100;

/** The tones of a line ("[angry] [shouting]"), as words. */
export function tonesOf(tags: string | undefined): string[] {
  return [...(tags ?? '').matchAll(/\[([a-z ]+)\]/g)].map((m) => m[1].trim()).filter((t) => t in TONES);
}

/** How strong the tone is, from an answer of the AI ("3", 2.0); undefined when it says nothing. */
export function forceOf(raw: unknown): number | undefined {
  const n = Math.round(Number(raw));
  return n >= 1 && n <= 3 ? n : undefined;
}

export interface Line {
  tags?: string;
  force?: number;
  kind?: Bubble['kind'];
  /** The line as it is lettered: its marks say how it is shouted. */
  text?: string;
}

/** What makes the voice of a character theirs (tone.ts). */
export interface Tone {
  pitch: number;
  pace: number;
}

export function actingOf(line: Line, own: Tone = { pitch: 1, pace: 1 }): Acting {
  const tones = tonesOf(line.tags);
  const text = (line.text ?? '').trim();
  // The narrator tells the story: moved by it, never carried away.
  const heart = line.kind === 'narration' || line.kind === 'sign' ? 0.35 : 1;
  const force = (FORCES[line.force ?? 2] ?? 1) * heart;
  let [pace, pitch, gain] = [0, 0, 0];
  tones.slice(0, SHARES.length).forEach((tone, i) => {
    const [a, b, c] = TONES[tone];
    pace += Math.log(a) * SHARES[i] * force;
    pitch += Math.log(b) * SHARES[i] * force;
    gain += Math.log(c) * SHARES[i] * force;
  });
  // No tone given, but an exclamation mark: a little livelier.
  if (tones.length === 0 && /!\s*[?!]*$/.test(text)) {
    pace += 0.02 * heart;
    pitch += 0.01 * heart;
    gain += 0.1 * heart;
  }
  if (/!{2,}\s*$/.test(text)) gain += 0.08 * heart;
  const inner = line.kind === 'thought';
  if (inner) {
    pace -= 0.03;
    gain -= 0.16;
  }
  return {
    pace: hundredths(within(Math.exp(pace) * own.pace, 0.82, 1.2)),
    pitch: Math.round(within(Math.exp(pitch) * own.pitch, 0.88, 1.14) * 1000) / 1000,
    gain: hundredths(within(Math.exp(gain), 0.45, 1.75)),
    ...(inner ? { inner } : {}),
  };
}

const LOUD = /\[(?:shouting|angry|desperate|excited|frustrated)\]/;
const LOW = /\[(?:sad|tired|crying|hesitant|whispers|sighs|softly|embarrassed)\]/;

/**
 * A line as Google's voices act it best: they follow its punctuation. A
 * shout ends with "!", a weary or hesitant line trails off. What it says
 * does not change.
 */
export function actedText(text: string, tags?: string): string {
  const t = text.trim();
  if (!tags || !/[\p{L}\p{N}]\.?$/u.test(t)) return t;
  if (LOUD.test(tags)) return `${t.replace(/\.$/, '')} !`;
  if (LOW.test(tags)) return `${t.replace(/\.$/, '')}…`;
  return t;
}

/** A line and the one after it, for the silence between them. */
export interface Turn {
  text: string;
  /** Who says it. */
  key: string;
  /** Told by the narrator. */
  told: boolean;
}

/** Does this line go on in the next one ("Je pensais…" / "…que tu viendrais.")? */
export function goesOn(text: string, next: string): boolean {
  const a = text.trim();
  const b = next.trim();
  const starts = /^(?:…|\.{2,}|[«“"(\s])*\p{Ll}/u.test(b) || /^(?:…|\.{2,})/.test(b);
  if (/[,;:]$/.test(a)) return true;
  if (/(?:…|\.{2,})$/.test(a)) return starts;
  return /[\p{L}\p{N}]$/u.test(a) && starts;
}

/**
 * The silence between two lines (ms): hardly any inside a sentence, a short
 * one before an answer, a longer one when the story goes on elsewhere
 * (`apart`: how far below the next one is, in widths of the page). Always the
 * same, it had a conversation sound like a list.
 */
export function pauseAfter(line: Turn, next?: Turn & { apart?: number }): number {
  if (!next) return 300;
  const far = next.apart ?? 0;
  const moved = far > 2.4 ? 450 : far > 1.2 ? 220 : 0;
  // Cut short by the other one.
  if (/[-–—]$/.test(line.text.trim()) && next.key !== line.key) return 40;
  if (goesOn(line.text, next.text)) return line.key === next.key ? 70 : 140;
  if (line.told !== next.told) return 430 + moved;
  return (line.key === next.key ? 250 : 310) + moved;
}
