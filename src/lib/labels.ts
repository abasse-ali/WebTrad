/**
 * The labels the AI gives to those who speak: a character's, the story's
 * ("narrator", "sign"), or a way of saying that it could not tell
 * ("unknown", "inconnu", "???", "unidentified man").
 */

/** Labels that tell the story: said by the narrator. */
export function tellsStory(label: string | undefined): boolean {
  return Boolean(label) && /^(narrator|narration|narrateur|narratrice|sign|text|caption|system|système)$/i.test(label!.trim());
}

/** Words saying that the speaker is not known. */
const NOT_TOLD = new Set(
  (
    'unknown unidentified unnamed unclear unspecified undetermined anonymous none null undefined nobody someone somebody anyone ' +
    'inconnu inconnue anonyme indéterminé indéterminée quelqu un personne aucun aucune'
  ).split(' '),
);

/** Words naming no one in particular: alone, or with the ones above, they are not a character. */
const ANYONE = new Set(
  (
    'speaker character person voice man woman boy girl male female guy lady other off screen offscreen not identified specified given known sure ' +
    'personnage voix homme femme garçon fille interlocuteur interlocutrice non identifié identifiée précisé hors champ'
  ).split(' '),
);

const ARTICLES = new Set('the a an le la l un une de d'.split(' '));

/** The label says that the speaker could not be told ("unknown", "inconnu", "???", "unknown man", "a man"). */
export function isNobody(label: string | undefined): boolean {
  const all = (label ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .filter(Boolean);
  // "???", "…", "n/a", "#3": no name in it.
  if (all.length === 0 || all.join(' ') === 'n a') return true;
  // A letter alone is a name ("A", "D"), not an article.
  const words = all.filter((w) => !ARTICLES.has(w));
  return words.length > 0 && words.every((w) => NOT_TOLD.has(w) || ANYONE.has(w));
}

/** The gender a description tells ("masked man", "jeune femme"), for a speaker the AI gave none. */
export function genderOfLabel(label: string): 'male' | 'female' | undefined {
  const l = label.toLowerCase();
  const has = (words: string) => new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, 'u').test(l);
  if (
    has(
      'woman|women|girl|lady|female|mother|mom|queen|princess|nun|priestess|witch|wife|sister|daughter|grandma|maid|heroine|femme|fille|dame|mère|reine|princesse|madame|demoiselle|sœur|soeur|prêtresse|sorcière|épouse|grand-mère|servante|héroïne',
    )
  )
    return 'female';
  if (
    has(
      'man|men|boy|guy|male|father|dad|king|prince|lord|sir|monk|priest|knight|husband|brother|grandpa|homme|garçon|gars|père|roi|seigneur|monsieur|moine|prêtre|chevalier|mari|frère|fils|grand-père',
    )
  )
    return 'male';
  return undefined;
}

/** A line said in the first person ("je", "mon", "I", "my"), what is quoted in it left out. */
export function firstPerson(text: string): boolean {
  const own = text.replace(/«[^»]*»|“[^”]*”|"[^"]*"/g, ' ');
  // Only words that mean nothing else in the other languages ("une mine d'or", "il a eu").
  return (
    /(?<![\p{L}\p{N}'’-])(?:je|moi|me|mon|ma|mes|my|myself|yo|io|ich|mich|mein|meine|meinen|meu|minha|i(?=\s+\p{L})|i['’](?:m|ll|ve|d))(?![\p{L}\p{N}-])/iu.test(own) ||
    /(?<![\p{L}\p{N}])[jm]['’]\p{L}/iu.test(own)
  );
}
