import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bubble, Chapter, Page } from '../src/lib/types';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), key: () => null, length: 0 });
// Letters 0.6 of their size wide, for the layout.
const measuring = { font: '', measureText: (s: string) => ({ width: s.length * 0.6 * Number(measuring.font.match(/([\d.]+)px/)?.[1] ?? 10) }) };
const page2d = Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: { dataset: {}, style: {} }, createElement: () => ({ getContext: () => measuring }) });
vi.stubGlobal('document', page2d);

const { roomOnPage, shiftBubble, startChapter, translateLeftOut } = await import('../src/lib/pipeline');
const { alignOfLines, isLetteredCry, stripsOf, withRoom } = await import('../src/lib/vision');
const { bandAround, covered } = await import('../src/lib/byhand');
const { layoutBubble } = await import('../src/lib/layout');
const { shownAt, twinChanges, twinsOf } = await import('../src/lib/seams');
const { boxOf, boxesInPixels, chat, visionTranslate } = await import('../src/lib/translate/llm');
const { translateTexts } = await import('../src/lib/translate');
const { getPages, saveChapter, savePages } = await import('../src/lib/db');
const { getSettings, updateSettings } = await import('../src/lib/settings');
const { switched } = await import('../src/lib/backup');
const { isWatermark } = await import('../src/lib/text');

const llm = { preset: 'custom', baseUrl: 'https://ai.test/v1', apiKey: 'k', model: 'some/model' };
const bubble = (b: Partial<Bubble>): Bubble => ({ id: 'b', x: 100, y: 200, w: 200, h: 60, original: 'RUN AWAY NOW', translation: 'FUYEZ TOUT DE SUITE', ...b });
const pageOf = (index: number, bubbles: Bubble[], more: Partial<Page> = {}): Page => ({ id: `p${index}`, chapterId: 'c', index, name: `${index}`, width: 800, height: 1000, blob: new Blob(['x']), status: 'done', bubbles, ...more });

/** An AI answering each request with what `reply` gives for its texts ("" leaves a text out). */
function ai(reply: (text: string, item: Record<string, unknown>) => string) {
  return vi.fn(async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { messages: { content: string }[] };
    const sent = JSON.parse(body.messages[1].content) as { bubbles?: { id: number; text: string }[]; lines?: unknown[] };
    const content = sent.bubbles
      ? { translations: sent.bubbles.map((b) => ({ id: b.id, text: reply(b.text, b) })).filter((t) => t.text) }
      : { fixes: [] };
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }), { status: 200 });
  });
}

beforeEach(() => {
  store.clear();
  vi.stubGlobal('document', page2d);
});
afterEach(() => vi.useRealTimers());

describe('a text moved up or down', () => {
  it('takes the room it may grow in with it', () => {
    const b = shiftBubble(bubble({ room: { x: 60, y: 150, w: 300, h: 160 }, area: { x: 100, y: 200, w: 200, h: 60 } }), -120);
    expect(b.room).toEqual({ x: 60, y: 30, w: 300, h: 160 });
    expect(b.area!.y).toBe(80);
  });
  it('keeps that room on its page', () => {
    expect(roomOnPage({ x: 0, y: -40, w: 10, h: 100 }, 1000)).toEqual({ x: 0, y: 0, w: 10, h: 60 });
    expect(roomOnPage({ x: 0, y: 960, w: 10, h: 100 }, 1000)).toEqual({ x: 0, y: 960, w: 10, h: 40 });
    expect(roomOnPage({ x: 0, y: 1100, w: 10, h: 100 }, 1000)).toBeUndefined();
  });
});

