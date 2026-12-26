/**
 * The "direction" of a page read aloud like an anime dub, asked to the AI
 * once per page and kept with it: who says each text, how (delivery tags
 * such as [angry] or [whispers], and how strongly), the sounds of the
 * actions drawn, and the background ambience. With an AI that reads images,
 * the page is sent with each text numbered next to its bubble (as for the
 * speakers, speakers.ts); with one that reads only texts, the lines of
 * several pages at once, with what the app measured around them (looks.ts,
 * talk.ts); without AI, the words and the punctuation give the tone.
 */
import { forceOf } from './acting';
import { charactersFor, isNarrator, rememberSpeakers, rememberVoices, sameCharacter } from './cast';
import { getPage, patchPage } from './db';
import { soundsActive } from './dub';
import { Lane, type Turn } from './lane';
import { englishName } from './languages';
import { logInfo, logWarn } from './log';
import { describe, placed, type Look } from './looks';
import { looksOf } from './pagework';
import { visionEnabled } from './pipeline';
import { autoSaysOf, rememberSays, saysOf } from './pronounce';
import { getSettings } from './settings';
import { AMBIENCES, FIGHT, SOUNDS, ambienceId, soundId } from './sfx';
import { knownCharacters, voiceReference } from './sheets';
import { linesSaid, numberedStrips, readable } from './speakers';
import { sayRule, settle, talkPrompt, type Told } from './talk';
import { normaliseCase } from './text';
import { imageReader, imagesReadable } from './translate/imagereader';
import { SAME_AS_RULE, VOICE_RULES, chat, chorusOf, describedIn, isImagesOut, parseJsonAnswer, salvageItems, speakerOf } from './translate/llm';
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
 * 5: with no image, several pages are told together with the shapes and the
 * tails of their bubbles, and the answer is checked against them; how strong
 * each tone is, and how the names are said.
 */
export const DIRECTION_V = 5;

/** Times a page the AI could not direct (or not wholly) is asked again, and the wait between. */
const RETRIES = 3;
const RETRY_MS = 20_000;

/** At most this many sounds for one image (a page is not a sound collage). */
const MAX_SOUNDS = 4;

/**
 * Texts told together to an AI that reads no image: words need the ones
 * around them, and sites cut a webtoon into images of one or two bubbles.
 * Few when someone waits to hear them, more ahead of the voice.
 */
const SOON = 6;
const TOGETHER = 14;
/** Fewer for an AI that answered for less than half of them (a small model gives up in the middle): then each page alone. */
let bearable = TOGETHER;
/** Lines given before them, with who said them, and after them, for the story only. */
const BEFORE = 10;
const AFTER = 4;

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

