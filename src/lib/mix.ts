/**
 * "The three" (voice engine "mix"): every character gets a natural voice of
 * their own, from three sources. ElevenLabs for the main characters while
 * there are credits; NVIDIA's voices born in the language (the others speak
 * it with an accent: "Aria" reads French like an American); then the voices
 * of the device in the language, the premium and enhanced ones first. The
 * narrator has NVIDIA's native voice (Pascal in French), theirs alone.
 *
 * When every natural voice is taken, the least used one is shared (a voice
 * of the device a little higher or lower); NVIDIA's voices with an accent
 * only when nothing else speaks the language. A character keeps the source
 * they were given (another voice is another character to the ear); when it
 * cannot speak for now (credits spent), they borrow one for the session.
 *
 * With Google's voices (a key), four voices: the narrator's (as above), the
 * hero's, one for every woman and one for every man (google.ts), save the
 * characters the reader gave a voice of their own. Pascal is the narrator's
 * alone: the reader wanted him for no character. While he cannot speak, the
 * narrator borrows one of Google's calm voices rather than the device's.
 */
import { NARRATOR, castOf, heroKey, isNarrator, roleOf, updateMember, type CastMember, type Role } from './cast';
import { narratorVoice, roleVoice, type VoiceRole } from './google';
import { SPEAKER_GENDER, magpieLocale } from './magpie';
import { seriesOf } from './series';
import type { Bubble } from './types';
import { freePitch, type Pick as VoicePick, type VoiceInfo } from './voices';

export type Provider = 'eleven' | 'magpie' | 'device' | 'google';

/** NVIDIA's voices never given to a character. */
const NARRATOR_ONLY = new Set(['Pascal']);

/** NVIDIA Magpie's speakers born in each language (docs.nvidia.com, Magpie TTS Multilingual). */
export const NATIVE: Record<string, string[]> = {
  'fr-FR': ['Pascal', 'Louise'],
  'es-US': ['Diego', 'Isabela'],
  'en-US': ['Aria', 'Jason', 'Leo', 'Mia', 'Ray', 'Sofia'],
};

/** Speakers preferred for the narration, calm first. */
const NARRATOR_SPEAKERS = ['Pascal', 'Louise', 'Aria'];

/** How many characters count as "main" (said by ElevenLabs while there are credits). */
const MAIN_CHARACTERS = 4;

/** NVIDIA's speakers born in a language. */
export function nativeSpeakers(lang: string): string[] {
  const locale = magpieLocale(lang);
  return locale ? (NATIVE[locale] ?? []) : [];
}

/** What can speak now. */
export interface Sources {
  /** ElevenLabs (a key, credits left). */
  eleven: boolean;
  /** NVIDIA's voices (a key, a language they speak). */
  magpie: boolean;
  /** Google's voices (a key): the hero's, the women's, the men's. */
  google?: boolean;
  lang: string;
  /** The device's voices of the language (voicesFor). */
  device: VoiceInfo[];
}

/** Apple's old synthetic voices (Eloquence): robotic, never given in this mode. */
const ROBOTIC = /eloquence|\b(eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)\b/i;