describe('a bubble cut between two pages', () => {
  const start = bubble({ id: 's', y: 900, h: 160, seam: 'next', area: { x: 110, y: 910, w: 180, h: 140 } });
  const end = bubble({ id: 'e', y: -100, h: 160, seam: 'prev', area: { x: 110, y: -90, w: 180, h: 140 } });
  const other = bubble({ id: 'o', y: 400, original: 'SOMETHING ELSE' });
  const pages = [pageOf(3, [other, start]), pageOf(4, [end, bubble({ id: 'n', seam: 'next', original: 'ANOTHER ONE' })])];

  it('is found on the other page, from either side', () => {
    expect(twinsOf(pages, 'p3', start)).toMatchObject([{ pageId: 'p4', bubble: { id: 'e' }, dy: -1000 }]);
    expect(twinsOf(pages, 'p4', end)).toMatchObject([{ pageId: 'p3', bubble: { id: 's' }, dy: 1000 }]);
    expect(twinsOf(pages, 'p3', other)).toEqual([]);
    // Not across a page that is missing in between.
    expect(twinsOf([pages[0], { ...pages[1], index: 6 }], 'p3', start)).toEqual([]);
  });

  it('is followed over more than two pages', () => {
    const middle = { ...end, id: 'm' };
    const last = { ...end, id: 'l' };
    const three = [pages[0], pageOf(4, [middle], { height: 60 }), pageOf(5, [last])];
    expect(twinsOf(three, 'p3', start).map((t) => [t.bubble.id, t.dy])).toEqual([['m', -1000], ['l', -1060]]);
    expect(twinsOf(three, 'p5', last).map((t) => [t.bubble.id, t.dy])).toEqual([['m', 60], ['s', 1060]]);
  });

  it('is corrected, moved and deleted on both pages', () => {
    const [fix] = twinChanges(pages, 'p4', end, { ...end, translation: 'FUIS !', edited: true, offset: { x: 5, y: -8 } });
    expect(fix.pageId).toBe('p3');
    const [kept, half] = fix.update(pages[0].bubbles);
    expect(kept).toBe(other);
    expect(half).toMatchObject({ id: 's', seam: 'next', y: 900, translation: 'FUIS !', edited: true, offset: { x: 5, y: -8 }, area: start.area });
    // Another place for the text: the same on the other page, seen from there.
    const [place] = twinChanges(pages, 'p3', start, { ...start, area: { x: 0, y: 950, w: 100, h: 100 } });
    expect(place.update([end])[0].area).toEqual({ x: 0, y: -50, w: 100, h: 100 });
    const [gone] = twinChanges(pages, 'p3', start, null);
    expect(gone.update(pages[1].bubbles).map((b) => b.id)).toEqual(['n']);
  });
});

describe('a translation moved by hand', () => {
  const opts = { font: 'comic', letterCase: 'original', target: 'fr' } as const;
  it('is lettered the same, elsewhere, the original still erased', () => {
    const b = bubble({ fontSize: 24, area: { x: 100, y: 200, w: 200, h: 60 }, patch: 'data:,x', patchBox: { x: 95, y: 195, w: 210, h: 70 } });
    const before = layoutBubble(b, { width: 800, height: 1000 }, opts)!;
    const after = layoutBubble({ ...b, offset: { x: 30, y: -45 } }, { width: 800, height: 1000 }, opts)!;
    expect(after.area).toEqual({ ...before.area, x: before.area.x + 30, y: before.area.y - 45 });
    expect(after.fontSize).toBe(before.fontSize);
    expect(after.lines).toEqual(before.lines);
    expect(after.erase).toEqual(before.erase);
    expect(shownAt({ ...b, offset: { x: 30, y: -45 } })).toEqual({ x: 130, y: 155, w: 200, h: 60 });
  });
});

describe('a text read or placed by hand', () => {
  it('is seen with the scene around it', () => {
    expect(bandAround(800, 5000, { x: 100, y: 2000, w: 200, h: 100 })).toEqual({ top: 1720, height: 660 });
    expect(bandAround(800, 2100, { x: 100, y: 10, w: 200, h: 100 })).toEqual({ top: 0, height: 390 });
  });
  it('compares boxes by the smaller one', () => {
    expect(covered({ x: 0, y: 0, w: 100, h: 100 }, { x: 50, y: 50, w: 10, h: 10 })).toBe(1);
    expect(covered({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 0, w: 10, h: 10 })).toBe(0.5);
    expect(covered({ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: 0, w: 10, h: 10 })).toBe(0);
  });
});

