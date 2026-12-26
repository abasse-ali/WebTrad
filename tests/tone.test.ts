import { describe, expect, it } from 'vitest';
import { translate } from '../src/i18n';
import { soundsLike } from '../src/lib/tone';

describe('how a character sounds, as the reader is shown it', () => {
  it('is said in French to French readers, from the description the voices are matched with', () => {
    expect(soundsLike({ gender: 'male', age: 'young adult', voiceDesc: 'young man, tired, warm voice' }, 'fr')).toBe('jeune homme, voix chaleureuse et fatiguée');
    expect(soundsLike({ gender: 'male', age: 'old', voiceDesc: 'Old blacksmith, deep gravelly voice' }, 'fr')).toBe('homme âgé, voix rauque et grave');
    expect(soundsLike({ gender: 'female', age: 'teen', voiceDesc: 'Teenage girl, bright lively voice' }, 'fr')).toBe('adolescente, voix énergique et claire');
    expect(soundsLike({ gender: 'female', age: 'child', voiceDesc: 'little girl' }, 'fr')).toBe('petite fille');
  });
  it('says no more than what is known', () => {
    expect(soundsLike({ voiceDesc: 'anime voice' }, 'fr')).toBeUndefined();
    expect(soundsLike({ voiceDesc: 'a deep voice' }, 'fr')).toBe('voix grave');
    expect(soundsLike({ gender: 'male', age: 'adult' }, 'fr')).toBeUndefined();
  });
  it('is the description itself in English', () => {
    expect(soundsLike({ gender: 'male', age: 'young adult', voiceDesc: 'young man, tired' }, 'en')).toBe('young man, tired');
  });
});

it('writes "de" and "d’" as French does before a name or a description', () => {
  const title = (name: string) => translate('fr', 'eleven.pick.title', { name });
  expect(title('Grid')).toBe('Voix de Grid');
  expect(title('Irène')).toBe('Voix d’Irène');
  expect(title('homme aux cheveux noirs')).toBe('Voix d’homme aux cheveux noirs');
  expect(title('Huroi')).toBe('Voix de Huroi');
  expect(title('Yura')).toBe('Voix de Yura');
  expect(translate('en', 'eleven.pick.title', { name: 'Irene' })).toBe('Voice of Irene');
});
