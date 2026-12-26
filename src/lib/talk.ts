/**
 * Who says what, told from the words and from what the app measured around
 * them (looks.ts), by an AI that reads no image: what it is asked, and what
 * its answer is checked against. Two bubbles of one mouth have one voice, a
 * sentence over two bubbles too, and people who talk answer each other.
 */
import { goesOn } from './acting';
import { isNarrator, speakerKey } from './cast';
import { genderOfLabel, tellsStory } from './labels';
import { englishName } from './languages';
import type { Form, Seen } from './looks';
import type { Bubble } from './types';

/** How a reader tells who speaks without seeing the drawings. */
const talkRules = (unnamed: string) => `You cannot see the pages. What was measured on them stands in brackets before each text:
- "box": a caption with straight sides: the narrator ("narrator", kind "narration") or a game window. But in the first person ("I", "my", "je", "mon", "ma", "moi") it is a character's inner voice, most often the hero's: that character, kind "thought".
- "round bubble", "bubble": a character says it aloud. "spiky bubble": a character shouts it. "cloud bubble": a character thinks it (kind "thought").
- "no bubble, on the drawing": a thought, a mutter or a cry of the character drawn there. "no bubble, on the empty page": the narrator, or the inner voice of the character the story follows.
- "black": an inner voice, a monster, someone evil or unreal, or the game's system.
- "big letters": cried out. "small letters": said low, to oneself.
- "joined to 2", "same mouth as 2": the one who says text 2 says this one too. "not the mouth of 2": someone else says it. "2 tails": two characters say it together.
- "— further down —", "— next page —" between two texts: drawings without words; the scene, or the one who speaks, may change there.
Find who speaks as an attentive reader does, from the words:
- First read everything, the lines before and after too: who is there, what each one wants and knows.
- Someone called by their name, title or rank in a line ("Khan!", "Master,", "hyung") is the one spoken TO, not the one who speaks: they often answer next.
- The other one answers a question, an order, a threat, an insult. A conversation goes back and forth: who says what must hold together from the first line to the last.
- A sentence that runs over several texts is said by one character.
- The way they speak tells them apart: tu or vous, polite or rude, young or old, their rank, what they are after.
- "I am X" ("Moi, X…") names the one who speaks. A line about someone ("Grid is here!", "he is strong") is seldom said by them.
- Words tell the gender of the one who speaks ("je suis prête", "je me suis trompée", 오빠, 언니, あたし: a woman; 형, 누나, 俺, 僕: a man), or of the one spoken to ("tu es blessée").
- Someone the story does not name gets a short description from who they are, the same every time, ${unnamed}, never "man" or "someone".
- Always give the most likely one, with "sure":0 when you hesitate; "unknown" only when nothing at all tells.`;

export interface TalkAsked {
  tags: string[];
  /** Ids of the sounds of actions, when they are heard; and of the ambiences. */
  sounds?: string[];
  ambiences: string[];
  fight: string;
  /** Some texts were read from the image by a machine: how they are corrected. */
  fix?: string;
  sameAs: string;
  /** How names are asked for (see sayRule). */
  say?: string;
  /** The reader's language: those the story does not name are described in it. */
  lang?: string;
}

/** Someone told from the words alone: by who they are, not by how they look. */
function unnamedIn(lang: string | undefined): string {
  const code = (lang ?? 'en').split('-')[0];
  if (code === 'en') return '("village elder", "guild master", "rival swordsman")';
  return code === 'fr' ? 'in French ("ancien du village", "maître de la guilde", "épéiste rival")' : `in ${englishName(lang!)} (as "village elder" or "guild master" is in English)`;
}

/** What the director is asked of texts it only reads. */
export function talkPrompt(o: TalkAsked): string {
  return `You are the director of an anime dub. You get the texts of a manga, manhwa or webtoon in reading order, and the lines to be spoken (already translated). For each numbered text, say who says it and how it is said.
${talkRules(unnamedIn(o.lang))}
Fields:
- "scene": first, in one short sentence: who is there, who talks to whom, and what happens.
- "speaker": the character's name when the story gives it, else that short description. Reuse the labels of the list of characters for the same people. "narrator" for narration, "sign" for text written in the scenery.
- "kind": "dialogue", "thought", "narration", "sign", or "sfx" for a noise (PAN, BZZZ, GRRR), said by no one.
- "gender": "male", "female" or "unknown".
- "tags": how the line is acted, 0 to 3 of: ${o.tags.map((t) => `[${t}]`).join(' ')}. From the words and the situation; most calm lines get none. "force": how strong that is: 1 a touch, 2 clearly, 3 as much as one can.
- For a character who is not in the list: "age" ("child", "teen", "young adult", "adult" or "old") and "voice", a short English description of the voice an anime dub would give them.
- "together": only for a text said by several at once, the labels of all of them.
${o.sameAs}
${o.fix ? `${o.fix}\n` : ''}- "ambience": the background of the scene from one text on, ids of this list, "none" when it is silent or unclear: ${o.ambiences.join(', ')}. "${o.fight}" is combat music: give it from the text where characters fight or are about to.
${o.sounds ? `- "sounds": the sounds of the actions the words tell, at most 1 for 4 texts, none when in doubt; "before": the number of the text the sound comes just before. Only ids of this list: ${o.sounds.join(', ')}.\n` : ''}${o.say ? `${o.say}\n` : ''}Answer with JSON only, leaving out every field that has nothing to say: {"scene":"...","lines":[{"id":1,"speaker":"...","kind":"dialogue","gender":"male","sure":1,"tags":"[angry]","force":2}],"ambience":[{"from":1,"id":"..."}]${o.sounds ? ',"sounds":[{"before":1,"sound":"..."}]' : ''}${o.say ? ',"say":{"Name":"spelling"}' : ''}}. One entry of "lines" for every numbered text.`;
}

