/**
 * The characters of each series, as the AI named them ("Mina", "masked man"),
 * with their gender and the voice given to them for reading aloud. Kept per
 * series, so that a character speaks with the same voice from one chapter to
 * the next, and so that the AI is told the labels it used before.
 *
 * The narrator has a voice of their own that no character is given, and each
 * character a voice of their own while there are. A character first described ("priest in
 * green") and later named ("Pascal") is one character: the description
 * points at the name, and both are said with one voice.
 */
import { seriesOf } from './series';
import { SHEETS_V, seriesSheets, sheetOf } from './sheets';
import type { Bubble } from './types';

const KEY = 'webtrad.cast.v1';
/** Raised when voices are given another way: the ones given automatically are given again. */
const RULES_KEY = 'webtrad.cast.rules';
const RULES = 2;

/** The cast key of the narrator's voice (narration boxes, captions, signs). */
export const NARRATOR = 'narrateur';

export interface CastMember {
  /** The label as the AI wrote it the first time. */
  label: string;
  gender?: 'male' | 'female';
  /** Texts seen for this character (the most seen are listed first to the AI). */
  seen: number;
  /** Voice given for reading aloud (its name), with its pitch. */
  voice?: string;
  pitch?: number;
  /** How the character sounds, as the AI described it ("young man, calm, deep voice"). */
  voiceDesc?: string;
  /** "child", "teen", "young adult", "adult", "old". */
  age?: string;
  /** ElevenLabs voice given to the character (chosen by the reader or given automatically). */
  eleven?: { id: string; name: string; chosen?: boolean };
  /** NVIDIA Magpie speaker given to the character ("Louise", "Pascal"…). */
  magpie?: { speaker: string; chosen?: boolean };
  /** With the three sources (engine "mix"): the one the character's voice comes from (mix.ts). */
  via?: 'eleven' | 'magpie' | 'device' | 'google';
  /** The same character as the one of this key (named later): said with their voice. */
  sameAs?: string;
  /** With the three sources: the reader chose the source and the voice (kept when voices are given again). */
  picked?: boolean;
  /** Version of the voice sheets looked up for the character (sheets.ts). */
  sheet?: number;
  /** The reader made them the hero of the series (their voice: the hero's). */
  hero?: boolean;
  /** Google voice chosen by ear for them alone (with `picked`). */
  google?: string;
}

type Store = Record<string, Record<string, CastMember>>;

function load(): Store {
  let store: Store;
  try {
    store = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Store;
  } catch {
    return {};
  }
  try {
    if (Number(localStorage.getItem(RULES_KEY) ?? 0) < RULES) {
      // Voices were given before the narrator's was kept for them alone, and
      // a character could get one another had while others were free: the
      // ones given automatically are given again. Chosen ones stay.
      for (const cast of Object.values(store)) {
        for (const m of Object.values(cast)) {
          if (m.eleven && !m.eleven.chosen) delete m.eleven;
          if (m.magpie && !m.magpie.chosen) delete m.magpie;
        }
      }
      localStorage.setItem(KEY, JSON.stringify(store));
      localStorage.setItem(RULES_KEY, String(RULES));
    }
  } catch {
    /* given again next time */
  }
  // The characters of a series with voice sheets: given theirs.
  let changed = false;
  for (const [series, cast] of Object.entries(store)) {
    if (seriesSheets(series).length === 0) continue;
    for (const m of Object.values(cast)) changed = applySheet(series, m) || changed;
  }
  if (changed) save(store);
  return store;
}

/**
 * A character with a voice sheet (sheets.ts) is given its gender, age and
 * voice, over what the AI guessed; the voices given to them automatically
 * before are given again, to fit. The ones the reader chose stay. Whether
 * the character changed.
 */
function applySheet(series: string, m: CastMember): boolean {
  if (m.sameAs || (m.sheet ?? 0) >= SHEETS_V) return false;
  m.sheet = SHEETS_V;
  const s = sheetOf(series, m.label);
  if (!s) return true;
  m.gender = s.gender;
  m.age = s.age;
  m.voiceDesc = s.voice;
  if (!m.picked) {
    delete m.via;
    delete m.voice;
    delete m.pitch;
  }
  if (!m.eleven?.chosen) delete m.eleven;
  if (!m.magpie?.chosen) delete m.magpie;
  return true;
}

function save(store: Store): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    // Storage full or blocked: voices are given again next time.
  }
}

