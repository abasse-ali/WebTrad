import { beforeEach, describe, expect, it, vi } from 'vitest';
import { rememberSpeakers, updateMember } from '../src/lib/cast';
import { NARRATOR, isMainCharacter } from '../src/lib/dub';
import { SPEAKER_GENDER, magpieLocale, voiceName, voicesOfLocale } from '../src/lib/magpie';
import type { Bubble } from '../src/lib/types';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
beforeEach(() => store.clear());

const b = (over: Partial<Bubble>): Bubble => ({ id: Math.random().toString(36), x: 0, y: 0, w: 1, h: 1, original: '', translation: 'Salut.', ...over });

describe('NVIDIA Magpie voices', () => {
  it('knows the locale of the target languages it speaks', () => {
    expect(magpieLocale('fr')).toBe('fr-FR');
    expect(magpieLocale('fr-CA')).toBe('fr-FR');
    expect(magpieLocale('en')).toBe('en-US');
    expect(magpieLocale('ko')).toBeUndefined();
  });

  it('reads the voice names of a locale into speakers and acted variants', () => {
    const names = [
      'Magpie-Multilingual.FR-FR.Aria',
      'Magpie-Multilingual.FR-FR.Aria.Angry',
      'Magpie-Multilingual.FR-FR.Aria.Sad',
      'Magpie-Multilingual.FR-FR.Louise',
      'Magpie-Multilingual.EN-US.Jason.Happy',
    ];
    expect(voicesOfLocale(names, 'fr-FR')).toEqual({ Aria: ['Angry', 'Sad'], Louise: [] });
    expect(voicesOfLocale(names, 'en-US')).toEqual({ Jason: ['Happy'] });
  });

  it('acts the tone of a line with the variant the voice has', () => {
    const aria = ['Angry', 'Calm', 'Fearful', 'Happy', 'Neutral', 'Sad'];
    expect(voiceName('fr-FR', 'Aria', aria, '[angry] [shouting]')).toBe('Magpie-Multilingual.FR-FR.Aria.Angry');
    expect(voiceName('fr-FR', 'Aria', aria, '[crying]')).toBe('Magpie-Multilingual.FR-FR.Aria.Sad');
    expect(voiceName('fr-FR', 'Aria', aria, '[scared]')).toBe('Magpie-Multilingual.FR-FR.Aria.Fearful');
    expect(voiceName('fr-FR', 'Aria', aria, '[whispers]')).toBe('Magpie-Multilingual.FR-FR.Aria.Calm');
    // Surprised: "PleasantSurprised" when the voice has it, else happy.
    expect(voiceName('fr-FR', 'Aria', aria, '[surprised]')).toBe('Magpie-Multilingual.FR-FR.Aria.Happy');
    expect(voiceName('fr-FR', 'Diego', ['PleasantSurprised', 'Happy'], '[surprised]')).toBe('Magpie-Multilingual.FR-FR.Diego.PleasantSurprised');
    // No variant for that tone, or a calm line: the plain voice.
    expect(voiceName('fr-FR', 'Louise', [], '[angry]')).toBe('Magpie-Multilingual.FR-FR.Louise');
    expect(voiceName('fr-FR', 'Aria', aria, undefined)).toBe('Magpie-Multilingual.FR-FR.Aria');
  });

  it('knows the gender of every speaker', () => {
    expect(Object.values(SPEAKER_GENDER).filter((g) => g === 'female')).toHaveLength(5);
    expect(Object.values(SPEAKER_GENDER).filter((g) => g === 'male')).toHaveLength(5);
  });
});

describe('main characters (ElevenLabs when credits are saved)', () => {
  it('are the four seen most, never the narrator', () => {
    const title = 'Solo Leveling Chapitre 3';
    const said = (speaker: string, n: number) => Array.from({ length: n }, () => b({ speaker }));
    rememberSpeakers(title, [...said('Jinwoo', 9), ...said('Hae-In', 7), ...said('Jinho', 5), ...said('Woo', 4), ...said('Guard', 1)]);
    updateMember(title, NARRATOR, { magpie: { speaker: 'Pascal' } }, 'Narrateur');
    expect(isMainCharacter(title, { speaker: 'Jinwoo' })).toBe(true);
    expect(isMainCharacter(title, { speaker: 'Woo' })).toBe(true);
    expect(isMainCharacter(title, { speaker: 'Guard' })).toBe(false);
    expect(isMainCharacter(title, { speaker: 'narrator', kind: 'narration' })).toBe(false);
    expect(isMainCharacter(title, {})).toBe(false);
  });
});