describe('boxes of the AI', () => {
  it('are read however they are written', () => {
    expect(boxOf([1, 2, 3, 4])).toEqual([1, 2, 3, 4]);
    expect(boxOf(['10', '20.5', '30', '40'])).toEqual([10, 20.5, 30, 40]);
    expect(boxOf([[1, 2], [3, 4]])).toEqual([1, 2, 3, 4]);
    expect(boxOf('12, 34, 56, 78')).toEqual([12, 34, 56, 78]);
    expect(boxOf([1, 2, 3])).toBeNull();
    expect(boxOf(['a', 1, 2, 3])).toBeNull();
    expect(boxOf({ x: 1 })).toBeNull();
  });
  it('are taken for pixels only when they are', () => {
    const image = { width: 600, height: 1500 };
    expect(boxesInPixels([{ x: 500, y: 900 }, { x: 990, y: 1004 }], image)).toBe(false);
    expect(boxesInPixels([{ x: 500, y: 700 }, { x: 580, y: 1400 }], image)).toBe(true);
    // One slip among boxes that would not fit in the image as pixels.
    expect(boxesInPixels([{ x: 900, y: 300 }, { x: 850, y: 500 }, { x: 700, y: 1200 }], image)).toBe(false);
    expect(boxesInPixels([{ x: 580, y: 1400 }])).toBe(false);
  });
  it('a little past the edge are kept at the edge', async () => {
    const answer = { bubbles: [{ box_2d: ['940', '20', '1008', '400'], text: 'HI', translation: 'SALUT' }, { box_2d: [100, 100, 200, 300], text: 'YES', translation: 'OUI' }] };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }), { status: 200 })));
    const { bubbles } = await visionTranslate('data:,', 'en', 'fr', undefined, llm, { width: 600, height: 1500 });
    expect(bubbles.map((b) => b.box)).toEqual([[940, 20, 1000, 400], [100, 100, 200, 300]]);
  });
});

