/**
 * The "direction" of a page read aloud like an anime dub, asked to the AI
 * once per page and kept with it: who says each text and how (ElevenLabs
 * delivery tags such as [angry] or [whispers]), the sounds of the actions
 * drawn, and the background ambience. With an AI that reads images, the
 * page is sent with each text numbered next to its bubble (as for the
 * speakers, speakers.ts); with a text-only AI, the lines alone; without AI,
 * the punctuation gives the tone.
 */
import { castOf, charactersFor, isNarrator, rememberSpeakers, speakerKey, updateMember } from './cast';
import { getPage, patchPage } from './db';
import { context2d, createCanvas, decodeImage } from './image';
import { logInfo, logWarn } from './log';
import { visionEnabled } from './pipeline';
import { getSettings } from './settings';
import { AMBIENCES, SOUNDS, ambienceId, soundId } from './sfx';
import { readable } from './speakers';
import { chat, parseJsonAnswer, speakerOf } from './translate/llm';
import type { Bubble, Chapter, Page, PageDirection, SoundCue } from './types';

/** Raised when the direction asked changes: pages are directed again. */
export const DIRECTION_V = 1;

/** Longest side of an image sent to the AI. */
const MAX_SIDE = 1536;
/** At most this many sounds for one image (a page is not a sound collage). */
const MAX_SOUNDS = 4;

/** Delivery tags ElevenLabs' expressive models understand. */
export const TAGS = [
  'angry', 'shouting', 'whispers', 'sighs', 'laughs', 'chuckles', 'crying', 'sad', 'nervous', 'scared', 'excited',
  'happy', 'sarcastic', 'cold', 'surprised', 'panting', 'softly', 'hesitant', 'serious', 'confident', 'teasing',
  'embarrassed', 'pained', 'desperate', 'gasps', 'determined', 'curious', 'mischievously', 'tired', 'frustrated',
];

/** The tags of an answer, cleaned: known ones, at most three, "[a] [b]". */
export function cleanTags(raw: unknown): string | undefined {
  if (typeof raw !== 'string' && !Array.isArray(raw)) return undefined;
  const text = Array.isArray(raw) ? raw.join(' ') : raw;
  const found: string[] = [];
  for (const m of text.toLowerCase().matchAll(/\[?([a-z][a-z ]{1,20}?)\]?(?=[\s,\]]|$)/g)) {
    const tag = m[1].trim();
    if (TAGS.includes(tag) && !found.includes(tag)) found.push(tag);
    if (found.length === 3) break;
  }
  return found.length > 0 ? found.map((t) => `[${t}]`).join(' ') : undefined;
}

/** The tone of a line from its punctuation alone (no AI). */
export function tagsFromText(text: string, kind?: Bubble['kind']): string | undefined {
  const t = text.trim();
  const letters = t.replace(/[^\p{L}]/gu, '');
  const tags: string[] = [];
  if (kind === 'thought') tags.push('softly');
  if (/!{2,}|!\?|\?!/.test(t) || (letters.length > 3 && letters === letters.toLocaleUpperCase() && /!/.test(t))) tags.push('shouting');
  else if (/\?!|!\?/.test(t)) tags.push('surprised');
  if (/(ha|hi|he){2,}|lol|mdr/i.test(t)) tags.push('laughs');
  if (/(…|\.\.\.)\s*$/.test(t) || /^(…|\.\.\.)/.test(t)) tags.push('hesitant');
  return tags.length > 0 ? tags.slice(0, 2).map((x) => `[${x}]`).join(' ') : undefined;
}

export function needsDirection(page: Page): boolean {
  return page.status === 'done' && (!page.direction || page.direction.v < DIRECTION_V);
}

/** An AI is set (key and address): it can direct with the texts. */
function aiConfigured(): boolean {
  const llm = getSettings().llm;
  return llm.baseUrl.trim() !== '' && llm.model.trim() !== '' && (llm.apiKey.trim() !== '' || /localhost|127\.0\.0\.1/.test(llm.baseUrl));
}

const pending = new Map<string, Promise<Page>>();

/** The page with its direction, asked when missing (once at a time per page). */
export function ensureDirection(page: Page, chapter: Chapter, signal?: AbortSignal): Promise<Page> {
  if (!needsDirection(page)) return Promise.resolve(page);
  let job = pending.get(page.id);
  if (!job) {
    job = directPage(page, chapter, signal).finally(() => pending.delete(page.id));
    pending.set(page.id, job);
  }
  return job;
}

interface Answer {
  ambience?: unknown;
  lines?: unknown[];
  items?: unknown[];
  sounds?: unknown[];
}

