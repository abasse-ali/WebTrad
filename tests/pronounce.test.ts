import { beforeEach, describe, expect, it, vi } from 'vitest';
import { autoSaysOf, plausibleSay, rememberSays, roman, saysOf, setSays, writtenOut } from '../src/lib/pronounce';
import { spokenText } from '../src/lib/voices';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
beforeEach(() => store.clear());

const fr = (text: string) => spokenText(text, 'fr');

describe('the short forms of games, said in full', () => {
  it('levels, life, mana and experience', () => {
    expect(fr('[NIV. 250] GRID')).toBe('Niveau 250, grid');
    expect(fr('Lv.99 Boss')).toBe('niveau 99 Boss');
    expect(fr('PV : 4500/5000')).toBe('Points de vie : 4500 sur 5000');
    expect(fr('Il te reste 12 PM')).toBe('Il te reste 12 points de mana');
    expect(fr('+500 XP')).toBe('+500 points d’expérience');
    expect(fr('Tu gagnes de l’EXP')).toBe('Tu gagnes de l’expérience');
    expect(fr('ATQ +20, DÉF +5')).toBe('Attaque +20, défense +5');
  });

  it('the brackets of a game window are not said', () => {
    expect(fr('[QUÊTE TERMINÉE] VOUS AVEZ GAGNÉ 3 NIVEAUX.')).toBe('Quête terminée, vous avez gagné 3 niveaux.');
    expect(fr('【Compétence】')).toBe('Compétence');
    expect(fr('{Grid} | Forgeron')).toBe('Grid, Forgeron');
  });

  it('a stat that is also a word only next to its value', () => {
    expect(fr('VIT : 120')).toBe('Vitalité : 120');
    expect(fr('IL VIT ICI')).toBe('Il vit ici');
    expect(fr('FOR INTÉRIEUR')).toBe('For intérieur');
    expect(fr('+10 FOR')).toBe('+10 force');
    expect(fr('THE END')).toBe('The end');
  });

  it('versus, times and numbers', () => {
    expect(fr('GRID VS KRAUGEL')).toBe('Grid contre kraugel');
    expect(fr('DÉGÂTS X2 !')).toBe('Dégâts fois 2 !');
    expect(fr('Combo 5x')).toBe('Combo 5 fois');
    expect(fr('Le n°3')).toBe('Le numéro 3');
    // Not inside a word.
    expect(fr('Rex2 et 12xp')).toBe('Rex2 et 12xp');
    expect(fr('Le PVC et les HPA')).toBe('Le PVC et les HPA');
  });

  it('keeps the short forms that are spelt out in capitals', () => {
    expect(fr('CE PNJ EST FORT EN PVP !')).toBe('Ce PNJ est fort en PVP !');
  });

  it('a stretched cry is shortened', () => {
    expect(fr('NOOOOOOOON !!!')).toBe('Nooon !!!');
    expect(fr('AAAAAH')).toBe('Aaah');
    expect(fr('Aaaaaaaah ! Nooooon !')).toBe('Aaah ! Nooon !');
  });

  it('in English, and other languages left as they are', () => {
    expect(spokenText('LV. 50 VS LV. 80', 'en')).toBe('Level 50 versus level 80');
    expect(writtenOut('Lv. 50', 'es')).toBe('Lv. 50');
    expect(spokenText('NIV. 250')).toBe('Niv. 250');
  });
});

describe('the reader’s own list', () => {
  const chapter12 = 'Overgeared - Chapitre 12';
  const chapter13 = 'Overgeared - Chapitre 13';

  it('says a name another way, in every chapter of the series', () => {
    setSays(chapter12, [
      { word: 'Youngwoo', as: 'Yong-ou' },
      { word: 'Shin Youngwoo', as: 'Chine Yong-ou' },
      { word: ' ', as: 'rien' },
    ]);
    expect(saysOf(chapter13)).toHaveLength(2);
    expect(spokenText('YOUNGWOO, C’EST TOI ?', 'fr', chapter13)).toBe('Yong-ou, c’est toi ?');
    expect(spokenText('Je suis Shin Youngwoo.', 'fr', chapter13)).toBe('Je suis Chine Yong-ou.');
    expect(spokenText('Youngwoos', 'fr', chapter13)).toBe('Youngwoos');
    // Another series says it as it is written.
    expect(spokenText('Youngwoo', 'fr', 'Solo Leveling - Chapitre 1')).toBe('Youngwoo');
  });

  it('is forgotten when emptied', () => {
    setSays(chapter12, [{ word: 'Khan', as: 'Kane' }]);
    setSays(chapter12, []);
    expect(saysOf(chapter12)).toEqual([]);
    expect(store.get('webtrad.say.v1')).toBe('{}');
  });

  it('takes signs in a word as they are', () => {
    setSays(chapter12, [{ word: 'S.A.', as: 'essa' }]);
    expect(spokenText('La S.A. attaque', 'fr', chapter12)).toBe('La essa attaque');
    expect(spokenText('La SxAx attaque', 'fr', chapter12)).toBe('La SxAx attaque');
  });
});