describe('a request to the AI', () => {
  it('is no longer waited for once stopped, and is closed at the deadline', async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    vi.stubGlobal('fetch', vi.fn((_: string, init: RequestInit) => (signals.push(init.signal!), new Promise(() => undefined))));
    const ctrl = new AbortController();
    const stopped = expect(chat(llm, [], ctrl.signal)).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(10);
    ctrl.abort();
    await stopped;
    expect(signals[0].aborted).toBe(true);
    const late = expect(chat(llm, [])).rejects.toThrow(/no complete answer after 90 s/);
    await vi.advanceTimersByTimeAsync(90_010);
    await late;
    expect(signals[1].aborted).toBe(true);
    // Already stopped: nothing is sent.
    await expect(chat(llm, [], ctrl.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(signals).toHaveLength(2);
  });
});

describe('texts the AI left without a translation', () => {
  beforeEach(() => updateSettings({ llm, provider: 'llm', ocrEngine: 'tesseract' }));

  it('go to the next engine', async () => {
    const answers = ai((t) => (t === 'second line' ? '' : `fr:${t}`));
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) =>
      url.startsWith(llm.baseUrl) ? answers(url, init) : new Response(JSON.stringify([[['deuxième ligne', 'second line']]]), { status: 200 }),
    ));
    const { translations, engine } = await translateTexts(['first line', 'second line'], 'en', 'fr');
    expect(translations[0]).toBe('fr:first line');
    expect(translations[1]).toMatch(/deuxième ligne/);
    expect(engine).toBe('llm');
  });

  it('are asked again when the reader asks for a new translation', async () => {
    let n = 0;
    const calls = ai((t) => `${++n}:${t}`);
    vi.stubGlobal('fetch', calls);
    const ask = async (fresh?: boolean) => (await translateTexts(['the same line'], 'en', 'fr', undefined, 'llm', fresh)).translations[0];
    expect(await ask()).toBe('1:the same line');
    expect(await ask()).toBe('1:the same line');
    expect(await ask(true)).toBe('2:the same line');
  });

  const chapter: Chapter = { id: 'c', title: 'Hero 12', createdAt: 0, updatedAt: 0, sourceLang: 'en', targetLang: 'fr', pageIds: [], stats: { total: 2, done: 2, errors: 0 } };

  it('are translated together at the end of the chapter, the others untouched', async () => {
    const lines = [
      bubble({ id: 'a', original: 'LEFT OUT', translation: '' }),
      bubble({ id: 'b', original: 'DONE', translation: 'FAIT' }),
      bubble({ id: 'c', original: 'EMPTIED BY THE READER', translation: '', edited: true }),
      bubble({ id: 'd', original: '…?!', translation: '' }),
    ];
    await savePages([pageOf(0, lines, { id: 'x0' }), pageOf(1, [bubble({ id: 'e', original: 'LEFT OUT TOO', translation: '' })], { id: 'x1' })]);
    await saveChapter({ ...chapter, pageIds: ['x0', 'x1'] });
    const calls = ai((t) => `FR ${t}`);
    vi.stubGlobal('fetch', calls);
    expect(await translateLeftOut(chapter, ['x0', 'x1'], new AbortController().signal)).toBe(2);
    expect(calls).toHaveBeenCalledTimes(1);
    const all = (await getPages('c')).flatMap((p) => p.bubbles.map((b) => [b.id, b.translation]));
    expect(Object.fromEntries(all)).toEqual({ a: expect.stringMatching(/^FR left out$/i), b: 'FAIT', c: '', d: '', e: expect.stringMatching(/^FR left out too$/i) });
  });

  it('translates a whole chapter again in few requests, knowing who speaks', async () => {
    const pages = Array.from({ length: 6 }, (_, i) =>
      pageOf(i, Array.from({ length: 4 }, (_, k) => bubble({ id: `${i}-${k}`, original: `LINE ${i} ${k}`, translation: 'VIEUX', speaker: 'Irene', gender: 'female', ...(k === 3 ? { edited: true, translation: 'À MOI' } : {}) })), { id: `y${i}`, chapterId: 'd' }),
    );
    await savePages(pages);
    await saveChapter({ ...chapter, id: 'd', pageIds: pages.map((p) => p.id) });
    const asked: Record<string, unknown>[] = [];
    const calls = ai((t, item) => (asked.push(item), `NEUF ${t}`));
    vi.stubGlobal('fetch', calls);
    await startChapter('d', { translateOnly: true, pageIds: pages.map((p) => p.id) });
    // One for the 18 texts, one to proofread them.
    expect(calls).toHaveBeenCalledTimes(2);
    expect(asked[0]).toMatchObject({ speaker: 'Irene', gender: 'female' });
    const after = (await getPages('d')).flatMap((p) => p.bubbles);
    expect(after.filter((b) => b.edited).every((b) => b.translation === 'À MOI')).toBe(true);
    expect(after.filter((b) => !b.edited).every((b) => /^NEUF line/i.test(b.translation))).toBe(true);
  });

  it('keeps the translations there were when the AI does not answer', async () => {
    const pages = [pageOf(0, [bubble({ id: 'k', translation: 'BIEN TRADUIT' })], { id: 'z0', chapterId: 'e' })];
    await savePages(pages);
    await saveChapter({ ...chapter, id: 'e', pageIds: ['z0'] });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"invalid key"}', { status: 401 })));
    await startChapter('e', { translateOnly: true, pageIds: ['z0'] });
    expect((await getPages('e'))[0]).toMatchObject({ status: 'done', bubbles: [{ translation: 'BIEN TRADUIT' }] });
  });
});

