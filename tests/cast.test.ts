import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NARRATOR, castOf, charactersFor, rememberSpeakers, roleOf, sameCharacter, updateMember } from '../src/lib/cast';
import { bestVoice, estimateCost, isMainCharacter, magpieVoiceOf } from '../src/lib/dub';
import { linesBefore } from '../src/lib/speakers';
import { chorusOf } from '../src/lib/translate/llm';
import { SPEAKER_GENDER } from '../src/lib/magpie';
import { freePitch, speakerOfBubble, voiceForSpeaker, voicesFor } from '../src/lib/voices';
import type { Bubble, Page } from '../src/lib/types';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
// NVIDIA's list of voices cannot be read here: the documented one is used.
vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
beforeEach(() => store.clear());

const TITLE = 'Overgeared (Remake) Chapitre 69';
const b = (over: Partial<Bubble>): Bubble => ({ id: Math.random().toString(36), x: 0, y: 0, w: 1, h: 1, original: '', translation: 'Salut.', ...over });

describe('who says a line', () => {
  it('gives narration, captions and signs to the narrator, and only them', () => {
    expect(roleOf(TITLE, { kind: 'narration' })).toMatchObject({ key: NARRATOR, narrator: true });
    expect(roleOf(TITLE, { speaker: 'Pascal', kind: 'narration' }).narrator).toBe(true);
    expect(roleOf(TITLE, { speaker: 'narrator', kind: 'dialogue' }).narrator).toBe(true);
    expect(roleOf(TITLE, { speaker: 'sign' }).narrator).toBe(true);
    // Someone the AI could not tell is not the narrator.
    expect(roleOf(TITLE, { kind: 'dialogue', gender: 'male' })).toMatchObject({ key: '?male', narrator: false, unknown: true });
    expect(roleOf(TITLE, { speaker: 'unknown', kind: 'dialogue' })).toMatchObject({ key: '?', narrator: false });
    expect(roleOf(TITLE, {})).toMatchObject({ key: '?', narrator: false });
    expect(roleOf(TITLE, { speaker: 'The Pope Devrigo', kind: 'dialogue' })).toMatchObject({ key: 'pope devrigo', narrator: false, unknown: false });
    expect(speakerOfBubble(b({ kind: 'dialogue' }), TITLE)).toBe('?');
    expect(speakerOfBubble(b({ kind: 'narration' }), TITLE)).toBe('');
  });

  it('says a character described, then named, with one voice', () => {
    rememberSpeakers(TITLE, [b({ speaker: 'priest in green', gender: 'male' }), b({ speaker: 'priest in green' })]);
    updateMember(TITLE, 'priest in green', { magpie: { speaker: 'Leo' } });
    sameCharacter(TITLE, 'priest in green', 'Pascal');
    expect(roleOf(TITLE, { speaker: 'Priest in green' }).key).toBe('pascal');
    const pascal = castOf(TITLE).find((m) => m.key === 'pascal');
    expect(pascal).toMatchObject({ label: 'Pascal', magpie: { speaker: 'Leo' }, gender: 'male', seen: 2 });
    // Listed once, with the label of before.
    expect(castOf(TITLE).map((m) => m.key)).toEqual(['pascal']);
    expect(charactersFor(TITLE)).toBe('- Pascal (male; before: priest in green)');
    // Counted under the name from then on; said the other way round, nothing changes (no loop).
    rememberSpeakers(TITLE, [b({ speaker: 'priest in green' })]);
    sameCharacter(TITLE, 'Pascal', 'priest in green');
    expect(castOf(TITLE).map((m) => [m.key, m.seen])).toEqual([['pascal', 3]]);
    // A name already known keeps its own voice.
    rememberSpeakers(TITLE, [b({ speaker: 'masked man' })]);
    updateMember(TITLE, 'masked man', { magpie: { speaker: 'Ray' } });
    updateMember(TITLE, 'grid', { magpie: { speaker: 'Jason' } }, 'Grid');
    sameCharacter(TITLE, 'masked man', 'Grid');
    expect(castOf(TITLE).find((m) => m.key === 'grid')?.magpie?.speaker).toBe('Jason');
    // Never the narrator.
    sameCharacter(TITLE, 'Pascal', 'narrator');
    expect(roleOf(TITLE, { speaker: 'Pascal' }).narrator).toBe(false);
  });
});