const LAUGH = /(?<!\p{L})(?:\p{L}{0,4}(?:ha|hi|hé|he|ho|hu|ke|ku|fu){2,}h?|(?:h[aéei][\s-]*){2,}|lol|mdr|ptdr)(?!\p{L})/iu;
const TEARS = /(?<!\p{L})(?:sn+if+|ou+in+|bouh+ou+|sob)(?!\p{L})/iu;
const SIGH = /^(?:pf+|a+h? là là|hé+las|ha+h…|sigh)/iu;
const PLEA = /(?<!\p{L})(?:au secours|à l['’]aide|pitié|ne me tue[sz]? pas|épargne[sz]?-|je (?:t|vous) ?['’]?en supplie|help me|spare me|i beg you)(?!\p{L})/iu;
const ANGER = /(?<!\p{L})(?:salauds?|salope|connards?|connasse|enfoirés?|ordures?|enflure|espèces? d['’e]|la ferme|ta gueule|tais-toi|taisez-vous|comment oses?-tu|comment osez-vous|fils de|bâtards?|maudits?|bastards?|shut up|how dare you|damn you)(?!\p{L})/iu;

/** The tone of a line from its words and its punctuation (no AI); `loud`: lettered as a shout. */
export function tagsFromText(text: string, kind?: Bubble['kind'], loud = false): string | undefined {
  const t = text.trim();
  const letters = t.replace(/[^\p{L}]/gu, '');
  const tags: string[] = [];
  if (kind === 'thought') tags.push('softly');
  if (/!{2,}/.test(t) || (/!/.test(t) && (loud || (letters.length > 3 && letters === letters.toLocaleUpperCase())))) tags.push('shouting');
  else if (/\?!|!\?/.test(t)) tags.push('surprised');
  if (LAUGH.test(t)) tags.push('laughs');
  if (TEARS.test(t)) tags.push('crying');
  if (SIGH.test(t)) tags.push('sighs');
  if (PLEA.test(t)) tags.push('desperate');
  else if (ANGER.test(t) && !tags.includes('shouting')) tags.push('angry');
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
/** Pages told by their texts whose request is on its way, and those told with one before them (that one's id). */
const asking = new Set<string>();
const takenBy = new Map<string, string>();
/**
 * Pages told by their texts ahead of the voice go one group after the other
 * ("side"): who spoke in the last one tells who speaks in the next. One that
 * is waited for has a place of its own.
 */
const talks = new Lane(2);
const turns = new Map<string, Turn>();

/** The page with its direction, asked when missing (once at a time per page, for all those waiting for it). */
export function ensureDirection(page: Page, chapter: Chapter, signal?: AbortSignal, around: Around = {}): Promise<Page> {
  if (!needsDirection(page)) return Promise.resolve(page);
  // Asked ahead, and now waited for: it goes first.
  const turn = around.soon ? turns.get(page.id) : undefined;
  if (turn?.side) {
    Object.assign(turn, { rank: 0, side: false });
    void talks.run(async () => undefined);
  }
  return share(pending, page.id, async (stop) => {
    // Directed ahead, while the page before was said: the copy in hand may not show it yet.
    const directed = async (): Promise<Page | undefined> => {
      const fresh = await getPage(page.id);
      return fresh?.status === 'done' && !needsDirection(fresh) ? fresh : undefined;
    };
    const known = await directed();
    if (known) return known;
    const owner = takenBy.get(page.id);
    if (owner !== undefined && owner !== page.id) {
      await pending.get(owner)?.wait(stop).catch(() => undefined);
      if (stop.aborted) throw aborted();
      const now = await directed();
      if (now) return now;
    }
    return directPage(page, chapter, stop, around, directed);
  }).wait(signal);
}

interface Answer {
  scene?: unknown;
  say?: unknown;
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
  force?: unknown;
  sure?: unknown;
  same_as?: unknown;
  together?: unknown;
  fix?: unknown;
}

/** What is found of a line: the AI's answer, its tone read. */
type Found = LineAnswer & { tags?: string; force?: number };

/** Texts read from the image by a machine: the AI corrects their reading mistakes (they are said as written). */
const FIX_RULE = `- "fix": texts marked [read] were read from the image by a machine and may have reading mistakes (wrong, missing or extra letters, missing accents, two words glued or one word cut, a name without its capital). When such a text has mistakes, the text corrected as it is written in the bubble, in normal sentence case, with its accents; else "". Never reword, shorten or translate it.`;

/** What a name before a text means. */
const GIVEN_RULE = `- A name in brackets before a text ("(Grid)") is who was heard saying it when it was translated: keep it unless the rest says otherwise; "(Grid, sure)": it is them.`;

const PROMPT = (read: boolean, say: string | undefined, lang: string) => `You are the director of an anime dub (voice acting and sound design). You get an image of a manga, manhwa or webtoon page where each text has a red number next to its bubble, and the lines to be spoken (already translated). For each numbered text, say who says it and how it is said; then list what is heard.
- "scene": first, in one short sentence: who is there, who talks to whom, and what happens.
- "speaker": the character's name when the story gives it, else a short description of how they look that you would give again on every page, ${describedIn(lang)}. Reuse the labels of the list of characters for the same people. "narrator" for narration boxes, "sign" for written text in the scenery.
${VOICE_RULES}
${GIVEN_RULE}
${SAME_AS_RULE}
- "kind":"dialogue", "thought" (inner voice, thought bubbles), "narration", "sign", or "sfx" for a sound effect lettered on the artwork (PAN, BZZZ, GRRR, WHOOSH): it is not said aloud, give its sound in "sounds" instead.
- "gender": "male", "female" or "unknown". "age": "child", "teen", "young adult", "adult" or "old".
- "voice": for a character not in the list, a short English description of the voice an anime dub would give them (age, timbre, personality: "young man, calm, deep voice, slightly arrogant"); else "".
- "tags": how the line is acted, 0 to 3 of: ${TAGS.map((t) => `[${t}]`).join(' ')}. Read the faces and the situation: a calm line gets none. "force": how strong that is: 1 a touch, 2 clearly, 3 as much as one can.
- "sounds": the sounds of the actions drawn on the page (hits, steps, doors, phones, explosions…), at most ${MAX_SOUNDS}, never for speech itself; "before": the number of the text the sound comes just before (0: after the last text). Only ids of this list: ${Object.keys(SOUNDS).join(', ')}.
${read ? `${FIX_RULE}\n` : ''}- "ambience": the background of the scene, one id of this list, or "none" when it is silent or unclear: ${Object.keys(AMBIENCES).join(', ')}. "${FIGHT}" is combat music: give it whenever characters fight on the page or are about to (blows, weapons, spells, a duel, a monster attacking), wherever they are.
${say ? `${say}\n` : ''}Answer with JSON only: {"scene":"...","ambience":"...","lines":[{"id":1,"speaker":"...","together":[],"same_as":"","kind":"dialogue|thought|narration|sign|sfx","gender":"male|female|unknown","age":"...","voice":"...","tags":"[...]","force":2${read ? ',"fix":""' : ''}}],"sounds":[{"before":1,"sound":"..."}]${say ? ',"say":{"Name":"spelling"}' : ''}}`;

/** Its words, and the ones they translate, as they are told to the AI; who says it when that is known (`who`). */
function textFor(b: Bubble, who: boolean): string {
  const by = who && b.speaker && !isNarrator(b.speaker) ? `(${b.speaker}${b.told ? ', sure' : ''}) ` : '';
  const said = b.translation.replace(/\s+/g, ' ').trim();
  const orig = b.original.replace(/\s+/g, ' ').trim();
  if (b.asDrawn) return `${by}${b.edited ? '' : '[read] '}${said}`;
  return `${by}${said}${orig && orig !== said ? `   [original: ${orig}]` : ''}`;
}

/** The series, its characters and the story so far, told before the texts. */
function storySoFar(chapter: Chapter, before: string | undefined, scene: string | undefined): string {
  const characters = charactersFor(chapter.title);
  const reference = voiceReference(chapter.title);
  const known = knownCharacters(chapter.title);
  return (
    (known ? `Main characters of this series (call them by these names when the page shows or names them; anyone else gets a description): ${known}\n\n` : '') +
    (characters ? `Characters so far (reuse these labels):\n${characters}\n\n` : '') +
    (reference ? `Voices: as the characters sound in ${reference}. In "voice", describe the voice that adaptation gives them.\n\n` : '') +
    (scene ? `The scene just before: ${scene}\n\n` : '') +
    (before ? `Lines just before (who said them):\n${before}\n\n` : '')
  );
}

/** How the names are asked for: not in English, whose voices read them as they are written. */
function sayAsked(chapter: Chapter): string | undefined {
  const code = chapter.targetLang.split('-')[0];
  if (code === 'en') return undefined;
  return sayRule(englishName(chapter.targetLang), code, [...saysOf(chapter.title), ...autoSaysOf(chapter.title, chapter.targetLang)].map((s) => s.word));
}

const machineRead = (items: Bubble[]) => items.some((b) => b.asDrawn && !b.edited);

/** The texts of a strip of a page, asked with its image. */
async function askWithImage(chapter: Chapter, items: Bubble[], image: string, signal?: AbortSignal, before?: string, scene?: string): Promise<Answer> {
  const text = `${storySoFar(chapter, before, scene)}Texts:\n${items.map((b, i) => `${i + 1}. ${textFor(b, true)}`).join('\n')}`;
  const answer = await chat(
    await imageReader(signal),
    [
      { role: 'system', content: PROMPT(machineRead(items), sayAsked(chapter), chapter.targetLang) },
      { role: 'user', content: [{ type: 'text', text }, { type: 'image_url', image_url: { url: image } }] },
    ],
    signal,
    directionCap(items.length),
  );
  return parsed(answer);
}

/** Texts asked alone, `written` as they are told, to an AI that reads no image. */
async function askWithTexts(chapter: Chapter, written: string, n: number, read: boolean, signal?: AbortSignal, before?: string, scene?: string, after?: string): Promise<Answer> {
  const system = talkPrompt({
    tags: TAGS,
    sounds: soundsActive().sfx ? Object.keys(SOUNDS) : undefined,
    ambiences: Object.keys(AMBIENCES),
    fight: FIGHT,
    fix: read ? FIX_RULE : undefined,
    sameAs: `${GIVEN_RULE}\n${SAME_AS_RULE}`,
    say: sayAsked(chapter),
    lang: chapter.targetLang,
  });
  const text = `${storySoFar(chapter, before, scene)}Texts:\n${written}${after ? `\n\nLines just after (for the story only, give them no entry):\n${after}` : ''}`;
  return parsed(await chat(getSettings().llm, [{ role: 'system', content: system }, { role: 'user', content: text }], signal, directionCap(n)));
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
    return { ambience: answer.match(/"ambience"\s*:\s*"([^"]{1,40})"/)?.[1], scene: answer.match(/"scene"\s*:\s*"([^"]{1,300})"/)?.[1], lines, sounds };
  }
}

/** Reads one answer into the direction (texts numbered from 1 in `items`); `most` sounds at most. */
export function readAnswer(
  answer: Answer | unknown[],
  items: Bubble[],
  nextFirst: string,
  most = MAX_SOUNDS,
): { lines: Map<string, Found>; sounds: SoundCue[]; ambience?: string; ambiences: { from: number; id: string }[]; scene?: string } {
  const lines = new Map<string, Found>();
  // The lines as asked, or a bare list of them; numbers written "#3" or "3." too.
  const list = Array.isArray(answer) ? (answer as unknown[]) : (answer.lines ?? answer.items ?? []);
  for (const raw of list) {
    const item = raw as LineAnswer;
    const b = items[Number(String(item.id ?? '').match(/\d+/)?.[0] ?? NaN) - 1];
    if (b) lines.set(b.id, { ...item, tags: cleanTags(item.tags), force: forceOf(item.force) });
  }
  const sounds: SoundCue[] = [];
  for (const raw of (Array.isArray(answer) ? [] : answer.sounds) ?? []) {
    const s = raw as { before?: unknown; sound?: unknown };
    const sound = soundId(s.sound);
    if (!sound) continue;
    const n = Number(s.before);
    const before = n >= 1 && items[n - 1] ? items[n - 1].id : nextFirst;
    if (!sounds.some((x) => x.before === before && x.sound === sound)) sounds.push({ before, sound });
    if (sounds.length >= most) break;
  }
  if (Array.isArray(answer)) return { lines, sounds, ambiences: [] };
  // One for the page, or from which text on ([{"from":1,"id":"forest"}]).
  const said = (Array.isArray(answer.ambience) ? answer.ambience : [{ from: 1, id: answer.ambience }]) as { from?: unknown; id?: unknown }[];
  const ambiences: { from: number; id: string }[] = [];
  for (const a of said) {
    const id = ambienceId(typeof a === 'string' ? a : a?.id);
    if (id) ambiences.push({ from: Math.min(items.length, Math.max(1, Number(a?.from) || 1)), id });
  }
  ambiences.sort((a, b) => a.from - b.from);
  const scene = typeof answer.scene === 'string' ? answer.scene.replace(/\s+/g, ' ').trim().slice(0, 260) : '';
  return { lines, sounds, ambience: ambiences[0]?.id, ambiences, ...(scene ? { scene } : {}) };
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

/** A page being directed: what is found of its texts so far. */
interface Draft {
  page: Page;
  items: Bubble[];
  found: Map<string, Found>;
  direction: PageDirection;
  /** Lettered as shouts: big letters, a spiky bubble. */
  loud: Set<string>;
}

const draftOf = (page: Page, chapter: Chapter): Draft => ({
  page,
  items: readable(page.bubbles, chapter.layout),
  found: new Map(),
  direction: { v: DIRECTION_V, lines: {}, sounds: [] },
  loud: new Set(),
});

/** Its bubbles as they are known so far: for those who come after them. */
const knownSoFar = (d: Draft): Bubble[] =>
  d.items.map((b) => {
    if (b.told) return b;
    const who = speakerOf(d.found.get(b.id) ?? {});
    return { ...b, speaker: who.speaker ?? b.speaker, gender: who.gender ?? b.gender, kind: who.kind ?? b.kind };
  });

async function directPage(page: Page, chapter: Chapter, signal: AbortSignal, around: Around, directed: () => Promise<Page | undefined>): Promise<Page> {
  const draft = draftOf(page, chapter);
  // What went wrong when the AI did not answer for every text (the page is asked again later).
  let missed: string | undefined;
  // No model reads images now: the texts alone are sent.
  let blind = !visionEnabled();
  if (draft.items.length === 0 || !aiConfigured()) return save(draft, chapter);
  try {
    if (!blind) {
      await imageReader(signal).catch((err) => {
        if (!isImagesOut(err)) throw err;
        blind = true;
      });
    }
    if (!blind) {
      // Who spoke last: a conversation goes on from one page to the next.
      const past = await linesPast(around, chapter);
      const strips = await numberedStrips(page, draft.items, around);
      for (const [i, strip] of strips.entries()) {
        if (signal.aborted) throw aborted();
        try {
          const before = [...past.lines, ...knownSoFar(draft).filter((b) => draft.found.has(b.id))].slice(-BEFORE);
          const answer = await twice(() => askWithImage(chapter, strip.items, strip.image, signal, linesSaid(before), draft.direction.scene ?? past.scene), signal);
          const got = readAnswer(answer, strip.items, strips[i + 1]?.items[0]?.id ?? '');
          if (got.lines.size === 0) throw new Error('réponse sans aucune réplique');
          got.lines.forEach((v, k) => draft.found.set(k, v));
          draft.direction.sounds.push(...got.sounds);
          draft.direction.scene = got.scene ?? draft.direction.scene;
          // A fight anywhere on the page: combat music for the page.
          draft.direction.ambience = got.ambience === FIGHT ? FIGHT : (draft.direction.ambience ?? got.ambience);
          learnNames(chapter, answer, strip.items);
        } catch (err) {
          if ((err as Error).name === 'AbortError') throw err;
          if (isImagesOut(err)) blind = true;
          else missed ??= (err as Error).message.slice(0, 160);
        }
        if (blind) break;
        if (i < strips.length - 1) await tell(draft, around);
      }
    }
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    // The page's image could not be made.
    missed ??= (err as Error).message.slice(0, 160);
  }
  if (blind) {
    draft.direction.blind = visionEnabled() ? true : undefined;
    const turn: Turn = around.soon ? { rank: 0 } : { rank: 1, side: true };
    turns.set(page.id, turn);
    try {
      // (Told meanwhile with the group before it.)
      const why = await talks.run(async () => (await directed()) ?? directTexts(draft, chapter, signal, around), turn, signal);
      if (typeof why === 'object') return why;
      missed ??= why;
    } finally {
      turns.delete(page.id);
    }
  }
  if (missed) noteMissed(draft, missed);
  return save(draft, chapter);
}

/** The AI could not answer for the page, or not wholly: asked again later, a few times. */
function noteMissed({ page, direction, found }: Draft, error: string): void {
  const tries = (page.direction?.v === DIRECTION_V ? (page.direction.missed?.tries ?? 0) : 0) + 1;
  direction.missed = { at: Date.now(), tries, error };
  logWarn(
    'voix',
    `Mise en scène de la page ${page.index + 1} ${found.size === 0 ? 'impossible' : 'incomplète'} (essai ${tries}/${RETRIES}${tries < RETRIES ? ', redemandée plus tard' : ''}) : ${error}`,
  );
}

/** The last lines of the pages before, as they are now (a page may have been directed since its copy was taken), and what happened there. */
async function linesPast(around: Around, chapter: Chapter): Promise<{ lines: Bubble[]; scene?: string }> {
  const pages = around.earlier?.length ? around.earlier.slice(-8) : around.prev ? [around.prev] : [];
  const fresh = await Promise.all(pages.map(async (p) => (await getPage(p.id).catch(() => undefined)) ?? p));
  const lines = fresh.flatMap((p) => readable(p.bubbles, chapter.layout)).slice(-BEFORE);
  return { lines, scene: [...fresh].reverse().find((p) => p.direction?.scene)?.direction?.scene };
}

/** The names of an answer and how they are said, kept for the series. */
function learnNames(chapter: Chapter, answer: Answer, items: Bubble[]): void {
  const added = rememberSays(chapter.title, chapter.targetLang, answer.say, items.map((b) => b.translation));
  if (added > 0) logInfo('voix', `Prononciation : ${added} nom(s) de plus pour la série`);
}

/** What is known so far of a long page, for the voice that is reading it. */
async function tell(draft: Draft, around: Around): Promise<void> {
  if (!around.onPart || draft.found.size === 0) return;
  const { bubbles } = await merged(draft);
  const direction = directionOf(draft);
  const lines = Object.fromEntries(Object.entries(direction.lines).filter(([id]) => draft.found.has(id)));
  around.onPart({ ...draft.page, bubbles, direction: { ...direction, lines, partial: true } });
}

/**
 * The texts of a page asked to an AI that reads no image, with those of the
 * pages after it: told together, with what is measured around each, they
 * make a conversation. The other pages are saved here; what went wrong for
 * this one is given back.
 */
async function directTexts(first: Draft, chapter: Chapter, signal: AbortSignal, around: Around): Promise<string | undefined> {
  const flowing = chapter.layout !== 'manga' && chapter.layout !== 'comic';
  const left = first.items.filter((b) => !first.found.has(b.id));
  const most = Math.min(bearable, around.soon ? SOON : TOGETHER);
  // The pages after it told with it, as far as they are ready and not asked yet.
  const drafts = [first];
  let n = left.length;
  for (const p of n < most ? (around.later ?? []).slice(0, 10) : []) {
    if (p.status !== 'done' || !needsDirection(p) || asking.has(p.id) || takenBy.has(p.id)) break;
    const d = draftOf(p, chapter);
    if (n + d.items.length > most) break;
    n += d.items.length;
    drafts.push({ ...d, direction: { ...d.direction, blind: first.direction.blind } });
  }
  for (const d of drafts.slice(1)) takenBy.set(d.page.id, first.page.id);
  asking.add(first.page.id);
  try {
    const past = await linesPast(around, chapter);
    const looks = new Map<string, Look>();
    for (const d of drafts) {
      if (signal.aborted) throw aborted();
      try {
        (await looksOf(d.page, d.items)).forEach((v, k) => looks.set(k, v));
      } catch {
        /* the image cannot be read: the words alone */
      }
    }
    // A long page: part by part, from the text it is read from.
    const from = Math.max(0, left.findIndex((b) => b.id === around.from) - 1);
    const parts =
      drafts.length > 1
        ? [drafts.flatMap((d) => (d === first ? left : d.items).map((b) => ({ d, b })))]
        : // (Its end and its start are not one conversation: never in one request.)
          [left.slice(from), left.slice(0, from)].flatMap((some) => partsOf(some, Math.max(SOON, most))).map((part) => part.map((b) => ({ d: first, b })));
    let error: string | undefined;
    for (const [q, part] of parts.entries()) {
      if (part.length === 0) continue;
      try {
        const ask = (texts: Placeable[]) => askPart(texts, drafts, looks, chapter, signal, around, past, flowing);
        let lacking = await ask(part);
        if (lacking.length * 2 > part.length && part.length > 2) {
          bearable = part.length > SOON ? SOON : 1;
          logInfo('voix', `L’IA a répondu pour ${part.length - lacking.length} texte(s) sur ${part.length} : ${bearable > 1 ? `${bearable} à la fois` : 'une page à la fois'} maintenant`);
        }
        if (lacking.length === part.length) throw new Error('réponse sans aucune réplique');
        // Lines it left out (its answer was cut): asked again, alone, as long as it answers for some.
        for (let more = 0; more < 3 && lacking.length > 0; more++) {
          const still = await ask(lacking);
          if (still.length === lacking.length) break;
          lacking = still;
        }
        if (lacking.length > 2 || lacking.length * 2 >= part.length) throw new Error('réponse incomplète');
        // One or two it will not speak of: said by someone, as they are.
        for (const { d, b } of lacking) d.found.set(b.id, {});
      } catch (err) {
        if ((err as Error).name === 'AbortError') throw err;
        error ??= (err as Error).message.slice(0, 160);
      }
      if (q < parts.length - 1) await tell(first, around);
    }
    // The pages told with it, those the AI answered for wholly: the others wait for their turn.
    for (const d of drafts.slice(1)) {
      if (!d.items.every((b) => d.found.has(b.id))) continue;
      const done = await save(d, chapter);
      around.onPart?.(done);
    }
    return first.items.every((b) => first.found.has(b.id)) ? undefined : (error ?? 'réponse incomplète');
  } finally {
    asking.delete(first.page.id);
    for (const d of drafts.slice(1)) if (takenBy.get(d.page.id) === first.page.id) takenBy.delete(d.page.id);
  }
}

/** Texts cut into parts of about `most` for the first one, none left with one or two. */
function partsOf(items: Bubble[], most: number): Bubble[][] {
  const parts = [items.slice(0, most)];
  const rest = items.slice(most);
  const n = Math.ceil(rest.length / Math.max(SOON, bearable));
  for (let i = 0; i < n; i++) parts.push(rest.slice(Math.round((i * rest.length) / n), Math.round(((i + 1) * rest.length) / n)));
  return parts;
}

type Placeable = { d: Draft; b: Bubble };

/** One request for some texts: their answers put right and kept in their pages; those left without one are given back. */
async function askPart(part: Placeable[], drafts: Draft[], looks: Map<string, Look>, chapter: Chapter, signal: AbortSignal, around: Around, past: { lines: Bubble[]; scene?: string }, flowing: boolean): Promise<Placeable[]> {
  const items = part.map((x) => x.b);
  const list = placed(drafts.map((d) => d.page), part.map(({ d, b }) => ({ page: drafts.indexOf(d), b, look: looks.get(b.id) })));
  const seen = describe(list, flowing);
  const written = part
    .map(({ d, b }, i) => {
      const step = seen.apart[i] === 'far' ? '— further down —\n' : seen.apart[i] === 'page' ? '— next page —\n' : '';
      // Who said it when it was translated from the image, or as the reader told it; not an older guess from its words.
      return `${step}${i + 1}. ${seen.notes[i]}${textFor(b, Boolean(b.told) || !d.page.direction?.blind)}`;
    })
    .join('\n');
  // What was said just before the first of them: on this page, else on the pages before.
  const { d: page0, b: b0 } = part[0];
  const above = knownSoFar(page0).slice(0, page0.items.findIndex((b) => b.id === b0.id));
  const before = [...(page0 === drafts[0] ? past.lines : []), ...above].slice(-BEFORE);
  const { d: page1, b: b1 } = part[part.length - 1];
  const at = page1.items.findIndex((b) => b.id === b1.id);
  const next = [...page1.items.slice(at + 1), ...(around.later ?? []).slice(drafts.indexOf(page1)).flatMap((p) => readable(p.bubbles, chapter.layout))].slice(0, AFTER);
  const after = next.map((b) => `- ${b.translation.replace(/\s+/g, ' ').trim().slice(0, 140)}`).join('\n');
  const scene = page0.direction.scene ?? past.scene;
  const answer = await twice(() => askWithTexts(chapter, written, items.length, machineRead(items), signal, linesSaid(before), scene, after), signal);
  const got = readAnswer(answer, items, '', MAX_SOUNDS * drafts.length);
  if (got.lines.size === 0) return part;
  const settled = settle(
    part.map(({ b }, i) => {
      const f = got.lines.get(b.id);
      const told: Told | undefined = b.told
        ? { speaker: b.speaker, gender: b.gender, kind: b.kind, fixed: true }
        : f && { ...speakerOf(f), unsure: f.sure !== undefined && /^(0|false|no)$/i.test(String(f.sure)) };
      return { text: b.translation, form: looks.get(b.id)?.form, tails: looks.get(b.id)?.tails.length, apart: seen.apart[i] === 'far', told };
    }),
    seen.same,
    before.map((b) => ({ speaker: b.speaker, gender: b.gender, kind: b.kind })),
  );
  part.forEach(({ d, b }, i) => {
    const f = got.lines.get(b.id);
    if (f) d.found.set(b.id, { ...f, speaker: settled[i]?.speaker ?? 'unknown', gender: settled[i]?.gender, kind: settled[i]?.kind ?? f.kind });
    if (looks.get(b.id)?.form === 'spiky' || /big letters/.test(seen.notes[i])) d.loud.add(b.id);
  });
  // The ambience of each page: the last one given before its end; a fight anywhere on it, combat music.
  for (const d of drafts) {
    const places = part.flatMap((x, i) => (x.d === d ? [i + 1] : []));
    if (places.length === 0) continue;
    const [start, end] = [places[0], places[places.length - 1]];
    const on = got.ambiences.filter((a, k) => a.from <= end && (got.ambiences[k + 1]?.from ?? Infinity) > start).map((a) => a.id);
    const ambience = on.includes(FIGHT) ? FIGHT : on[0];
    d.direction.ambience = d.direction.ambience === FIGHT ? FIGHT : (d.direction.ambience ?? ambience);
    d.direction.scene = got.scene ?? d.direction.scene;
    const own = new Set(d.items.map((b) => b.id));
    d.direction.sounds.push(...got.sounds.filter((s) => (s.before === '' ? page1 === d : own.has(s.before))).slice(0, MAX_SOUNDS));
  }
  learnNames(chapter, answer, items);
  return part.filter(({ b }) => !got.lines.has(b.id));
}

/** The direction of a page from what is found: the tone of each line, by its words when the AI gave none. */
function directionOf(d: Draft): PageDirection {
  const capitals = d.items.length > 1 && d.items.every((b) => b.translation === b.translation.toLocaleUpperCase());
  const lines: PageDirection['lines'] = {};
  for (const b of d.items) {
    const f = d.found.get(b.id);
    // (On a page lettered in capitals, they shout nothing.)
    const words = () => tagsFromText(capitals ? normaliseCase(b.translation) : b.translation, b.kind, d.loud.has(b.id));
    const tags = f ? (f.tags ?? (d.loud.has(b.id) && /!/.test(b.translation) ? '[shouting]' : undefined)) : words();
    lines[b.id] = tags ? { tags, ...(f?.force ? { force: f.force } : {}) } : {};
  }
  return { ...d.direction, lines };
}

/** The latest copy of a page (the reader may have edited it meanwhile) with who says what in it. */
async function merged({ page, found }: Draft): Promise<{ fresh: Page; bubbles: Bubble[] }> {
  const fresh = (await getPage(page.id)) ?? page;
  const bubbles = fresh.bubbles.map((b) => {
    const f = found.get(b.id);
    if (!f) return b;
    // A text read from the image, its reading mistakes corrected (said as written).
    const fix = b.asDrawn && !b.edited && typeof f.fix === 'string' ? fixedText(b.translation, f.fix) : undefined;
    // The reader said who says it: only its letters are corrected.
    if (b.told) return fix ? { ...b, translation: fix } : b;
    const who = speakerOf(f);
    // The direction says who speaks over what was said before (when
    // translating, or by an older direction): it follows the tails measured
    // on the image, knows the characters and who spoke just before.
    const speaker = who.speaker ?? b.speaker;
    // A bubble with several tails: the others saying it with them.
    const chorus = who.speaker ? chorusOf({ speaker, together: f.together }) : b.chorus;
    // A sound effect read from the artwork: heard (its sound), not read out.
    const sfx = b.asDrawn && !b.edited && typeof f.kind === 'string' && /^(sfx|sound)/i.test(f.kind.trim()) && noiseLike(b.translation);
    const out: Bubble = { ...b, speaker, gender: who.gender ?? b.gender, kind: who.kind ?? b.kind ?? 'dialogue' };
    if (chorus) out.chorus = chorus;
    else delete out.chorus;
    if (fix) out.translation = fix;
    if (sfx) out.hidden = true;
    return out;
  });
  return { fresh, bubbles };
}

/** Keeps the direction of a page, and what it tells of the characters. */
async function save(draft: Draft, chapter: Chapter): Promise<Page> {
  const { page, items, found } = draft;
  const direction = directionOf(draft);
  const { fresh, bubbles } = await merged(draft);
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
  const text = (v: unknown) => (typeof v === 'string' ? v : undefined);
  rememberVoices(chapter.title, [...found.values()].map((f) => ({ label: text(f.speaker) ?? '', voice: text(f.voice), age: text(f.age) })));
  const fixed = bubbles.filter((b, i) => b.translation !== fresh.bubbles[i].translation).length;
  // Lines of characters, and those whose speaker is known.
  const ids = new Set(items.map((b) => b.id));
  const spoken = bubbles.filter((b) => ids.has(b.id) && !b.hidden && b.kind !== 'narration' && b.kind !== 'sign');
  const known = spoken.filter((b) => !isNarrator(b.speaker)).length;
  logInfo('voix', `Mise en scène de la page ${page.index + 1}${direction.blind ? ' (sans l’image, en panne chez l’IA)' : ''}`, {
    personnages: `${known}/${spoken.length} répliques attribuées`,
    ...(fixed > 0 ? { corrigés: fixed } : {}),
    ...(silent.size > 0 ? { onomatopées: silent.size } : {}),
    sons: direction.sounds.map((s) => s.sound).join(', ') || 'aucun',
    ambiance: direction.ambience ?? '—',
    tons: Object.values(direction.lines).filter((l) => l.tags).length,
  });
  return { ...fresh, bubbles, direction };
}