interface LineAnswer {
  id?: unknown;
  speaker?: unknown;
  gender?: unknown;
  kind?: unknown;
  age?: unknown;
  voice?: unknown;
  tags?: unknown;
}

const PROMPT = (vision: boolean) => `You are the director of an anime dub (voice acting and sound design). You get ${
  vision ? 'an image of a manga, manhwa or webtoon page where each text has a red number next to its bubble' : 'the texts of a manga, manhwa or webtoon page, in reading order'
}, and the lines to be spoken (already translated). For each numbered text, say who says it and how it is said; then list what is heard.
- "speaker": the character's name when the story gives it, else a short description of how they look that you would give again on every page ("masked man", "pink-haired nurse"). Reuse the labels of the list of characters for the same people. "narrator" for narration boxes, "sign" for written text in the scenery.
- "gender": "male", "female" or "unknown". "age": "child", "teen", "young adult", "adult" or "old".
- "voice": for a character not in the list, a short English description of the voice an anime dub would give them (age, timbre, personality: "young man, calm, deep voice, slightly arrogant"); else "".
- "tags": how the line is acted, 0 to 3 of: ${TAGS.map((t) => `[${t}]`).join(' ')}. Read the faces and the situation: a calm line gets none.
- "sounds": the sounds of the actions ${vision ? 'drawn' : 'happening'} on the page (hits, steps, doors, phones, explosions…), at most ${MAX_SOUNDS}, never for speech itself; "before": the number of the text the sound comes just before (0: after the last text). Only ids of this list: ${Object.keys(SOUNDS).join(', ')}.
- "ambience": the background of the scene, one id of this list, or "none" when it is silent or unclear: ${Object.keys(AMBIENCES).join(', ')}.
Answer with JSON only: {"ambience":"...","lines":[{"id":1,"speaker":"...","gender":"male|female|unknown","age":"...","voice":"...","tags":"[...]"}],"sounds":[{"before":1,"sound":"..."}]}`;

