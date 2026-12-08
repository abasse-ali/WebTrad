import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hashKey } from '../src/lib/clips';
import { cleanTags, readAnswer, tagsFromText } from '../src/lib/direction';
import { estimateCost, lineText, voiceScore } from '../src/lib/dub';
import { bestModel, errorOf, takesTags } from '../src/lib/eleven';
import { AMBIENCES, SOUNDS, ambienceId, soundId } from '../src/lib/sfx';
import type { Bubble, Page } from '../src/lib/types';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
beforeEach(() => store.clear());

const b = (id: string, over: Partial<Bubble> = {}): Bubble => ({ id, x: 0, y: 0, w: 100, h: 40, original: '', translation: 'Salut.', ...over });

describe('sound catalog', () => {
  it('reads the ids the AI gives, their plurals and other names', () => {
    expect(soundId('punch')).toBe('punch');
    expect(soundId('Punches')).toBe('punch');
    expect(soundId('door slam')).toBe('door_slam');
    expect(soundId('footstep')).toBe('footsteps');
    expect(soundId('punch_impact')).toBe('punch');
    expect(soundId('BOOM')).toBe('explosion');
    expect(soundId('sword clash!')).toBe('sword_clash');
  });

  it('refuses what is not in the catalog', () => {
    expect(soundId('opera singer')).toBeUndefined();
    expect(soundId('')).toBeUndefined();
    expect(soundId(42)).toBeUndefined();
    // An ambience is not a sound of an action.
    expect(soundId('forest')).toBeUndefined();
  });

  it('reads ambiences, and silence', () => {
    expect(ambienceId('rain')).toBe('rain');
    expect(ambienceId('Rainy street')).toBe('rain');
    expect(ambienceId('city at night')).toBe('city_night');
    expect(ambienceId('woods')).toBe('forest');
    expect(ambienceId('none')).toBe('none');
    expect(ambienceId('silence')).toBe('none');
    expect(ambienceId('the moon')).toBeUndefined();
  });

  it('describes every sound and ambience for ElevenLabs, within its limits', () => {
    for (const def of [...Object.values(SOUNDS), ...Object.values(AMBIENCES)]) {
      expect(def.prompt.length).toBeGreaterThan(5);
      expect(def.duration).toBeGreaterThanOrEqual(0.5);
      expect(def.duration).toBeLessThanOrEqual(30);
    }
  });
});

describe('delivery tags', () => {
  it('keeps known tags only, three at most, in brackets', () => {
    expect(cleanTags('[angry] [shouting]')).toBe('[angry] [shouting]');
    expect(cleanTags('angry, whispers')).toBe('[angry] [whispers]');
    expect(cleanTags(['sad', 'crying'])).toBe('[sad] [crying]');
    expect(cleanTags('[furious] [angry]')).toBe('[angry]');
    expect(cleanTags('[angry] [sad] [nervous] [crying]')).toBe('[angry] [sad] [nervous]');
    expect(cleanTags('')).toBeUndefined();
    expect(cleanTags(undefined)).toBeUndefined();
  });

  it('guesses the tone from the punctuation without AI', () => {
    expect(tagsFromText('TAIS-TOI !!')).toBe('[shouting]');
    expect(tagsFromText('Hahaha, idiot')).toBe('[laughs]');
    expect(tagsFromText('Je… je ne sais pas…')).toBe('[hesitant]');
    expect(tagsFromText('Il est tard.', 'thought')).toBe('[softly]');
    expect(tagsFromText('Bonjour.')).toBeUndefined();
  });
});

describe('the AI direction of a page', () => {
  const items = [b('a'), b('b'), b('c')];

  it('ties the lines and sounds to the bubbles by their number', () => {
    const got = readAnswer(
      {
        ambience: 'rain',
        lines: [
          { id: 1, speaker: 'Jin', tags: '[angry]' },
          { id: 3, speaker: 'Mina', tags: 'whispers' },
          { id: 9, speaker: 'nobody', tags: '[sad]' },
        ],
        sounds: [
          { before: 2, sound: 'punch' },
          { before: 0, sound: 'door slam' },
          { before: 2, sound: 'punch' },
          { before: 1, sound: 'opera' },
        ],
      },
      items,
      'next-first',
    );
    expect(got.lines.get('a')?.tags).toBe('[angry]');
    expect(got.lines.get('c')?.tags).toBe('[whispers]');
    expect(got.lines.size).toBe(2);
    // "0" (after the last text) goes before the first text of the next image; the same sound twice is once.
    expect(got.sounds).toEqual([
      { before: 'b', sound: 'punch' },
      { before: 'next-first', sound: 'door_slam' },
    ]);
    expect(got.ambience).toBe('rain');
  });

  it('keeps at most four sounds an image', () => {
    const got = readAnswer({ sounds: ['punch', 'kick', 'slap', 'whoosh', 'crash', 'fire'].map((sound) => ({ before: 1, sound })) }, items, '');
    expect(got.sounds).toHaveLength(4);
  });
});

