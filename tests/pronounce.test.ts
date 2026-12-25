import { beforeEach, describe, expect, it, vi } from 'vitest';
import { saysOf, setSays, writtenOut } from '../src/lib/pronounce';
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
