/**
 * ElevenLabs (https://elevenlabs.io): expressive voices, voices made from a
 * description, its voice library, and sound effects made from a text. The
 * key is the reader's own; it is only sent to ElevenLabs. The iPhone app
 * calls through the phone's network stack (no CORS); the website uses fetch.
 */
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { logWarn } from './log';

const BASE = 'https://api.elevenlabs.io';

export type ElevenErrorCode = 'auth' | 'quota' | 'busy' | 'slots' | 'invalid' | 'network' | 'other';

export class ElevenError extends Error {
  constructor(
    message: string,
    readonly code: ElevenErrorCode,
    readonly status = 0,
  ) {
    super(message);
    this.name = 'ElevenError';
  }
}

interface Raw {
  status: number;
  text?: string;
  bytes?: Uint8Array;
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function send(
  key: string,
  method: 'GET' | 'POST',
  path: string,
  options: { body?: unknown; binary?: boolean; signal?: AbortSignal } = {},
): Promise<Raw> {
  const headers: Record<string, string> = { 'xi-api-key': key.trim(), Accept: options.binary ? 'audio/mpeg' : 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const url = `${BASE}${path}`;
  try {
    if (Capacitor.isNativePlatform()) {
      const res = await CapacitorHttp.request({
        url,
        method,
        headers,
        data: options.body,
        responseType: options.binary ? 'arraybuffer' : 'text',
        connectTimeout: 30_000,
        readTimeout: 120_000,
      });
      if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      if (options.binary && res.status < 300 && typeof res.data === 'string') return { status: res.status, bytes: base64ToBytes(res.data) };
      // An error answer asked as bytes comes back as base64 too: read as text.
      let text = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
      if (options.binary && typeof res.data === 'string') {
        try {
          text = new TextDecoder().decode(base64ToBytes(res.data));
        } catch {
          /* kept as is */
        }
      }
      return { status: res.status, text };
    }
    const res = await fetch(url, {
      method,
      headers,
      signal: options.signal,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    if (options.binary && res.ok) return { status: res.status, bytes: new Uint8Array(await res.arrayBuffer()) };
    return { status: res.status, text: await res.text() };
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ElevenError(`ElevenLabs injoignable : ${(err as Error).message}`, 'network');
  }
}

/** The reason ElevenLabs gives, in a code the app acts on. */
export function errorOf(status: number, text = ''): ElevenError {
  let message = text.slice(0, 300);
  let status_ = '';
  try {
    const body = JSON.parse(text) as { detail?: unknown };
    const detail = body.detail;
    if (typeof detail === 'string') message = detail;
    else if (detail && typeof detail === 'object' && !Array.isArray(detail)) {
      const d = detail as { status?: string; message?: string };
      status_ = d.status ?? '';
      message = d.message ?? message;
    } else if (Array.isArray(detail)) message = detail.map((d) => (d as { msg?: string }).msg ?? '').join(' ; ') || message;
  } catch {
    /* not JSON */
  }
  const low = `${status_} ${message}`.toLowerCase();
  let code: ElevenErrorCode = 'other';
  if (/quota|credits|character limit|insufficient/.test(low)) code = 'quota';
  else if (/voice_limit|voice limit|slots|maximum amount of custom voices/.test(low)) code = 'slots';
  else if (status === 401 || status === 403 || /invalid_api_key|api key/.test(low)) code = 'auth';
  else if (status === 429 || /too_many|concurrent|rate/.test(low)) code = 'busy';
  else if (status === 400 || status === 422) code = 'invalid';
  return new ElevenError(`ElevenLabs (${status}) : ${message || 'erreur'}`, code, status);
}

async function json<T>(key: string, method: 'GET' | 'POST', path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await send(key, method, path, { body, signal });
  if (res.status >= 300) throw errorOf(res.status, res.text);
  try {
    return JSON.parse(res.text ?? 'null') as T;
  } catch {
    throw new ElevenError('Réponse ElevenLabs illisible', 'other', res.status);
  }
}

async function audio(key: string, path: string, body: unknown, signal?: AbortSignal): Promise<Uint8Array> {
  let tries = 0;
  for (;;) {
    const res = await send(key, 'POST', path, { body, binary: true, signal });
    if (res.status < 300 && res.bytes && res.bytes.length > 0) return res.bytes;
    const err = errorOf(res.status, res.text);
    // Too many requests at once (2 on the free plan): a short wait, then again.
    if (err.code === 'busy' && tries < 3) {
      tries++;
      await new Promise((r) => setTimeout(r, 1200 * tries));
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      continue;
    }
    throw err;
  }
}

// --- account ----------------------------------------------------------------

export interface Credits {
  used: number;
  limit: number;
  left: number;
  resetAt?: number;
  voiceLimit: number;
  voiceSlotsUsed: number;
  tier: string;
}

export async function credits(key: string, signal?: AbortSignal): Promise<Credits> {
  const s = await json<{
    character_count?: number;
    character_limit?: number;
    next_character_count_reset_unix?: number | null;
    voice_limit?: number;
    voice_slots_used?: number;
    tier?: string;
  }>(key, 'GET', '/v1/user/subscription', undefined, signal);
  const used = s.character_count ?? 0;
  const limit = s.character_limit ?? 0;
  return {
    used,
    limit,
    left: Math.max(0, limit - used),
    resetAt: s.next_character_count_reset_unix ? s.next_character_count_reset_unix * 1000 : undefined,
    voiceLimit: s.voice_limit ?? 0,
    voiceSlotsUsed: s.voice_slots_used ?? 0,
    tier: s.tier ?? '',
  };
}

export interface ElevenModel {
  id: string;
  name: string;
}

/** Text-to-speech models of the account. */
export async function listTtsModels(key: string): Promise<ElevenModel[]> {
  const list = await json<{ model_id: string; name?: string; can_do_text_to_speech?: boolean }[]>(key, 'GET', '/v1/models');
  return (Array.isArray(list) ? list : [])
    .filter((m) => m.can_do_text_to_speech !== false && !/sts|ttv|sound|music|scribe/i.test(m.model_id))
    .map((m) => ({ id: m.model_id, name: m.name ?? m.model_id }));
}

/** Most expressive first: these take the delivery tags ([whispers], [angry]…). */
const PREFERRED_MODELS = ['eleven_v4', 'eleven_v3', 'eleven_v4_turbo', 'eleven_multilingual_v2', 'eleven_flash_v2_5'];

export function bestModel(available: string[]): string {
  return PREFERRED_MODELS.find((m) => available.includes(m)) ?? available[0] ?? 'eleven_multilingual_v2';
}

/** Models that understand delivery tags such as [whispers] or [laughs]. */
export function takesTags(model: string): boolean {
  return /eleven_v[3-9]/.test(model);
}

/** Models that take a language code (not the multilingual v2 family). */
function takesLanguage(model: string): boolean {
  return !/multilingual/.test(model);
}

// --- voices -----------------------------------------------------------------

export interface ElevenVoice {
  id: string;
  name: string;
  category?: string;
  gender?: string;
  age?: string;
  accent?: string;
  description?: string;
  useCase?: string;
  previewUrl?: string;
}

function labelsOf(raw: { labels?: Record<string, string> | null; description?: string | null }): Partial<ElevenVoice> {
  const l = raw.labels ?? {};
  return {
    gender: l.gender,
    age: l.age,
    accent: l.accent,
    description: l.description ?? l.descriptive ?? raw.description ?? undefined,
    useCase: l.use_case ?? l.usecase,
  };
}

/** The voices of the account (premade ones, made or added by the reader). */
export async function myVoices(key: string): Promise<ElevenVoice[]> {
  const out: ElevenVoice[] = [];
  let token: string | undefined;
  for (let i = 0; i < 4; i++) {
    const q = new URLSearchParams({ page_size: '100' });
    if (token) q.set('next_page_token', token);
    const page = await json<{
      voices?: { voice_id: string; name?: string; category?: string; labels?: Record<string, string>; description?: string; preview_url?: string }[];
      has_more?: boolean;
      next_page_token?: string | null;
    }>(key, 'GET', `/v2/voices?${q}`);
    for (const v of page.voices ?? []) {
      out.push({ id: v.voice_id, name: v.name ?? v.voice_id, category: v.category, previewUrl: v.preview_url, ...labelsOf(v) });
    }
    if (!page.has_more || !page.next_page_token) break;
    token = page.next_page_token;
  }
  return out;
}

export interface LibraryVoice extends ElevenVoice {
  publicOwnerId: string;
  language?: string;
}

/** ElevenLabs' public voice library, filtered. */
export async function searchLibrary(
  key: string,
  filter: { search?: string; gender?: string; age?: string; language?: string },
): Promise<LibraryVoice[]> {
  const q = new URLSearchParams({ page_size: '30' });
  if (filter.search?.trim()) q.set('search', filter.search.trim());
  if (filter.gender) q.set('gender', filter.gender);
  if (filter.age) q.set('age', filter.age);
  if (filter.language) q.set('language', filter.language);
  const res = await json<{
    voices?: {
      public_owner_id: string;
      voice_id: string;
      name?: string;
      preview_url?: string;
      gender?: string;
      age?: string;
      accent?: string;
      descriptive?: string;
      description?: string;
      use_case?: string;
      language?: string;
      category?: string;
    }[];
  }>(key, 'GET', `/v1/shared-voices?${q}`);
  return (res.voices ?? []).map((v) => ({
    id: v.voice_id,
    publicOwnerId: v.public_owner_id,
    name: v.name ?? v.voice_id,
    previewUrl: v.preview_url,
    gender: v.gender,
    age: v.age,
    accent: v.accent,
    description: v.descriptive ?? v.description,
    useCase: v.use_case,
    language: v.language,
    category: v.category,
  }));
}

/** Adds a library voice to the account (it takes a voice slot); returns its id there. */
export async function addLibraryVoice(key: string, voice: LibraryVoice, name: string): Promise<string> {
  const res = await json<{ voice_id?: string }>(
    key,
    'POST',
    `/v1/voices/add/${encodeURIComponent(voice.publicOwnerId)}/${encodeURIComponent(voice.id)}`,
    { new_name: name.slice(0, 80) },
  );
  return res.voice_id ?? voice.id;
}

export interface DesignedVoice {
  generatedId: string;
  /** Data URL of the sample, to be heard before keeping it. */
  sample: string;
}

/** Three voices made from a description ("young man, arrogant, deep voice"), to listen to. */
export async function designVoices(key: string, description: string, text?: string): Promise<{ previews: DesignedVoice[]; text: string }> {
  const sampleText = text && text.length >= 100 ? text.slice(0, 1000) : undefined;
  const res = await json<{ previews?: { generated_voice_id: string; audio_base_64: string; media_type?: string }[]; text?: string }>(
    key,
    'POST',
    '/v1/text-to-voice/design?output_format=mp3_44100_64',
    {
      voice_description: description.slice(0, 1000),
      model_id: 'eleven_ttv_v3',
      ...(sampleText ? { text: sampleText } : { auto_generate_text: true }),
    },
  );
  return {
    text: res.text ?? '',
    previews: (res.previews ?? []).map((p) => ({
      generatedId: p.generated_voice_id,
      sample: `data:${p.media_type || 'audio/mpeg'};base64,${p.audio_base_64}`,
    })),
  };
}

/** Keeps a designed voice in the account (it takes a voice slot); returns its id. */
export async function keepDesignedVoice(key: string, name: string, description: string, generatedId: string): Promise<string> {
  const res = await json<{ voice_id: string }>(key, 'POST', '/v1/text-to-voice', {
    voice_name: name.slice(0, 80),
    voice_description: description.slice(0, 1000),
    generated_voice_id: generatedId,
  });
  return res.voice_id;
}

// --- speech and sounds --------------------------------------------------------

export interface SpeechOptions {
  model: string;
  /** ISO 639-1 code of the text ("fr"). */
  language?: string;
  /** 0.7 to 1.2. */
  speed?: number;
  /** Lower is more expressive. */
  stability?: number;
}

/** One line said by a voice, as MP3 bytes. */
export function speech(key: string, voiceId: string, text: string, o: SpeechOptions, signal?: AbortSignal): Promise<Uint8Array> {
  const language = o.language?.split(/[-_]/)[0];
  return audio(
    key,
    `/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_64`,
    {
      text,
      model_id: o.model,
      ...(language && takesLanguage(o.model) ? { language_code: language } : {}),
      voice_settings: {
        stability: o.stability ?? 0.5,
        similarity_boost: 0.75,
        use_speaker_boost: true,
        speed: Math.min(1.2, Math.max(0.7, o.speed ?? 1)),
      },
    },
    signal,
  );
}

/** A sound made from its description, as MP3 bytes. */
export async function soundEffect(
  key: string,
  prompt: string,
  o: { duration?: number; loop?: boolean },
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const body = (model: string) => ({
    text: prompt,
    model_id: model,
    prompt_influence: 0.45,
    ...(o.duration ? { duration_seconds: Math.min(30, Math.max(0.5, o.duration)) } : {}),
    ...(o.loop ? { loop: true } : {}),
  });
  try {
    return await audio(key, '/v1/sound-generation?output_format=mp3_44100_64', body('eleven_text_to_sound_v3'), signal);
  } catch (err) {
    // An account without the newer model: the previous one.
    if (!(err instanceof ElevenError) || err.code !== 'invalid') throw err;
    logWarn('voix', `Bruitage : modèle v3 refusé, essai avec v2 (${err.message.slice(0, 80)})`);
    return audio(key, '/v1/sound-generation?output_format=mp3_44100_64', body('eleven_text_to_sound_v2'), signal);
  }
}
