/**
 * How words are said. The short forms of games and comics are written out
 * before a voice reads them ("Niv. 250" → "niveau 250", "PV : 80/100" →
 * "points de vie : 80 sur 100"), and what is lettered as a noise is said as
 * one ("M-mais", "Tch", "Hyung-nim"). Names are said as they should be too
 * ("Youngwoo" as "Yong-ou"; a French voice reads foreign names its own way):
 * from the reader's own list for the series first, then from the voice
 * sheets, then as the AI spelt them when it met them.
 */
import { seriesOf } from './series';
import { sheetSays } from './sheets';

/** Words of a language written out: what is looked for, and what is said. */
type Rule = [RegExp, string];

/** Not in the middle of a word or of a number. */
const START = '(?<![\\p{L}\\p{N}])';
const END = '(?![\\p{L}\\p{N}])';
/** A game's short form alone ("PV"), written in capitals as games do. */
const short = (forms: string): RegExp => new RegExp(`${START}(?:${forms})${END}`, 'gu');
/** One that is also a word ("VIT", "FOR"): only next to its value ("VIT : 120", "+10 FOR"). */
const stat = (forms: string): RegExp => new RegExp(`${START}(?:${forms})(?=\\s*[:=+]\\s*\\d)|(?<=[+]\\s?\\d{1,6}\\s?)(?:${forms})${END}`, 'gu');

