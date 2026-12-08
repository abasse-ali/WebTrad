/**
 * NVIDIA Magpie TTS Multilingual (build.nvidia.com), free with the NVIDIA key
 * already used for the AI: natural voices with acted variants (angry, sad,
 * fearful, happy, calm…), French included. Called over HTTP on NVIDIA's
 * hosted function; the iPhone app goes through the phone's network stack.
 */
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { getSettings } from './settings';

const BASE = 'https://877104f7-e885-42b9-8de8-f6e4c6303969.invocation.api.nvcf.nvidia.com';
export const MAGPIE_RATE = 22050;

export class MagpieError extends Error {
  constructor(
    message: string,
    readonly code: 'auth' | 'busy' | 'other',
    readonly status = 0,
  ) {
    super(message);
    this.name = 'MagpieError';
  }
}

/** The NVIDIA key: the one given for the voices, else the one of the AI settings. */
export function nvidiaKey(): string {
  const s = getSettings();
  if (s.ttsNvidiaKey?.trim()) return s.ttsNvidiaKey.trim();
  if (s.llm.preset === 'nvidia' && s.llm.apiKey.trim()) return s.llm.apiKey.trim();
  return s.llm.saved?.nvidia?.apiKey?.trim() ?? '';
}

/** Magpie's locale for a target language ("fr" → "fr-FR"), undefined when it has no voice for it. */
export function magpieLocale(lang: string): string | undefined {
  const base = lang.toLowerCase().split(/[-_]/)[0];
  const map: Record<string, string> = {
    fr: 'fr-FR',
    en: 'en-US',
    es: 'es-US',
    de: 'de-DE',
    it: 'it-IT',
    zh: 'zh-CN',
    ja: 'ja-JP',
    vi: 'vi-VN',
    hi: 'hi-IN',
  };
  return map[base];
}

/** Genders of Magpie's speakers (the same names in every language). */
export const SPEAKER_GENDER: Record<string, 'male' | 'female'> = {
  Aria: 'female',
  Isabela: 'female',
  Louise: 'female',
  Mia: 'female',
  Sofia: 'female',
  Diego: 'male',
  Jason: 'male',
  Leo: 'male',
  Pascal: 'male',
  Ray: 'male',
};

/** Speakers and their acted variants, as documented (used when the list cannot be read). */
const DOCUMENTED: Record<string, string[]> = {
  Aria: ['Angry', 'Calm', 'Fearful', 'Happy', 'Neutral', 'Sad'],
  Diego: ['Angry', 'Calm', 'Disgust', 'Happy', 'Neutral', 'PleasantSurprised'],
  Isabela: ['Angry', 'Calm', 'Fearful', 'Happy', 'Neutral', 'PleasantSurprised', 'Sad'],
  Jason: ['Angry', 'Calm', 'Happy', 'Neutral'],
  Leo: ['Angry', 'Calm', 'Fearful', 'Neutral', 'Sad'],
  Louise: [],
  Mia: ['Angry', 'Calm', 'Happy', 'Neutral', 'Sad'],
  Pascal: ['Angry', 'Calm', 'Disgust', 'Happy', 'Neutral', 'Sad'],
  Ray: ['Angry', 'Calm', 'Fearful', 'Happy', 'Neutral'],
  Sofia: ['Angry', 'Calm', 'Fearful', 'Happy', 'Neutral'],
};

/** Speakers of a locale and their variants: { Aria: ['Angry', …] }. */
export type MagpieVoices = Record<string, string[]>;

/** Reads voice names ("Magpie-Multilingual.FR-FR.Aria.Angry") into speakers and variants for a locale. */
export function voicesOfLocale(names: string[], locale: string): MagpieVoices {
  const out: MagpieVoices = {};
  const tag = `.${locale.toUpperCase()}.`;
  for (const name of names) {
    const i = name.toUpperCase().indexOf(tag);
    if (i < 0) continue;
    const [speaker, emotion] = name.slice(i + tag.length).split('.');
    if (!speaker) continue;
    out[speaker] ??= [];
    if (emotion && !out[speaker].includes(emotion)) out[speaker].push(emotion);
  }
  return out;
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function errorOf(status: number, text: string): MagpieError {
  const detail = text.slice(0, 200);
  if (status === 401 || status === 403) return new MagpieError(`NVIDIA a refusé la clé (${status})`, 'auth', status);
  if (status === 429 || status === 503) return new MagpieError(`NVIDIA occupé (${status})`, 'busy', status);
  return new MagpieError(`Voix NVIDIA (${status}) : ${detail || 'erreur'}`, 'other', status);
}

let voicesCache: { key: string; names: string[] } | null = null;

/** Every voice name of Magpie (asked once, then kept for the session). */
export async function listVoiceNames(key = nvidiaKey()): Promise<string[]> {
  if (voicesCache?.key === key) return voicesCache.names;
  const url = `${BASE}/v1/audio/list_voices`;
  const headers = { Authorization: `Bearer ${key}`, Accept: 'application/json' };
  let status: number;
  let text: string;
  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.request({ url, method: 'GET', headers, responseType: 'text', connectTimeout: 20_000, readTimeout: 30_000 });
    status = res.status;
    text = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
  } else {
    const res = await fetch(url, { headers });
    status = res.status;
    text = await res.text();
  }
  if (status >= 300) throw errorOf(status, text);
  const names: string[] = [];
  const collect = (v: unknown): void => {
    if (typeof v === 'string') {
      if (/Magpie|\.[A-Z]{2}-[A-Z]{2}\./.test(v)) names.push(v);
    } else if (Array.isArray(v)) v.forEach(collect);
    else if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      const name = o.name ?? o.voice ?? o.voice_id;
      if (typeof name === 'string') names.push(name);
      else Object.values(o).forEach(collect);
    }
  };
  collect(JSON.parse(text));
  voicesCache = { key, names };
  return names;
}

