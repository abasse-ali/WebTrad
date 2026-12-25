import 'fake-indexeddb/auto';
import JSZip from 'jszip';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Delivery } from '../src/lib/archive';
import type { Chapter, Page } from '../src/lib/types';

const memory = new Map<string, string>();
globalThis.localStorage = {
  getItem: (k: string) => memory.get(k) ?? null,
  setItem: (k: string, v: string) => void memory.set(k, String(v)),
  removeItem: (k: string) => void memory.delete(k),
  key: (i: number) => [...memory.keys()][i] ?? null,
  clear: () => memory.clear(),
  get length() {
    return memory.size;
  },
} as Storage;

const { mergedSettings, mergedStore, mergedUsage, openBackup, restoreBackup, saveBackup, withoutKeys } = await import('../src/lib/archive');
const { clearAll, deleteChapter, getPages, listChapters, saveChapter, savePages } = await import('../src/lib/db');
const { loadPosition, savePosition } = await import('../src/lib/progress');
const { DEFAULT_SETTINGS, getSettings, updateSettings } = await import('../src/lib/settings');
const { readZip, ZipWriter } = await import('../src/lib/zip');

/** Files kept in memory instead of the share sheet. */
function basket() {
  const files: { name: string; parts: Uint8Array[] }[] = [];
  const delivery: Delivery = {
    open: (name) => {
      const parts: Uint8Array[] = [];
      files.push({ name, parts });
      return async (piece) => void parts.push(piece.slice());
    },
    deliver: async () => undefined,
    clean: async () => undefined,
  };
  return { delivery, files, blobs: () => files.map((f) => new Blob(f.parts as BlobPart[])) };
}

const image = (seed: number, size = 5000) => new Blob([Uint8Array.from({ length: size }, (_, i) => (i * seed + 7) % 251)], { type: seed % 2 ? 'image/jpeg' : 'image/webp' });

async function addChapter(id: string, title: string, pages: number): Promise<void> {
  const list = Array.from({ length: pages }, (_, i): Page => ({
    id: `${id}-p${i}`,
    chapterId: id,
    index: i,
    name: `${i}.jpg`,
    width: 800,
    height: 1200,
    blob: image(i + 3),
    status: i === 1 ? 'translating' : 'done',
    bubbles: [{ id: `${id}-b${i}`, x: 1, y: 2, w: 3, h: 4, original: 'Hello', translated: `Salut « ${i} » é` } as unknown as Page['bubbles'][number]],
  }));
  await savePages(list);
  await saveChapter({ id, title, createdAt: 5, updatedAt: 10, pageIds: list.map((p) => p.id), sourceLang: 'en', targetLang: 'fr', origin: `https://site.example/${id}` } as unknown as Chapter);
}

beforeEach(async () => {
  await clearAll();
  memory.clear();
  updateSettings(structuredClone(DEFAULT_SETTINGS));
});

describe('zip files written and read by pieces', () => {
  it('makes archives other tools read, and reads theirs', async () => {
    const parts: Uint8Array[] = [];
    const zip = new ZipWriter(async (p) => void parts.push(p.slice()));
    await zip.add('Série/001.txt', new TextEncoder().encode('été'));
    await zip.add('vide', new Uint8Array(0));
    await zip.end();
    const other = await JSZip.loadAsync(await new Blob(parts as BlobPart[]).arrayBuffer(), { checkCRC32: true });
    expect(await other.file('Série/001.txt')!.async('string')).toBe('été');
    expect(Object.keys(other.files).sort()).toEqual(['Série/001.txt', 'vide']);

    const theirs = new JSZip();
    theirs.file('dossier/a.txt', 'x'.repeat(5000));
    const packed = new Blob([(await theirs.generateAsync({ type: 'uint8array', compression: 'DEFLATE', comment: 'fait ailleurs' })) as BlobPart]);
    const entries = await readZip(packed);
    expect(entries.map((e) => e.path)).toEqual(['dossier/a.txt']);
    expect(new TextDecoder().decode(await entries[0].read())).toBe('x'.repeat(5000));
  });

  it('refuses a damaged file instead of giving back a wrong one', async () => {
    const parts: Uint8Array[] = [];
    const zip = new ZipWriter(async (p) => void parts.push(p.slice()));
    await zip.add('a', new Uint8Array(1000).fill(1));
    await zip.end();
    const bytes = new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer());
    bytes[500] = 2;
    const [entry] = await readZip(new Blob([bytes]));
    await expect(entry.read()).rejects.toThrow('DAMAGED_ZIP');
    await expect(readZip(new Blob(['pas un zip du tout, vraiment pas']))).rejects.toThrow('NOT_A_ZIP');
  });
});

