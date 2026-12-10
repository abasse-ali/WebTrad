import { beforeEach, describe, expect, it, vi } from 'vitest';
import { castOf, rememberSpeakers, resetVoices, seriesKeyOf, updateMember } from '../src/lib/cast';
import { SHEETS_V, setVoiceReference, sheetOf, voiceReference } from '../src/lib/sheets';
import type { Bubble } from '../src/lib/types';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
beforeEach(() => store.clear());

const TITLE = 'Overgeared (Remake) Chapitre 71';
const OTHER = 'Solo Leveling Chapitre 12';
const b = (over: Partial<Bubble>): Bubble => ({ id: Math.random().toString(36), x: 0, y: 0, w: 1, h: 1, original: '', translation: 'Salut.', ...over });
const member = (title: string, key: string) => castOf(title).find((m) => m.key === key);

describe('voice sheets', () => {
  it('know the characters of a series by any of their names', () => {
    const series = seriesKeyOf(TITLE);
    for (const name of ['Grid', 'GRID', 'Shin Youngwoo', 'Shin Young-woo', 'Grid (Shin Youngwoo)']) expect(sheetOf(series, name)?.names[0]).toBe('Grid');
    expect(sheetOf(series, 'Gridley')).toBeUndefined();
    expect(sheetOf(series, 'masked man')).toBeUndefined();
    expect(sheetOf(seriesKeyOf(OTHER), 'Grid')).toBeUndefined();
  });

  it('give a character their gender, age and voice over what the AI guessed', () => {
    rememberSpeakers(TITLE, [b({ speaker: 'Grid', gender: 'female' }), b({ speaker: 'Khan' }), b({ speaker: 'masked man', gender: 'male' })]);
    expect(member(TITLE, 'grid')).toMatchObject({ gender: 'male', age: 'young adult', sheet: SHEETS_V });
    expect(member(TITLE, 'grid')?.voiceDesc).toMatch(/young man/i);
    expect(member(TITLE, 'khan')).toMatchObject({ gender: 'male', age: 'old' });
    expect(member(TITLE, 'masked man')?.voiceDesc).toBeUndefined();
    // Another series: what the AI said.
    rememberSpeakers(OTHER, [b({ speaker: 'Grid', gender: 'female' })]);
    expect(member(OTHER, 'grid')).toMatchObject({ gender: 'female' });
    expect(member(OTHER, 'grid')?.voiceDesc).toBeUndefined();
  });

  it('give again the voices given before the sheet, not the ones chosen by the reader', () => {
    const series = seriesKeyOf(TITLE);
    store.set('webtrad.cast.rules', '2');
    store.set(
      'webtrad.cast.v1',
      JSON.stringify({
        [series]: {
          grid: { label: 'Grid', seen: 9, gender: 'female', via: 'magpie', magpie: { speaker: 'Louise' } },
          khan: { label: 'Khan', seen: 3, via: 'eleven', eleven: { id: 'v1', name: 'Old smith', chosen: true }, picked: true },
        },
      }),
    );
    const grid = member(TITLE, 'grid');
    expect(grid).toMatchObject({ gender: 'male', sheet: SHEETS_V });
    expect(grid?.via).toBeUndefined();
    expect(grid?.magpie).toBeUndefined();
    expect(member(TITLE, 'khan')).toMatchObject({ via: 'eleven', eleven: { id: 'v1', chosen: true }, age: 'old' });
    // Given once: a voice given afterwards stays.
    updateMember(TITLE, 'grid', { via: 'magpie', magpie: { speaker: 'Pascal' } });
    expect(member(TITLE, 'grid')?.magpie?.speaker).toBe('Pascal');
  });

  it('a voice chosen by ear stays when the voices are given again', () => {
    rememberSpeakers(TITLE, [b({ speaker: 'Irene' }), b({ speaker: 'Huroi' })]);
    updateMember(TITLE, 'irene', { via: 'device', voice: 'Audrey (Premium)', pitch: 1, picked: true });
    updateMember(TITLE, 'huroi', { via: 'device', voice: 'Thomas', pitch: 1 });
    resetVoices(TITLE);
    expect(member(TITLE, 'irene')).toMatchObject({ via: 'device', voice: 'Audrey (Premium)', picked: true });
    expect(member(TITLE, 'huroi')?.via).toBeUndefined();
  });
});

describe('the reference of the voices', () => {
  it('is the sheets’ one, or the reader’s', () => {
    expect(voiceReference(TITLE)).toMatch(/Overgeared anime/);
    expect(voiceReference(OTHER)).toBeUndefined();
    setVoiceReference(OTHER, '  l’anime, saison 1 ');
    expect(voiceReference(OTHER)).toBe('l’anime, saison 1');
    expect(voiceReference('Solo Leveling Chapitre 13')).toBe('l’anime, saison 1');
    setVoiceReference(OTHER, '');
    expect(voiceReference(OTHER)).toBeUndefined();
  });
});