/** Names a voice of that language would read wrong, asked with their spelling. */
export function sayRule(language: string, code: string, known: string[]): string {
  const example = code === 'fr' ? ` ({"Youngwoo":"Yong-ou","Jishuka":"Djichouka"})` : '';
  return `- "say": the names of people and places in these texts that a ${language} voice would read wrong, spelt the way a ${language} reader has to read them to say them right${example}. Leave out the names read right as they are written${known.length > 0 ? `, and these, known already: ${known.slice(0, 40).join(', ')}` : ''}.`;
}

// --- the answer, checked --------------------------------------------------------------

export interface Told {
  speaker?: string;
  gender?: 'male' | 'female';
  kind?: Bubble['kind'];
  /** The AI hesitated. */
  unsure?: boolean;
  /** The reader said it: it does not change. */
  fixed?: boolean;
}

export interface Line {
  text: string;
  form?: Form;
  tails?: number;
  /** The drawing goes on in silence before it: the scene may have changed. */
  apart?: boolean;
  told?: Told;
}

const named = (t?: Told): boolean => Boolean(t?.speaker) && !isNarrator(t!.speaker);
/** A character's line, known or not; not the narrator's, nor a sign. */
const speaks = (t?: Told): boolean => t !== undefined && t.kind !== 'narration' && t.kind !== 'sign' && !tellsStory(t.speaker);

/** Feminine forms after "je suis": a woman speaks (the masculine says nothing: translations fall back on it). */
const FEMININE = /(?:ée|euse|[^aeiouàâéèêëîïôöùûü]ie|[^qg]ue|[iu]se|ite|[rnc]te|elle|ive|enne|onne|olle|ette)$/;
const FEMININE_WORDS = new Set('seule prête sûre certaine fière première dernière étrangère légère entière sorcière guerrière inquiète complète discrète muette grande blonde gourmande ronde grosse rousse jalouse folle vieille douce fraîche pleine saine humaine froide sourde idiote bourgeoise sotte'.split(' '));
/** Forms that end the same way and are said by anyone. */
const NEUTER = new Set('athée hypocrite inerte alerte détective rebelle suite vite ensuite quitte élite trente quarante cinquante soixante'.split(' '));

/** The gender of the one who says a line, when its words tell it. */
export function genderTold(text: string): 'male' | 'female' | undefined {
  const t = ` ${text.toLocaleLowerCase().replace(/[’]/g, "'")} `;
  const about =
    /(?<![\p{L}'])(?:je\s+(?:ne\s+|n')?(?:me\s+)?(?:suis|serai|serais|reste|resterai)|j'(?:étais|en suis|ai (?:(?:jamais|toujours|déjà) )?été))\s+(?:(?:pas|plus|jamais|très|trop|si|tellement|vraiment|déjà|enfin|toute|aussi|encore|bien|un peu|complètement|totalement|presque|juste|toujours|désormais|maintenant|devenue?)\s+)*(?:((?:une?|la|le|ta|ton|sa|son|votre|leur)\s+|l')?(\p{L}+))/gu;
  for (const [, whose, w] of t.matchAll(about)) {
    // "Je suis ta mère", "je suis le roi": the word alone, not who comes after it.
    const said = whose ? genderOfLabel(w) : FEMININE_WORDS.has(w) || (FEMININE.test(w) && !NEUTER.has(w)) ? 'female' : undefined;
    if (said) return said;
  }
  // What Korean women, and men, call their elders.
  if (/(?<!\p{L})(?:oppa|unnie?|eonni)\s*[,!?….]/u.test(t)) return 'female';
  if (/(?<!\p{L})(?:hyung(?:[- ]?nim)?|noona|nuna)\s*[,!?….]/u.test(t)) return 'male';
  return undefined;
}

/** How many lines back someone may still be in the conversation. */
const TALKING = 6;

/**
 * The answer of the AI, put right where the page or the conversation says
 * otherwise. `same`: the texts said by one mouth, by their places; `before`:
 * who spoke just before these lines, the last one last.
 */