describe('spoken as people speak', () => {
  it('stutters: the start of the word, not the name of a letter', () => {
    expect(fr('M-MAIS QU’EST-CE QUE…')).toBe('Me-mais qu’est-ce que…');
    expect(fr('J-j-je ne sais pas !')).toBe('Je-je-je ne sais pas !');
    expect(fr('QU-QUOI ?!')).toBe('Que-quoi ?!');
    expect(fr('C-c’est toi ?')).toBe('Se-c’est toi ?');
    expect(fr('G-Grid !')).toBe('Gue-Grid !');
    expect(fr('T… tu mens !')).toBe('Te-tu mens !');
    expect(fr('A… attends !')).toBe('A-attends !');
  });

  it('words with a hyphen and sentences left open are no stutter', () => {
    for (const line of ['Peut-être que non', 'A-t-il fini ?', 'Y a-t-il quelqu’un ?', 'Un t-shirt', 'C’est-à-dire', 'Vas-y !', 'Non-non', 'Je… je ne sais pas…']) expect(fr(line)).toBe(line);
    expect(fr('Il y a… attends, quoi ?')).toBe('Il y a… attends, quoi ?');
  });

  it('cries and noises as a French voice says them', () => {
    expect(fr('TCH !')).toBe('Tche !');
    expect(fr('Hmph.')).toBe('Hum.');
    expect(fr('Huh ? Uh… Ouch !')).toBe('Hein ? Euh… Aïe !');
    expect(fr('SHHH !')).toBe('Chut !');
    // Words that look like them.
    expect(fr('Un hub, une hutte')).toBe('Un hub, une hutte');
  });

  it('ranks, letter by letter', () => {
    expect(fr('UN DONJON DE RANG S !')).toBe('Un donjon de rang S !');
    expect(fr('Un chasseur de rang SSS')).toBe('Un chasseur de rang S S S');
    expect(fr('Objet de rang SS+')).toBe('Objet de rang S S plus');
    expect(fr('La classe a gagné')).toBe('La classe a gagné');
  });

  it('numbers set in groups, Roman ones, money and units', () => {
    expect(fr('1 000 000 PIÈCES')).toBe('1000000 pièces');
    expect(fr('10.000 PV')).toBe('10000 points de vie');
    expect(fr('3,5 mètres')).toBe('3,5 mètres');
    expect(fr('En 2025, 300 soldats')).toBe('En 2025, 300 soldats');
    expect(fr('CHAPITRE IV')).toBe('Chapitre 4');
    expect(fr('Louis XIV')).toBe('Louis 14');
    expect(fr('10 000 ₩ en 30s')).toBe('10000 wons en 30 secondes');
    expect(roman('XIV')).toBe(14);
    expect(roman('IIX')).toBe(0);
    expect(roman('MIX')).toBe(0);
  });

  it('Korean and Japanese ways to call someone', () => {
    expect(fr('Grid-nim !')).toBe('Grid-nime !');
    expect(fr('Hyung !')).toBe('Yong !');
    expect(fr('Naruto-kun')).toBe('Naruto-koune');
    expect(fr('Tanaka-san, le san')).toBe('Tanaka-sanne, le san');
  });

  it('a word in capitals for weight is said as a word, a short form is not', () => {
    expect(fr('C’est MON épée')).toBe('C’est mon épée');
    expect(fr('Il est TELLEMENT fort')).toBe('Il est tellement fort');
    expect(fr('Le PNJ dit NON')).toBe('Le PNJ dit non');
    expect(fr('La CIA')).toBe('La CIA');
  });

  it('letters no French voice can read are left out', () => {
    expect(fr('쿵 Attention !')).toBe('Attention !');
    expect(fr('「Grid」')).toBe('Grid');
    // A Japanese voice reads them.
    expect(spokenText('はい', 'ja')).toBe('はい');
  });
});

describe('names said as they should be, found by themselves', () => {
  const title = 'Le Forgeron - Chapitre 3';

  it('another spelling of the name, not a translation nor another name', () => {
    const good = [['Youngwoo', 'Yong-ou'], ['Jinwoo', 'Djine-ou'], ['Yura', 'Youra'], ['Cha Hae-In', 'Tcha Hè-ine'], ['Geum', 'Gueume'], ['Xuan', 'Chouane'], ['Qin', 'Tchine'], ['Ryu', 'Riou'], ['Chugong', 'Tchougong']];
    for (const [name, as] of good) expect(plausibleSay(name, as), name).toBe(true);
    const bad = [['Grid', 'Grille'], ['Youngwoo', 'Monsieur Kim'], ['Beru', 'Le roi des fourmis'], ['Baek Yoonho', 'Baek Yoonho'], ['boss', 'bosse'], ['Sung', 'Chant']];
    for (const [name, as] of bad) expect(plausibleSay(name, as), name).toBe(false);
  });

  it('those of the texts are kept for the series, in that language; the reader’s own go first', () => {
    expect(rememberSays(title, 'fr', { Jinwoo: 'Djine-ou', Yura: 'Youra', Beru: 'Bérou', Igris: 'Le chevalier' }, ['JINWOO, où est Yura ?'])).toBe(2);
    expect(autoSaysOf(title, 'fr').map((s) => s.word)).toEqual(['Jinwoo', 'Yura']);
    expect(spokenText('JINWOO !', 'fr', 'Le Forgeron - Chapitre 9')).toBe('Djine-ou !');
    expect(spokenText('Jinwoo!', 'en', title)).toBe('Jinwoo!');
    setSays(title, [{ word: 'Jinwoo', as: 'Jinne-wou' }]);
    expect(spokenText('Jinwoo et Yura', 'fr', title)).toBe('Jinne-wou et Youra');
    // Known already: not twice.
    expect(rememberSays(title, 'fr', { Yura: 'Youra' }, ['Yura'])).toBe(0);
  });

  it('anything else in the answer changes nothing', () => {
    expect(rememberSays(title, 'fr', 'non', ['Yura'])).toBe(0);
    expect(rememberSays(title, 'fr', [{ Yura: 'Youra' }], ['Yura'])).toBe(0);
    expect(rememberSays(title, 'fr', { Yura: 3 }, ['Yura'])).toBe(0);
  });
});
