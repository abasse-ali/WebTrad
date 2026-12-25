/**
 * The "direction" of a page read aloud like an anime dub, asked to the AI
 * once per page and kept with it: who says each text and how (ElevenLabs
 * delivery tags such as [angry] or [whispers]), the sounds of the actions
 * drawn, and the background ambience. With an AI that reads images, the
 * page is sent with each text numbered next to its bubble (as for the
 * speakers, speakers.ts); with a text-only AI, the lines alone; without AI,
 * the punctuation gives the tone.
 */
import { castOf, charactersFor, isNarrator, rememberSpeakers, roleOf, sameCharacter, updateMember } from './cast';
import { getPage, patchPage } from './db';
import { logInfo, logWarn } from './log';
import { visionEnabled } from './pipeline';
import { getSettings } from './settings';
import { AMBIENCES, FIGHT, SOUNDS, ambienceId, soundId } from './sfx';
import { knownCharacters, voiceReference } from './sheets';
import { linesBefore, numberedStrips, readable } from './speakers';
import { imageReader, imagesReadable } from './translate/imagereader';
import { SAME_AS_RULE, VOICE_RULES, chat, chorusOf, isImagesOut, parseJsonAnswer, salvageItems, speakerOf } from './translate/llm';
import type { Around, Bubble, Chapter, Page, PageDirection, SoundCue } from './types';
import { aborted, pause, share, type Shared } from './wait';

/**
 * Raised when the direction asked changes: pages are directed again.
 * 2: the tails found on the image are drawn as arrows for the AI, and the
 * texts read from the image are corrected.
 * 3: a page the AI could not direct was kept as directed, its lines said
 * by no one and its reading mistakes left: every page is directed again.
 * 4: the AI is told the known characters of the series and its hero, and
 * that a box in the first person is a character's thought.
 */
export const DIRECTION_V = 4;

/** Times a page the AI could not direct (or not wholly) is asked again, and the wait between. */
const RETRIES = 3;
const RETRY_MS = 20_000;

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

export function needsDirection(page: Page, now = Date.now()): boolean {
  if (page.status !== 'done') return false;
  const d = page.direction;
  if (!d || d.v < DIRECTION_V) return true;
  // Told from the texts alone, the AI reading no image then: it does again.
  if (d.blind && visionEnabled() && imagesReadable()) return true;
  // The AI could not answer for every text: asked again a little later, a few times.
  return Boolean(d.missed && d.missed.tries < RETRIES && now - d.missed.at >= RETRY_MS);
}

/** An AI request, made once more after a moment when it fails (a rate limit waits in request()). */
async function twice<T>(job: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  try {
    return await job();
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    await pause(1500, signal);
    return job();
  }
}

/** An AI is set (key and address): it can direct with the texts. */
function aiConfigured(): boolean {
  const llm = getSettings().llm;
  return llm.baseUrl.trim() !== '' && llm.model.trim() !== '' && (llm.apiKey.trim() !== '' || /localhost|127\.0\.0\.1/.test(llm.baseUrl));
}

const pending = new Map<string, Shared<Page>>();

/** The page with its direction, asked when missing (once at a time per page, for all those waiting for it). */
export function ensureDirection(page: Page, chapter: Chapter, signal?: AbortSignal, around: Around = {}): Promise<Page> {
  if (!needsDirection(page)) return Promise.resolve(page);
  return share(pending, page.id, async (stop) => {
    // Directed ahead, while the page before was said: the copy in hand may not show it yet.
    const fresh = await getPage(page.id);
    if (fresh?.status === 'done' && !needsDirection(fresh)) return fresh;
    return directPage(page, chapter, stop, around);
  }).wait(signal);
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
  same_as?: unknown;
  together?: unknown;
  fix?: unknown;
}

