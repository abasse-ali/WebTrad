/**
 * Reading aloud like an anime dub, with ElevenLabs: a voice of its own for
 * each character (chosen by the reader, or given automatically from the
 * voices of the account), the line acted with the tone the AI found
 * (direction.ts), and the sounds of the catalog (sfx.ts). Everything made is
 * kept (clips.ts): a line read again, or a sound heard again in another
 * chapter, costs no credit. Credits are checked so that the free plan lasts:
 * no new sound is made under the reserve, and the device voices take over
 * when the credits are spent.
 */
import { NARRATOR, castOf, isNarrator, roleOf, updateMember, type CastMember } from './cast';
import { getClip, hashKey, putClip, type ClipKind } from './clips';
import { bestModel, credits, listTtsModels, myVoices, soundEffect, speech, takesTags, type Credits, type ElevenVoice } from './eleven';
import { logInfo, logWarn } from './log';
import { SPEAKER_GENDER, magpieLocale, nvidiaKey, speakersFor, synthesize, voiceName } from './magpie';
import { googleKey, googleLimitReached, googleSpeech, paceOf } from './google';
import { googleVoiceOf, mixChoice } from './mix';
import { getSettings } from './settings';
import { AMBIENCES, SOUNDS, clipKey } from './sfx';
import type { Bubble, Chapter, Page } from './types';
import { spokenText } from './voices';

export { NARRATOR };

export function elevenKey(): string {
  return getSettings().eleven.apiKey.trim();
}

/** Lines are said by ElevenLabs (all of them, or the main characters' with the three sources). */
export function dubActive(): boolean {
  const engine = getSettings().voiceEngine;
  return (engine === 'eleven' || engine === 'mix') && elevenKey() !== '';
}

/** NVIDIA's voices can be used (a key and a language they speak). */
export function magpieReady(lang: string): boolean {
  return getSettings().voiceEngine !== 'device' && nvidiaKey() !== '' && magpieLocale(lang) !== undefined;
}

/** Sounds of the actions and ambiences are played (made by ElevenLabs, with either voices). */
export function soundsActive(): { sfx: boolean; ambience: boolean } {
  const s = getSettings();
  const on = elevenKey() !== '' && s.voiceEngine !== 'device';
  return { sfx: on && s.eleven.sfx, ambience: on && s.eleven.ambience };
}

/** How many characters count as "main" (ElevenLabs voices when credits are saved). */
const MAIN_CHARACTERS = 4;

/**
 * One of the characters said by ElevenLabs when credits are saved: one of
 * the characters seen most in the series. A character keeps the voice they
 * were first given: one heard with ElevenLabs stays with it, one heard with
 * NVIDIA stays with NVIDIA (counts change from one chapter to the next, and
 * a character changing voice is another character to the ear).
 */
export function isMainCharacter(title: string, b: Pick<Bubble, 'speaker' | 'kind'>): boolean {
  if (!b.speaker || isNarrator(b.speaker) || b.kind === 'narration' || b.kind === 'sign') return false;
  // Under the name they are known by (a description named later counts as the name).
  const key = roleOf(title, b).key;
  const cast = castOf(title).filter((m) => m.key !== NARRATOR && !isNarrator(m.label));
  const member = cast.find((m) => m.key === key);
  if (member?.eleven) return true;
  if (member?.magpie) return false;
  return cast.slice(0, MAIN_CHARACTERS).some((m) => m.key === key);
}

// --- one request at a time or two (the free plan allows 2 at once) ---------------

let running = 0;
const waiting: (() => void)[] = [];