/** Speakers of a language: from NVIDIA's list, else the documented ones. */
export async function speakersFor(lang: string): Promise<MagpieVoices> {
  const locale = magpieLocale(lang);
  if (!locale) return {};
  try {
    const found = voicesOfLocale(await listVoiceNames(), locale);
    if (Object.keys(found).length > 0) return found;
  } catch {
    /* the documented list below */
  }
  return { ...DOCUMENTED };
}

/** Acted variants matching the delivery tags of a line, best first. */
const EMOTIONS: [RegExp, string[]][] = [
  [/angry|shouting|frustrated|determined/, ['Angry']],
  [/sad|crying|pained|desperate|tired|sighs/, ['Sad', 'Calm']],
  [/scared|nervous|panting|gasps|fearful/, ['Fearful', 'Sad']],
  [/surprised|curious/, ['PleasantSurprised', 'Happy']],
  [/happy|laughs|chuckles|excited|teasing|mischievously|confident/, ['Happy']],
  [/sarcastic|cold/, ['Disgust', 'Calm']],
  [/softly|whispers|hesitant|serious|embarrassed/, ['Calm']],
];

/** The full voice name to use for a speaker and the tags of a line. */
export function voiceName(locale: string, speaker: string, variants: string[], tags?: string): string {
  const base = `Magpie-Multilingual.${locale.toUpperCase()}.${speaker}`;
  if (!tags) return base;
  for (const [re, wanted] of EMOTIONS) {
    if (!re.test(tags)) continue;
    const pick = wanted.find((e) => variants.includes(e));
    if (pick) return `${base}.${pick}`;
  }
  return base;
}

/** One line said by Magpie, as WAV bytes (16-bit mono, 22.05 kHz). */
export async function synthesize(text: string, locale: string, voice: string, key = nvidiaKey(), signal?: AbortSignal): Promise<Uint8Array> {
  const fields: Record<string, string> = {
    text,
    language: locale,
    voice,
    encoding: 'LINEAR_PCM',
    sample_rate_hz: String(MAGPIE_RATE),
  };
  const url = `${BASE}/v1/audio/synthesize`;
  for (let tries = 0; ; tries++) {
    let status: number;
    let bytes: Uint8Array | undefined;
    let error = '';
    if (Capacitor.isNativePlatform()) {
      // The form is built here and sent as text (all its fields are text).
      const boundary = `webtrad-${Math.random().toString(36).slice(2)}`;
      const body =
        Object.entries(fields)
          .map(([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`)
          .join('') + `--${boundary}--\r\n`;
      const res = await CapacitorHttp.request({
        url,
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': `multipart/form-data; boundary=${boundary}`, Accept: 'audio/wav' },
        data: body,
        responseType: 'arraybuffer',
        connectTimeout: 20_000,
        readTimeout: 60_000,
      });
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      status = res.status;
      if (typeof res.data === 'string') {
        if (status < 300) bytes = base64ToBytes(res.data);
        else {
          try {
            error = new TextDecoder().decode(base64ToBytes(res.data));
          } catch {
            error = res.data.slice(0, 200);
          }
        }
      }
    } else {
      const form = new FormData();
      for (const [k, v] of Object.entries(fields)) form.append(k, v);
      const res = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form, signal });
      status = res.status;
      if (res.ok) bytes = new Uint8Array(await res.arrayBuffer());
      else error = await res.text();
    }
    if (status < 300 && bytes && bytes.length > 44) return bytes;
    const err = errorOf(status, error);
    if (err.code === 'busy' && tries < 3) {
      await new Promise((r) => setTimeout(r, 1500 * (tries + 1)));
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      continue;
    }
    throw err;
  }
}