/** The person a device voice is ("Thomas (Enhanced)" and "Thomas" are one). */
function personOf(v: VoiceInfo): string {
  return v.voice.name.replace(/\s*\(.*$/, '').trim().toLowerCase();
}

/** The device's natural voices: not the robotic ones, each person once (their best quality), best first. */
export function naturalVoices(voices: VoiceInfo[]): VoiceInfo[] {
  const out: VoiceInfo[] = [];
  for (const v of [...voices].sort((a, b) => b.quality - a.quality)) {
    if (ROBOTIC.test(`${v.voice.name} ${v.voice.voiceURI}`)) continue;
    if (!out.some((o) => personOf(o) === personOf(v))) out.push(v);
  }
  return out;
}

/** The voice of one speaker: its source, and the voice in it when the source has several. */
export interface Choice {
  via: Provider;
  /** NVIDIA's speaker. */
  speaker?: string;
  /** The device voice's name, and its pitch when it is shared; Google's voice ("Fenrir"). */
  voice?: string;
  pitch?: number;
}

/** Choices of this session, per series and speaker: borrowed ones, and those of speakers the AI could not tell. */
const session = new Map<string, Choice>();

function sessionKey(title: string, key: string): string {
  return `${seriesOf(title).key || title.trim().toLowerCase()}|${key}`;
}

/** The choice kept for a character (their source and voice in it). */
function keptChoice(m: CastMember | undefined): Choice | undefined {
  if (!m?.via) return undefined;
  if (m.via === 'google') return m.google ? { via: 'google', voice: m.google } : undefined;
  if (m.via === 'magpie') return m.magpie ? { via: 'magpie', speaker: m.magpie.speaker } : undefined;
  if (m.via === 'device') return m.voice ? { via: 'device', voice: m.voice, pitch: m.pitch } : undefined;
  return { via: 'eleven' };
}

function speaks(c: Choice, src: Sources): boolean {
  if (c.via === 'eleven') return src.eleven;
  if (c.via === 'google') return Boolean(src.google);
  if (c.via === 'magpie') return src.magpie && Boolean(c.speaker);
  return src.device.some((v) => v.voice.name === c.voice);
}

/**
 * Who says a line in this mode: the source of the speaker's voice, given
 * once and kept (see the top of this file). Its voice in that source is
 * kept with it: mixChoice.
 */
export function mixProvider(title: string, b: Pick<Bubble, 'speaker' | 'gender' | 'kind'>, src: Sources): Provider {
  return choose(title, roleOf(title, b), b.speaker, src)?.via ?? 'device';
}

/** The voice given to a speaker in this mode (after mixProvider). */
export function mixChoice(title: string, b: Pick<Bubble, 'speaker' | 'gender' | 'kind'>): Choice | undefined {
  const role = roleOf(title, b);
  const borrowed = session.get(sessionKey(title, role.key));
  if (borrowed) return borrowed;
  return role.unknown ? undefined : keptChoice(castOf(title).find((m) => m.key === role.key));
}

/** The device voice of a speaker in this mode, when their source is the device. */
export function mixDevicePick(title: string, b: Pick<Bubble, 'speaker' | 'gender' | 'kind'>, voices: VoiceInfo[]): VoicePick | undefined {
  const c = mixChoice(title, b);
  const v = c?.via === 'device' ? voices.find((x) => x.voice.name === c.voice) : undefined;
  if (!v) return undefined;
  // The narrator a little slower, as on the device alone.
  return { voice: v.voice, pitch: c!.pitch ?? 1, rate: roleOf(title, b).narrator ? 0.95 : 1, volume: 1 };
}

/** Which of Google's voices says a character: the hero's, the women's or the men's (a gender not told: the men's). */
export function groupOf(title: string, role: Role, member?: CastMember): VoiceRole {
  if (!role.unknown && role.key === heroKey(title)) return 'hero';
  return (member?.gender ?? role.gender) === 'female' ? 'women' : 'men';
}

/** Google's voice of a speaker: the one the reader gave them, else their group's (the narrator's own). */
export function googleVoiceOf(title: string, b: Pick<Bubble, 'speaker' | 'gender' | 'kind'>): string {
  const role = roleOf(title, b);
  const member = role.unknown ? undefined : castOf(title).find((m) => m.key === role.key);
  if (member?.picked && member.via === 'google' && member.google) return member.google;
  return role.narrator ? narratorVoice() : roleVoice(groupOf(title, role, member));
}

function choose(title: string, role: Role, label: string | undefined, src: Sources): Choice | undefined {
  const cast = castOf(title);
  const member = role.unknown ? undefined : cast.find((m) => m.key === role.key);
  const skey = sessionKey(title, role.key);
  // With Google's voices, every character has their group's, save those the reader gave one.
  if (src.google && !role.narrator && !member?.picked) return { via: 'google', voice: googleVoiceOf(title, { speaker: label, gender: role.gender }) };
  let kept = keptChoice(member);
  // Pascal given to a character before: given another voice.
  if (kept?.via === 'magpie' && NARRATOR_ONLY.has(kept.speaker ?? '') && !role.narrator && !member?.picked) kept = undefined;
  // The narrator given a voice of the device while there was nothing better: the best there is now.
  if (kept?.via === 'device' && role.narrator && !member?.picked) kept = undefined;
  if (kept && speaks(kept, src)) {
    session.delete(skey);
    return kept;
  }
  const borrowed = session.get(skey);
  if (borrowed && (kept || role.unknown) && speaks(borrowed, src)) return borrowed;
  // The narrator's voice first: no character is given it.
  const narrator = role.narrator ? undefined : choose(title, { key: NARRATOR, narrator: true, unknown: false }, undefined, src);
  const natives = src.magpie ? nativeSpeakers(src.lang) : [];
  const device = naturalVoices(src.device);
  // Who has which voice: the characters of the series (with what they
  // borrowed); for someone the AI could not tell, the others not told too.
  const others = [
    ...cast.filter((m) => m.key !== role.key && m.key !== NARRATOR).map((m) => session.get(sessionKey(title, m.key)) ?? keptChoice(m)),
    ...(role.unknown ? [...session.entries()].filter(([k]) => k !== skey && k.startsWith(sessionKey(title, '?'))).map(([, c]) => c) : []),
  ].filter((c): c is Choice => c !== undefined);
  const magpieUses = (s: string) => others.filter((c) => c.via === 'magpie' && c.speaker === s).length;
  const deviceUses = (name: string) => others.filter((c) => c.via === 'device' && c.voice === name).length;
  const gender = member?.gender ?? role.gender;
  const fits = (g: 'male' | 'female' | undefined) => !gender || !g || g === gender;
  let pick: Choice | undefined;
  if (role.narrator) {
    const speaker = NARRATOR_SPEAKERS.find((s) => natives.includes(s)) ?? natives[0];
    const voice = device.find((v) => v.gender === 'male') ?? device[0];
    if (speaker) pick = { via: 'magpie', speaker };
    else if (src.google) pick = { via: 'google', voice: narratorVoice() };
    else if (voice) pick = { via: 'device', voice: voice.voice.name };
    else if (src.eleven) pick = { via: 'eleven' };
    else if (src.magpie) pick = { via: 'magpie', speaker: NARRATOR_SPEAKERS[0] };
  } else {
    const isMain =
      !role.unknown &&
      cast
        .filter((m) => m.key !== NARRATOR && !isNarrator(m.label))
        .slice(0, MAIN_CHARACTERS)
        .some((m) => m.key === role.key);
    const speakers = natives.filter((s) => s !== narrator?.speaker && !NARRATOR_ONLY.has(s) && fits(SPEAKER_GENDER[s]));
    const voices = device.filter((v) => v.voice.name !== narrator?.voice && fits(v.gender));
    const freeSpeaker = speakers.find((s) => magpieUses(s) === 0);
    const freeVoice = voices.find((v) => deviceUses(v.voice.name) === 0);
    if (src.eleven && isMain) pick = { via: 'eleven' };
    else if (freeSpeaker) pick = { via: 'magpie', speaker: freeSpeaker };
    else if (freeVoice) pick = { via: 'device', voice: freeVoice.voice.name };
    else if (speakers.length > 0 || voices.length > 0) {
      // Every natural voice taken: the least used one, shared (a device voice a little higher or lower).
      const s = [...speakers].sort((a, z) => magpieUses(a) - magpieUses(z))[0];
      const v = [...voices].sort((a, z) => deviceUses(a.voice.name) - deviceUses(z.voice.name))[0];
      if (s !== undefined && (v === undefined || magpieUses(s) <= deviceUses(v.voice.name))) pick = { via: 'magpie', speaker: s };
      else {
        const taken = others.filter((c) => c.via === 'device' && c.voice === v.voice.name).map((c) => c.pitch ?? 1);
        pick = { via: 'device', voice: v.voice.name, pitch: freePitch(taken) };
      }
    } else if (src.eleven) pick = { via: 'eleven' };
    else if (src.magpie) {
      // Nothing else speaks the language: NVIDIA's voices with an accent.
      const all = Object.keys(SPEAKER_GENDER).filter((s) => s !== narrator?.speaker && !NARRATOR_ONLY.has(s) && fits(SPEAKER_GENDER[s]));
      const s = [...all].sort((a, z) => magpieUses(a) - magpieUses(z))[0];
      if (s) pick = { via: 'magpie', speaker: s };
    }
  }
  if (!pick) return undefined;
  if (role.unknown || kept || (role.narrator && pick.via !== 'magpie')) {
    // Someone the AI could not tell, or a speaker whose own source cannot speak now: for this session.
    session.set(skey, pick);
  } else {
    updateMember(
      title,
      role.key,
      {
        via: pick.via,
        ...(pick.via === 'magpie' ? { magpie: { speaker: pick.speaker! } } : {}),
        ...(pick.via === 'device' ? { voice: pick.voice, pitch: pick.pitch ?? 1 } : {}),
      },
      role.narrator ? 'Narrateur' : label,
    );
  }
  return pick;
}
