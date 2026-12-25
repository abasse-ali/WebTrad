import { beforeEach, describe, expect, it, vi } from 'vitest';
import { genderOfLabel, heroKey, rememberSpeakers, updateMember } from '../src/lib/cast';
import { DEFAULT_ROLES, GoogleError, checkGoogleKey, googleSpeech, googleUsage, paceOf } from '../src/lib/google';
import { googleVoiceOf, mixProvider, mixChoice } from '../src/lib/mix';
import { updateSettings } from '../src/lib/settings';
import { knownCharacters } from '../src/lib/sheets';
import type { Bubble } from '../src/lib/types';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
beforeEach(() => {
  store.clear();
  updateSettings({ voiceEngine: 'mix', google: { apiKey: 'AIza-test' } });
});

const OG = 'Overgeared (Remake) Chapitre 72';
const OTHER = 'Solo Leveling Chapitre 3';
const b = (over: Partial<Bubble>): Bubble => ({ id: Math.random().toString(36), x: 0, y: 0, w: 1, h: 1, original: '', translation: 'Salut.', ...over });
const src = (google: boolean) => ({ eleven: false, magpie: true, google, lang: 'fr', device: [] });

describe('four voices: the narrator, the hero, the women, the men', () => {
  it('gives the hero, every woman and every man their voice; the narrator keeps theirs', () => {
    rememberSpeakers(OG, [b({ speaker: 'Grid' }), b({ speaker: 'Irene' }), b({ speaker: 'Khan' }), b({ speaker: 'pink-haired nurse' })]);
    expect(googleVoiceOf(OG, { speaker: 'Grid' })).toBe(DEFAULT_ROLES.hero);
    expect(googleVoiceOf(OG, { speaker: 'Irene' })).toBe(DEFAULT_ROLES.women);
    expect(googleVoiceOf(OG, { speaker: 'Khan' })).toBe(DEFAULT_ROLES.men);
    // Someone the AI could not tell: by the gender of the line, else the men's.
    expect(googleVoiceOf(OG, { gender: 'female', kind: 'dialogue' })).toBe(DEFAULT_ROLES.women);
    expect(googleVoiceOf(OG, { kind: 'dialogue' })).toBe(DEFAULT_ROLES.men);
    expect(mixProvider(OG, { speaker: 'Grid', kind: 'dialogue' }, src(true))).toBe('google');
    expect(mixProvider(OG, { kind: 'narration' }, src(true))).toBe('magpie');
    expect(mixChoice(OG, { kind: 'narration' })).toEqual({ via: 'magpie', speaker: 'Pascal' });
  });

  it('follows the voices the reader chose for the roles, and a voice given to one character', () => {
    updateSettings({ google: { apiKey: 'AIza-test', hero: 'Puck', women: 'Kore', men: 'Charon' } });
    rememberSpeakers(OG, [b({ speaker: 'Grid' }), b({ speaker: 'Irene' }), b({ speaker: 'Khan' })]);
    expect([googleVoiceOf(OG, { speaker: 'Grid' }), googleVoiceOf(OG, { speaker: 'Irene' }), googleVoiceOf(OG, { speaker: 'Khan' })]).toEqual(['Puck', 'Kore', 'Charon']);
    updateMember(OG, 'khan', { via: 'google', google: 'Algenib', picked: true });
    expect(googleVoiceOf(OG, { speaker: 'Khan' })).toBe('Algenib');
  });

  it('knows the hero: the reader’s, else the sheet’s, else the character seen most', () => {
    expect(heroKey(OG)).toBe('grid');
    rememberSpeakers(OG, [b({ speaker: 'Irene' })]);
    updateMember(OG, 'irene', { hero: true });
    expect(heroKey(OG)).toBe('irene');
    rememberSpeakers(OTHER, Array.from({ length: 6 }, () => b({ speaker: 'Jinwoo' })));
    expect(heroKey(OTHER)).toBe('jinwoo');
  });

  it('lends the narrator a calm voice of Google while theirs cannot speak, never the hero’s nor the men’s', () => {
    const without = { ...src(true), magpie: false, device: [{ voice: { name: 'Thomas' } as SpeechSynthesisVoice, quality: 1, gender: 'male' as const }] };
    expect(mixProvider(OG, { kind: 'narration' }, without)).toBe('google');
    expect(googleVoiceOf(OG, { kind: 'narration' })).toBe('Charon');
    expect(mixChoice(OG, { kind: 'narration' })).toEqual({ via: 'google', voice: 'Charon' });
    updateSettings({ google: { apiKey: 'AIza-test', men: 'Charon' } });
    expect(googleVoiceOf(OG, { kind: 'narration' })).toBe('Schedar');
    // Their own again as soon as it can, one the device had lent before included.
    expect(mixProvider(OG, { kind: 'narration' }, src(true))).toBe('magpie');
    updateMember(OTHER, 'narrateur', { via: 'device', voice: 'Thomas', pitch: 1 }, 'Narrateur');
    expect(mixProvider(OTHER, { kind: 'narration' }, src(true))).toBe('magpie');
    // Without a key of Google: the device's, as before.
    expect(mixProvider(OTHER, { kind: 'narration' }, { ...without, google: false })).toBe('device');
  });

  it('never gives Pascal to a character, even when the narrator has another voice', () => {
    updateMember(OG, 'narrateur', { via: 'device', voice: 'Thomas', pitch: 1, picked: true }, 'Narrateur');
    rememberSpeakers(OG, [b({ speaker: 'Khan' })]);
    updateMember(OG, 'khan', { via: 'magpie', magpie: { speaker: 'Pascal' } });
    mixProvider(OG, { speaker: 'Khan', kind: 'dialogue' }, src(false));
    expect(mixChoice(OG, { speaker: 'Khan' })?.speaker).not.toBe('Pascal');
  });
});

