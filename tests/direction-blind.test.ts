import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bubble, Chapter, Page } from '../src/lib/types';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
// The account has no other model that reads images.
vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: [{ id: 'some/text-model' }] }), { status: 200 })));

let saved: Page | undefined;
/** The requests made: the model asked, whether an image went with it, the longest answer allowed. */
const requests: { model: string; image: boolean; cap?: number; text: string }[] = [];
let answer = '';
vi.mock('../src/lib/db', () => ({
  getPage: async () => saved,
  patchPage: async (_id: string, patch: Partial<Page>) => {
    saved = { ...saved!, ...patch };
  },
}));
vi.mock('../src/lib/pipeline', () => ({ visionEnabled: () => true }));
vi.mock('../src/lib/speakers', async (original) => ({
  ...(await original<typeof import('../src/lib/speakers')>()),
  numberedStrips: async (_page: Page, items: Bubble[]) => [{ image: 'data:image/jpeg;base64,P', items }],
}));
vi.mock('../src/lib/translate/llm', async (original) => ({
  ...(await original<typeof import('../src/lib/translate/llm')>()),
  chat: async (llm: { model: string }, messages: { content: unknown }[], _signal: unknown, cap?: number) => {
    const body = JSON.stringify(messages);
    requests.push({ model: llm.model, image: body.includes('"image_url"'), cap, text: body });
    return answer;
  },
}));

const { directionCap, ensureDirection, needsDirection, parsed } = await import('../src/lib/direction');
const { forgetOutages, noteImageFailure } = await import('../src/lib/translate/outage');
const { forgetStandIns } = await import('../src/lib/translate/imagereader');
const { listOf } = await import('../src/lib/translate/llm');
const { updateSettings, getSettings } = await import('../src/lib/settings');

const chapter = { id: 'c', title: 'Test Chapitre 1', targetLang: 'fr', layout: 'webtoon' } as unknown as Chapter;
const bubble = (id: string, text: string): Bubble => ({ id, x: 0, y: id === 'a' ? 0 : 100, w: 10, h: 10, original: text, translation: text, kind: 'dialogue' });
const page = (): Page => ({ id: 'p', chapterId: 'c', index: 0, name: '1', status: 'done', bubbles: [bubble('a', 'Montre-moi tout !'), bubble('b', 'Il est encore au sol ?!')] }) as unknown as Page;

beforeEach(() => {
  store.clear();
  requests.length = 0;
  forgetOutages();
  forgetStandIns();
  saved = page();
  updateSettings({ llm: { ...getSettings().llm, preset: 'nvidia', baseUrl: 'https://ai.test/v1', model: 'main/vl', apiKey: 'k' } });
  answer = JSON.stringify({ ambience: 'none', lines: [{ id: 1, speaker: 'Grid', gender: 'male' }, { id: 2, speaker: 'Irene', gender: 'female' }] });
});

describe('a page directed while the AI reads no image', () => {
  it('is told from its texts, and asked again once images are read', async () => {
    noteImageFailure('ai.test|main/vl', true, Date.now() - 5_000);
    noteImageFailure('ai.test|main/vl', true);
    const blind = await ensureDirection(page(), chapter);
    expect(requests.map((r) => r.image)).toEqual([false]);
    expect(blind.direction).toMatchObject({ blind: true });
    expect(blind.direction?.missed).toBeUndefined();
    expect(blind.bubbles.map((b) => b.speaker)).toEqual(['Grid', 'Irene']);
    // Not asked again while the outage lasts.
    expect(needsDirection(blind)).toBe(false);

    forgetOutages();
    expect(needsDirection(blind)).toBe(true);
    const seen = await ensureDirection(blind, chapter);
    expect(requests.map((r) => r.image)).toEqual([false, true]);
    expect(seen.direction?.blind).toBeUndefined();
    expect(needsDirection(seen)).toBe(false);
  });
});

describe('an answer that goes round in circles', () => {
  it('is cut sooner for a page of one line', () => {
    expect(directionCap(1)).toBe(630);
    expect(directionCap(8)).toBe(1890);
    expect(directionCap(40)).toBe(3000);
  });

  it('gives its complete lines, the first time each was said', () => {
    const line = (id: number, speaker: string) => JSON.stringify({ id, speaker, tags: '[calm]' });
    const cut = `{"ambience":"fight","lines":[${line(1, 'Grid')},${line(2, 'Irene')},${line(1, 'Khan')},${line(1, 'Khan')},{"id":3,"spea`;
    const got = parsed(cut) as { ambience?: string; lines: { id: number; speaker: string }[] };
    expect(got.ambience).toBe('fight');
    expect(got.lines.map((l) => [l.id, l.speaker])).toEqual([[1, 'Grid'], [2, 'Irene']]);
    expect(() => parsed('I cannot help with that.')).toThrow(/JSON/);
  });

  it('gives the sounds said before it was cut', () => {
    const got = parsed('{"ambience":"none","lines":[{"id":1,"speaker":"Grid"}],"sounds":[{"before":1,"sound":"door_open"},{"before":1,"sou') as { sounds: unknown[] };
    expect(got.sounds).toEqual([{ before: 1, sound: 'door_open' }]);
  });

  it('is read the same way for the characters', () => {
    const keys = /"speaker"\s*:/;
    expect(listOf('{"items":[{"id":1,"speaker":"Grid"}]}', 'items', keys)).toHaveLength(1);
    expect(listOf('[{"id":1,"speaker":"Grid"}]', 'items', keys)).toHaveLength(1);
    expect(listOf('{"items":[{"id":1,"speaker":"Grid"},{"id":2,"spea', 'items', keys)).toEqual([{ id: 1, speaker: 'Grid' }]);
    expect(() => listOf('nothing here', 'items', keys)).toThrow(/JSON/);
  });
});