export function settle(lines: Line[], same: Seen['same'], before: Told[] = []): (Told | undefined)[] {
  const out = lines.map((l) => (l.told ? { ...l.told } : undefined));
  const take = (t: Told, from: Told) => {
    if (t.fixed) return;
    t.speaker = from.speaker;
    t.gender = from.gender ?? t.gender;
    t.unsure = true;
  };
  // A bubble with a tail, a shout, a cloud: someone's, never the narrator's.
  out.forEach((t, i) => {
    const { form, tails = 0 } = lines[i];
    if (!t || t.fixed || t.kind === 'sign') return;
    if (!speaks(t) && (tails > 0 || form === 'spiky' || form === 'cloud')) {
      t.kind = 'dialogue';
      if (!named(t)) t.speaker = undefined;
      t.unsure = true;
    }
    if (form === 'cloud' && t.kind !== 'narration') t.kind = 'thought';
  });
  // One mouth, one voice: the one most of its texts were given to.
  const group = lines.map((_, i) => i);
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i])));
  for (const s of same) group[root(s.b)] = root(s.a);
  const joined = new Set(same.filter((s) => s.joined).flatMap((s) => [s.a, s.b]));
  for (let g = 0; g < lines.length; g++) {
    const of = lines.map((_, i) => i).filter((i) => root(i) === g && speaks(out[i]));
    if (of.length < 2) continue;
    const votes = new Map<string, { told: Told; weight: number }>();
    for (const i of of) {
      const t = out[i]!;
      if (!named(t)) continue;
      const v = votes.get(speakerKey(t.speaker!)) ?? { told: t, weight: 0 };
      v.weight += t.fixed ? 20 : t.unsure ? 1 : 2;
      votes.set(speakerKey(t.speaker!), v);
    }
    let best: { told: Told; weight: number } | undefined;
    for (const v of votes.values()) if (!best || v.weight > best.weight) best = v;
    if (!best) continue;
    const winner = { ...best.told };
    for (const i of of) {
      const t = out[i]!;
      if (named(t) && speakerKey(t.speaker!) === speakerKey(winner.speaker!)) continue;
      // (Two faces close to each other: an answer it is sure of stands, but not inside one bubble.)
      if (!named(t) || t.unsure || joined.has(i)) take(t, winner);
    }
  }
  // A sentence over two bubbles: the same voice to its end.
  for (let i = 1; i < out.length; i++) {
    const [a, b] = [out[i - 1], out[i]];
    if (!a || !b || !speaks(a) || !speaks(b) || lines[i].apart || !goesOn(lines[i - 1].text, lines[i].text)) continue;
    if (named(a) && (!named(b) || (b.unsure && !a.unsure))) take(b, a);
    else if (named(b) && (!named(a) || (a.unsure && !b.unsure))) take(a, b);
  }
  // Someone the AI could not tell, in a conversation of two: the other one.
  for (let i = 0; i < out.length; i++) {
    const t = out[i];
    if (!t || t.fixed || !speaks(t) || named(t)) continue;
    const back: Told[] = [];
    let j = i - 1;
    for (; j >= 0 && i - j <= TALKING && !lines[j + 1].apart; j--) if (speaks(out[j]) && named(out[j])) back.push(out[j]!);
    if (j < 0 && !lines[0].apart) back.push(...[...before].reverse().slice(0, Math.max(0, TALKING - i)).filter((x) => speaks(x) && named(x)));
    const last = back[0];
    const other = back.find((x) => speakerKey(x.speaker!) !== speakerKey(last.speaker!));
    const who = new Set(back.map((x) => speakerKey(x.speaker!)));
    // (The line just before must be known: after two unknown ones, who knows whose turn it is.)
    const near = i > 0 && !lines[i].apart ? out[i - 1] : before[before.length - 1];
    if (!last || !other || who.size !== 2 || !named(near)) continue;
    if (t.gender && other.gender && t.gender !== other.gender) continue;
    take(t, other);
  }
  // Their gender: what most of their lines say, the words themselves counting twice.
  const votes = new Map<string, number>();
  out.forEach((t, i) => {
    if (!t || !speaks(t)) return;
    const words = genderTold(lines[i].text);
    if (!named(t)) {
      t.gender ??= words;
      return;
    }
    const key = speakerKey(t.speaker!);
    const weight = t.fixed ? 20 : 1;
    votes.set(key, (votes.get(key) ?? 0) + (t.gender === 'female' ? weight : t.gender === 'male' ? -weight : 0) + (words === 'female' ? 2 : words === 'male' ? -2 : 0));
  });
  for (const t of out) {
    const v = t && named(t) && speaks(t) ? votes.get(speakerKey(t.speaker!)) : undefined;
    if (v) t!.gender = v > 0 ? 'female' : 'male';
  }
  return out;
}
