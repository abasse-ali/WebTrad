import { beforeEach, describe, expect, it, vi } from 'vitest';
import { actingOf } from '../src/lib/acting';
import { NARRATOR, castOf, rememberSpeakers, roleOf, sameCharacter } from '../src/lib/cast';
import { groupOf } from '../src/lib/mix';
import { prosody } from '../src/lib/voices';
import type { Bubble, Page } from '../src/lib/types';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
const saved = new Map<string, Page>();
vi.mock('../src/lib/db', () => ({
  getPage: async (id: string) => saved.get(id),
  patchPage: async (id: string, patch: Partial<Page>) => void saved.set(id, { ...saved.get(id)!, ...patch }),
}));
const { tellWho } = await import('../src/lib/speakers');
beforeEach(() => store.clear());

const TITLE = 'Le Forgeron Chapitre 3';
const b = (over: Partial<Bubble>): Bubble => ({ id: 'b', x: 0, y: 0, w: 1, h: 1, original: '', translation: 'Je suis perdu.', ...over });
const times = (n: number, over: Partial<Bubble>) => Array.from({ length: n }, () => b(over));

describe('what the reader says of who speaks', () => {
  it('a box in the first person is a thought, unless they say that the narrator tells it', () => {
    rememberSpeakers(TITLE, times(6, { speaker: 'Rex', gender: 'male' }));
    expect(roleOf(TITLE, b({ kind: 'narration' })).key).toBe('rex');
    expect(roleOf(TITLE, b({ kind: 'narration', speaker: 'narrator', told: true })).key).toBe(NARRATOR);
  });

  it('is kept on the page as it is now, the other bubbles left alone', async () => {
    const page = { id: 'p', bubbles: [b({ id: 'a' }), b({ id: 'b' })] } as unknown as Page;
    saved.set('p', { ...page, bubbles: [b({ id: 'a', translation: 'Corrigé.' }), b({ id: 'b' })] });
    await tellWho(page, 'a', { speaker: 'Mira', gender: 'female', kind: 'dialogue', told: true });
    expect(saved.get('p')!.bubbles[0]).toMatchObject({ translation: 'Corrigé.', speaker: 'Mira', told: true });
    expect(saved.get('p')!.bubbles[1].told).toBeUndefined();
  });

  it('two names heard many times are one person when they say so, not when the AI does', () => {
    rememberSpeakers(TITLE, [...times(4, { speaker: 'Rex', gender: 'male' }), ...times(3, { speaker: 'Kael', gender: 'male' })]);
    sameCharacter(TITLE, 'Kael', 'Rex');
    expect(castOf(TITLE).map((m) => m.label)).toEqual(['Rex', 'Kael']);
    sameCharacter(TITLE, 'Kael', 'Rex', true);
    expect(castOf(TITLE).map((m) => [m.label, m.seen])).toEqual([['Rex', 7]]);
    expect(roleOf(TITLE, { speaker: 'Kael', kind: 'dialogue' }).label).toBe('Rex');
  });

  it('a child has the women’s voice, whatever their gender', () => {
    const role = { key: 'tomo', narrator: false, unknown: false, gender: 'male' as const };
    expect(groupOf(TITLE, role, { label: 'Tomo', seen: 1, gender: 'male' })).toBe('men');
    expect(groupOf(TITLE, role, { label: 'Tomo', seen: 1, gender: 'male', age: 'child' })).toBe('women');
  });
});

describe('the voices of the device', () => {
  const base = { pitch: 1, rate: 1, volume: 1 };
  it('follow the tone the AI found, over the punctuation', () => {
    const whisper = prosody('Attention !!', 'dialogue', base, actingOf({ tags: '[whispers]', text: 'Attention !!' }));
    expect(whisper.volume).toBeLessThan(0.7);
    expect(whisper.rate).toBeLessThan(1);
    const shout = prosody('Attention', 'dialogue', base, actingOf({ tags: '[shouting]', force: 3, text: 'Attention' }));
    expect(shout.pitch).toBeGreaterThan(1.08);
    expect(shout.rate).toBeGreaterThan(1.05);
    // (They cannot be louder than they are.)
    expect(shout.volume).toBe(1);
  });
});