describe('better told who speaks', () => {
  it('a description tells the gender', () => {
    expect(genderOfLabel('masked man')).toBe('male');
    expect(genderOfLabel('homme masqué')).toBe('male');
    expect(genderOfLabel('jeune femme aux cheveux roses')).toBe('female');
    expect(genderOfLabel('pink-haired woman')).toBe('female');
    expect(genderOfLabel('Grid')).toBeUndefined();
  });

  it('the AI is told the series’ characters and its hero', () => {
    expect(knownCharacters(OG)).toMatch(/^Grid \(male, the hero; also Shin Youngwoo, Youngwoo\), Khan \(male\)/);
    expect(knownCharacters(OTHER)).toBeUndefined();
  });
});

describe('Google’s voices', () => {
  it('asks for the voice in the language, at the pace of the tone', async () => {
    let asked: { url: string; body: { voice: { name: string; languageCode: string }; audioConfig: { speakingRate?: number } } } | undefined;
    vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
      asked = { url, body: JSON.parse(init.body) };
      return { status: 200, text: async () => JSON.stringify({ audioContent: btoa('ID3abc') }) };
    });
    const bytes = await googleSpeech('Il est encore au sol ?!', 'Fenrir', 'fr', paceOf('[shouting]', 1), 'KEY');
    expect(new TextDecoder().decode(bytes)).toBe('ID3abc');
    expect(asked?.url).toContain('text:synthesize?key=KEY');
    expect(asked?.body.voice).toEqual({ languageCode: 'fr-FR', name: 'fr-FR-Chirp3-HD-Fenrir' });
    expect(asked?.body.audioConfig.speakingRate).toBeGreaterThan(1);
    expect(paceOf('[sad]', 1)).toBeLessThan(1);
    expect(paceOf(undefined, 1)).toBe(1);
  });

  it('tests a key without using any of the free characters', async () => {
    let asked = '';
    vi.stubGlobal('fetch', async (url: string) => {
      asked = url;
      return { status: 200, text: async () => '{"voices":[]}' };
    });
    await checkGoogleKey('KEY');
    expect(asked).toContain('/voices?languageCode=fr-FR&key=KEY');
    vi.stubGlobal('fetch', async () => ({ status: 403, text: async () => '{"error":{"message":"Permission denied on the service"}}' }));
    await expect(checkGoogleKey('KEY')).rejects.toMatchObject({ code: 'auth', message: expect.stringContaining('Permission denied on the service') });
    expect(googleUsage().used).toBe(0);
  });

  it('says when the key is refused', async () => {
    vi.stubGlobal('fetch', async () => ({ status: 403, text: async () => '{"error":{"message":"Cloud Text-to-Speech API has not been used in project 1"}}' }));
    await expect(googleSpeech('Salut', 'Leda', 'fr', 1, 'KEY')).rejects.toMatchObject({ code: 'auth' });
    await expect(googleSpeech('Salut', 'Leda', 'fr', 1, 'KEY')).rejects.toBeInstanceOf(GoogleError);
  });
});
