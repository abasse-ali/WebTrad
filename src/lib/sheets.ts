/**
 * Voice sheets: how the characters of a series sound (gender, age, the kind
 * of voice an anime gives them), written once for the series, so that each
 * gets a fitting voice from the first page, whatever the AI guessed. Voices
 * are chosen or made from these descriptions; none copies an actor's. The
 * reader still changes any of them by ear (MixCast).
 *
 * And the reference of a series' voices ("the anime, season 1"): the AI
 * describes the voices of the characters without a sheet as it gives them.
 */
import { seriesOf } from './series';

export interface VoiceSheet {
  /** The names the character goes by (case, accents, spaces and dashes ignored). */
  names: string[];
  gender: 'male' | 'female';
  /** "child", "teen", "young adult", "adult" or "old", as the AI says it. */
  age: string;
  /** The voice, in English (matched with ElevenLabs' voices, or made from it): age, timbre, personality. */
  voice: string;
  /** The hero of the series (said with the hero's voice). */
  hero?: boolean;
}

interface SeriesSheets {
  /** Matches the series' name. */
  series: RegExp;
  /** The adaptation the voices follow, as the AI is told, and as French readers are. */
  reference: string;
  referenceFr: string;
  characters: VoiceSheet[];
  /** Names said otherwise than a voice of that language reads them ("fr": { Khan: 'Kane' }). */
  say?: Record<string, Record<string, string>>;
}

/** Raised when the sheets change: the characters are given theirs again. */
export const SHEETS_V = 1;

const SHEETS: SeriesSheets[] = [
  {
    series: /overgeared/i,
    reference: 'the Overgeared anime (season 1)',
    referenceFr: 'l’anime Overgeared (saison 1)',
    say: {
      fr: {
        Youngwoo: 'Yong-ou',
        'Young-woo': 'Yong-ou',
        Irene: 'Irène',
        Khan: 'Kane',
        Huroi: 'Huroï',
        Yura: 'Youra',
        Jishuka: 'Djichouka',
        Pon: 'Ponne',
        Regas: 'Régasse',
        Toban: 'Tobane',
        Kraugel: 'Kraoguel',
        Lauel: 'Laouel',
        Sehee: 'Sé-hi',
        'Se-hee': 'Sé-hi',
        Braham: 'Brahame',
        Euphemina: 'Euphémina',
        Devrigo: 'Dévrigo',
        Malacus: 'Malacusse',
        Yatan: 'Yatane',
        Reidan: 'Réïdane',
        Bairan: 'Baïrane',
        Doran: 'Dorane',
        Satisfy: 'Satisfaï',
        Overgeared: 'Oveur-guirde',
      },
    },
    characters: [
      {
        names: ['Grid', 'Shin Youngwoo', 'Youngwoo', 'Shin Young-woo'],
        hero: true,
        gender: 'male',
        age: 'young adult',
        voice: 'Young man in his twenties, ordinary everyday voice, very expressive, quick to complain or shout in comic outbursts, firm and confident in battle, anime protagonist',
      },
      { names: ['Khan'], gender: 'male', age: 'old', voice: 'Old blacksmith, deep gravelly voice, gruff but warm and fatherly' },
      { names: ['Irene'], gender: 'female', age: 'young adult', voice: 'Young noblewoman, soft clear gentle voice, kind and refined' },
      { names: ['Lord'], gender: 'male', age: 'child', voice: 'Young boy, bright clear child voice, earnest and brave' },
      { names: ['Huroi'], gender: 'male', age: 'young adult', voice: 'Young man, earnest and loyal, bright energetic voice, polite' },
      { names: ['Yura'], gender: 'female', age: 'young adult', voice: 'Young woman, cool calm low voice, composed, says little' },
      { names: ['Jishuka'], gender: 'female', age: 'young adult', voice: 'Confident young woman, bold playful voice with a teasing edge' },
      { names: ['Vantner'], gender: 'male', age: 'adult', voice: 'Big warrior, deep booming rough voice, brash' },
      { names: ['Pon'], gender: 'male', age: 'young adult', voice: 'Cheerful young man, lively loud voice' },
      { names: ['Regas'], gender: 'male', age: 'young adult', voice: 'Martial artist, intense hot-blooded rough voice' },
      { names: ['Toban'], gender: 'male', age: 'adult', voice: 'Adult man, a priest, warm clear voice, easily flustered' },
      { names: ['Kraugel', 'Sword Saint'], gender: 'male', age: 'young adult', voice: 'Calm serious young man, steady low voice, a master swordsman' },
      { names: ['Lauel'], gender: 'male', age: 'young adult', voice: 'Calm intelligent young man, polite measured voice, a strategist' },
      { names: ['Piaro'], gender: 'male', age: 'adult', voice: 'Grounded man, calm deep warm voice, a farmer and swordsman' },
      { names: ['Mercedes'], gender: 'female', age: 'young adult', voice: 'Knight woman, firm serious clear voice, loyal' },
      { names: ['Sehee', 'Shin Sehee', 'Se-hee'], gender: 'female', age: 'teen', voice: 'Teenage girl, bright lively voice' },
    ],
  },
];

