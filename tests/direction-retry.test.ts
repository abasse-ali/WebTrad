import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bubble, Chapter, Page } from '../src/lib/types';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});

// The page as saved, and the AI's answers (an Error: the request fails).
let saved: Page | undefined;
const answers: (string | Error)[] = [];
vi.mock('../src/lib/db', () => ({
  getPage: async () => saved,
  patchPage: async (_id: string, patch: Partial<Page>) => {
    saved = { ...saved!, ...patch };
  },
}));
vi.mock('../src/lib/pipeline', () => ({ visionEnabled: () => false }));
vi.mock('../src/lib/translate/llm', async (original) => ({
  ...(await original<typeof import('../src/lib/translate/llm')>()),
  chat: async () => {
    const next = answers.shift();
    if (next === undefined || next instanceof Error) throw next ?? new Error('no answer');
    return next;
  },
}));

const { DIRECTION_V, ensureDirection, needsDirection, readAnswer } = await import('../src/lib/direction');
const { updateSettings, getSettings } = await import('../src/lib/settings');

const chapter = { id: 'c', title: 'Overgeared (Remake) Chapitre 71', targetLang: 'fr', layout: 'vertical' } as unknown as Chapter;
const bubble = (id: string, text: string): Bubble => ({ id, x: 0, y: id === 'a' ? 0 : 100, w: 10, h: 10, original: text, translation: text, kind: 'dialogue' });
const page = (): Page => ({ id: 'p', chapterId: 'c', index: 0, name: '1', status: 'done', bubbles: [bubble('a', 'Montre-moi tout !'), bubble('b', 'Il est encore au sol ?!')] }) as unknown as Page;

beforeEach(() => {
  store.clear();
  answers.length = 0;
  saved = page();
  updateSettings({ llm: { ...getSettings().llm, baseUrl: 'https://ai.test/v1', model: 'm', apiKey: 'k' } });
});

describe('a page the AI could not direct', () => {
  it('is asked again later, and its speakers come with the answer', async () => {
    answers.push(new Error('AI endpoint HTTP 429 (rate limit)'), new Error('AI endpoint HTTP 429 (rate limit)'));
    const first = await ensureDirection(page(), chapter);
    expect(first.direction).toMatchObject({ v: DIRECTION_V, missed: { tries: 1 } });
    expect(first.direction?.missed?.error).toMatch(/429/);
    expect(first.bubbles.every((b) => !b.speaker)).toBe(true);
    // Not at once, but after a while.
    expect(needsDirection(first)).toBe(false);
    expect(needsDirection(first, Date.now() + 60_000)).toBe(true);

    answers.push(JSON.stringify({ lines: [{ id: 1, speaker: 'Grid', gender: 'male' }, { id: '#2', speaker: 'Jishuka', gender: 'female' }] }));
    vi.useFakeTimers({ now: Date.now() + 60_000, toFake: ['Date'] });
    const second = await ensureDirection(first, chapter);
    vi.useRealTimers();
    expect(second.direction?.missed).toBeUndefined();
    expect(second.bubbles.map((b) => b.speaker)).toEqual(['Grid', 'Jishuka']);
    expect(needsDirection(second, Date.now() + 600_000)).toBe(false);
  });

  it('gives up after a few tries', () => {
    const p = { ...page(), direction: { v: DIRECTION_V, lines: {}, sounds: [], missed: { at: 0, tries: 3, error: 'x' } } };
    expect(needsDirection(p, 1e13)).toBe(false);
    // Directed before this version: asked again.
    expect(needsDirection({ ...page(), direction: { v: DIRECTION_V - 1, lines: {}, sounds: [] } })).toBe(true);
  });

  it('reads answers numbered loosely, or a bare list', () => {
    const items = page().bubbles;
    expect([...readAnswer({ lines: [{ id: '1.', speaker: 'Grid' }, { id: '#2', speaker: 'Irene' }] }, items, '').lines.values()].map((l) => l.speaker)).toEqual(['Grid', 'Irene']);
    expect(readAnswer([{ id: 2, speaker: 'Khan' }], items, '').lines.get('b')?.speaker).toBe('Khan');
  });
});
