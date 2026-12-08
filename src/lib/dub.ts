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
import { castOf, isNarrator, speakerKey, updateMember, type CastMember } from './cast';
import { getClip, hashKey, putClip, type ClipKind } from './clips';
import { bestModel, credits, listTtsModels, myVoices, soundEffect, speech, takesTags, type Credits, type ElevenVoice } from './eleven';
import { logInfo, logWarn } from './log';
import { getSettings } from './settings';
import { AMBIENCES, SOUNDS } from './sfx';
import type { Bubble, Chapter, Page } from './types';
import { spokenText } from './voices';

/** The cast key of the narrator's voice. */
export const NARRATOR = 'narrateur';

export function elevenKey(): string {
  return getSettings().eleven.apiKey.trim();
}

/** Lines are said by ElevenLabs. */
export function dubActive(): boolean {
  return getSettings().voiceEngine === 'eleven' && elevenKey() !== '';
}

/** Sounds of the actions and ambiences are played. */
export function soundsActive(): { sfx: boolean; ambience: boolean } {
  const s = getSettings();
  const on = elevenKey() !== '' && s.voiceEngine === 'eleven';
  return { sfx: on && s.eleven.sfx, ambience: on && s.eleven.ambience };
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
export function estimateCost(pages: Page[], from = 0): number {
  let chars = 0;
  for (const p of pages.slice(from)) {
    for (const b of p.bubbles) if (!b.hidden && b.seam !== 'prev') chars += spokenText(b.translation).length;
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
 * The ElevenLabs voice of a speaker: the one chosen or given before, else the
 * voice of the account that fits best and is used by the fewest characters
 * of the series (kept from then on).
 */
export async function voiceOf(title: string, b: Pick<Bubble, 'speaker' | 'gender' | 'kind'>): Promise<{ id: string; name: string } | undefined> {
  const named = Boolean(b.speaker) && !isNarrator(b.speaker);
  const narrator = b.kind === 'narration' || b.kind === 'sign' || (Boolean(b.speaker) && !named) || (!b.speaker && !b.gender);
  const key = narrator ? NARRATOR : named ? speakerKey(b.speaker!) : `?${b.gender}`;
  const cast = castOf(title);
  const member: (CastMember & { key: string }) | undefined = cast.find((m) => m.key === key);
  if (member?.eleven) return member.eleven;
  let voices: ElevenVoice[];
  try {
    voices = await accountVoices();
  } catch (err) {
    logWarn('voix', `Voix ElevenLabs du compte inconnues : ${(err as Error).message.slice(0, 120)}`);
    return undefined;
  }
  if (voices.length === 0) return undefined;
  const want = {
    gender: member?.gender ?? b.gender,
    age: member?.age,
    desc: member?.voiceDesc,
    narrator,
  };
  const uses = (v: ElevenVoice) => cast.filter((m) => m.eleven?.id === v.id).length;
  const best = [...voices].sort((a, z) => voiceScore(z, want) - uses(z) * 3 - (voiceScore(a, want) - uses(a) * 3))[0];
  const pick = { id: best.id, name: best.name };
  // Speakers without a name ("a woman") share a voice of their gender, not kept.
  if (narrator || named) updateMember(title, key, { eleven: pick }, narrator ? 'Narrateur' : b.speaker);
  return pick;
}

/** The line as ElevenLabs reads it: with its delivery tags when the model takes them. */
export function lineText(b: Bubble, tags: string | undefined, model: string): string {
  const text = spokenText(b.translation);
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
  const text = lineText(b, page.direction?.lines[b.id]?.tags, model);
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

/** Credits a new sound may cost (sound effects are billed by the second). */
const SOUND_COST = 200;

/** Whether a sound not made yet may be made now, given the credits left and the reserve. */
async function mayMakeSound(): Promise<boolean> {
  const c = await accountCredits();
  if (!c) return true;
  return c.left - SOUND_COST >= getSettings().eleven.reserve;
}

/** A sound of the catalog: kept one, else made (when the credits allow), else nothing. */
export async function soundAudio(kind: 'sfx' | 'ambience', id: string): Promise<ArrayBuffer | undefined> {
  const def = (kind === 'sfx' ? SOUNDS : AMBIENCES)[id];
  if (!def) return undefined;
  const key = `${kind}:${id}`;
  const clip = await getClip(key);
  if (clip) return clip.bytes;
  if (!making.has(key) && !(await mayMakeSound())) return undefined;
  try {
    const bytes = await kept(key, kind, () => soundEffect(elevenKey(), def.prompt, { duration: def.duration, loop: kind === 'ambience' }), SOUND_COST);
    logInfo('voix', `Son créé : ${id}`);
    return bytes;
  } catch (err) {
    logWarn('voix', `Son « ${id} » non créé : ${(err as Error).message.slice(0, 120)}`);
    return undefined;
  }
}
