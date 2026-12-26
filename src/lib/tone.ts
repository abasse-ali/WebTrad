/**
 * What tells apart the characters who share a voice (all the men have one,
 * all the women another): each is a little higher or lower, by their age and
 * how they sound, so that two men talking are heard as two men. Found once
 * for a character, then kept for the series. The narrator, the hero and
 * those given a voice of their own by the reader speak as they are.
 */
import type { Tone } from './acting';
import { castOf, heroKey, roleOf, updateMember, type CastMember, type Said } from './cast';
import { getSettings } from './settings';

const PLAIN: Tone = { pitch: 1, pace: 1 };

/** How high and how fast one speaks at each age, against the young adults the voices are. */
const AGES: [age: RegExp, pitch: number, pace: number][] = [
  [/^(?:child|kid|baby|enfant)/i, 1.1, 1.02],
  [/^(?:teen|ado)/i, 1.04, 1.01],
  [/^(?:old|elder|senior|vieu|vieille|âgé)/i, 0.95, 0.95],
  [/^(?:adult|middle)/i, 0.985, 1],
];

const LOW = /\b(?:deep|low|booming|gravelly|gruff|rough|husky|hoarse|bass|heavy|monster|monstrous|giant|demon(?:ic)?|beast)\b/i;
const HIGH = /\b(?:high|high-pitched|squeaky|bright|cheerful|lively|childish|cute|shrill|light)\b/i;

/** A little higher or lower, tried in this order, until no other character of the voice sounds the same. */
const STEPS = [0, 0.03, -0.03, 0.055, -0.055, 0.015, -0.015, 0.042, -0.042];
/** Two voices closer than this are heard as one. */
const APART = 0.014;

/** The pitch of a character: from their age and voice, and unlike those of the others. */
export function freshPitch(member: Pick<CastMember, 'age' | 'voiceDesc'>, taken: number[]): number {
  const age = AGES.find(([re]) => re.test(member.age ?? ''))?.[1] ?? 1;
  const desc = member.voiceDesc ?? '';
  const base = age * (LOW.test(desc) ? 0.975 : HIGH.test(desc) ? 1.015 : 1);
  const step = STEPS.find((d) => taken.every((t) => Math.abs(t - base - d) >= APART)) ?? STEPS[taken.length % STEPS.length];
  return Math.round((base + step) * 1000) / 1000;
}

/** How the voice of a line's speaker is, against the voice they share. */
export function toneOf(title: string, b: Said): Tone {
  if (getSettings().voiceTones === false) return PLAIN;
  const role = roleOf(title, b);
  if (role.narrator || role.unknown || role.key === heroKey(title)) return PLAIN;
  const cast = castOf(title);
  const member = cast.find((m) => m.key === role.key);
  if (!member || member.picked) return PLAIN;
  let pitch = member.tone;
  if (pitch === undefined) {
    const same = cast.filter((m) => m.key !== role.key && m.tone !== undefined && m.gender === member.gender);
    pitch = freshPitch(member, same.slice(0, STEPS.length - 1).map((m) => m.tone!));
    updateMember(title, role.key, { tone: pitch }, role.label);
  }
  return { pitch, pace: AGES.find(([re]) => re.test(member.age ?? ''))?.[2] ?? 1 };
}
