/**
 * Google Cloud's voices (Text-to-Speech, "Chirp 3: HD"): human voices that
 * act what they read from its words and punctuation, free up to a million
 * characters a month with the reader's own key. With them, reading aloud
 * has four voices: the narrator's (as it was), the hero's, one for every
 * woman and one for every man (voiceRoles), each chosen by ear.
 */
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { getSettings } from './settings';
import { pause } from './wait';

const BASE = 'https://texttospeech.googleapis.com/v1';

export class GoogleError extends Error {
  constructor(
    message: string,
    /**
     * auth: key refused or API not enabled; quota: too many requests in a
     * minute; limit: the month's free characters are used up (never paid);
     * other: no network, Google out of order.
     */
    public code: 'auth' | 'quota' | 'limit' | 'other',
    public status = 0,
  ) {
    super(message);
    this.name = 'GoogleError';
  }
}

export function googleKey(): string {
  return (getSettings().google?.apiKey ?? '').trim();
}

/** Google's locale for a language ("fr" → "fr-FR"). */
export function googleLocale(lang: string): string {
  const base = lang.toLowerCase().split(/[-_]/)[0];
  const known: Record<string, string> = {
    fr: 'fr-FR',
    en: 'en-US',
    es: 'es-ES',
    pt: 'pt-BR',
    de: 'de-DE',
    it: 'it-IT',
    ja: 'ja-JP',
    ko: 'ko-KR',
    zh: 'cmn-CN',
    ar: 'ar-XA',
    hi: 'hi-IN',
    id: 'id-ID',
    nl: 'nl-NL',
    pl: 'pl-PL',
    ru: 'ru-RU',
    th: 'th-TH',
    tr: 'tr-TR',
    vi: 'vi-VN',
  };
  return known[base] ?? `${base}-${base.toUpperCase()}`;
}

/** A voice of Chirp 3: HD, by its short name ("Fenrir"). */
export interface GoogleVoice {
  name: string;
  gender: 'male' | 'female';
  /** How it sounds, as Google describes it. */
  style: string;
}

/** Chirp 3: HD's voices (each speaks every language it has). */
export const CHIRP_VOICES: GoogleVoice[] = [
  { name: 'Fenrir', gender: 'male', style: 'excité' },
  { name: 'Puck', gender: 'male', style: 'enjoué' },
  { name: 'Orus', gender: 'male', style: 'ferme' },
  { name: 'Charon', gender: 'male', style: 'posé' },
  { name: 'Algenib', gender: 'male', style: 'rocailleux' },
  { name: 'Iapetus', gender: 'male', style: 'clair' },
  { name: 'Umbriel', gender: 'male', style: 'détendu' },
  { name: 'Algieba', gender: 'male', style: 'doux' },
  { name: 'Alnilam', gender: 'male', style: 'ferme' },
  { name: 'Achird', gender: 'male', style: 'amical' },
  { name: 'Enceladus', gender: 'male', style: 'soufflé' },
  { name: 'Rasalgethi', gender: 'male', style: 'informatif' },
  { name: 'Sadachbia', gender: 'male', style: 'vif' },
  { name: 'Sadaltager', gender: 'male', style: 'savant' },
  { name: 'Schedar', gender: 'male', style: 'égal' },
  { name: 'Zubenelgenubi', gender: 'male', style: 'décontracté' },
  { name: 'Leda', gender: 'female', style: 'jeune' },
  { name: 'Kore', gender: 'female', style: 'ferme' },
  { name: 'Aoede', gender: 'female', style: 'légère' },
  { name: 'Zephyr', gender: 'female', style: 'lumineuse' },
  { name: 'Autonoe', gender: 'female', style: 'lumineuse' },
  { name: 'Callirrhoe', gender: 'female', style: 'détendue' },
  { name: 'Despina', gender: 'female', style: 'douce' },
  { name: 'Erinome', gender: 'female', style: 'claire' },
  { name: 'Laomedeia', gender: 'female', style: 'enjouée' },
  { name: 'Achernar', gender: 'female', style: 'tendre' },
  { name: 'Gacrux', gender: 'female', style: 'mûre' },
  { name: 'Pulcherrima', gender: 'female', style: 'directe' },
  { name: 'Vindemiatrix', gender: 'female', style: 'calme' },
  { name: 'Sulafat', gender: 'female', style: 'chaleureuse' },
];