const FRENCH: Rule[] = [
  [/(?<![\p{L}\p{N}.])M\.\s*(?=\p{Lu}\p{L})/gu, 'monsieur '],
  [/(?<![\p{L}\p{N}])M(?:me|ME)\.?(?=\s+\p{Lu})/gu, 'madame'],
  [/(?<![\p{L}\p{N}])M(?:lle|LLE)\.?(?=\s+\p{Lu})/gu, 'mademoiselle'],
  [/(?<![\p{L}\p{N}])D[rR]\.?(?=\s+\p{Lu})/gu, 'docteur'],
  [/(?<![\p{L}\p{N}])(?:niv|lvl|lv|nv)\s*\.?\s*:?\s*(?=\d)/giu, 'niveau '],
  [/(?<![\p{L}\p{N}])niv\.(?!\p{L})/giu, 'niveau'],
  [short('PVM|HPM'), 'points de vie maximum'],
  [short('PV|HP'), 'points de vie'],
  [short('PM|MP'), 'points de mana'],
  [/(?<=\d\s?)(?:EXP|XP)(?![\p{L}\p{N}])/gu, 'points d’expérience'],
  [short('EXP|XP'), 'expérience'],
  [short('ATQ|ATK'), 'attaque'],
  [short('DÉF|DEF'), 'défense'],
  [stat('STR|FOR'), 'force'],
  [stat('AGI'), 'agilité'],
  [stat('DEX'), 'dextérité'],
  [stat('INT'), 'intelligence'],
  [stat('VIT'), 'vitalité'],
  [stat('END'), 'endurance'],
  [stat('LUK|LCK'), 'chance'],
  [/(?<=\d)\s?v(?:s\.?)?\s?(?=\d)/giu, ' contre '],
  [/(?<![\p{L}\p{N}])vs\.?(?![\p{L}\p{N}])/giu, 'contre'],
  [/(?<![\p{L}\p{N}])n\s?°\s*(?=\d)/giu, 'numéro '],
  [/(?<![\p{L}\p{N}])[x×]\s?(?=\d)/giu, 'fois '],
  [/(?<=\d)\s?[x×](?![\p{L}\p{N}])/giu, ' fois'],
  [/(?<=\d)\s*\/\s*(?=\d)/gu, ' sur '],
  [/(?<=\d)\s?s(?![\p{L}\p{N}'’])/gu, ' secondes'],
  [/(?<=\d)\s?mi?n(?![\p{L}\p{N}])/giu, ' minutes'],
  [/(?<=\d{2}|,\d)\s?k(?![\p{L}\p{N}'’])/giu, ' mille'],
  [/\s*₩/gu, ' wons'],
  [/\s*¥/gu, ' yens'],
  [short('svp|SVP'), 's’il vous plaît'],
  [short('stp|STP'), 's’il te plaît'],
  [short('mdr|MDR|ptdr|PTDR'), 'mort de rire'],
  [short('rdv|RDV'), 'rendez-vous'],
  [short('tkt|TKT'), 't’inquiète'],
  [short('bcp|BCP'), 'beaucoup'],
  [short('qqn|QQN'), 'quelqu’un'],
  [short('qqch|QQCH'), 'quelque chose'],
  [short('tjrs|TJRS|tjs|TJS'), 'toujours'],
];

const ENGLISH: Rule[] = [
  [/(?<![\p{L}\p{N}])(?:lvl|lv)\s*\.?\s*:?\s*(?=\d)/giu, 'level '],
  [short('EXP|XP'), 'experience'],
  [short('ATK'), 'attack'],
  [short('DEF'), 'defense'],
  [/(?<![\p{L}\p{N}])vs\.?(?![\p{L}\p{N}])/giu, 'versus'],
  [/(?<![\p{L}\p{N}])[x×]\s?(?=\d)/giu, 'times '],
  [/(?<=\d)\s*\/\s*(?=\d)/gu, ' out of '],
];

/** Short forms said letter by letter: put back in capitals in a text brought to sentence case. */
const SPELLED = /(?<![\p{L}\p{N}])(?:pnj|npc|pvp|pve|mmorpg|mmo|rpg|afk|gg|dps|aoe|vip|ko)(?![\p{L}\p{N}])/giu;

const baseOf = (lang: string) => lang.toLowerCase().split(/[-_]/)[0];

/** Numbers whose thousands are set apart ("1 000 000", "1,000,000", "1.000.000"): one number, not several. */
function wholeNumbers(text: string): string {
  return text
    .replace(/(?<![\d.,])\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?![\d])/g, (n) => n.replace(/\D/g, ''))
    .replace(/(?<![\d.,])\d{1,3}(?:,\d{3})+(?![\d.,]\d|\d)/g, (n) => n.replace(/\D/g, ''))
    .replace(/(?<![\d.,])\d{1,3}(?:\.\d{3})+(?![\d.,]\d|\d)/g, (n) => n.replace(/\D/g, ''));
}

/** What a Roman number is worth ("XIV": 14), 0 when it is none. */
export function roman(n: string): number {
  const worth: Record<string, number> = { I: 1, V: 5, X: 10 };
  let value = 0;
  for (let i = 0; i < n.length; i++) {
    const v = worth[n[i]] ?? 0;
    value += v < (worth[n[i + 1]] ?? 0) ? -v : v;
  }
  // Written back, it is the same one ("IIX" is none).
  let back = '';
  let left = value;
  for (const [sign, v] of [['X', 10], ['IX', 9], ['V', 5], ['IV', 4], ['I', 1]] as const) for (; left >= v; left -= v) back += sign;
  return value > 0 && value < 40 && back === n ? value : 0;
}

/** Numbered in Roman: always after these words, two signs at least after the others and after a name ("Louis XIV"). */
const NUMBERED = 'chapitre|chap\\.?|partie|acte|tome|volume|vol\\.?|saison|livre|épisode|chapter|part|act|book|season';
const RANKED = 'phase|niveau|type|étage|version|étape|palier|degré|stade|arc|scène|classe|rang|tier|stage|level|floor';
const ROMANS = [
  new RegExp(`${START}((?:${NUMBERED})\\s+)([IVX]{1,6})(?![\\p{L}\\p{N}'’])`, 'giu'),
  new RegExp(`${START}((?:${RANKED})\\s+)([IVX]{2,6})(?![\\p{L}\\p{N}'’])`, 'giu'),
  new RegExp(`${START}(\\p{Lu}\\p{Ll}+\\s+)([IVX]{2,6})(?![\\p{L}\\p{N}'’])`, 'gu'),
];

function romanNumbers(text: string): string {
  let t = text;
  for (const re of ROMANS) t = t.replace(re, (all: string, before: string, n: string) => (roman(n) > 0 ? `${before}${roman(n)}` : all));
  return t;
}

/** The short forms of games written out in the language they are said in ("fr", "en"; others are left as they are). */
export function writtenOut(text: string, lang: string): string {
  const base = baseOf(lang);
  const rules = base === 'fr' ? FRENCH : base === 'en' ? ENGLISH : [];
  let t = rules.length > 0 ? romanNumbers(wholeNumbers(text)) : text;
  for (const [re, said] of rules) t = t.replace(re, said);
  // A stretched cry ("NOOOOOOON"): three letters are enough, voices stumble over more.
  // (As they are written: "Aaaaah" is "Aaah"; "AAAh" was said letter by letter.)
  return t.replace(/(\p{L})\1{3,}/giu, (cry) => cry.slice(0, 3)).replace(/\s+/g, ' ').trim();
}

// --- as it is spoken ---------------------------------------------------------------

/** Languages written with our letters: their voices cannot read the others. */
const LATIN = new Set('fr en es pt de it nl pl tr vi id ro cs sv da no fi hu ca hr sk sl'.split(' '));
const OTHER_SCRIPTS = /[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303f\uff00-\uffef]+/gu;

/** A word for another, its capital kept ("Tch" → "Tche"). */
const like = (from: string, to: string) => (/^\p{Lu}/u.test(from) ? to.replace(/^\p{L}/u, (c) => c.toLocaleUpperCase()) : to);
const word = (forms: string, before = START): RegExp => new RegExp(`${before}(?:${forms})${END}`, 'giu');

/** Cries and noises, as a French voice says them: spelt with no vowel, they were read letter by letter. */
const FRENCH_CRIES: Rule[] = [
  [word('t(?:ch+|sk+|ss+k?|sh+)t?'), 'tche'],
  [word('h+m+(?:ph?|f|pf)?|m{2,}h*|mh+m*|humph'), 'hum'],
  [word('pf{2,}t*|pfiou|pfiu'), 'pfou'],
  [word('a+r*gh+|u+r*gh+|ugh+|gah+|guh+|gack|arg'), 'argh'],
  [word('k(?:u|eu)?g?h+|keuk|kuk|keu+h*'), 'keuh'],
  [word('huh+'), 'hein'],
  [word('u+h+m*|u+m+|erm+'), 'euh'],
  [word('heh'), 'hé'],
  [word('wow+|whoa+h*|woah+|uwa+h*'), 'ouah'],
  [word('o{2,}h*'), 'oh'],
  [word('yeah+'), 'ouais'],
  [word('nah'), 'nan'],
  [word('yay+'), 'youpi'],
  [word('w?ho{2,}ps|o{2,}ps'), 'oups'],
  [word('ouch|oww*'), 'aïe'],
  [word('hey+'), 'hé'],
  [word('eww*'), 'beurk'],
  [word('ahem'), 'hum hum'],
  [word('(?:s+|c+)h{2,}t?'), 'chut'],
  [word('ps{2,}t'), 'psitt'],
];

/** What Korean and Japanese characters call each other, and words of their worlds: read as French, no one would know them. */
const FRENCH_FOREIGN: Rule[] = [
  [word('nim', '(?<=\\p{L}[-‑])'), 'nime'],
  [word('kun', '(?<=\\p{L}[-‑])'), 'koune'],
  [word('chan', '(?<=\\p{L}[-‑])'), 'tchane'],
  [word('san', '(?<=\\p{L}[-‑])'), 'sanne'],
  [word('hyung'), 'yong'],
  [word('hyungnim'), 'yongnime'],
  [word('noona|nuna'), 'nouna'],
  [word('unnie?|eonni'), 'onni'],
  [word('s(?:u|eo)nbae'), 'sonbè'],
  [word('s(?:u|eo)nbaenim'), 'sonbènime'],
  [word('hoo?bae|hubae'), 'houbè'],
  [word('ah?juss?h?i'), 'adjossi'],
  [word('ah?jumm?a'), 'adjouma'],
  [word('maknae'), 'mangnè'],
  [word('chaebol'), 'tchèbol'],
  [word('sensei'), 'sènnseï'],
  [word('se[nm]pai'), 'sènnpaï'],
  [word('kou?hai'), 'kohaï'],
  [word('onii'), 'oni'],
  [word('onee'), 'oné'],
  [word('shifu'), 'chifou'],
  [word('murim'), 'mourime'],
  [word('qi'), 'tchi'],
];

const VOWEL = /[aeiouyàâäéèêëîïôöùûüÿœæ]/i;

/** The start of a French word said by itself, as one stumbles over it ("M" of "mais": "me"). */
function stumble(part: string, of: string): string {
  const p = part.toLocaleLowerCase();
  const w = of.toLocaleLowerCase();
  const next = w[p.length] ?? '';
  let said = p;
  if (p === 'h') said = /^h[^aeiouyàâéèêëîïôöùûüœæ]*[aeiouyàâéèêëîïôöùûüœæ]/.exec(w)?.[0] ?? 'he';
  else if (p === 'c') said = /[eéèêiîy'’]/.test(next) ? 'se' : next === 'h' ? 'che' : 'que';
  else if (p === 'g') said = /[eéèêiîy]/.test(next) ? 'je' : 'gue';
  else if (p === 'q' || p === 'qu') said = 'que';
  else if (!VOWEL.test(p)) said = `${p}e`;
  else if (p === 'e') said = /^e[nm]/.test(w) ? 'en' : /^eu/.test(w) ? 'eu' : 'è';
  else if (p === 'o') said = /^o[ui]/.test(w) ? 'ou' : 'o';
  else if (p === 'a') said = /^au/.test(w) ? 'o' : /^ai/.test(w) ? 'è' : 'a';
  else if (p === 'u' || p === 'i') said = w.startsWith(`${p}n`) && !VOWEL.test(w[2] ?? 'a') ? `${p}n` : /^un/.test(w) ? 'un' : p;
  return like(part, said);
}

/** "M-mais", "J-j-je", "QU-QUOI", "T… tu": the start of a word said again. A letter alone was said by its name ("ème mais"). */
function stutters(text: string): string {
  return text.replace(/(?<![\p{L}\p{N}'’\-‑])((?:\p{L}{1,3}(?:[-‑–]|…|\.{2,3})\s?)+)(\p{L}[\p{L}'’]*)/gu, (all: string, before: string, of: string, at: number) => {
    const parts = before.split(/[-‑–…]|\.{2,3}/).map((p) => p.trim()).filter(Boolean);
    const low = of.toLocaleLowerCase();
    if (!parts.every((p) => p.length < of.length && low.startsWith(p.toLocaleLowerCase()) && (p.length === 1 || !VOWEL.test(p) || /^qu$/i.test(p)))) return all;
    // "Il y a… attends": a word, not the start of the next one, unless the line begins there.
    if (/…|\.\./.test(before) && VOWEL.test(parts[0]) && /[^\s.!?…«“"(]\s*$/u.test(text.slice(0, at))) return all;
    return `${parts.map((p) => stumble(p, of)).join('-')}-${of}`;
  });
}

/** Ranks are letters ("rang S"), and "SSS" three of them, not a hiss; "a" is a verb more often than a rank. */
const RANK = new RegExp(`${START}((?:rang|classe|grade|donjon|chasseur|monstre|portail|porte|objet|arme|rank|class)s?\\s+(?:de\\s+(?:rang|classe)\\s+)?)(s{2,3}|[bcdefs]|a(?=\\s*(?:[.,!?…)+]|$)))(\\+)?(?![\\p{L}\\p{N}'’-])`, 'giu');

/** Small words whose capitals are only there for weight ("C’est MON épée"). */
const SMALL = new Set(
  'tu te se sa on en un le la les ma mes ta tes ses des du au aux ou où et est es as si ni ne pas qui que non oui toi moi lui il ils ce cet ça ces mon ton son une peu ici là vu dit the and you not my me his her our no yes'.split(' '),
);
const LETTERS = new Set('pnj npc pvp pve mmorpg mmo rpg afk gg dps aoe vip ko'.split(' '));

/** A word in capitals among others that are not: said as a word, not letter by letter. */
export function calmCapitals(text: string): string {
  return text.replace(/(?<![\p{L}\p{N}])\p{Lu}{2,}(?![\p{L}\p{N}])/gu, (w) => {
    const low = w.toLocaleLowerCase();
    if (LETTERS.has(low)) return w;
    return (w.length >= 4 ? VOWEL.test(low) : SMALL.has(low)) ? low : w;
  });
}

/** A line as it is spoken in `lang`, once its short forms are written out and its capitals gone. */
export function asSpoken(text: string, lang: string): string {
  const base = baseOf(lang);
  let t = LATIN.has(base) ? text.replace(OTHER_SCRIPTS, ' ') : text;
  t = t
    .replace(/^\s*[-–—]\s+/, '')
    .replace(/(?:\.\s?){3,}/g, '… ')
    .replace(/…(?:\s*…)+/g, '…')
    .replace(/([!?])\1{3,}/g, '$1$1$1')
    .replace(/(?:\?!){2,}|(?:!\?){2,}/g, '?!');
  if (base === 'fr') {
    t = stutters(t);
    for (const [re, said] of [...FRENCH_FOREIGN, ...FRENCH_CRIES]) t = t.replace(re, (w: string) => like(w, said));
    t = t.replace(RANK, (_: string, before: string, r: string, plus?: string) => before + [...r.toLocaleUpperCase()].join(' ') + (plus ? ' plus' : ''));
  }
  return t.replace(/\s+/g, ' ').replace(/\s+(?=[,.…])/g, '').trim();
}

/** Short forms said letter by letter, in capitals again. */
export function spelledOut(text: string): string {
  return text.replace(SPELLED, (w) => w.toLocaleUpperCase());
}

// --- the reader's own list, per series ------------------------------------------

export interface Say {
  /** The word as it is written ("Youngwoo"). */
  word: string;
  /** How it is said ("Yong-ou"). */
  as: string;
}

const KEY = 'webtrad.say.v1';

function seriesKey(title: string): string {
  return seriesOf(title).key || title.trim().toLowerCase();
}

function load(): Record<string, Say[]> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, Say[]>) : {};
  } catch {
    return {};
  }
}

/** The words of a series said another way than they are written. */
export function saysOf(title: string): Say[] {
  const list = load()[seriesKey(title)];
  return Array.isArray(list) ? list.filter((s) => typeof s?.word === 'string' && typeof s?.as === 'string') : [];
}

export function setSays(title: string, list: Say[]): void {
  const all = load();
  const clean = list.map((s) => ({ word: s.word.trim(), as: s.as.trim() })).filter((s) => s.word && s.as);
  if (clean.length > 0) all[seriesKey(title)] = clean;
  else delete all[seriesKey(title)];
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* storage full: the words are said as they are written */
  }
}

// --- names found by themselves, per series and language --------------------------------

const AUTO_KEY = 'webtrad.say.auto.v1';
/** At most so many names kept for a series (the oldest go first). */
const AUTO_MAX = 150;

const lower = (s: string) => s.toLocaleLowerCase().replace(/\s+/g, ' ').trim();

function loadAuto(): Record<string, Say[]> {
  try {
    const v = JSON.parse(localStorage.getItem(AUTO_KEY) ?? '{}') as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, Say[]>) : {};
  } catch {
    return {};
  }
}

const autoKey = (title: string, lang: string) => `${seriesKey(title)}|${baseOf(lang)}`;

/** The names of a series the app says another way by itself: those of its voice sheets, then those the AI spelt; the reader's own list goes before. */
export function autoSaysOf(title: string, lang: string): Say[] {
  const own = new Set(saysOf(title).map((s) => lower(s.word)));
  const out = new Map<string, Say>();
  for (const s of [...sheetSays(title, baseOf(lang)), ...(loadAuto()[autoKey(title, lang)] ?? [])]) {
    const key = lower(s.word);
    if (!own.has(key) && !out.has(key)) out.set(key, s);
  }
  return [...out.values()];
}

/** What is heard of a word, roughly, whatever way it is spelt: its consonants ("w" is a vowel: French writes it "ou"). */
function sounds(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '')
    .replace(/ph/g, 'f')
    .replace(/t?sch|tch|dj|sh|ch|zh|j/g, 'j')
    .replace(/g(?=[eiy])/g, 'j')
    .replace(/gu|gh/g, 'g')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/qu|ck|kh|c|q/g, 'k')
    .replace(/x/g, 'ks')
    .replace(/z/g, 's')
    .replace(/[aeiouhyw]/g, '')
    .replace(/(.)\1+/g, '$1');
}

/**
 * Is `as` another spelling of the same name ("Jishuka", "Djichouka")? An AI
 * now and then answers with a translation, another name or a whole
 * sentence: such a one would be said in its place in every chapter.
 */
export function plausibleSay(word: string, as: string): boolean {
  if (!/^\p{Lu}[\p{L}\p{M}'’ -]*$/u.test(word) || !/^[\p{L}\p{M}'’ -]+$/u.test(as)) return false;
  if (word.length < 2 || word.length > 40 || as.length > word.length * 2 + 4) return false;
  if (lower(word) === lower(as)) return false;
  // As it looks, with Korean's hard "g" ("Geum"), with Chinese's "x" and "q" ("Xuan", "Qin").
  const ways = [word, word.replace(/g(?=[eiy])/gi, 'gu'), word.replace(/(?<!\p{L})(?:x|q(?!u))/giu, 'ch')];
  const b = sounds(as);
  return ways.some((w) => alike(sounds(w), b) >= 0.7);
}

/** Share of the letters two strings have in common, in the same order. */
function alike(a: string, b: string): number {
  const row = new Array<number>(b.length + 1).fill(0);
  for (const c of a) {
    let left = 0;
    for (let j = 1; j <= b.length; j++) {
      const up = row[j];
      row[j] = c === b[j - 1] ? left + 1 : Math.max(up, row[j - 1]);
      left = up;
    }
  }
  const long = Math.max(a.length, b.length);
  return long === 0 ? 1 : row[b.length] / long;
}

/** Keeps the names of an answer of the AI ({"Youngwoo":"Yong-ou"}), those that are in the texts and that can be another spelling. */
export function rememberSays(title: string, lang: string, raw: unknown, texts: string[]): number {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 0;
  const all = lower(texts.join('\n'));
  const auto = loadAuto();
  const key = autoKey(title, lang);
  const list = Array.isArray(auto[key]) ? auto[key] : [];
  const known = new Set([...saysOf(title), ...sheetSays(title, baseOf(lang)), ...list].map((s) => lower(s.word)));
  let added = 0;
  for (const [w, a] of Object.entries(raw)) {
    const name = w.replace(/\s+/g, ' ').trim();
    const as = typeof a === 'string' ? a.replace(/\s+/g, ' ').trim() : '';
    if (known.has(lower(name)) || !all.includes(lower(name)) || !plausibleSay(name, as)) continue;
    known.add(lower(name));
    list.push({ word: name, as });
    added++;
  }
  if (added === 0) return 0;
  auto[key] = list.slice(-AUTO_MAX);
  try {
    localStorage.setItem(AUTO_KEY, JSON.stringify(auto));
  } catch {
    /* storage full: said as they are written */
  }
  return added;
}

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');

function replaced(text: string, list: Say[], put: (as: string) => string = (as) => as): string {
  if (list.length === 0) return text;
  // The longest first: "Shin Youngwoo" before "Shin".
  const said = new Map(list.map((s) => [lower(s.word), s.as]));
  const words = [...list].sort((a, b) => b.word.length - a.word.length).map((s) => escaped(s.word));
  return text.replace(new RegExp(`${START}(?:${words.join('|')})${END}`, 'giu'), (w) => {
    const as = said.get(lower(w));
    return as === undefined ? w : put(as);
  });
}

/**
 * The words of the reader's list set aside in a text before anything else is
 * done to it: they are said as the reader asked, to the letter. `back` puts
 * them in again.
 */
export function heldSays(text: string, title: string | undefined): { text: string; back: (t: string) => string } {
  const kept: string[] = [];
  const held = title ? replaced(text, saysOf(title), (as) => `\ue000${String.fromCharCode(0xe100 + kept.push(as) - 1)}\ue001`) : text;
  return { text: held, back: (t) => t.replace(/\ue000([\ue100-\uf8ff])\ue001/g, (_, c: string) => kept[c.charCodeAt(0) - 0xe100] ?? '') };
}

/** The text with the names of the series as they are said (whole words, capitals or not): the reader's list, then the app's. */
export function withSays(text: string, title: string | undefined, lang = ''): string {
  if (!title) return text;
  return replaced(text, [...(lang ? autoSaysOf(title, lang) : []), ...saysOf(title)]);
}