/** A name without case, accents, spaces or signs ("Shin Young-woo" = "shinyoungwoo"). */
function bare(name: string): string {
  return name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/** The sheets of a series (by its cast key, or a chapter title). */
function sheetsOf(series: string): SeriesSheets | undefined {
  return SHEETS.find((s) => s.series.test(series));
}

/** The sheets of the series a cast key or chapter title is of. */
export function seriesSheets(seriesKey: string): VoiceSheet[] {
  return sheetsOf(seriesKey)?.characters ?? [];
}

/** The sheet of a character of a series (by any of their names; "Grid (Shin Youngwoo)" too). */
export function sheetOf(seriesKey: string, label: string): VoiceSheet | undefined {
  const sheets = seriesSheets(seriesKey);
  if (sheets.length === 0) return undefined;
  const tries = [label, ...label.split(/[()[\],/|]+/)].map(bare).filter(Boolean);
  return sheets.find((s) => s.names.some((n) => tries.includes(bare(n))));
}

/**
 * The known characters of a chapter's series, as told to the AI that says
 * who speaks: "Grid (male, the hero; also Shin Youngwoo), Irene (female)…".
 */
export function knownCharacters(title: string): string | undefined {
  const sheets = seriesSheets(seriesOf(title).key || title.trim().toLowerCase());
  if (sheets.length === 0) return undefined;
  return sheets
    .map((s) => {
      const about = [s.gender, s.hero ? 'the hero' : ''].filter(Boolean).join(', ');
      const also = s.names.slice(1).filter((n) => !n.includes('-'));
      return `${s.names[0]} (${about}${also.length > 0 ? `; also ${also.join(', ')}` : ''})`;
    })
    .join(', ');
}

/** The names of a chapter's series and how they are said in a language ("fr"). */
export function sheetSays(title: string, lang: string): { word: string; as: string }[] {
  const says = (sheetsOf(keyOf(title)) ?? sheetsOf(title))?.say?.[lang];
  return says ? Object.entries(says).map(([word, as]) => ({ word, as })) : [];
}

// --- the reference of a series' voices -------------------------------------------------

const REF_KEY = 'webtrad.voiceRef.v1';

function keyOf(title: string): string {
  return seriesOf(title).key || title.trim().toLowerCase();
}

function loadRefs(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(REF_KEY) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

/** The reference given by the reader for a series ("" when none). */
export function ownReference(title: string): string {
  return loadRefs()[keyOf(title)] ?? '';
}

/** What the voices of a series follow: the reader's reference, else the one of its sheets. */
export function voiceReference(title: string): string | undefined {
  return ownReference(title).trim() || sheetsOf(keyOf(title))?.reference || sheetsOf(title)?.reference;
}

/** The reference of the sheets of a series, in the reader's language (undefined without sheets). */
export function sheetReference(title: string, lang: 'fr' | 'en'): string | undefined {
  const sheets = sheetsOf(keyOf(title)) ?? sheetsOf(title);
  return lang === 'fr' ? sheets?.referenceFr : sheets?.reference;
}

/** The reference of a series' voices, as the reader gives it ("" forgets it). */
export function setVoiceReference(title: string, text: string): void {
  const refs = loadRefs();
  const value = text.trim().slice(0, 120);
  if (value) refs[keyOf(title)] = value;
  else delete refs[keyOf(title)];
  try {
    localStorage.setItem(REF_KEY, JSON.stringify(refs));
  } catch {
    /* not kept */
  }
}
