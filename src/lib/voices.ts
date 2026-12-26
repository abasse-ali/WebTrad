/**
 * Reading aloud with the voices of the device (speech synthesis): each
 * character gets a voice of their gender, and a pitch of their own when two
 * share a voice; narration has a calm voice of its own. The voice given to a
 * character is kept in the series' cast (cast.ts).
 */
import type { Acting } from './acting';
import { NARRATOR, castOf, roleOf, updateMember } from './cast';
import { asSpoken, calmCapitals, heldSays, spelledOut, withSays, writtenOut } from './pronounce';
import { withoutSites } from './text';
import type { Bubble } from './types';

export type Gender = 'male' | 'female';

/** The speeds of the voices offered to the reader. */
export const RATES = [0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.4, 1.6];

/** The speed offered that is the closest to the one kept. */
export const nearestRate = (rate: number): number => RATES.reduce((best, r) => (Math.abs(r - rate) < Math.abs(best - rate) ? r : best), 1);

export interface VoiceInfo {
  voice: SpeechSynthesisVoice;
  gender?: Gender;
  /** 3 premium, 2 enhanced, 1 on the device, 0 other. */
  quality: number;
}

export interface Pick {
  voice?: SpeechSynthesisVoice;
  pitch: number;
  rate: number;
  volume: number;
}

// Voice names of iOS, macOS, Android and Windows, by gender. "Female" holds
// "male": the female test goes first.
const FEMALE =
  /\b(female|femme|woman|amélie|amelie|aurélie|aurelie|audrey|marie|julie|denise|hortense|eloise|éloïse|brigitte|céline|celine|léa|chantal|sylvie|virginie|coralie|joséphine|josephine|vivienne|ariane|sylvie|samantha|karen|moira|tessa|fiona|victoria|allison|ava|susan|zoe|zoé|serena|kate|vicki|veena|nicky|flo|sandy|shelley|grandma|catherine|paola|alice|anna|helena|sara|ellen|isabelle|claire|jenny|aria|emma|libby|sonia|natasha|clara|yuna|kyoko|o-ren|sora|meijia|tingting|sinji|mei-jia|ting-ting|google français)\b/i;
const MALE =
  /\b(male|homme|man|thomas|nicolas|daniel|henri|paul|jacques|claude|antoine|alain|sébastien|sebastien|jérôme|jerome|rémi|remy|fred|alex|aaron|arthur|rishi|tom|gordon|lee|oliver|evan|nathan|eddy|reed|rocko|grandpa|jorge|diego|luca|xander|yuri|guy|ryan|eric|davis|tony|brian|george|otoya|hattori|ichiro|minsu)\b/i;
// Novelty voices of Apple systems: never given to a character.
const NOVELTY = /\b(bells|bubbles|boing|bahh|cellos|organ|zarvox|trinoids|whisper|wobble|jester|superstar|bad news|good news|albert|junior|ralph|kathy|princess|deranged|hysterical)\b/i;

function genderOf(v: SpeechSynthesisVoice): Gender | undefined {
  const name = `${v.name} ${v.voiceURI}`;
  if (FEMALE.test(name)) return 'female';
  if (MALE.test(name)) return 'male';
  return undefined;
}

function qualityOf(v: SpeechSynthesisVoice): number {
  const name = `${v.name} ${v.voiceURI}`;
  if (/premium/i.test(name)) return 3;
  if (/enhanced|améliorée|natural|neural|online/i.test(name)) return 2;
  return v.localService ? 1 : 0;
}

export function speechAvailable(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
}

/** The voices of the device, loaded (they arrive a moment after start on some systems). */
export async function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  if (!speechAvailable()) return [];
  const now = speechSynthesis.getVoices();
  if (now.length > 0) return now;
  return new Promise((resolve) => {
    const done = () => resolve(speechSynthesis.getVoices());
    speechSynthesis.addEventListener('voiceschanged', done, { once: true });
    setTimeout(done, 1500);
  });
}

/** Voices for a language ("fr"), best first. */
export function voicesFor(all: SpeechSynthesisVoice[], lang: string): VoiceInfo[] {
  const base = lang.toLowerCase().split(/[-_]/)[0];
  return all
    .filter((v) => v.lang.toLowerCase().replace('_', '-').split('-')[0] === base && !NOVELTY.test(v.name))
    .map((voice) => ({ voice, gender: genderOf(voice), quality: qualityOf(voice) }))
    .sort((a, b) => b.quality - a.quality);
}

/** Pitches given in turn to the characters sharing a voice: slight, a voice pushed far sounds wrong. */
const PITCHES = [1, 1.07, 0.94, 1.13, 0.89, 1.04, 0.97];