/** Texts read from the image by a machine: the AI corrects their reading mistakes (they are said as written). */
const FIX_RULE = `- "fix": texts marked [read] were read from the image by a machine and may have reading mistakes (wrong, missing or extra letters, missing accents, two words glued or one word cut, a name without its capital). When such a text has mistakes, the text corrected as it is written in the bubble, in normal sentence case, with its accents; else "". Never reword, shorten or translate it.`;

const PROMPT = (vision: boolean, read: boolean) => `You are the director of an anime dub (voice acting and sound design). You get ${
  vision ? 'an image of a manga, manhwa or webtoon page where each text has a red number next to its bubble' : 'the texts of a manga, manhwa or webtoon page, in reading order'
}, and the lines to be spoken (already translated). For each numbered text, say who says it and how it is said; then list what is heard.
- "speaker": the character's name when the story gives it, else a short description of how they look that you would give again on every page ("masked man", "pink-haired nurse"). Reuse the labels of the list of characters for the same people. "narrator" for narration boxes, "sign" for written text in the scenery.
${vision ? `${VOICE_RULES}\n` : ''}${SAME_AS_RULE}
- "kind":"dialogue", "thought" (inner voice, thought bubbles), "narration", "sign", or "sfx" for a sound effect lettered on the artwork (PAN, BZZZ, GRRR, WHOOSH): it is not said aloud, give its sound in "sounds" instead.
- "gender": "male", "female" or "unknown". "age": "child", "teen", "young adult", "adult" or "old".
- "voice": for a character not in the list, a short English description of the voice an anime dub would give them (age, timbre, personality: "young man, calm, deep voice, slightly arrogant"); else "".
- "tags": how the line is acted, 0 to 3 of: ${TAGS.map((t) => `[${t}]`).join(' ')}. Read the faces and the situation: a calm line gets none.
- "sounds": the sounds of the actions ${vision ? 'drawn' : 'happening'} on the page (hits, steps, doors, phones, explosions…), at most ${MAX_SOUNDS}, never for speech itself; "before": the number of the text the sound comes just before (0: after the last text). Only ids of this list: ${Object.keys(SOUNDS).join(', ')}.
${read ? `${FIX_RULE}\n` : ''}- "ambience": the background of the scene, one id of this list, or "none" when it is silent or unclear: ${Object.keys(AMBIENCES).join(', ')}. "${FIGHT}" is combat music: give it whenever characters fight on the page or are about to (blows, weapons, spells, a duel, a monster attacking), wherever they are.
Answer with JSON only: {"ambience":"...","lines":[{"id":1,"speaker":"...","together":[],"same_as":"","kind":"dialogue|thought|narration|sign|sfx","gender":"male|female|unknown","age":"...","voice":"...","tags":"[...]"${read ? ',"fix":""' : ''}}],"sounds":[{"before":1,"sound":"..."}]}`;

function textsFor(items: Bubble[]): string {
  return items
    .map((b, i) => {
      const who = b.speaker && !isNarrator(b.speaker) ? ` (${b.speaker})` : '';
      const said = b.translation.replace(/\s+/g, ' ').trim();
      const orig = b.original.replace(/\s+/g, ' ').trim();
      if (b.asDrawn) return `${i + 1}.${who} [read] ${said}`;
      return `${i + 1}.${who} ${said}${orig && orig !== said ? `   [original: ${orig}]` : ''}`;
    })
    .join('\n');
}

async function ask(chapter: Chapter, items: Bubble[], image: string | undefined, signal?: AbortSignal, before?: string): Promise<Answer> {
  const characters = charactersFor(chapter.title);
  const reference = voiceReference(chapter.title);
  const known = knownCharacters(chapter.title);
  const text =
    (known ? `Main characters of this series (call them by these names when the page shows or names them; anyone else gets a description): ${known}\n\n` : '') +
    (characters ? `Characters so far (reuse these labels):\n${characters}\n\n` : '') +
    (reference ? `Voices: as the characters sound in ${reference}. In "voice", describe the voice that adaptation gives them.\n\n` : '') +
    (before ? `Lines just before (who said them):\n${before}\n\n` : '') +
    `Texts:\n${textsFor(items)}`;
  const answer = await chat(
    image ? await imageReader(signal) : getSettings().llm,
    [
      { role: 'system', content: PROMPT(Boolean(image), items.some((b) => b.asDrawn && !b.edited)) },
      {
        role: 'user',
        content: image ? [{ type: 'text', text }, { type: 'image_url', image_url: { url: image } }] : text,
      },
    ],
    signal,
    directionCap(items.length),
  );
  return parsed(answer);
}

