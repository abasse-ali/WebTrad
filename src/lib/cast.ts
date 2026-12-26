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
import { firstPerson, genderOfLabel, isNobody, tellsStory } from './labels';
import { seriesOf } from './series';
import { SHEETS_V, seriesSheets, sheetOf } from './sheets';
import type { Bubble } from './types';

export { genderOfLabel, tellsStory };

const KEY = 'webtrad.cast.v1';
/** Raised when voices are given another way: the ones given automatically are given again. */
const RULES_KEY = 'webtrad.cast.rules';
const RULES = 3;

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
  /** How many times more the gender and the age kept were said than others: one wrong answer does not last. */
  sure?: { gender?: number; age?: number };
  /** The reader gave the gender: it stays. */
  told?: boolean;
  /** How high they speak, against the voice they share with others (tone.ts). */
  tone?: number;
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
    const rules = Number(localStorage.getItem(RULES_KEY) ?? 0);
    if (rules < RULES) {
      // Voices were given before the narrator's was kept for them alone, and
      // a character could get one another had while others were free: the
      // ones given automatically are given again. Chosen ones stay.
      if (rules < 2) {
        for (const cast of Object.values(store)) {
          for (const m of Object.values(cast)) {
            if (m.eleven && !m.eleven.chosen) delete m.eleven;
            if (m.magpie && !m.magpie.chosen) delete m.magpie;
          }
        }
      }
      for (const [series, cast] of Object.entries(store)) mend(series, cast);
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

/** The key of a character in a series: all the names of a known one ("Youngwoo" is Grid) are the same. */
function keyFor(series: string, label: string): string {
  return speakerKey(sheetOf(series, label)?.names[0] ?? label);
}

/** One character of two entries: `now` keeps what it has, `old` fills what it has not. */
function joined(now: CastMember, old: CastMember): CastMember {
  // The source of the voice (engine "mix") goes with the voice it gave.
  const via = now.via ? {} : old.via ? { via: old.via, magpie: old.magpie, voice: old.voice, pitch: old.pitch, google: old.google, picked: old.picked } : {};
  return {
    ...now,
    seen: now.seen + old.seen,
    gender: now.gender ?? old.gender,
    voice: now.voice ?? old.voice,
    pitch: now.voice ? now.pitch : old.pitch,
    voiceDesc: now.voiceDesc ?? old.voiceDesc,
    age: now.age ?? old.age,
    eleven: now.eleven ?? old.eleven,
    magpie: now.magpie ?? old.magpie,
    ...(now.hero || old.hero ? { hero: true } : {}),
    ...via,
  };
}

/** A name of their own ("Irene", "Pope Devrigo"), not a description ("priest in green", "masked man"). */
function named(label: string): boolean {
  const words = label.trim().split(/\s+/);
  return words.every((w) => /^[^\p{L}]*(?:\p{Lu}|\p{Lo})/u.test(w)) && (words.length > 1 || !genderOfLabel(label));
}

/**
 * Two labels that cannot be one character, whatever the AI says: known
 * characters of the series (their voice sheets), a man and a woman, or two
 * names both heard many times. Pointed at one another by mistake, two of
 * the main characters spoke with one voice from then on.
 */
function apart(series: string, a: Pick<CastMember, 'label' | 'gender' | 'seen'>, b: Pick<CastMember, 'label' | 'gender' | 'seen'>): boolean {
  const known = sheetOf(series, a.label);
  if (known) return known !== sheetOf(series, b.label);
  if (a.gender && b.gender && a.gender !== b.gender) return true;
  return named(a.label) && named(b.label) && a.seen >= 3 && b.seen >= 3;
}

/**
 * A cast kept from before, put right: labels of no one ("inconnu", "???")
 * leave it, characters wrongly taken for another are on their own again, and
 * the names of a known character ("Grid", "Youngwoo") become one.
 */
function mend(series: string, cast: Record<string, CastMember>): void {
  for (const [key, m] of Object.entries(cast)) {
    if (key !== NARRATOR && isNarrator(m.label)) delete cast[key];
  }
  for (const [key, m] of Object.entries(cast)) {
    if (!m.sameAs) continue;
    const to = cast[resolve(cast, key)];
    if (!to || to.sameAs || to === m) delete m.sameAs;
    else if (apart(series, m, { ...to, seen: to.seen - m.seen })) {
      delete m.sameAs;
      to.seen = Math.max(1, to.seen - m.seen);
    }
  }
  for (const [key, m] of Object.entries(cast)) {
    if (m.sameAs || key === NARRATOR) continue;
    const own = keyFor(series, m.label);
    if (!own || own === key) continue;
    const label = sheetOf(series, m.label)?.names[0] ?? m.label;
    cast[own] = cast[own] && !cast[own].sameAs ? joined(cast[own], m) : { ...m, label };
    delete cast[key];
    for (const other of Object.values(cast)) if (other.sameAs === key) other.sameAs = own;
  }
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

/** Times more a value may have been said than the others: past it, being wrong for long could not be mended. */
const SURE_MAX = 6;

/**
 * What is believed of a character after one more answer of the AI: the value
 * said most often. The first answer used to stay for the whole series: a
 * woman taken once for a man had a man's voice in every chapter.
 */
export function believed<T>(kept: T | undefined, sure: number | undefined, said: T): { value: T; sure: number } {
  if (kept === undefined || kept === said) return { value: said, sure: Math.min(SURE_MAX, (kept === undefined ? 0 : (sure ?? 1)) + 1) };
  const left = (sure ?? 1) - 1;
  return left < 0 ? { value: said, sure: 1 } : { value: kept, sure: left };
}

/** The gender of a character as said once more; the voices given for the other one are given again. */
function hearGender(m: CastMember, said: 'male' | 'female'): void {
  if (m.told) return;
  const now = believed(m.gender, m.sure?.gender, said);
  m.sure = { ...m.sure, gender: now.sure };
  if (now.value === m.gender) return;
  const changed = m.gender !== undefined;
  m.gender = now.value;
  if (!changed) return;
  delete m.tone;
  if (!m.picked) {
    delete m.via;
    delete m.voice;
    delete m.pitch;
  }
  if (!m.eleven?.chosen) delete m.eleven;
  if (!m.magpie?.chosen) delete m.magpie;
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

/** Labels that are not characters: the story's, and the ones of someone who could not be told. */
export function isNarrator(label: string | undefined): boolean {
  return tellsStory(label) || isNobody(label);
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
  /** The name of the character (as it is shown, and kept). */
  label?: string;
}

/** What tells who says a line; with its text, an inner voice is told from the narration. */
export type Said = Pick<Bubble, 'speaker' | 'gender' | 'kind' | 'told'> & { translation?: string };

/**
 * Who says a line: the narrator for narration, captions and signs; else the
 * character, under the key they are known by in the series; else someone
 * the AI could not tell (never the narrator's voice: it is theirs alone).
 *
 * A box in the first person ("Je dois finir mon épée…") is an inner voice,
 * whatever the AI called it: the one of the character named with it, else
 * the hero's. What the reader said of a bubble is taken as it is.
 */
export function roleOf(title: string | undefined, b: Said): Role {
  const narrator: Role = { key: NARRATOR, narrator: true, unknown: false };
  const someone = !isNarrator(b.speaker) && speakerKey(b.speaker!) !== '';
  const inner = !b.told && b.kind !== 'sign' && !/^(sign|text|caption|syst[eè]me?)$/i.test(b.speaker?.trim() ?? '') && b.translation !== undefined && firstPerson(b.translation);
  if (b.kind === 'narration' || b.kind === 'sign' || tellsStory(b.speaker)) {
    if (!inner) return narrator;
    if (!someone) {
      const hero = title ? heroOf(title) : undefined;
      return hero ? { key: hero.key, narrator: false, unknown: false, gender: hero.gender, label: hero.label } : narrator;
    }
  }
  if (!someone) return { key: `?${b.gender ?? ''}`, narrator: false, unknown: true, gender: b.gender };
  const series = title ? seriesKeyOf(title) : '';
  const cast = title ? (load()[series] ?? {}) : {};
  const sheet = title ? sheetOf(series, b.speaker!) : undefined;
  const key = resolve(cast, keyFor(series, b.speaker!));
  return {
    key,
    narrator: false,
    unknown: false,
    gender: cast[key]?.gender ?? sheet?.gender ?? b.gender ?? genderOfLabel(b.speaker!),
    label: cast[key]?.label ?? sheet?.names[0] ?? b.speaker,
  };
}

/**
 * The hero of a series (their voice is the hero's): the one the reader
 * chose, else the one of its voice sheets, else the character seen most
 * once they have said a few lines.
 */
export function heroKey(title: string): string | undefined {
  return heroOf(title)?.key;
}

function heroOf(title: string): { key: string; label: string; gender?: 'male' | 'female' } | undefined {
  const cast = castOf(title).filter((m) => m.key !== NARRATOR && !isNarrator(m.label));
  const chosen = cast.find((m) => m.hero);
  if (chosen) return chosen;
  const sheet = seriesSheets(seriesKeyOf(title)).find((s) => s.hero);
  if (sheet) {
    const role = roleOf(title, { speaker: sheet.names[0] });
    return { key: role.key, label: role.label ?? sheet.names[0], gender: role.gender };
  }
  return cast[0] && cast[0].seen >= 5 ? cast[0] : undefined;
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
  const series = seriesKeyOf(title);
  const cast = (store[series] ??= {});
  for (const s of said) {
    const own = keyFor(series, s.label);
    if (!own) continue;
    const key = resolve(cast, own);
    const m = (cast[key] ??= { label: sheetOf(series, s.label)?.names[0] ?? s.label, seen: 0 });
    m.seen++;
    // (A known character's is on their sheet.)
    const gender = s.gender ?? genderOfLabel(s.label);
    if (gender && !sheetOf(series, s.label)) hearGender(m, gender);
    applySheet(series, m);
  }
  save(store);
}

/** How characters sound, as the AI says it with their lines: the voice described first, the age said most often. */
export function rememberVoices(title: string, said: { label: string; voice?: string; age?: string }[]): void {
  const store = load();
  const series = seriesKeyOf(title);
  let changed = false;
  for (const s of said) {
    const voice = s.voice?.trim().slice(0, 200);
    const age = s.age?.trim().toLowerCase().slice(0, 20);
    if (isNarrator(s.label) || (!voice && !age)) continue;
    const cast = (store[series] ??= {});
    const own = keyFor(series, s.label);
    const m = own ? cast[resolve(cast, own)] : undefined;
    // (A known character's are on their sheet.)
    if (!m || sheetOf(series, m.label)) continue;
    if (voice && !m.voiceDesc) {
      m.voiceDesc = voice;
      delete m.tone;
    }
    if (age && /^(?:child|teen|young adult|adult|old)$/.test(age)) {
      const now = believed(m.age, m.sure?.age, age);
      m.sure = { ...m.sure, age: now.sure };
      if (now.value !== m.age) {
        m.age = now.value;
        delete m.tone;
      }
    }
    changed = true;
  }
  if (changed) save(store);
}

/**
 * Two labels of one character (`older`, a description given before the story
 * named them; `name`, what they are called now): the older one points at the
 * name, which keeps the voices given under it unless it had its own.
 * `told`: by the reader, who knows better than what keeps two names apart.
 */
export function sameCharacter(title: string, older: string, name: string, told = false): void {
  if (isNarrator(older) || isNarrator(name)) return;
  const store = load();
  const series = seriesKeyOf(title);
  const cast = store[series];
  if (!cast) return;
  const from = keyFor(series, older);
  const a = cast[from] ? resolve(cast, from) : undefined;
  const b = resolve(cast, keyFor(series, name));
  if (!a || !b || a === b || a === NARRATOR || b === NARRATOR) return;
  const old = cast[a];
  const now = cast[b] ?? { label: sheetOf(series, name)?.names[0] ?? name, seen: 0 };
  applySheet(series, now);
  if (!told && apart(series, old, now)) return;
  cast[b] = joined(now, old);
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
  const hero = heroKey(title);
  return list
    .map((m) => {
      const before = Object.entries(all)
        .filter(([k, o]) => o.sameAs && resolve(all, k) === m.key)
        .map(([, o]) => o.label);
      const about = [m.gender, m.key === hero ? 'the hero' : '', before.length > 0 ? `before: ${before.slice(0, 3).join(', ')}` : ''].filter(Boolean).join('; ');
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
    delete m.tone;
  }
  save(store);
}