/** A pitch for a voice shared with others (their pitches): one none of them has. */
export function freePitch(taken: number[], avoid?: number): number {
  const free = PITCHES.filter((p) => !taken.includes(p) && (avoid === undefined || Math.abs(p - avoid) >= 0.05));
  return free[0] ?? PITCHES[taken.length % PITCHES.length];
}

/** The narrator's way of speaking on the device: calm, barely lower. */
const NARRATOR_PITCH = 0.96;
const NARRATOR_RATE = 0.95;

/**
 * Who speaks a bubble, as a cast key: "" for the narrator, "?male",
 * "?female" or "?" for someone the AI could not tell (said with a voice of
 * their gender, never the narrator's), else the character's key in the
 * series of `title`.
 */
export function speakerOfBubble(b: Bubble, title?: string): string {
  const role = roleOf(title, b);
  return role.narrator ? '' : role.key;
}

/** The narrator's voice on the device: a man's voice, the best one. */
function narratorVoice(voices: VoiceInfo[]): VoiceInfo {
  return voices.find((v) => v.gender === 'male') ?? voices[0];
}

/**
 * The voice of a speaker, given once and kept: a voice of their gender used
 * by the fewest characters of the series, the best one first, with a pitch
 * of their own when it is shared. Without a voice of that gender, another
 * voice raised or lowered.
 */
export function voiceForSpeaker(title: string, key: string, gender: Gender | undefined, voices: VoiceInfo[], label?: string): Pick {
  const base = { rate: 1, volume: 1 };
  if (voices.length === 0) return { ...base, pitch: 1 };
  // The narrator: the best man's voice, calm and a little low, never shifted.
  const narrator = narratorVoice(voices);
  if (!key || key === NARRATOR) return { voice: narrator.voice, pitch: NARRATOR_PITCH, rate: NARRATOR_RATE, volume: 1 };
  const cast = castOf(title).filter((m) => m.key !== NARRATOR);
  const member = !key.startsWith('?') ? cast.find((m) => m.key === key) : undefined;
  const sex = member?.gender ?? gender;
  if (member?.voice) {
    const kept = voices.find((v) => v.voice.name === member.voice);
    if (kept) return { ...base, voice: kept.voice, pitch: member.pitch ?? 1 };
  }
  const others = cast.filter((m) => m.key !== key);
  const pool = sex ? voices.filter((v) => v.gender === sex) : voices.filter((v) => !v.gender);
  const usable = pool.length > 0 ? pool : sex ? [] : voices;
  let pick: Pick;
  if (usable.length === 0) {
    // No voice of that gender on the device: another one, raised or lowered.
    const other = voices[0];
    pick = { ...base, voice: other.voice, pitch: sex === 'female' ? 1.2 : 0.82 };
  } else {
    // The least used voice (by the other characters), the narrator's last, the best first.
    const uses = (v: VoiceInfo) => others.filter((m) => m.voice === v.voice.name).length + (v === narrator ? 0.5 : 0);
    const voice = [...usable].sort((a, b) => uses(a) - uses(b) || b.quality - a.quality)[0];
    // A pitch of its own on a shared voice: none the others have, none near the narrator's.
    const taken = others.filter((m) => m.voice === voice.voice.name).map((m) => m.pitch ?? 1);
    pick = { ...base, voice: voice.voice, pitch: freePitch(taken, voice === narrator ? NARRATOR_PITCH : undefined) };
  }
  // Remembered for the next bubbles and chapters (not for the "?female" speakers without a name).
  if (!key.startsWith('?')) updateMember(title, key, { voice: pick.voice?.name, pitch: pick.pitch, ...(sex ? { gender: sex } : {}) }, label);
  return pick;
}

/**
 * The tone of one line: a shout a little faster and higher, a question a
 * little higher, trailing dots slower, a thought softer. With the tone the
 * AI found (`acting`), that one is followed instead: these voices do not act
 * by themselves, it is given a little stronger.
 */
export function prosody(text: string, kind: Bubble['kind'], pick: Pick, acting?: Acting): Pick {
  let { pitch, rate, volume } = pick;
  const t = text.trim();
  if (acting) {
    if (/\?\s*$/.test(t)) pitch *= 1.03;
    return {
      voice: pick.voice,
      pitch: Math.min(2, Math.max(0.5, pitch * acting.pitch ** 1.6)),
      rate: Math.min(1.6, Math.max(0.6, rate * acting.pace)),
      volume: Math.min(1, volume * acting.gain),
    };
  }
  if (/!\s*[!?]*\s*$/.test(t) || /!{2,}/.test(t)) {
    rate *= 1.08;
    pitch *= 1.05;
  } else if (/\?\s*$/.test(t)) pitch *= 1.03;
  if (/(…|\.\.\.)\s*[!?]?\s*$/.test(t)) rate *= 0.92;
  if (kind === 'thought') {
    rate *= 0.95;
    volume *= 0.8;
  }
  return { voice: pick.voice, pitch: Math.min(2, Math.max(0.5, pitch)), rate: Math.min(1.6, Math.max(0.6, rate)), volume };
}