describe('ElevenLabs', () => {
  it('chooses the most expressive model of the account', () => {
    expect(bestModel(['eleven_multilingual_v2', 'eleven_v3', 'eleven_flash_v2_5'])).toBe('eleven_v3');
    expect(bestModel(['eleven_v3', 'eleven_v4'])).toBe('eleven_v4');
    expect(bestModel(['eleven_flash_v2_5'])).toBe('eleven_flash_v2_5');
    expect(takesTags('eleven_v3')).toBe(true);
    expect(takesTags('eleven_v4_turbo')).toBe(true);
    expect(takesTags('eleven_multilingual_v2')).toBe(false);
    expect(takesTags('eleven_flash_v2_5')).toBe(false);
  });

  it('puts the tags before the line only for the models that act them', () => {
    const line = b('x', { translation: 'TAIS-TOI !' });
    expect(lineText(line, '[angry]', 'eleven_v3')).toBe('[angry] Tais-toi !');
    expect(lineText(line, '[angry]', 'eleven_multilingual_v2')).toBe('Tais-toi !');
    expect(lineText(line, undefined, 'eleven_v3')).toBe('Tais-toi !');
  });

  it('tells a spent quota, a bad key and too many requests apart', () => {
    expect(errorOf(401, JSON.stringify({ detail: { status: 'quota_exceeded', message: 'This request exceeds your quota' } })).code).toBe('quota');
    expect(errorOf(401, JSON.stringify({ detail: { status: 'invalid_api_key', message: 'Invalid API key' } })).code).toBe('auth');
    expect(errorOf(429, JSON.stringify({ detail: { status: 'too_many_concurrent_requests', message: 'Too many' } })).code).toBe('busy');
    expect(errorOf(400, JSON.stringify({ detail: { status: 'voice_limit_reached', message: 'You have reached your maximum amount of custom voices' } })).code).toBe('slots');
    expect(errorOf(422, JSON.stringify({ detail: [{ msg: 'field required' }] })).message).toContain('field required');
    expect(errorOf(500, 'oops').code).toBe('other');
  });

  it('fits voices to characters: gender first, then age and description', () => {
    const deep = { id: '1', name: 'Brian', gender: 'male', age: 'middle_aged', description: 'deep, calm' };
    const young = { id: '2', name: 'Liam', gender: 'male', age: 'young', description: 'energetic', useCase: 'characters_animation' };
    const girl = { id: '3', name: 'Lily', gender: 'female', age: 'young', description: 'warm' };
    const hero = { gender: 'male', age: 'teen', desc: 'young man, energetic voice' };
    const ranked = [deep, young, girl].sort((a, z) => voiceScore(z, hero) - voiceScore(a, hero)).map((v) => v.id);
    expect(ranked).toEqual(['2', '1', '3']);
    const narrator = { narrator: true };
    expect(voiceScore({ id: '4', name: 'Story', description: 'calm narration' }, narrator)).toBeGreaterThan(voiceScore(young, narrator));
  });

  it('counts the credits of the lines left to read', () => {
    const page = (texts: string[], over: Partial<Bubble> = {}): Page =>
      ({ id: 'p', chapterId: 'c', index: 0, name: '', width: 1, height: 1, blob: new Blob(), status: 'done', bubbles: texts.map((t, i) => b(String(i), { translation: t, ...over })) }) as Page;
    expect(estimateCost([page(['Salut.', 'Ça va ?']), page(['Oui.'])])).toBe('Salut.'.length + 'Ça va ?'.length + 'Oui.'.length);
    expect(estimateCost([page(['Salut.']), page(['Oui.'])], 1)).toBe(4);
    expect(estimateCost([page(['Caché.'], { hidden: true })])).toBe(0);
  });

  it('gives a stable key to each line', () => {
    expect(hashKey('eleven_v3|voice|1|[angry] Tais-toi !')).toBe(hashKey('eleven_v3|voice|1|[angry] Tais-toi !'));
    expect(hashKey('a')).not.toBe(hashKey('b'));
    expect(hashKey('ab')).not.toBe(hashKey('ba'));
  });
});