/** The voices given to the hero, the women and the men until the reader chooses others. */
export const DEFAULT_ROLES = { hero: 'Fenrir', women: 'Leda', men: 'Orus' } as const;

export type VoiceRole = keyof typeof DEFAULT_ROLES;

/** The voice of a role: the reader's choice, else the default one. */
export function roleVoice(role: VoiceRole): string {
  const chosen = getSettings().google?.[role];
  return chosen && CHIRP_VOICES.some((v) => v.name === chosen) ? chosen : DEFAULT_ROLES[role];
}

/** Calm voices for the narration, when the narrator's own cannot speak. */
const NARRATORS = ['Charon', 'Schedar', 'Vindemiatrix', 'Gacrux'];

/** The narrator's, for the time their own voice cannot speak: one no character has. */
export function narratorVoice(): string {
  const taken = (Object.keys(DEFAULT_ROLES) as VoiceRole[]).map(roleVoice);
  return NARRATORS.find((v) => !taken.includes(v)) ?? NARRATORS[0];
}

/** The full name of a voice in a language ("fr-FR-Chirp3-HD-Fenrir"). */
export function voiceId(voice: string, lang: string): string {
  return `${googleLocale(lang)}-Chirp3-HD-${voice}`;
}

/** How fast a line is said, from how it is acted (Chirp 3: HD acts from the words; the pace follows the tags). */
export function paceOf(tags: string | undefined, rate: number): number {
  let pace = rate;
  if (tags && /shouting|angry|excited|panicked|scared|frantic/.test(tags)) pace *= 1.08;
  else if (tags && /sad|whispers|softly|tired|crying|hesitant|pained/.test(tags)) pace *= 0.92;
  return Math.round(Math.min(1.6, Math.max(0.7, pace)) * 100) / 100;
}

/** Characters Google gives free each month with Chirp 3: HD voices (beyond them, $30 a million). */
export const FREE_CHARS = 1_000_000;
/** What the app lets itself use each month: well under the free characters, so nothing is ever paid. */
export const MONTH_LIMIT = 900_000;
const USAGE_KEY = 'webtrad.google.usage.v1';

