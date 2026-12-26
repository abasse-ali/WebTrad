import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bubble, Chapter, Page } from '../src/lib/types';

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
vi.mock('../src/lib/pipeline', () => ({ visionEnabled: () => false }));
/** The requests made, and who answers them (from the text of the request). */
const asked: { system: string; text: string }[] = [];
let reply: (text: string, n: number) => unknown = () => ({});
let slow = 0;
vi.mock('../src/lib/translate/llm', async (original) => ({
  ...(await original<typeof import('../src/lib/translate/llm')>()),
  chat: async (_llm: unknown, messages: { content: string }[]) => {
    asked.push({ system: messages[0].content, text: messages[1].content });
    const n = asked.length;
    if (slow) await new Promise((r) => setTimeout(r, slow));
    const answer = reply(messages[1].content, n);
    if (answer instanceof Error) throw answer;
    return JSON.stringify(answer);
  },
}));

const { ensureDirection, needsDirection } = await import('../src/lib/direction');
const { castOf } = await import('../src/lib/cast');
const { autoSaysOf } = await import('../src/lib/pronounce');
const { updateSettings, getSettings } = await import('../src/lib/settings');

const chapter = { id: 'c', title: 'Le Forgeron - Chapitre 3', targetLang: 'fr', layout: 'webtoon' } as unknown as Chapter;
let count = 0;
const bubble = (text: string, over: Partial<Bubble> = {}): Bubble => ({ id: `b${++count}`, x: 0, y: count * 10, w: 10, h: 10, original: '', translation: text, ...over });
const page = (id: string, texts: (string | Bubble)[]): Page => {
  const p = { id, chapterId: 'c', index: Number(id.slice(1)), name: id, status: 'done', width: 800, height: 1000, bubbles: texts.map((t) => (typeof t === 'string' ? bubble(t) : t)) } as unknown as Page;
  saved.set(id, p);
  return p;
};
/** Every numbered text of a request, with who says it. */
const lines = (text: string, who: (line: string, id: number) => Record<string, unknown> | undefined) =>
  [...text.split('Texts:\n')[1].split('\n\nLines just after')[0].matchAll(/^(\d+)\. (.*)$/gm)].flatMap(([, id, line]) => {
    const said = who(line, Number(id));
    return said ? [{ id: Number(id), kind: 'dialogue', ...said }] : [];
  });
const rexOrMira = (text: string) => ({ lines: lines(text, (l) => (/Rex/.test(l) ? { speaker: 'Mira', gender: 'female' } : { speaker: 'Rex', gender: 'male' })) });

beforeEach(() => {
  store.clear();
  saved.clear();
  asked.length = 0;
  count = 0;
  slow = 0;
  reply = rexOrMira;
  updateSettings({ llm: { ...getSettings().llm, preset: 'nvidia', baseUrl: 'https://ai.test/v1', model: 'text/only', apiKey: 'k' } });
});

