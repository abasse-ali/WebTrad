/**
 * How words are said. The short forms of games and comics are written out
 * before a voice reads them ("Niv. 250" → "niveau 250", "PV : 80/100" →
 * "points de vie : 80 sur 100"), and each series has the reader's own list
 * ("Youngwoo" said "Yong-ou"): a French voice reads foreign names its own way.
 */
import { seriesOf } from './series';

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
  [/(?<![\p{L}\p{N}])(?:niv|lvl|lv)\s*\.?\s*:?\s*(?=\d)/giu, 'niveau '],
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
  [/(?<![\p{L}\p{N}])vs\.?(?![\p{L}\p{N}])/giu, 'contre'],
  [/(?<![\p{L}\p{N}])n\s?°\s*(?=\d)/giu, 'numéro '],
  [/(?<![\p{L}\p{N}])[x×]\s?(?=\d)/giu, 'fois '],
  [/(?<=\d)\s?[x×](?![\p{L}\p{N}])/giu, ' fois'],
  [/(?<=\d)\s*\/\s*(?=\d)/gu, ' sur '],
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

/** The short forms of games written out in the language they are said in ("fr", "en"; others are left as they are). */
export function writtenOut(text: string, lang: string): string {
  const base = lang.toLowerCase().split(/[-_]/)[0];
  const rules = base === 'fr' ? FRENCH : base === 'en' ? ENGLISH : [];
  let t = text;
  for (const [re, said] of rules) t = t.replace(re, said);
  // A stretched cry ("NOOOOOOON"): three letters are enough, voices stumble over more.
  return t.replace(/(\p{L})\1{3,}/giu, '$1$1$1').replace(/\s+/g, ' ').trim();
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

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');

/** The text with the words of the series' list as they are said (whole words, capitals or not). */
export function withSays(text: string, title: string | undefined): string {
  if (!title) return text;
  const list = saysOf(title);
  if (list.length === 0) return text;
  // The longest first: "Shin Youngwoo" before "Shin".
  const said = new Map(list.map((s) => [s.word.toLocaleLowerCase().replace(/\s+/g, ' '), s.as]));
  const words = [...list].sort((a, b) => b.word.length - a.word.length).map((s) => escaped(s.word));
  return text.replace(new RegExp(`${START}(?:${words.join('|')})${END}`, 'giu'), (w) => said.get(w.toLocaleLowerCase().replace(/\s+/g, ' ')) ?? w);
}
