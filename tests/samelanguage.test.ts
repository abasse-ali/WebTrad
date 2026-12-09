import { describe, expect, it } from 'vitest';
import { sameLanguage } from '../src/lib/languages';

describe('a chapter already in the target language', () => {
  it('is recognised whatever the regional variant', () => {
    expect(sameLanguage('fr', 'fr')).toBe(true);
    expect(sameLanguage('fr', 'fr-CA')).toBe(true);
    expect(sameLanguage('en', 'en-GB')).toBe(true);
    expect(sameLanguage('pt', 'pt-BR')).toBe(true);
  });

  it('is never assumed before the language is known', () => {
    expect(sameLanguage('auto', 'fr')).toBe(false);
    expect(sameLanguage(undefined, 'fr')).toBe(false);
    expect(sameLanguage('fr', undefined)).toBe(false);
  });

  it('still translates other languages, and between Chinese scripts', () => {
    expect(sameLanguage('ko', 'fr')).toBe(false);
    expect(sameLanguage('en', 'fr')).toBe(false);
    expect(sameLanguage('zh-Hans', 'zh-Hant')).toBe(false);
    expect(sameLanguage('zh-Hans', 'zh-Hans')).toBe(true);
  });
});