describe('pages told by their texts to an AI that reads no image', () => {
  it('go together, and each is kept', async () => {
    const pages = [page('p1', ['Rex, tu viens ?', 'Plus tard.']), page('p2', []), page('p3', ['Rex, vite !']), page('p4', ['J’arrive.'])];
    const first = await ensureDirection(pages[0], chapter, undefined, { later: pages.slice(1) });
    expect(asked).toHaveLength(1);
    expect(first.bubbles.map((b) => b.speaker)).toEqual(['Mira', 'Rex']);
    expect(pages.every((p) => !needsDirection(saved.get(p.id)!))).toBe(true);
    expect(saved.get('p4')!.bubbles[0].speaker).toBe('Rex');
    // The next ones have nothing left to ask.
    await ensureDirection(pages[2], chapter);
    expect(asked).toHaveLength(1);
    expect(castOf(chapter.title).map((m) => [m.label, m.gender, m.seen])).toEqual([['Mira', 'female', 2], ['Rex', 'male', 2]]);
  });

  it('few at first when someone waits, more ahead; what was said before is told', async () => {
    const pages = Array.from({ length: 12 }, (_, i) => page(`p${i + 1}`, ['Rex, tu viens ?', 'Plus tard.']));
    await ensureDirection(pages[0], chapter, undefined, { soon: true, later: pages.slice(1) });
    expect(lines(asked[0].text, () => ({}))).toHaveLength(6);
    await ensureDirection(pages[3], chapter, undefined, { earlier: pages.slice(0, 3), later: pages.slice(4) });
    expect(lines(asked[1].text, () => ({}))).toHaveLength(14);
    expect(asked[1].text).toContain('- Mira: Rex, tu viens ?\n- Rex: Plus tard.');
    expect(asked[1].text).toContain('Lines just after');
  });

  it('what happens, the ambience, how strong a tone is and how names are said', async () => {
    const pages = [page('p1', ['Bonjour Jinwoo.']), page('p2', ['Attaque !', 'Meurs !'])];
    reply = (text) => ({
      scene: 'Rex attacks Mira in the forest.',
      ambience: [{ from: 1, id: 'forest' }, { from: 2, id: 'battle' }],
      say: { Jinwoo: 'Djine-ou', Attaque: 'autre chose' },
      lines: lines(text, (_, id) => ({ speaker: 'Rex', gender: 'male', ...(id === 3 ? { tags: '[angry] [shouting]', force: 3 } : {}) })),
    });
    const [a, b] = [await ensureDirection(pages[0], chapter, undefined, { later: [pages[1]] }), saved.get('p2')!];
    expect(a.direction?.ambience).toBe('forest');
    expect(b.direction?.ambience).toBe('battle');
    expect(b.direction?.lines[b.bubbles[1].id]).toEqual({ tags: '[angry] [shouting]', force: 3 });
    expect(autoSaysOf(chapter.title, 'fr')).toEqual([{ word: 'Jinwoo', as: 'Djine-ou' }]);
    // Told with the next page.
    const c = page('p3', ['Aïe…']);
    await ensureDirection(c, chapter, undefined, { earlier: [saved.get('p1')!, b] });
    expect(asked[1].text).toContain('The scene just before: Rex attacks Mira in the forest.');
    expect(asked[1].system).toContain('these, known already: Jinwoo');
  });

  it('lines the AI left out are asked once more', async () => {
    const p = page('p1', ['Rex !', 'Oui ?', 'Rex, ici.', 'Je viens.', 'Rex !!']);
    reply = (text, n) => ({ lines: lines(text, (l, id) => (n === 1 && id > 3 ? undefined : /Rex/.test(l) ? { speaker: 'Mira' } : { speaker: 'Rex' })) });
    const out = await ensureDirection(p, chapter);
    expect(asked).toHaveLength(2);
    expect(out.bubbles.map((b) => b.speaker)).toEqual(['Mira', 'Rex', 'Mira', 'Rex', 'Mira']);
    // With who said the ones before them.
    expect(asked[1].text).toContain('- Mira: Rex, ici.');
    expect(out.direction?.missed).toBeUndefined();
  });

  it('an answer cut again and again is asked for the rest of it, as long as some comes', async () => {
    const p = page('p1', Array.from({ length: 12 }, (_, i) => (i % 2 ? `Oui, ${i}.` : `Rex, ${i} ?`)));
    const sizes: number[] = [];
    // Six of twelve, then two at a time.
    reply = (text, n) => {
      sizes.push(lines(text, () => ({})).length);
      return { lines: lines(text, (l, id) => (id > (n === 1 ? 6 : 2) ? undefined : /Rex/.test(l) ? { speaker: 'Mira' } : { speaker: 'Rex' })) };
    };
    const out = await ensureDirection(p, chapter);
    expect(sizes).toEqual([12, 6, 4, 2]);
    expect(out.bubbles.every((b) => b.speaker)).toBe(true);
    expect(out.direction?.missed).toBeUndefined();
  });

  it('a long page is told part by part, from the text it is read from', async () => {
    const p = page('p1', Array.from({ length: 26 }, (_, i) => (i % 2 ? `Oui, ${i}.` : `Rex, ${i} ?`)));
    const parts: Page[] = [];
    const out = await ensureDirection(p, chapter, undefined, { soon: true, from: p.bubbles[10].id, onPart: (x) => parts.push(x) });
    expect(asked[0].text).toContain('1. Oui, 9.');
    // What is known of it is told, and nothing else; none of it is kept.
    expect(parts[0].bubbles.filter((b) => b.speaker)).toHaveLength(6);
    expect(parts[0].direction?.partial).toBe(true);
    expect(Object.keys(parts[0].direction!.lines)).toEqual(p.bubbles.slice(9, 15).map((b) => b.id));
    expect(saved.get('p1')!.direction!.partial).toBeUndefined();
    expect(Object.keys(out.direction!.lines)).toHaveLength(26);
    expect(out.bubbles.every((b) => b.speaker)).toBe(true);
    expect(out.bubbles.filter((b) => b.speaker === 'Mira')).toHaveLength(13);
  });

  it('read from the middle, the end and the start of a page are not told in one conversation', async () => {
    const p = page('p1', Array.from({ length: 16 }, (_, i) => (i % 2 ? `Oui, ${i}.` : `Rex, ${i} ?`)));
    await ensureDirection(p, chapter, undefined, { soon: true, from: p.bubbles[13].id });
    const told = asked.map((a) => [...a.text.split('Texts:\n')[1].split('\n\nLines just after')[0].matchAll(/(?:Rex|Oui), (\d+)/g)].map((m) => Number(m[1])));
    expect(told[0]).toEqual([12, 13, 14, 15]);
    // The rest from its top, in order.
    expect(told.slice(1).flat()).toEqual(Array.from({ length: 12 }, (_, i) => i));
    expect(saved.get('p1')!.bubbles.every((b) => b.speaker)).toBe(true);
  });

  it('a page only half answered with the one before it waits for its turn', async () => {
    const pages = [page('p1', ['Rex ?', 'Hein ?']), page('p2', ['Rex, ici.', 'Oui.', 'Rex !', 'Quoi ?', 'Rex !!', 'J’arrive.'])];
    // The answer stops in the middle, then there is none for the rest.
    reply = (text, n) => ({ lines: lines(text, (l, id) => ((n === 1 && id > 4) || n === 2 ? undefined : /Rex/.test(l) ? { speaker: 'Mira' } : { speaker: 'Rex' })) });
    await ensureDirection(pages[0], chapter, undefined, { later: [pages[1]] });
    expect(saved.get('p1')!.bubbles.map((b) => b.speaker)).toEqual(['Mira', 'Rex']);
    expect(needsDirection(saved.get('p1')!)).toBe(false);
    expect(needsDirection(saved.get('p2')!)).toBe(true);
    await ensureDirection(saved.get('p2')!, chapter);
    expect(saved.get('p2')!.bubbles.map((b) => b.speaker)).toEqual(['Mira', 'Rex', 'Mira', 'Rex', 'Mira', 'Rex']);
  });

  it('what the reader said of a bubble stays, and is told', async () => {
    const p = page('p1', [bubble('Tu viens ?', { speaker: 'Olaf', gender: 'male', kind: 'dialogue', told: true }), 'Non.']);
    reply = (text) => ({ lines: lines(text, () => ({ speaker: 'Rex', tags: '[cold]' })) });
    const out = await ensureDirection(p, chapter);
    expect(asked[0].text).toContain('(Olaf, sure) Tu viens ?');
    expect(out.bubbles.map((b) => b.speaker)).toEqual(['Olaf', 'Rex']);
    expect(out.direction?.lines[out.bubbles[0].id].tags).toBe('[cold]');
  });

  it('the pages told with it are given at once to who waits, before the copies in hand follow', async () => {
    const pages = [page('p1', ['Rex ?']), page('p2', ['Oui.'])];
    const given: string[] = [];
    await ensureDirection(pages[0], chapter, undefined, { later: [pages[1]], onPart: (d) => given.push(`${d.id} ${d.bubbles[0].speaker} ${needsDirection(d)}`) });
    expect(given).toEqual(['p2 Rex false']);
  });

  it('a failure leaves the other pages to their turn', async () => {
    const pages = [page('p1', ['Rex ?']), page('p2', ['Oui.'])];
    reply = () => new Error('AI endpoint HTTP 429 (rate limit)');
    const out = await ensureDirection(pages[0], chapter, undefined, { later: [pages[1]] });
    expect(out.direction?.missed?.error).toMatch(/429/);
    expect(saved.get('p2')!.direction).toBeUndefined();
    reply = rexOrMira;
    await ensureDirection(pages[1], chapter);
    expect(saved.get('p2')!.bubbles[0].speaker).toBe('Rex');
  });

  it('a page told with the one before it is not asked twice, nor two groups at once', async () => {
    slow = 30;
    const pages = Array.from({ length: 20 }, (_, i) => page(`p${i + 1}`, ['Rex, tu viens ?', 'Plus tard.']));
    const ahead = (i: number) => ensureDirection(pages[i], chapter, undefined, { earlier: pages.slice(0, i), later: pages.slice(i + 1) });
    await Promise.all([ahead(0), ahead(1), ahead(7), ahead(8)]);
    expect(asked).toHaveLength(2);
    // The second group knew who spoke at the end of the first.
    expect(asked[1].text).toContain('- Rex: Plus tard.');
    expect(asked[1].text).not.toContain('- ?:');
  });

  it('a page waited for while it is asked holds up none of the next ones', async () => {
    slow = 30;
    const pages = [page('p1', ['Rex, un ?']), page('p2', ['Rex, deux ?']), page('p3', ['Rex, trois ?'])];
    const ahead = ensureDirection(pages[0], chapter);
    await new Promise((r) => setTimeout(r, 10));
    await Promise.all([ahead, ensureDirection(pages[0], chapter, undefined, { soon: true })]);
    await ensureDirection(pages[1], chapter);
    await ensureDirection(pages[2], chapter);
    expect(asked).toHaveLength(3);
  }, 2000);

  it('a page waited for goes before those asked ahead', async () => {
    slow = 30;
    const far = [page('p1', ['Rex, un ?']), page('p2', ['Rex, deux ?']), page('p3', ['Rex, trois ?'])];
    const order: string[] = [];
    const jobs = far.map((p) => ensureDirection(p, chapter).then(() => order.push(p.id)));
    await new Promise((r) => setTimeout(r, 5));
    // Waiting in the queue behind two others, and now needed.
    jobs.push(ensureDirection(far[2], chapter, undefined, { soon: true }).then(() => order.push('now')));
    await Promise.all(jobs);
    expect(order.indexOf('p3')).toBeLessThan(order.indexOf('p2'));
    expect(asked).toHaveLength(3);
  });

  // (Last: what it learns of the AI stays for the ones after it.)
  it('an AI that answers for a few of many is asked for fewer at once', async () => {
    const pages = Array.from({ length: 24 }, (_, i) => page(`p${i + 1}`, [i % 2 ? 'Plus tard.' : 'Rex, tu viens ?']));
    reply = (text) => ({ lines: lines(text, (l, id) => (id > 2 ? undefined : /Rex/.test(l) ? { speaker: 'Mira' } : { speaker: 'Rex' })) });
    const sizes = () => asked.map((a) => lines(a.text, () => ({})).length);
    const ahead = (i: number) => ensureDirection(saved.get(`p${i + 1}`)!, chapter, undefined, { later: pages.slice(i + 1).map((p) => saved.get(p.id)!) });
    await ahead(0);
    // All at first, then those left out as long as some come; the last ones wait for their turn.
    expect(sizes()).toEqual([11, 9, 7, 5]);
    expect([needsDirection(saved.get('p8')!), needsDirection(saved.get('p9')!)]).toEqual([false, true]);
    asked.length = 0;
    // Fewer at once.
    await ahead(8);
    expect(sizes()).toEqual([6, 4, 2]);
    asked.length = 0;
    await ahead(14);
    await ahead(15);
    // One page each time, answered in full.
    expect(sizes()).toEqual([1, 1]);
    expect(saved.get('p16')!.bubbles[0].speaker).toBe('Rex');
  });
});