/** Strips of the page holding the texts, each text numbered in red beside its bubble. */
async function numberedStrips(page: Page, items: Bubble[]): Promise<{ image: string; items: Bubble[] }[]> {
  const W = page.width;
  const H = page.height;
  const stripH = Math.min(H, Math.round(W * 2.2));
  const out: { image: string; items: Bubble[] }[] = [];
  const bitmap = await decodeImage(page.blob);
  try {
    let left = [...items];
    while (left.length > 0) {
      const first = left[0];
      const top = Math.max(0, Math.min(H - stripH, Math.round(first.y + first.h / 2 - stripH * 0.15)));
      const inStrip = left.filter((b) => b.y + b.h / 2 >= top && b.y + b.h / 2 < top + stripH);
      left = left.filter((b) => !inStrip.includes(b));
      const k = Math.min(1, MAX_SIDE / Math.max(W, stripH));
      const canvas = createCanvas(Math.round(W * k), Math.round(stripH * k));
      const c = context2d(canvas);
      c.drawImage(bitmap.source, 0, top, W, stripH, 0, 0, canvas.width, canvas.height);
      const r = Math.max(10, Math.round(canvas.width * 0.025));
      inStrip.forEach((b, i) => {
        const cy = (b.y + b.h / 2 - top) * k;
        let cx = b.x * k - r * 1.4;
        if (cx < r) cx = (b.x + b.w) * k + r * 1.4;
        c.fillStyle = '#e11d48';
        c.beginPath();
        c.arc(cx, cy, r, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = '#ffffff';
        c.font = `bold ${Math.round(r * 1.3)}px sans-serif`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(String(i + 1), cx, cy + 1);
      });
      out.push({ image: canvas.toDataURL('image/jpeg', 0.85), items: inStrip });
      canvas.width = canvas.height = 0;
    }
  } finally {
    bitmap.close();
  }
  return out;
}

function textsFor(items: Bubble[]): string {
  return items
    .map((b, i) => {
      const who = b.speaker && !isNarrator(b.speaker) ? ` (${b.speaker})` : '';
      const said = b.translation.replace(/\s+/g, ' ').trim();
      const orig = b.original.replace(/\s+/g, ' ').trim();
      return `${i + 1}.${who} ${said}${orig && orig !== said ? `   [original: ${orig}]` : ''}`;
    })
    .join('\n');
}

async function ask(chapter: Chapter, items: Bubble[], image: string | undefined, signal?: AbortSignal): Promise<Answer> {
  const characters = charactersFor(chapter.title);
  const text = (characters ? `Characters so far (reuse these labels):\n${characters}\n\n` : '') + `Texts:\n${textsFor(items)}`;
  const answer = await chat(
    getSettings().llm,
    [
      { role: 'system', content: PROMPT(Boolean(image)) },
      {
        role: 'user',
        content: image ? [{ type: 'text', text }, { type: 'image_url', image_url: { url: image } }] : text,
      },
    ],
    signal,
    3000,
  );
  return parseJsonAnswer<Answer>(answer);
}

/** Reads one answer into the direction (texts numbered from 1 in `items`). */
export function readAnswer(
  answer: Answer,
  items: Bubble[],
  nextFirst: string,
): { lines: Map<string, LineAnswer & { tags?: string }>; sounds: SoundCue[]; ambience?: string } {
  const lines = new Map<string, LineAnswer & { tags?: string }>();
  for (const raw of answer.lines ?? answer.items ?? []) {
    const item = raw as LineAnswer;
    const b = items[Number(item.id) - 1];
    if (b) lines.set(b.id, { ...item, tags: cleanTags(item.tags) });
  }
  const sounds: SoundCue[] = [];
  for (const raw of answer.sounds ?? []) {
    const s = raw as { before?: unknown; sound?: unknown };
    const sound = soundId(s.sound);
    if (!sound) continue;
    const n = Number(s.before);
    const before = n >= 1 && items[n - 1] ? items[n - 1].id : nextFirst;
    if (!sounds.some((x) => x.before === before && x.sound === sound)) sounds.push({ before, sound });
    if (sounds.length >= MAX_SOUNDS) break;
  }
  return { lines, sounds, ambience: ambienceId(answer.ambience) };
}

async function directPage(page: Page, chapter: Chapter, signal?: AbortSignal): Promise<Page> {
  const items = readable(page.bubbles, chapter.layout);
  const direction: PageDirection = { v: DIRECTION_V, lines: {}, sounds: [] };
  const found = new Map<string, LineAnswer & { tags?: string }>();
  if (items.length > 0 && aiConfigured()) {
    try {
      if (visionEnabled()) {
        const strips = await numberedStrips(page, items);
        for (const [i, strip] of strips.entries()) {
          if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
          const nextFirst = strips[i + 1]?.items[0]?.id ?? '';
          const got = readAnswer(await ask(chapter, strip.items, strip.image, signal), strip.items, nextFirst);
          got.lines.forEach((v, k) => found.set(k, v));
          direction.sounds.push(...got.sounds);
          direction.ambience ??= got.ambience;
        }
      } else {
        const got = readAnswer(await ask(chapter, items, undefined, signal), items, '');
        got.lines.forEach((v, k) => found.set(k, v));
        direction.sounds.push(...got.sounds);
        direction.ambience = got.ambience;
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      logWarn('voix', `Mise en scène de la page ${page.index + 1} impossible, ton deviné : ${(err as Error).message.slice(0, 120)}`);
    }
  }
  for (const b of items) {
    const tags = found.get(b.id)?.tags ?? (found.size === 0 ? tagsFromText(b.translation, b.kind) : undefined);
    direction.lines[b.id] = tags ? { tags } : {};
  }
  // Saved on the latest copy of the page (the reader may have edited it meanwhile).
  const fresh = (await getPage(page.id)) ?? page;
  const bubbles = fresh.bubbles.map((b) => {
    const f = found.get(b.id);
    if (!f) return b;
    const who = speakerOf(f);
    // What the AI said before (when translating) is kept: it saw the whole page.
    return { ...b, speaker: b.speaker ?? who.speaker, gender: b.gender ?? who.gender, kind: b.kind ?? who.kind ?? 'dialogue' };
  });
  await patchPage(page.id, { bubbles, direction });
  rememberSpeakers(chapter.title, bubbles.filter((b) => found.has(b.id)));
  // How new characters sound, for the voices given to them.
  const cast = castOf(chapter.title);
  for (const f of found.values()) {
    const label = typeof f.speaker === 'string' ? f.speaker : '';
    if (!label || isNarrator(label)) continue;
    const key = speakerKey(label);
    const member = cast.find((m) => m.key === key);
    const voice = typeof f.voice === 'string' ? f.voice.trim().slice(0, 200) : '';
    const age = typeof f.age === 'string' ? f.age.trim().slice(0, 20) : '';
    if (member && (member.voiceDesc || !voice) && (member.age || !age)) continue;
    updateMember(chapter.title, key, { ...(voice && !member?.voiceDesc ? { voiceDesc: voice } : {}), ...(age && !member?.age ? { age } : {}) }, label);
  }
  logInfo('voix', `Mise en scène de la page ${page.index + 1}`, {
    sons: direction.sounds.map((s) => s.sound).join(', ') || 'aucun',
    ambiance: direction.ambience ?? '—',
    tons: Object.values(direction.lines).filter((l) => l.tags).length,
  });
  return { ...fresh, bubbles, direction };
}