describe('a voice of their own', () => {
  it('prefers a voice of their gender no one has, then the best one, then the least shared', () => {
    const voices = [
      { id: 'deep', gender: 'male', score: 9, uses: 1 },
      { id: 'calm', gender: 'male', score: 4, uses: 0 },
      { id: 'girl', gender: 'female', score: 1, uses: 0 },
    ];
    const pick = (list: typeof voices) =>
      bestVoice(list, (v) => ({ compatible: v.gender === 'male', score: v.score }), (v) => v.uses)?.id;
    expect(pick(voices)).toBe('calm');
    // All taken: the best of their gender, never one of the other.
    expect(pick(voices.map((v) => ({ ...v, uses: v.gender === 'male' ? 2 : 0 })))).toBe('deep');
    expect(pick([voices[2]])).toBe('girl');
  });

  it('says a shared device voice a little higher or lower, each character its own way', () => {
    expect(freePitch([])).toBe(1);
    const second = freePitch([1]);
    expect(second).not.toBe(1);
    expect(Math.abs(second - 1)).toBeLessThanOrEqual(0.1);
    expect(freePitch([1, second])).not.toBe(second);
    expect(freePitch([], 0.97)).not.toBe(1);
  });

  it('keeps NVIDIA’s narrator voice for the narrator alone, a voice per character while there are', async () => {
    const narrator = await magpieVoiceOf(TITLE, { kind: 'narration' }, 'fr');
    expect(narrator?.speaker).toBe('Pascal');
    const men = ['Grid', 'Pope Devrigo', 'Pascal the priest', 'Franz', 'Guard', 'Knight'];
    const given = [];
    for (const name of men) given.push(await magpieVoiceOf(TITLE, { speaker: name, gender: 'male', kind: 'dialogue' }, 'fr'));
    const speakers = given.map((g) => g!.speaker);
    // Four men's voices besides the narrator's: one each, then shared as they are (no speed changed).
    expect(speakers.slice(0, 4).every((s) => SPEAKER_GENDER[s] === 'male' && s !== 'Pascal')).toBe(true);
    expect(new Set(speakers.slice(0, 4)).size).toBe(4);
    expect(speakers).not.toContain('Pascal');
    expect(given[4]).toEqual({ speaker: given[4]!.speaker });
    // Kept: the same voice the next time.
    expect(await magpieVoiceOf(TITLE, { speaker: 'Grid', kind: 'dialogue' }, 'fr')).toEqual(given[0]);
    // A woman gets a woman's voice; someone not told is never the narrator.
    expect(SPEAKER_GENDER[(await magpieVoiceOf(TITLE, { speaker: 'Irene', gender: 'female' }, 'fr'))!.speaker]).toBe('female');
    expect((await magpieVoiceOf(TITLE, { kind: 'dialogue', gender: 'male' }, 'fr'))!.speaker).not.toBe('Pascal');
  });

  it('gives the narrator a calm voice no character had before', async () => {
    updateMember(TITLE, 'grid', { magpie: { speaker: 'Pascal', chosen: true } }, 'Grid');
    expect((await magpieVoiceOf(TITLE, { kind: 'narration' }, 'fr'))?.speaker).toBe('Louise');
  });

  it('gives the device narrator’s voice to a character only when there is no other, at another pitch', () => {
    const voice = (name: string) => ({ name, voiceURI: `com.apple.voice.compact.fr-FR.${name}`, lang: 'fr-FR', localService: true, default: false }) as SpeechSynthesisVoice;
    const two = voicesFor([voice('Thomas'), voice('Jacques'), voice('Amélie')], 'fr');
    const narrator = voiceForSpeaker(TITLE, '', undefined, two);
    expect(narrator.voice?.name).toBe('Thomas');
    expect(voiceForSpeaker(TITLE, 'grid', 'male', two).voice?.name).toBe('Jacques');
    const one = voicesFor([voice('Thomas'), voice('Amélie')], 'fr');
    const grid = voiceForSpeaker('Other series', 'grid', 'male', one);
    expect(grid.voice?.name).toBe('Thomas');
    expect(Math.abs(grid.pitch - narrator.pitch)).toBeGreaterThanOrEqual(0.08);
  });
});

describe('a bubble with several tails', () => {
  it('is said by everyone its tails point at', () => {
    expect(chorusOf({ speaker: 'Grid', together: ['Grid', 'Irene', ' irene ', 'narrator', 3, 'Lauel'] })).toEqual(['Irene', 'Lauel']);
    expect(chorusOf({ speaker: 'Grid', together: ['Grid'] })).toBeUndefined();
    expect(chorusOf({ speaker: 'Grid', together: [] })).toBeUndefined();
    expect(chorusOf({ speaker: 'Grid' })).toBeUndefined();
    expect(chorusOf({ speaker: 'A', together: ['B', 'C', 'D', 'E', 'F'] })).toHaveLength(4);
  });

  it('counts each of them, tells the AI who said it, and costs a line per voice', () => {
    const cry = b({ speaker: 'Grid', gender: 'male', chorus: ['Irene'], translation: 'Oui !' });
    rememberSpeakers(TITLE, [cry]);
    expect(castOf(TITLE).map((m) => m.key).sort()).toEqual(['grid', 'irene']);
    const page = { id: 'p', chapterId: 'c', index: 0, name: '1', width: 800, height: 1000, blob: new Blob(), status: 'done', bubbles: [cry] } as Page;
    expect(linesBefore(page)).toBe('- Grid & Irene: Oui !');
    expect(estimateCost([page])).toBe('Oui !'.length * 2);
  });
});

describe('credits saved (ElevenLabs for the main characters, NVIDIA for the others)', () => {
  it('keeps each character with the voice they were first heard with', () => {
    const said = (speaker: string, n: number) => Array.from({ length: n }, () => b({ speaker }));
    rememberSpeakers(TITLE, [...said('Grid', 9), ...said('Irene', 7), ...said('Huroi', 5), ...said('Lauel', 4), ...said('Guard', 1)]);
    expect(isMainCharacter(TITLE, { speaker: 'Guard' })).toBe(false);
    updateMember(TITLE, 'guard', { magpie: { speaker: 'Ray' } });
    updateMember(TITLE, 'lauel', { eleven: { id: 'v', name: 'V' } });
    // The guard talks more than Lauel from then on: each keeps their voice.
    rememberSpeakers(TITLE, said('Guard', 10));
    expect(isMainCharacter(TITLE, { speaker: 'Guard' })).toBe(false);
    expect(isMainCharacter(TITLE, { speaker: 'Lauel' })).toBe(true);
  });
});

describe('voices given before these rules', () => {
  it('are given again once, the ones the reader chose kept', () => {
    updateMember(TITLE, 'grid', { magpie: { speaker: 'Pascal' }, eleven: { id: 'a', name: 'A', chosen: true } }, 'Grid');
    store.delete('webtrad.cast.rules');
    expect(castOf(TITLE)[0]).toMatchObject({ key: 'grid', eleven: { id: 'a', chosen: true } });
    expect(castOf(TITLE)[0].magpie).toBeUndefined();
  });
});