describe('library saved and brought back', () => {
  it('gives back the same chapters, images, translations and position', async () => {
    await addChapter('c1', 'Overgeared : chapitre 1', 11);
    await addChapter('c2', 'Overgeared / chapitre 2', 2);
    savePosition('c1', { page: 3, offset: 0.5, ratio: 0.4, finished: false });
    const before = await getPages('c1');
    const { delivery, files, blobs } = basket();
    expect(await saveBackup({ delivery })).toEqual({ chapters: 2, files: 1 });
    expect(files[0].name).toMatch(/^WebTrad \d{4}-\d\d-\d\d\.zip$/);

    await clearAll();
    memory.clear();
    const backup = await openBackup(blobs());
    expect(backup.chapters.map((c) => c.there)).toEqual([false, false]);
    expect(await restoreBackup(backup, { settings: true })).toEqual({ added: 2, failed: 0 });
    const chapters = await listChapters();
    expect(chapters.map((c) => c.title).sort()).toEqual(['Overgeared / chapitre 2', 'Overgeared : chapitre 1']);
    expect(chapters.find((c) => c.id === 'c1')).toMatchObject({ createdAt: 5, updatedAt: 10, origin: 'https://site.example/c1' });
    const after = await getPages('c1');
    expect(after.map((p) => p.id)).toEqual(before.map((p) => p.id));
    expect(after[4].bubbles).toEqual(before[4].bubbles);
    expect(after.map((p) => p.blob.type)).toEqual(before.map((p) => p.blob.type));
    for (const [i, p] of after.entries()) expect(new Uint8Array(await p.blob.arrayBuffer())).toEqual(new Uint8Array(await before[i].blob.arrayBuffer()));
    // Cut short while it was translated: translated again.
    expect(after[1].status).toBe('pending');
    expect(loadPosition('c1')).toEqual({ page: 3, offset: 0.5, ratio: 0.4, finished: false });
  });

  it('leaves the chapters already there as they are, and only adds the missing ones', async () => {
    await addChapter('c1', 'A 1', 2);
    await addChapter('c2', 'A 2', 2);
    const { delivery, blobs } = basket();
    await saveBackup({ delivery });
    await deleteChapter('c2');
    await saveChapter({ ...(await listChapters()).find((c) => c.id === 'c1')!, title: 'Renommé' });
    const backup = await openBackup(blobs());
    expect(backup.chapters.map((c) => [c.id, c.there]).sort()).toEqual([['c1', true], ['c2', false]]);
    expect(await restoreBackup(backup, { settings: false })).toEqual({ added: 1, failed: 0 });
    expect((await listChapters()).map((c) => c.title).sort()).toEqual(['A 2', 'Renommé']);
  });

  it('is split into files that stand alone, and tells when one is missing', async () => {
    for (let i = 1; i <= 4; i++) await addChapter(`c${i}`, `B ${i}`, 3);
    const { delivery, files, blobs } = basket();
    expect((await saveBackup({ delivery, partBytes: 20_000 })).files).toBe(2);
    expect(files[1].name).toMatch(/\(2\)\.zip$/);
    await clearAll();
    const all = await openBackup(blobs().reverse());
    expect([all.incomplete, all.chapters.length]).toEqual([false, 4]);
    for (const alone of blobs()) {
      const one = await openBackup([alone]);
      expect([one.incomplete, one.chapters.length]).toEqual([true, 2]);
      expect((await restoreBackup(one, { settings: false })).added).toBe(2);
    }
    expect(await listChapters()).toHaveLength(4);
  });

  it('is read again when a computer zipped its folder again', async () => {
    await addChapter('c1', 'C 1', 2);
    const { delivery, blobs } = basket();
    await saveBackup({ delivery });
    const inside = await JSZip.loadAsync(await blobs()[0].arrayBuffer());
    const again = new JSZip();
    for (const [path, f] of Object.entries(inside.files)) again.file(`Ma sauvegarde/${path}`, await f.async('uint8array'));
    await clearAll();
    const backup = await openBackup([new Blob([(await again.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })) as BlobPart])]);
    expect(await restoreBackup(backup, { settings: true })).toEqual({ added: 1, failed: 0 });
  });

  it('says when a file is not a backup, and goes on past a damaged chapter', async () => {
    await expect(openBackup([new Blob(['bonjour'])])).rejects.toThrow('NOT_A_BACKUP');
    const cbz = new JSZip();
    cbz.file('001.jpg', 'x');
    await expect(openBackup([new Blob([(await cbz.generateAsync({ type: 'uint8array' })) as BlobPart])])).rejects.toThrow('NOT_A_BACKUP');

    await addChapter('c1', 'D 1', 2);
    await addChapter('c2', 'D 2', 2);
    const { delivery, blobs } = basket();
    await saveBackup({ delivery });
    await clearAll();
    const backup = await openBackup(blobs());
    const broken = [...backup.parts[0].entries()].find(([p]) => p.startsWith('D 1') && p.endsWith('002.webp'))!;
    backup.parts[0].set(broken[0], { ...broken[1], read: () => Promise.reject(new Error('DAMAGED_ZIP')) });
    expect(await restoreBackup(backup, { settings: false })).toEqual({ added: 1, failed: 1 });
    expect((await listChapters()).map((c) => c.id)).toEqual(['c2']);
  });
});