/**
 * Longest answer for a page of `n` texts. For one line, the AI went round in
 * circles up to the cap of a full page (18 to 46 s), once every ten pages.
 */
export function directionCap(n: number): number {
  return Math.min(3000, 450 + n * 180);
}

/** An answer read; cut short (the cap above), its complete lines and sounds. */
export function parsed(answer: string): Answer {
  try {
    return parseJsonAnswer<Answer>(answer);
  } catch (err) {
    const lines: unknown[] = [];
    const sounds: unknown[] = [];
    const seen = new Set<string>();
    for (const raw of salvageItems(answer, /"(speaker|kind|sound)"\s*:/)) {
      const item = raw as LineAnswer & { sound?: unknown };
      if ('sound' in item) sounds.push(item);
      // (The same line again and again: the first is the right one.)
      else if (item.id !== undefined && !seen.has(String(item.id))) {
        seen.add(String(item.id));
        lines.push(item);
      }
    }
    if (lines.length === 0) throw err;
    return { ambience: answer.match(/"ambience"\s*:\s*"([^"]{1,40})"/)?.[1], lines, sounds };
  }
}

/** Reads one answer into the direction (texts numbered from 1 in `items`). */
export function readAnswer(
  answer: Answer | unknown[],
  items: Bubble[],
  nextFirst: string,
): { lines: Map<string, LineAnswer & { tags?: string }>; sounds: SoundCue[]; ambience?: string } {
  const lines = new Map<string, LineAnswer & { tags?: string }>();
  // The lines as asked, or a bare list of them; numbers written "#3" or "3." too.
  const list = Array.isArray(answer) ? (answer as unknown[]) : (answer.lines ?? answer.items ?? []);
  for (const raw of list) {
    const item = raw as LineAnswer;
    const b = items[Number(String(item.id ?? '').match(/\d+/)?.[0] ?? NaN) - 1];
    if (b) lines.set(b.id, { ...item, tags: cleanTags(item.tags) });
  }
  const sounds: SoundCue[] = [];
  for (const raw of (Array.isArray(answer) ? [] : answer.sounds) ?? []) {
    const s = raw as { before?: unknown; sound?: unknown };
    const sound = soundId(s.sound);
    if (!sound) continue;
    const n = Number(s.before);
    const before = n >= 1 && items[n - 1] ? items[n - 1].id : nextFirst;
    if (!sounds.some((x) => x.before === before && x.sound === sound)) sounds.push({ before, sound });
    if (sounds.length >= MAX_SOUNDS) break;
  }
  return { lines, sounds, ambience: Array.isArray(answer) ? undefined : ambienceId(answer.ambience) };
}

/**
 * A text the AI may call a sound effect and leave unsaid: a noise is a word
 * or two ("SSK SSK", "WAAAH"); a sentence or a skill's name ("<VAGUE> !!!")
 * is said whatever the AI answered.
 */
export function noiseLike(text: string): boolean {
  if (/[<>‹›〈〉⟨⟩《》【】]/.test(text)) return false;
  return (text.match(/\p{L}+/gu) ?? []).length <= 2;
}