/** The month as Google bills it, in Pacific time ("2026-12"): the count starts again when Google's does. */
export function billingMonth(now = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit' }).formatToParts(now);
    const year = parts.find((p) => p.type === 'year')?.value;
    const month = parts.find((p) => p.type === 'month')?.value;
    if (year && month) return `${year}-${month}`;
  } catch {
    // No time zones: eight hours behind UTC (a reset a little late is always safe).
  }
  const late = new Date(now.getTime() - 8 * 3_600_000);
  return `${late.getUTCFullYear()}-${String(late.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** The characters sent to Google this month, and how many are left before the app stops. */
export function googleUsage(now = new Date()): { used: number; limit: number; left: number } {
  let used = 0;
  try {
    const saved = JSON.parse(localStorage.getItem(USAGE_KEY) ?? 'null') as { month?: string; chars?: number } | null;
    if (saved?.month === billingMonth(now) && typeof saved.chars === 'number') used = saved.chars;
  } catch {
    // Nothing counted yet.
  }
  return { used, limit: MONTH_LIMIT, left: Math.max(0, MONTH_LIMIT - used) };
}

/** The month's free characters are used up: Google's voices rest until the next month. */
export function googleLimitReached(now = new Date()): boolean {
  return googleUsage(now).left <= 0;
}

/**
 * Counts the characters of a request before it is sent (Google counts every
 * character, spaces too; a refused request is counted all the same), and
 * refuses it when it would go past the month's limit.
 */
function spend(chars: number): void {
  const { used, left } = googleUsage();
  if (chars > left) throw new GoogleError(`Limite gratuite du mois atteinte (${used.toLocaleString('fr-FR')} caractères sur ${MONTH_LIMIT.toLocaleString('fr-FR')})`, 'limit');
  localStorage.setItem(USAGE_KEY, JSON.stringify({ month: billingMonth(), chars: used + chars }));
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function errorOf(status: number, text: string): GoogleError {
  const detail = (/"message"\s*:\s*"([^"]+)"/.exec(text)?.[1] ?? text).slice(0, 200);
  if (status === 401 || status === 403 || (status === 400 && /API key|api key|PERMISSION|disabled|not been used/i.test(text)))
    return new GoogleError(`Google a refusé la clé (${status}) : ${detail}`, 'auth', status);
  if (status === 429) return new GoogleError(`Limite de Google atteinte (${status}) : ${detail}`, 'quota', status);
  return new GoogleError(`Voix Google (${status}) : ${detail || 'erreur'}`, 'other', status);
}

async function post(url: string, body: unknown, signal?: AbortSignal): Promise<{ status: number; text: string }> {
  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.request({
      url,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      data: body,
      responseType: 'text',
      connectTimeout: 20_000,
      readTimeout: 60_000,
    });
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return { status: res.status, text: typeof res.data === 'string' ? res.data : JSON.stringify(res.data) };
  }
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  return { status: res.status, text: await res.text() };
}

/**
 * Is the key accepted for the voices? Asks for their list, which uses none
 * of the month's characters. Rejects with what Google answers when it is
 * not (a key of another project, the service not enabled there…).
 */
export async function checkGoogleKey(key = googleKey()): Promise<void> {
  const url = `${BASE}/voices?languageCode=fr-FR&key=${encodeURIComponent(key)}`;
  let status: number;
  let text: string;
  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.request({ url, method: 'GET', responseType: 'text', connectTimeout: 20_000, readTimeout: 20_000 });
    status = res.status;
    text = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
  } else {
    const res = await fetch(url);
    status = res.status;
    text = await res.text();
  }
  if (status >= 300) throw errorOf(status, text);
}

/** Speaking rates refused by the voice (then it is asked without one). */
let paceRefused = false;

/** Too many requests: Google's voices rest a minute (twice as long each time it is refused again), then speak again. */
let restUntil = 0;
let rests = 0;
const REST_MS = 60_000;
const REST_MAX_MS = 600_000;

export function googleResting(now = Date.now()): boolean {
  return now < restUntil;
}

/** Waits before asking again for a line that failed (a cut in the network, Google busy). */
const AGAIN_MS = [800, 2500];

/**
 * One line said by a Chirp 3: HD voice, as MP3 bytes. A request that fails
 * is made again (each counted among the month's characters): one lost
 * answer had the line said by another voice, and one "too many requests"
 * took Google's voices away for the rest of the chapter.
 */
export async function googleSpeech(text: string, voice: string, lang: string, pace = 1, key = googleKey(), signal?: AbortSignal): Promise<Uint8Array> {
  if (!key) throw new GoogleError('Pas de clé Google', 'auth');
  for (let tries = 0; ; tries++) {
    try {
      const bytes = await synthesizeOnce(text, voice, lang, pace, key, signal);
      rests = 0;
      return bytes;
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      const error = err instanceof GoogleError ? err : new GoogleError(`Google injoignable : ${(err as Error).message}`, 'other');
      const again = error.code === 'quota' || (error.code === 'other' && (error.status === 0 || error.status === 408 || error.status >= 500 || error.status === 200));
      if (again && tries < AGAIN_MS.length) {
        await pause(AGAIN_MS[tries], signal);
        continue;
      }
      if (error.code === 'quota') {
        restUntil = Date.now() + Math.min(REST_MAX_MS, REST_MS * 2 ** rests);
        rests++;
      }
      throw error;
    }
  }
}

async function synthesizeOnce(text: string, voice: string, lang: string, pace: number, key: string, signal?: AbortSignal): Promise<Uint8Array> {
  const url = `${BASE}/text:synthesize?key=${encodeURIComponent(key)}`;
  const body = (withPace: boolean) => ({
    input: { text },
    voice: { languageCode: googleLocale(lang), name: voiceId(voice, lang) },
    audioConfig: { audioEncoding: 'MP3', ...(withPace && pace !== 1 ? { speakingRate: pace } : {}) },
  });
  spend(text.length);
  let res = await post(url, body(!paceRefused), signal);
  if (res.status === 400 && !paceRefused && pace !== 1 && /speaking.?rate|speakingRate/i.test(res.text)) {
    paceRefused = true;
    spend(text.length);
    res = await post(url, body(false), signal);
  }
  if (res.status >= 300) throw errorOf(res.status, res.text);
  const audio = (JSON.parse(res.text) as { audioContent?: string }).audioContent;
  if (!audio) throw new GoogleError('Voix Google : réponse sans son', 'other', res.status);
  return base64ToBytes(audio);
}