describe('settings in a backup', () => {
  const filled = () => ({
    ...structuredClone(DEFAULT_SETTINGS),
    myMemoryEmail: 'moi@example.com',
    ttsNvidiaKey: 'secret-tts',
    corsProxy: 'https://relais.example/?url={url}',
    voiceRate: 1.4,
    llm: {
      preset: 'nvidia',
      baseUrl: 'https://nvidia.example/v1',
      apiKey: 'secret-nvidia',
      model: 'm',
      saved: { gemini: { apiKey: 'secret-gemini', model: 'g', baseUrl: 'https://gemini.example/v1' } },
    },
    eleven: { ...DEFAULT_SETTINGS.eleven, apiKey: 'secret-eleven', voiceVolume: 0.5 },
    google: { apiKey: 'secret-google', hero: 'Fenrir' },
  });

  it('leaves out every key and personal detail unless asked', async () => {
    updateSettings(filled());
    memory.set('webtrad.limits.v1', 'x');
    const { delivery, blobs } = basket();
    await saveBackup({ delivery });
    const text = new TextDecoder().decode(await (await readZip(blobs()[0])).find((e) => e.path === 'settings.json')!.read());
    expect(text).not.toMatch(/secret|moi@|relais/);
    expect(text).toContain('Fenrir');
    expect(JSON.stringify(withoutKeys(filled()))).not.toMatch(/secret|moi@|relais/);

    const withKeys = basket();
    await saveBackup({ delivery: withKeys.delivery, keys: true });
    updateSettings(structuredClone(DEFAULT_SETTINGS));
    await restoreBackup(await openBackup(withKeys.blobs()), { settings: true });
    expect(getSettings()).toEqual(filled());
  });

  it('keeps the keys of this device, but only for the address they were given for', () => {
    const now = filled();
    const back = mergedSettings(now, { ...withoutKeys(filled()), voiceRate: 1.2 });
    expect(back).toEqual({ ...now, voiceRate: 1.2 });
    const elsewhere = mergedSettings(now, { llm: { ...now.llm, apiKey: '', baseUrl: 'https://ailleurs.example/v1', saved: { gemini: { apiKey: '', model: 'g', baseUrl: 'https://ailleurs.example/v1' } } } });
    // The AI that works here stays: the one of the file has no key.
    expect(elsewhere.llm).toEqual(now.llm);
    const empty = structuredClone(DEFAULT_SETTINGS);
    expect(mergedSettings(empty, withoutKeys(filled())).llm).toMatchObject({ preset: 'nvidia', apiKey: '', model: 'm' });
  });

  it('is not broken by settings of the wrong type', () => {
    const now = filled();
    const back = mergedSettings(now, { llm: null, eleven: 'x', voiceRate: 'vite', scrollSpeed: 7 } as never);
    expect(back).toEqual({ ...now, scrollSpeed: 7 });
  });

  it('adds the series it does not know, and never lowers the count of Google characters', () => {
    expect(JSON.parse(mergedStore('{"grid":{"a":1}}', '{"grid":{"a":2},"solo":{"b":3}}'))).toEqual({ grid: { a: 1 }, solo: { b: 3 } });
    expect(mergedStore(null, '{"solo":1}')).toBe('{"solo":1}');
    expect(mergedStore('{"grid":1}', 'abîmé')).toBe('{"grid":1}');
    const count = (month: string, chars: number) => JSON.stringify({ month, chars });
    expect(mergedUsage(count('2026-12', 500), count('2026-12', 800_000))).toBe(count('2026-12', 800_000));
    expect(mergedUsage(count('2026-12', 900_000), count('2026-12', 10))).toBe(count('2026-12', 900_000));
    expect(mergedUsage(count('2027-01', 5), count('2026-12', 800_000))).toBe(count('2027-01', 5));
    expect(mergedUsage(null, count('2026-12', 7))).toBe(count('2026-12', 7));
  });
});