/** Letters and digits of a text, without case or accents: what two readings of it are compared on. */
function bare(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

/** Edits from one string to the other (Levenshtein), given up past `max`. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, row[j]);
    }
    if (best > max) return max + 1;
    prev = row;
  }
  return prev[b.length];
}

/**
 * A text read from the image as the AI corrected it: kept when it is that
 * text with a few letters changed (accents, a wrong letter, the case), not
 * another text (a line of another bubble, a rewording).
 */
export function fixedText(text: string, fix: string): string | undefined {
  const f = fix.replace(/\s+/g, ' ').trim();
  if (!f || f === text.replace(/\s+/g, ' ').trim() || f.length > 600) return undefined;
  const a = bare(text);
  const b = bare(f);
  if (b.length === 0) return undefined;
  const max = Math.max(1, Math.round(a.length * 0.2));
  return distance(a, b, max) <= max ? f : undefined;
}

async function directPage(page: Page, chapter: Chapter, signal: AbortSignal | undefined, around: Around): Promise<Page> {
  const items = readable(page.bubbles, chapter.layout);
  // Who spoke last: a conversation goes on from one page to the next.
  const before = linesBefore(around.prev, chapter.layout);
  const direction: PageDirection = { v: DIRECTION_V, lines: {}, sounds: [] };
  const found = new Map<string, LineAnswer & { tags?: string }>();
  // What went wrong when the AI did not answer for every text (the page is asked again later).
  let missed: string | undefined;
  // No model reads images now: the texts alone are sent.
  let blind = false;
  if (items.length > 0 && aiConfigured()) {
    /** One request: its answer read, or what went wrong kept (the other parts are still asked). */
    const part = async (texts: Bubble[], image: string | undefined, last: string | undefined, nextFirst: string) => {
      try {
        const got = readAnswer(await twice(() => ask(chapter, texts, image, signal, last), signal), texts, nextFirst);
        if (got.lines.size === 0) throw new Error('réponse sans aucune réplique');
        got.lines.forEach((v, k) => found.set(k, v));
        direction.sounds.push(...got.sounds);
        // A fight anywhere on the page: combat music for the page.
        direction.ambience = got.ambience === FIGHT ? FIGHT : (direction.ambience ?? got.ambience);
      } catch (err) {
        if ((err as Error).name === 'AbortError') throw err;
        if (image && isImagesOut(err)) blind = true;
        else missed ??= (err as Error).message.slice(0, 160);
      }
    };
    try {
      if (visionEnabled()) {
        await imageReader(signal).catch((err) => {
          if (!isImagesOut(err)) throw err;
          blind = true;
        });
      }
      if (visionEnabled() && !blind) {
        const strips = await numberedStrips(page, items, around);
        for (const [i, strip] of strips.entries()) {
          if (signal?.aborted) throw aborted();
          const nextFirst = strips[i + 1]?.items[0]?.id ?? '';
          // Further down the page: the lines of the strip above, with who the AI said says them.
          const said = (b: Bubble): Bubble => {
            const who = speakerOf(found.get(b.id) ?? {});
            return { ...b, speaker: who.speaker ?? b.speaker, kind: who.kind ?? b.kind };
          };
          const last = i === 0 ? before : linesBefore({ ...page, bubbles: strips[i - 1].items.map(said) }, chapter.layout);
          await part(strip.items, strip.image, last, nextFirst);
          if (blind) break;
        }
      }
      if (!visionEnabled() || blind) {
        const left = items.filter((b) => !found.has(b.id));
        if (left.length > 0) await part(left, undefined, before, '');
        if (blind) direction.blind = true;
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      // The page's image could not be made.
      missed ??= (err as Error).message.slice(0, 160);
    }
    if (missed) {
      const tries = (page.direction?.v === DIRECTION_V ? (page.direction.missed?.tries ?? 0) : 0) + 1;
      direction.missed = { at: Date.now(), tries, error: missed };
      logWarn(
        'voix',
        `Mise en scène de la page ${page.index + 1} ${found.size === 0 ? 'impossible' : 'incomplète'} (essai ${tries}/${RETRIES}${tries < RETRIES ? ', redemandée plus tard' : ''}) : ${missed}`,
      );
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
    // The direction says who speaks over what was said before (when
    // translating, or by an older direction): it follows the tails measured
    // on the image, knows the characters and who spoke just before.
    const speaker = who.speaker ?? b.speaker;
    // A bubble with several tails: the others saying it with them.
    const chorus = who.speaker ? chorusOf({ speaker, together: f.together }) : b.chorus;
    // A text read from the image, its reading mistakes corrected (said as written).
    const fix = b.asDrawn && !b.edited && typeof f.fix === 'string' ? fixedText(b.translation, f.fix) : undefined;
    // A sound effect read from the artwork: heard (its sound), not read out.
    const sfx = b.asDrawn && !b.edited && typeof f.kind === 'string' && /^(sfx|sound)/i.test(f.kind.trim()) && noiseLike(b.translation);
    const out: Bubble = { ...b, speaker, gender: who.gender ?? b.gender, kind: who.kind ?? b.kind ?? 'dialogue' };
    if (chorus) out.chorus = chorus;
    else delete out.chorus;
    if (fix) out.translation = fix;
    if (sfx) out.hidden = true;
    return out;
  });
  // A sound coming before a sound effect that is not read out comes before the next line said.
  const silent = new Set(bubbles.filter((b) => b.hidden).map((b) => b.id));
  if (silent.size > 0) {
    const order = items.map((b) => b.id);
    direction.sounds = direction.sounds.map((cue) => {
      if (!silent.has(cue.before)) return cue;
      const next = order.slice(order.indexOf(cue.before) + 1).find((id) => !silent.has(id)) ?? '';
      return { ...cue, before: next };
    });
  }
  await patchPage(page.id, { bubbles, direction });
  rememberSpeakers(chapter.title, bubbles.filter((b) => found.has(b.id)));
  // A character named at last: the description they had before points at the name (one voice).
  for (const f of found.values()) {
    if (typeof f.same_as === 'string' && f.same_as.trim() && typeof f.speaker === 'string') sameCharacter(chapter.title, f.same_as.trim(), f.speaker);
  }
  // How new characters sound, for the voices given to them.
  const cast = castOf(chapter.title);
  for (const f of found.values()) {
    const label = typeof f.speaker === 'string' ? f.speaker : '';
    if (!label || isNarrator(label)) continue;
    const key = roleOf(chapter.title, { speaker: label }).key;
    const member = cast.find((m) => m.key === key);
    const voice = typeof f.voice === 'string' ? f.voice.trim().slice(0, 200) : '';
    const age = typeof f.age === 'string' ? f.age.trim().slice(0, 20) : '';
    if (member && (member.voiceDesc || !voice) && (member.age || !age)) continue;
    updateMember(chapter.title, key, { ...(voice && !member?.voiceDesc ? { voiceDesc: voice } : {}), ...(age && !member?.age ? { age } : {}) }, label);
  }
  const fixed = bubbles.filter((b, i) => b.translation !== fresh.bubbles[i].translation).length;
  // Lines of characters, and those whose speaker is known.
  const ids = new Set(items.map((b) => b.id));
  const spoken = bubbles.filter((b) => ids.has(b.id) && !b.hidden && b.kind !== 'narration' && b.kind !== 'sign');
  const known = spoken.filter((b) => !isNarrator(b.speaker)).length;
  logInfo('voix', `Mise en scène de la page ${page.index + 1}${blind ? ' (sans l’image, en panne chez l’IA)' : ''}`, {
    personnages: `${known}/${spoken.length} répliques attribuées`,
    ...(fixed > 0 ? { corrigés: fixed } : {}),
    ...(silent.size > 0 ? { onomatopées: silent.size } : {}),
    sons: direction.sounds.map((s) => s.sound).join(', ') || 'aucun',
    ambiance: direction.ambience ?? '—',
    tons: Object.values(direction.lines).filter((l) => l.tags).length,
  });
  return { ...fresh, bubbles, direction };
}