/**
 * Text as a voice should say it: lettering is in capitals, which voices
 * spell out as acronyms ("TAIS-TOI" → "T, A, I, S"); it becomes sentence
 * case. Quotes and stray marks go: the brackets of a skill's name
 * ("<LANCE FRÉNÉTIQUE>", said "inférieur à" otherwise) and of the game's
 * windows ("[NIV. 250]", taken for an acting note by ElevenLabs), a footnote's star,
 * a tilde, a site's address lettered over the bubble. The short forms of
 * games, the stutters and the cries are written as they are said in `lang`,
 * and the names of the series of `title` too, the reader's own list first
 * (pronounce.ts). Hearts, stars, notes and arrows go too: they were said by
 * their name ("cœur noir").
 */
export function spokenText(text: string, lang = '', title?: string): string {
  const plain = withoutSites(text);
  const said = plain.replace(/[^\p{L}]/gu, '');
  const capitals = said.length > 1 && said === said.toLocaleUpperCase();
  const own = heldSays(plain, title);
  let t = own.text
    .replace(/[*~※•·‣▪]/g, '')
    .replace(/(?!°)[\p{So}\p{Sk}\u2190-\u21ff\ufe0f\u200d]/gu, ' ')
    .replace(/[\]】}|]\s*(?=[\p{L}\p{N}])/gu, ', ')
    .replace(/[«»“”"<>‹›〈〉⟨⟩《》【】[\]{}|_#]/g, ' ')
    .replace(/(?:\s*,)+/g, ',')
    .replace(/\s+/g, ' ')
    .trim();
  if (lang) t = writtenOut(t, lang);
  if (capitals) {
    t = t.toLocaleLowerCase().replace(/(^|[.!?…]\s+)(\p{L})/gu, (_, a: string, b: string) => a + b.toLocaleUpperCase());
    // "i" alone is "I" in English.
    t = t.replace(/\bi\b/g, 'I');
    t = spelledOut(t);
  } else if (lang) t = calmCapitals(t);
  if (lang) t = asSpoken(t, lang);
  return own.back(withSays(t, title, lang)).trim();
}

/**
 * Says one line; resolves when it is said (or cut short by `signal`). Cut
 * short by something else (the voice before it stopped a little late, the
 * system took the sound for a moment), it is said once more: the line was
 * passed over in silence.
 */
export async function speak(text: string, lang: string, pick: Pick, rateScale: number, signal: AbortSignal): Promise<void> {
  if ((await sayOnce(text, lang, pick, rateScale, signal)) || signal.aborted) return;
  await new Promise((r) => setTimeout(r, 250));
  await sayOnce(text, lang, pick, rateScale, signal);
}

/** Whether the line was said (false: the system cut it at its start). */
function sayOnce(text: string, lang: string, pick: Pick, rateScale: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (!speechAvailable() || signal.aborted || !text) return resolve(true);
    const u = new SpeechSynthesisUtterance(text);
    u.lang = pick.voice?.lang ?? lang;
    if (pick.voice) u.voice = pick.voice;
    u.pitch = pick.pitch;
    u.rate = Math.min(2, Math.max(0.5, pick.rate * rateScale));
    u.volume = pick.volume;
    let done = false;
    const from = Date.now();
    const finish = (said: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      resolve(said);
    };
    const stop = () => {
      speechSynthesis.cancel();
      finish(true);
    };
    // Some systems never say the end of a line: a generous time limit.
    const timer = setTimeout(() => finish(true), 4000 + (text.length * 160) / u.rate);
    u.onend = () => finish(true);
    // Cut before it was half said, by something else than the reader.
    u.onerror = (e) => finish(!/interrupted|canceled/.test(e.error ?? '') || Date.now() - from > (text.length * 35) / u.rate);
    signal.addEventListener('abort', stop, { once: true });
    // Kept reachable until it is said (some browsers drop it otherwise).
    (speak as unknown as { last?: SpeechSynthesisUtterance }).last = u;
    speechSynthesis.speak(u);
  });
}

/** Wakes speech up from the tap itself: iOS says nothing started later, after an await. */
export function unlockSpeech(): void {
  if (!speechAvailable()) return;
  const u = new SpeechSynthesisUtterance(' ');
  u.volume = 0;
  speechSynthesis.speak(u);
}

export function stopSpeaking(): void {
  if (speechAvailable()) speechSynthesis.cancel();
}