/** The key of a chapter's series (its title when it has no series). */
export function seriesKeyOf(title: string): string {
  return seriesOf(title).key || title.trim().toLowerCase();
}

/** "The masked man" and "masked man" are the same character. */
export function speakerKey(label: string): string {
  return label
    .normalize('NFKC')
    .toLowerCase()
    .replace(/^(the|a|an|le|la|les|l'|un|une)\s+/, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Labels that tell the story: said by the narrator. */
export function tellsStory(label: string | undefined): boolean {
  return Boolean(label) && /^(narrator|narration|narrateur|sign|text|caption|system)$/i.test(label!.trim());
}

/** Labels that are not characters. */
export function isNarrator(label: string | undefined): boolean {
  return !label || tellsStory(label) || /^(unknown|none)$/i.test(label.trim());
}

/** The key a character is known under (a description named later points at the name). */
function resolve(cast: Record<string, CastMember>, key: string): string {
  let k = key;
  for (let i = 0; i < 6 && cast[k]?.sameAs && cast[k].sameAs !== k; i++) k = cast[k].sameAs!;
  return k;
}

/** Who says a line, for its voice. */
export interface Role {
  /** NARRATOR, a character's key, or "?male", "?female", "?" for one the AI could not tell. */
  key: string;
  narrator: boolean;
  /** Not known: said with a voice of their gender, not kept. */
  unknown: boolean;
  gender?: 'male' | 'female';
}

/**
 * Who says a line: the narrator for narration, captions and signs; else the
 * character, under the key they are known by in the series; else someone
 * the AI could not tell (never the narrator's voice: it is theirs alone).
 */
export function roleOf(title: string | undefined, b: Pick<Bubble, 'speaker' | 'gender' | 'kind'>): Role {
  if (b.kind === 'narration' || b.kind === 'sign' || tellsStory(b.speaker)) return { key: NARRATOR, narrator: true, unknown: false };
  if (isNarrator(b.speaker)) return { key: `?${b.gender ?? ''}`, narrator: false, unknown: true, gender: b.gender };
  const own = speakerKey(b.speaker!);
  if (!own) return { key: `?${b.gender ?? ''}`, narrator: false, unknown: true, gender: b.gender };
  const cast = title ? (load()[seriesKeyOf(title)] ?? {}) : {};
  const key = resolve(cast, own);
  return { key, narrator: false, unknown: false, gender: cast[key]?.gender ?? b.gender ?? genderOfLabel(b.speaker!) };
}

/** The gender a description tells ("masked man", "jeune femme"), for a speaker the AI gave none. */
export function genderOfLabel(label: string): 'male' | 'female' | undefined {
  const l = label.toLowerCase();
  const has = (words: string) => new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, 'u').test(l);
  if (has('woman|women|girl|lady|female|mother|mom|queen|princess|nun|priestess|witch|wife|sister|daughter|grandma|femme|fille|dame|mère|reine|princesse|madame|demoiselle|sœur|soeur|prêtresse|sorcière|épouse|grand-mère')) return 'female';
  if (has('man|men|boy|guy|male|father|dad|king|prince|lord|sir|monk|priest|knight|husband|brother|grandpa|homme|garçon|gars|père|roi|seigneur|monsieur|moine|prêtre|chevalier|mari|frère|fils|grand-père')) return 'male';
  return undefined;
}

/**
 * The hero of a series (their voice is the hero's): the one the reader
 * chose, else the one of its voice sheets, else the character seen most
 * once they have said a few lines.
 */
export function heroKey(title: string): string | undefined {
  const cast = castOf(title).filter((m) => m.key !== NARRATOR && !isNarrator(m.label));
  const chosen = cast.find((m) => m.hero);
  if (chosen) return chosen.key;
  const sheet = seriesSheets(seriesKeyOf(title)).find((s) => s.hero);
  if (sheet) return roleOf(title, { speaker: sheet.names[0] }).key;
  return cast[0] && cast[0].seen >= 5 ? cast[0].key : undefined;
}

/** Counts the speakers of new bubbles in the series' cast. */
export function rememberSpeakers(title: string, bubbles: Bubble[]): void {
  // Everyone saying a bubble: its speaker and those saying it with them (several tails).
  const said = bubbles.flatMap((b) => [
    ...(b.speaker && !isNarrator(b.speaker) ? [{ label: b.speaker, gender: b.gender }] : []),
    ...(b.chorus ?? []).filter((c) => !isNarrator(c)).map((label) => ({ label, gender: undefined })),
  ]);
  if (said.length === 0) return;
  const store = load();
  const cast = (store[seriesKeyOf(title)] ??= {});
  for (const s of said) {
    const own = speakerKey(s.label);
    if (!own) continue;
    const key = resolve(cast, own);
    const m = (cast[key] ??= { label: s.label, seen: 0 });
    m.seen++;
    if (!m.gender) m.gender = s.gender ?? genderOfLabel(s.label);
    applySheet(seriesKeyOf(title), m);
  }
  save(store);
}

/**
 * Two labels of one character (`older`, a description given before the story
 * named them; `name`, what they are called now): the older one points at the
 * name, which keeps the voices given under it unless it had its own.
 */
export function sameCharacter(title: string, older: string, name: string): void {
  if (isNarrator(older) || isNarrator(name)) return;
  const store = load();
  const cast = store[seriesKeyOf(title)];
  if (!cast) return;
  const a = cast[speakerKey(older)] ? resolve(cast, speakerKey(older)) : undefined;
  const b = resolve(cast, speakerKey(name));
  if (!a || !b || a === b || a === NARRATOR || b === NARRATOR) return;
  const old = cast[a];
  const now = cast[b] ?? { label: name, seen: 0 };
  applySheet(seriesKeyOf(title), now);
  // The source of the voice (engine "mix") goes with the voice it gave.
  const via = now.via ? {} : old.via ? { via: old.via, magpie: old.magpie, voice: old.voice, pitch: old.pitch } : {};
  cast[b] = {
    ...now,
    seen: now.seen + old.seen,
    gender: now.gender ?? old.gender,
    voice: now.voice ?? old.voice,
    pitch: now.voice ? now.pitch : old.pitch,
    voiceDesc: now.voiceDesc ?? old.voiceDesc,
    age: now.age ?? old.age,
    eleven: now.eleven ?? old.eleven,
    magpie: now.magpie ?? old.magpie,
    ...via,
  };
  cast[a] = { label: old.label, seen: old.seen, gender: old.gender, sameAs: b };
  save(store);
}

/** The cast of a series, the most seen characters first (each once: not the labels pointing at another). */
export function castOf(title: string): (CastMember & { key: string })[] {
  const cast = load()[seriesKeyOf(title)] ?? {};
  return Object.entries(cast)
    .filter(([, m]) => !m.sameAs)
    .map(([key, m]) => ({ key, ...m }))
    .sort((a, b) => b.seen - a.seen);
}

/** The characters as told to the AI: "- Mina (female)", with the labels they had before, at most 24. */
export function charactersFor(title: string): string | undefined {
  const all = load()[seriesKeyOf(title)] ?? {};
  const list = castOf(title)
    .filter((m) => m.key !== NARRATOR)
    .slice(0, 24);
  if (list.length === 0) return undefined;
  return list
    .map((m) => {
      const before = Object.entries(all)
        .filter(([k, o]) => o.sameAs && resolve(all, k) === m.key)
        .map(([, o]) => o.label);
      const about = [m.gender, before.length > 0 ? `before: ${before.slice(0, 3).join(', ')}` : ''].filter(Boolean).join('; ');
      return `- ${m.label}${about ? ` (${about})` : ''}`;
    })
    .join('\n');
}

/** Changes a character's entry (voice given, gender corrected). */
export function updateMember(title: string, key: string, patch: Partial<CastMember>, label = key): void {
  const store = load();
  const cast = (store[seriesKeyOf(title)] ??= {});
  const k = resolve(cast, key);
  const m = cast[k] ?? { label, seen: 0 };
  // A new character: their sheet first, so that what is given now stays.
  applySheet(seriesKeyOf(title), m);
  cast[k] = { ...m, ...patch };
  save(store);
}

/** Forgets the voices given in a series (they are given again when next read). */
export function resetVoices(title: string): void {
  const store = load();
  const cast = store[seriesKeyOf(title)];
  if (!cast) return;
  for (const m of Object.values(cast)) {
    // The voices chosen by the reader are kept; the automatic ones are given again.
    if (!m.picked) {
      delete m.voice;
      delete m.pitch;
      delete m.via;
    }
    if (!m.eleven?.chosen) delete m.eleven;
    if (!m.magpie?.chosen) delete m.magpie;
  }
  save(store);
}