describe('texts with no bubble around them', () => {
  const at = (y: number, x = 100, w = 200, h = 40) => ({ x, y, w, h });
  it('are read again a passage at a time, those in bubbles first', () => {
    const strips = stripsOf([at(3000)], [at(100), at(300), at(1500)], 800);
    expect(strips.map((s) => s.map((b) => b.y))).toEqual([[3000], [100, 300], [1500]]);
  });
  it('may grow up to what is around them', () => {
    const text = bubble({ id: 't', x: 300, y: 500, w: 200, h: 60, fontSize: 30 });
    const under = bubble({ id: 'u', x: 280, y: 580, w: 240, h: 60 });
    const [grown, left] = withRoom([text, under], new Set(['t']), [{ x: 0, y: 400, w: 290, h: 200 }], 800, 1000);
    expect(left.room).toBeUndefined();
    const { x, y, w, h } = grown.room!;
    expect(x).toBeGreaterThanOrEqual(290);
    expect(x + w).toBeGreaterThan(520);
    expect(y).toBeLessThan(480);
    expect(y + h).toBeLessThan(580);
    // Never smaller than the text itself.
    expect(x <= 300 && x + w >= 500 && y <= 500 && y + h >= 560).toBe(true);
  });
  it('are words someone says, or drawn sounds', () => {
    const l = { height: 30, angle: 0, score: 0.9 };
    expect(isLetteredCry({ text: 'HUH?' }, l, 28)).toBe(true);
    expect(isLetteredCry({ text: 'RUN!!' }, { ...l, height: 70 }, 28)).toBe(true);
    expect(isLetteredCry({ text: 'UGH' }, { ...l, height: 70 }, 28)).toBe(false);
    expect(isLetteredCry({ text: 'RUN!!' }, { ...l, height: 120 }, 28)).toBe(false);
    expect(isLetteredCry({ text: 'KRAAAASH' }, l, 28)).toBe(false);
    expect(isLetteredCry({ text: 'HUH?', sfx: true }, l, 28)).toBe(false);
    expect(isLetteredCry({ text: 'HUH?' }, { ...l, angle: 40 }, 28)).toBe(false);
  });
  it('keep the side their lines start from', () => {
    expect(alignOfLines([at(0, 100, 300), at(50, 101, 120), at(100, 100, 200)])).toBe('left');
    expect(alignOfLines([at(0, 100, 300), at(50, 280, 121), at(100, 200, 200)])).toBe('right');
    expect(alignOfLines([at(0, 100, 300), at(50, 190, 120)])).toBeUndefined();
    expect(alignOfLines([at(0, 100, 300)])).toBeUndefined();
  });
});

describe('small slips', () => {
  it('knows a scan team from a line of the story', () => {
    for (const t of ['Asura Scans', 'Flame Scan', 'Reaper Scanlation', 'SCANS']) expect(isWatermark(t), t).toBe(true);
    for (const t of ['SCAN COMPLETE', 'SCAN HIM!', 'BODY SCAN', 'FULL SCAN', 'START SCAN']) expect(isWatermark(t), t).toBe(false);
  });
  it('keeps the proofreading model of each AI provider', () => {
    const nvidia = { ...getSettings().llm, preset: 'nvidia', baseUrl: 'https://integrate.api.nvidia.com/v1', apiKey: 'a', model: 'm1', proofModel: 'p1', resume: { preset: 'x', at: 1 }, saved: {} };
    const gemini = switched(nvidia, 'gemini');
    expect(gemini).toMatchObject({ preset: 'gemini', apiKey: '', resume: undefined });
    expect(gemini.proofModel).toBeUndefined();
    expect(switched(gemini, 'nvidia')).toMatchObject({ preset: 'nvidia', apiKey: 'a', model: 'm1', proofModel: 'p1' });
  });
});

describe('texts of the app', () => {
  it('agree with the number', async () => {
    const { translate } = await import('../src/i18n');
    expect(translate('fr', 'missing.here', { n: 1 })).toBe('Il manque 1 page ici');
    expect(translate('fr', 'missing.here', { n: 3 })).toBe('Il manque 3 pages ici');
    expect(translate('fr', 'missing.import', { n: 1, total: 20 })).toBe('1 page sur 20 n’a pas voulu venir. L’app la redemandera toute seule après l’import.');
    expect(translate('fr', 'batch.count', { done: 0 })).toBe('0 chapitre téléchargé');
    expect(translate('en', 'batch.count', { done: 0 })).toBe('0 chapters downloaded');
    expect(translate('en', 'missing.left', { n: 1 })).toBe('1 page still missing: the website does not give it for now.');
  });
});