async function slot<T>(run: () => Promise<T>): Promise<T> {
  if (running >= 2) await new Promise<void>((r) => waiting.push(r));
  running++;
  try {
    return await run();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

// --- credits -------------------------------------------------------------------

let creditsCache: { at: number; value: Credits } | null = null;

/** The credits of the account (asked again every 5 minutes, or when forced). */
export async function accountCredits(force = false): Promise<Credits | undefined> {
  const key = elevenKey();
  if (!key) return undefined;
  if (!force && creditsCache && Date.now() - creditsCache.at < 300_000) return creditsCache.value;
  try {
    const value = await credits(key);
    creditsCache = { at: Date.now(), value };
    return value;
  } catch (err) {
    logWarn('voix', `Crédits ElevenLabs inconnus : ${(err as Error).message.slice(0, 120)}`);
    return creditsCache?.value;
  }
}

function spend(n: number): void {
  if (!creditsCache) return;
  const v = creditsCache.value;
  creditsCache.value = { ...v, used: v.used + n, left: Math.max(0, v.left - n) };
}

/** Credits a chapter would cost from a page on (lines not made yet are not known: all counted). */
export function estimateCost(pages: Page[], from = 0, counts: (b: Bubble) => boolean = () => true): number {
  let chars = 0;
  for (const p of pages.slice(from)) {
    // A bubble said by several voices at once is made once per voice.
    for (const b of p.bubbles) if (!b.hidden && b.seam !== 'prev' && counts(b)) chars += spokenText(b.translation).length * (1 + (b.chorus?.length ?? 0));
  }
  return chars;
}

// --- model --------------------------------------------------------------------------

let modelsCache: string[] | null = null;

/** The text-to-speech model: the one chosen, else the most expressive of the account. */
export async function speechModel(): Promise<string> {
  const chosen = getSettings().eleven.model.trim();
  if (chosen) return chosen;
  if (!modelsCache) {
    try {
      modelsCache = (await listTtsModels(elevenKey())).map((m) => m.id);
    } catch {
      modelsCache = [];
    }
  }
  return bestModel(modelsCache.length > 0 ? modelsCache : ['eleven_v3']);
}

// --- voices ----------------------------------------------------------------------------

let voicesCache: { key: string; list: ElevenVoice[] } | null = null;

export async function accountVoices(force = false): Promise<ElevenVoice[]> {
  const key = elevenKey();
  if (!key) return [];
  if (!force && voicesCache?.key === key) return voicesCache.list;
  const list = await myVoices(key);
  voicesCache = { key, list };
  return list;
}

export function forgetAccountVoices(): void {
  voicesCache = null;
}

const AGE_WORDS: Record<string, RegExp> = {
  young: /child|teen|young/,
  middle_aged: /adult/,
  old: /old|elder/,
};

/** How well a voice of the account fits a character (higher is better). */
export function voiceScore(v: ElevenVoice, want: { gender?: string; age?: string; desc?: string; narrator?: boolean }): number {
  let score = 0;
  const gender = (v.gender ?? '').toLowerCase();
  if (want.gender && gender) score += gender === want.gender ? 6 : -20;
  const age = (v.age ?? '').toLowerCase().replace(/\s+/g, '_');
  if (want.age && age) {
    const wanted = Object.entries(AGE_WORDS).find(([, re]) => re.test(want.age!.toLowerCase()))?.[0];
    if (wanted) score += wanted === age ? 3 : age === 'middle_aged' ? 1 : -1;
  }
  const text = `${v.description ?? ''} ${v.useCase ?? ''} ${v.name}`.toLowerCase();
  if (want.narrator) score += /narrat|story|audiobook|calm|documentary/.test(text) ? 4 : 0;
  else score += /character|animation|anime|game|cartoon|expressive/.test(text) ? 2 : 0;
  if (want.desc) {
    for (const word of want.desc.toLowerCase().match(/[a-z]{4,}/g) ?? []) if (text.includes(word)) score += 1;
  }
  return score;
}

/**
 * Of the voices a speaker could get, the best: one of their gender (or of no
 * known gender) before one of the other; one no other character has before
 * a shared one; then the one that fits best; then the least shared.
 */
export function bestVoice<V>(
  voices: V[],
  fit: (v: V) => { compatible: boolean; score: number },
  uses: (v: V) => number,
): V | undefined {
  return [...voices].sort((a, z) => {
    const fa = fit(a);
    const fz = fit(z);
    return (
      Number(fz.compatible) - Number(fa.compatible) ||
      Number(uses(a) > 0) - Number(uses(z) > 0) ||
      fz.score - fa.score ||
      uses(a) - uses(z)
    );
  })[0];
}

/**
 * The ElevenLabs voice of a speaker: the one chosen or given before, else a
 * voice of the account kept for them from then on. The narrator's voice is
 * theirs alone; each character gets a voice no one else has while there are,
 * the one that fits them best (gender, age, the voice the AI described);
 * then a shared one.
 */
export async function voiceOf(title: string, b: Pick<Bubble, 'speaker' | 'gender' | 'kind'>): Promise<{ id: string; name: string } | undefined> {
  const role = roleOf(title, b);
  const member: (CastMember & { key: string }) | undefined = role.unknown ? undefined : castOf(title).find((m) => m.key === role.key);
  if (member?.eleven) return member.eleven;
  let voices: ElevenVoice[];
  try {
    voices = await accountVoices();
  } catch (err) {
    logWarn('voix', `Voix ElevenLabs du compte inconnues : ${(err as Error).message.slice(0, 120)}`);
    return undefined;
  }
  if (voices.length === 0) return undefined;
  // The narrator's voice is given first, so that no character takes it
  // (with the three sources, only when the narrator speaks with ElevenLabs).
  const mix = getSettings().voiceEngine === 'mix';
  const narratorVoice = role.narrator || (mix && mixChoice(title, { kind: 'narration' })?.via !== 'eleven') ? undefined : await voiceOf(title, { kind: 'narration' });
  const cast = castOf(title);
  const others = cast.filter((m) => m.key !== role.key && m.key !== NARRATOR);
  const want = {
    gender: member?.gender ?? role.gender,
    age: member?.age,
    desc: member?.voiceDesc,
    narrator: role.narrator,
  };
  const pool = voices.filter((v) => v.id !== narratorVoice?.id);
  const uses = (v: ElevenVoice) => others.filter((m) => m.eleven?.id === v.id).length;
  const best = bestVoice(
    pool.length > 0 ? pool : voices,
    (v) => {
      const gender = (v.gender ?? '').toLowerCase();
      return { compatible: !want.gender || !gender || gender === want.gender, score: voiceScore(v, want) };
    },
    uses,
  )!;
  const pick = { id: best.id, name: best.name };
  // Someone the AI could not tell gets a voice of their gender, not kept.
  if (!role.unknown) updateMember(title, role.key, { eleven: pick }, role.narrator ? 'Narrateur' : b.speaker);
  return pick;
}

/** The line as ElevenLabs reads it: with its delivery tags when the model takes them. */
export function lineText(b: Bubble, tags: string | undefined, model: string, chapter?: Pick<Chapter, 'title' | 'targetLang'>): string {
  const text = spokenText(b.translation, chapter?.targetLang, chapter?.title);
  return tags && takesTags(model) ? `${tags} ${text}` : text;
}

// --- audio, made once and kept ----------------------------------------------------------

const making = new Map<string, Promise<ArrayBuffer>>();

async function kept(key: string, kind: ClipKind, make: () => Promise<Uint8Array>, cost: number): Promise<ArrayBuffer> {
  const clip = await getClip(key);
  if (clip) return clip.bytes;
  let job = making.get(key);
  if (!job) {
    job = (async () => {
      const bytes = await slot(make);
      spend(cost);
      await putClip(key, kind, bytes);
      return bytes.slice().buffer as ArrayBuffer;
    })().finally(() => making.delete(key));
    making.set(key, job);
  }
  return job;
}

export interface LineAudio {
  key: string;
  bytes: ArrayBuffer;
}

/** A line said by its character's voice (made once, then kept). */
export async function lineAudio(chapter: Chapter, page: Page, b: Bubble, signal?: AbortSignal): Promise<LineAudio | undefined> {
  const voice = await voiceOf(chapter.title, b);
  if (!voice) return undefined;
  const model = await speechModel();
  const text = lineText(b, page.direction?.lines[b.id]?.tags, model, chapter);
  const speed = Math.min(1.2, Math.max(0.7, getSettings().voiceRate));
  const key = `line:${hashKey(`${model}|${voice.id}|${speed}|${text}`)}`;
  const bytes = await kept(
    key,
    'line',
    () => speech(elevenKey(), voice.id, text, { model, language: chapter.targetLang, speed, stability: 0.5 }, signal),
    text.length,
  );
  return { key, bytes };
}

/** A sample said by a voice, to hear it in the list of characters. */
export async function sampleAudio(voiceId: string, text: string, language: string): Promise<ArrayBuffer> {
  const model = await speechModel();
  const key = `sample:${hashKey(`${model}|${voiceId}|${text}`)}`;
  return kept(key, 'sample', () => speech(elevenKey(), voiceId, text, { model, language }), text.length);
}

// --- NVIDIA Magpie (free) ---------------------------------------------------------------

/** Speakers preferred for the narration, calm first. */
const NARRATOR_SPEAKERS = ['Pascal', 'Louise', 'Aria'];

/**
 * The Magpie speaker of a character: the one chosen or given before, else
 * one kept for them from then on. The narrator's speaker is theirs alone;
 * each character gets a speaker of their gender no one else has while there
 * are, then a shared one. With the three sources, the one given there (mix.ts).
 */
export async function magpieVoiceOf(title: string, b: Pick<Bubble, 'speaker' | 'gender' | 'kind'>, lang: string): Promise<{ speaker: string } | undefined> {
  const speakers = Object.keys(await speakersFor(lang));
  if (speakers.length === 0) return undefined;
  if (getSettings().voiceEngine === 'mix') {
    const given = mixChoice(title, b);
    if (given?.via === 'magpie' && given.speaker && speakers.includes(given.speaker)) return { speaker: given.speaker };
  }
  const role = roleOf(title, b);
  const member = role.unknown ? undefined : castOf(title).find((m) => m.key === role.key);
  if (member?.magpie && speakers.includes(member.magpie.speaker)) return member.magpie;
  const cast = castOf(title);
  const others = cast.filter((m) => m.key !== role.key && m.key !== NARRATOR);
  const uses = (s: string) => others.filter((m) => m.magpie?.speaker === s).length;
  let pick: { speaker: string };
  if (role.narrator) {
    // A calm speaker no character has, if there is one.
    const calm = [...NARRATOR_SPEAKERS.filter((s) => speakers.includes(s)), ...speakers];
    pick = { speaker: calm.find((s) => uses(s) === 0) ?? calm[0] };
  } else {
    const narrator = (await magpieVoiceOf(title, { kind: 'narration' }, lang))?.speaker;
    const pool = speakers.filter((s) => s !== narrator);
    const gender = member?.gender ?? role.gender;
    pick = { speaker: bestVoice(pool.length > 0 ? pool : speakers, (s) => ({ compatible: !gender || SPEAKER_GENDER[s] === gender, score: 0 }), uses)! };
  }
  if (!role.unknown) updateMember(title, role.key, { magpie: pick }, role.narrator ? 'Narrateur' : b.speaker);
  return pick;
}

/** The Magpie speaker of a character (see magpieVoiceOf). */
export async function magpieSpeakerOf(title: string, b: Pick<Bubble, 'speaker' | 'gender' | 'kind'>, lang: string): Promise<string | undefined> {
  return (await magpieVoiceOf(title, b, lang))?.speaker;
}

/** A line said by NVIDIA's voice of its character, acted with the variant matching its tone (made once, then kept). */
export async function magpieLine(chapter: Chapter, page: Page, b: Bubble, signal?: AbortSignal): Promise<LineAudio> {
  const locale = magpieLocale(chapter.targetLang);
  if (!locale) throw new Error(`Pas de voix NVIDIA pour « ${chapter.targetLang} »`);
  const speakers = await speakersFor(chapter.targetLang);
  const given = await magpieVoiceOf(chapter.title, b, chapter.targetLang);
  if (!given) throw new Error('Aucune voix NVIDIA');
  const voice = voiceName(locale, given.speaker, speakers[given.speaker] ?? [], page.direction?.lines[b.id]?.tags);
  const text = spokenText(b.translation, chapter.targetLang, chapter.title);
  const key = `line:${hashKey(`magpie|${voice}|${text}`)}`;
  const bytes = await kept(key, 'line', () => synthesize(text, locale, voice, nvidiaKey(), signal), 0);
  return { key, bytes };
}

/** Google's voices can be used (a key; not with the device's voices alone; the month's free characters not used up). */
export function googleReady(): boolean {
  return getSettings().voiceEngine !== 'device' && googleKey() !== '' && !googleLimitReached();
}

/** A line said by Google's voice of its speaker (the hero's, the women's, the men's), at the pace of its tone (made once, then kept). */
export async function googleLine(chapter: Chapter, page: Page, b: Bubble, signal?: AbortSignal): Promise<LineAudio> {
  const voice = googleVoiceOf(chapter.title, b);
  const text = spokenText(b.translation, chapter.targetLang, chapter.title);
  const pace = paceOf(page.direction?.lines[b.id]?.tags, Math.min(1.25, Math.max(0.85, getSettings().voiceRate)));
  const key = `line:${hashKey(`google|${voice}|${chapter.targetLang}|${pace}|${text}`)}`;
  const bytes = await kept(key, 'line', () => googleSpeech(text, voice, chapter.targetLang, pace, googleKey(), signal), 0);
  return { key, bytes };
}

/** A sample said by one of Google's voices. */
export async function googleSample(voice: string, text: string, lang: string): Promise<ArrayBuffer> {
  return kept(`sample:${hashKey(`google|${voice}|${lang}|${text}`)}`, 'sample', () => googleSpeech(text, voice, lang), 0);
}

/** A sample said by a Magpie speaker. */
export async function magpieSample(speaker: string, text: string, lang: string): Promise<ArrayBuffer> {
  const locale = magpieLocale(lang);
  if (!locale) throw new Error(`Pas de voix NVIDIA pour « ${lang} »`);
  const voice = voiceName(locale, speaker, []);
  return kept(`sample:${hashKey(`magpie|${voice}|${text}`)}`, 'sample', () => synthesize(text, locale, voice), 0);
}

/** Credits a new sound may cost (sound effects are billed by the second). */
function soundCost(duration: number): number {
  return Math.max(200, Math.ceil(duration * 20));
}

/** Whether a sound not made yet may be made now, given the credits left and the reserve. */
async function mayMakeSound(cost: number): Promise<boolean> {
  const c = await accountCredits();
  if (!c) return true;
  return c.left - cost >= getSettings().eleven.reserve;
}

/** A sound of the catalog: kept one, else made (when the credits allow), else nothing. */
export async function soundAudio(kind: 'sfx' | 'ambience', id: string): Promise<ArrayBuffer | undefined> {
  const def = (kind === 'sfx' ? SOUNDS : AMBIENCES)[id];
  if (!def) return undefined;
  const key = clipKey(kind, id);
  const clip = await getClip(key);
  if (clip) return clip.bytes;
  const cost = soundCost(def.duration);
  if (!making.has(key) && !(await mayMakeSound(cost))) return undefined;
  try {
    const bytes = await kept(key, kind, () => soundEffect(elevenKey(), def.prompt, { duration: def.duration, loop: kind === 'ambience' }), cost);
    logInfo('voix', `Son créé : ${id}`);
    return bytes;
  } catch (err) {
    logWarn('voix', `Son « ${id} » non créé : ${(err as Error).message.slice(0, 120)}`);
    return undefined;
  }
}
