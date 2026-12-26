/**
 * The library saved to a file, and brought back from it: a phone changed, an
 * app deleted by mistake, or moving from the iPhone app to the web version
 * (each has a library of its own, kept nowhere else).
 *
 * A backup is one or more ZIP files that can be opened on a computer: a
 * folder per chapter with its images, what was found and translated on each
 * page, and the reading position; with it the settings and the characters'
 * voices. Each file is complete by itself (past a gigabyte another one is
 * started). The keys of the services are left out unless asked.
 */
import { getPages, listChapters, saveChapter, savePages } from './db';
import { downloadBlob, safeName } from './exporter';
import { logInfo, logWarn } from './log';
import { isNativeApp } from './native';
import { loadPosition, savePosition, type ReadingPosition } from './progress';
import { DEFAULT_SETTINGS, getSettings, updateSettings } from './settings';
import type { Chapter, LlmSettings, Page, Settings } from './types';
import { ZipWriter, readZip, type ZipEntry } from './zip';

const FORMAT = 'webtrad-backup';
/** Another file is started past this size (a ZIP cannot pass 4 GB, and a phone sends smaller files more surely). */
const PART_BYTES = 1_000_000_000;
/** What is written to the phone at once. */
const PIECE = 1_500_000;

/** What the app keeps per series beside the library: characters and voices, pronunciations, voice references, those read in colour. */
const PER_SERIES = ['webtrad.cast.v1', 'webtrad.say.v1', 'webtrad.voiceRef.v1', 'webtrad.colour'];
/** Taken from the backup only where this device has nothing. */
const PREFS = ['webtrad.cast.rules', 'webtrad.librarySort', 'webtrad.lastLayout', 'webtrad.last'];
/** Characters sent to Google this month (google.ts). */
const USAGE = 'webtrad.google.usage.v1';

interface Manifest {
  format: string;
  v: number;
  /** When the backup was made: the same in each of its files. */
  at: string;
  /** Which of its files this is, from 1, and whether another one follows. */
  part: number;
  more: boolean;
  chapters: { id: string; title: string; pages: number; origin?: string; folder: string }[];
}

interface SavedSettings {
  settings: Partial<Settings>;
  /** The keys of the services are in it. */
  keys: boolean;
  stores: Record<string, string>;
}

type SavedPage = Omit<Page, 'blob'> & { type: string };

const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

async function parse<T>(entries: Map<string, ZipEntry>, path: string): Promise<T> {
  const entry = entries.get(path);
  if (!entry) throw new Error(`missing: ${path}`);
  return JSON.parse(new TextDecoder().decode(await entry.read())) as T;
}

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

// --- settings -----------------------------------------------------------------------

/** The settings without what is personal: keys, e-mail address, own relay. */
export function withoutKeys(s: Settings): Partial<Settings> {
  const { ttsNvidiaKey: _key, myMemoryEmail: _email, corsProxy: _relay, ...rest } = s;
  const saved = s.llm.saved && Object.fromEntries(Object.entries(s.llm.saved).map(([id, x]) => [id, { ...x, apiKey: '' }]));
  return {
    ...rest,
    llm: { ...s.llm, apiKey: '', ...(saved ? { saved } : {}) },
    eleven: { ...s.eleven, apiKey: '' },
    ...(s.google ? { google: { ...s.google, apiKey: '' } } : {}),
  };
}

/** The settings of the right type only: a damaged file, or one of a later version, cannot break the app. */
function usable(saved: Partial<Settings>): Partial<Settings> {
  const usual = DEFAULT_SETTINGS as unknown as Record<string, unknown>;
  return Object.fromEntries(Object.entries(saved).filter(([key, value]) => value !== null && (usual[key] === undefined || typeof value === typeof usual[key])));
}

function mergedLlm(now: LlmSettings, saved: LlmSettings | undefined): LlmSettings {
  if (!saved) return now;
  // A key of this device goes to the address it was given for, never to another one read in a file.
  const keyOf = (preset: string, baseUrl: string): string => {
    const kept = now.preset === preset ? now : now.saved?.[preset];
    return kept && kept.baseUrl === baseUrl ? kept.apiKey : '';
  };
  const theirs = { ...now, ...saved, apiKey: saved.apiKey || keyOf(saved.preset, saved.baseUrl) };
  const remembered = Object.fromEntries(Object.entries(saved.saved ?? {}).map(([id, x]) => [id, { ...x, apiKey: x.apiKey || keyOf(id, x.baseUrl) }]));
  for (const [id, x] of Object.entries(now.saved ?? {})) if (x.apiKey) remembered[id] = x;
  // The AI at work here stays when the backup has no key for its own.
  const llm = theirs.apiKey || !now.apiKey ? theirs : now;
  return { ...llm, ...(Object.keys(remembered).length > 0 ? { saved: remembered } : {}) };
}

/** The saved settings over the current ones; a key the backup does not have stays as it is here. */
export function mergedSettings(now: Settings, from: Partial<Settings>): Settings {
  const saved = usable(from);
  const google = saved.google || now.google ? { ...now.google, ...saved.google, apiKey: saved.google?.apiKey || now.google?.apiKey || '' } : undefined;
  return {
    ...now,
    ...saved,
    llm: mergedLlm(now.llm, saved.llm),
    eleven: { ...now.eleven, ...saved.eleven, apiKey: saved.eleven?.apiKey || now.eleven.apiKey },
    ...(google ? { google } : {}),
    ttsNvidiaKey: saved.ttsNvidiaKey || now.ttsNvidiaKey,
    myMemoryEmail: saved.myMemoryEmail || now.myMemoryEmail,
    corsProxy: saved.corsProxy || now.corsProxy,
  };
}

/** Two stores kept per series: what is here stays, the series only the backup knows are added. */
export function mergedStore(here: string | null, saved: string): string {
  try {
    return JSON.stringify({ ...(JSON.parse(saved) as object), ...(JSON.parse(here ?? '{}') as object) });
  } catch {
    return here ?? '{}';
  }
}

/** The month's count of Google characters, the higher of the two: the limit is what keeps the voices free. */
export function mergedUsage(here: string | null, saved: string): string {
  try {
    const a = JSON.parse(here ?? '{}') as { month?: string; chars?: number };
    const b = JSON.parse(saved) as { month?: string; chars?: number };
    if (!a.month || (b.month && b.month > a.month)) return saved;
    if (a.month !== b.month) return here!;
    return JSON.stringify({ month: a.month, chars: Math.max(a.chars ?? 0, b.chars ?? 0) });
  } catch {
    return here ?? '{}';
  }
}

function settingsToSave(keys: boolean): SavedSettings {
  const stores: Record<string, string> = {};
  for (const key of [...PER_SERIES, ...PREFS, USAGE]) {
    const value = stored(key);
    if (value !== null) stores[key] = value;
  }
  return { settings: keys ? getSettings() : withoutKeys(getSettings()), keys, stores };
}

function restoreSettings(saved: SavedSettings): void {
  try {
    for (const [key, value] of Object.entries(saved.stores)) {
      if (PER_SERIES.includes(key)) localStorage.setItem(key, mergedStore(stored(key), value));
      else if (key === USAGE) localStorage.setItem(key, mergedUsage(stored(key), value));
      else if (PREFS.includes(key) && stored(key) === null) localStorage.setItem(key, value);
    }
  } catch (err) {
    logWarn('app', `Voix de la sauvegarde non reprises : ${(err as Error).message}`);
  }
  updateSettings(mergedSettings(getSettings(), saved.settings));
}

// --- saving -------------------------------------------------------------------------

/** Where the files of a backup are written, and how they reach the reader. */
export interface Delivery {
  /** Starts a file; its pieces are then written one after the other. */
  open: (name: string) => (piece: Uint8Array) => Promise<void>;
  /** The files are complete. */
  deliver: () => Promise<void>;
  /** Removes what was written, once handed over or when it failed. */
  clean: () => Promise<void>;
}

function base64(data: Uint8Array): string {
  let out = '';
  for (let i = 0; i < data.length; i += 0x8000) out += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(out);
}

/** iPhone app: files written in the app's temporary folder, then the share sheet ("Save to Files", AirDrop…). */
async function toShareSheet(): Promise<Delivery> {
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')]);
  const directory = Directory.Cache;
  const files: { path: string; flush: () => Promise<void> }[] = [];
  return {
    open: (name) => {
      const path = `backup/${name}`;
      const held = new Uint8Array(PIECE);
      let bytes = 0;
      let started = false;
      const flush = async () => {
        if (bytes === 0) return;
        const data = base64(held.subarray(0, bytes));
        bytes = 0;
        if (started) await Filesystem.appendFile({ path, data, directory });
        else await Filesystem.writeFile({ path, data, directory, recursive: true });
        started = true;
      };
      files.push({ path, flush });
      return async (piece) => {
        for (let at = 0; at < piece.length; ) {
          const part = piece.subarray(at, at + PIECE - bytes);
          held.set(part, bytes);
          bytes += part.length;
          at += part.length;
          if (bytes === PIECE) await flush();
        }
      };
    },
    deliver: async () => {
      const uris: string[] = [];
      for (const { path, flush } of files) {
        await flush();
        uris.push((await Filesystem.getUri({ path, directory })).uri);
      }
      await Share.share({ files: uris });
    },
    clean: async () => {
      for (const { path } of files) await Filesystem.deleteFile({ path, directory }).catch(() => undefined);
    },
  };
}

/** Web version: ordinary downloads. */
function toDownloads(): Delivery {
  const files: { name: string; parts: Blob[] }[] = [];
  return {
    open: (name) => {
      const parts: Blob[] = [];
      files.push({ name, parts });
      return async (piece) => void parts.push(new Blob([piece as BlobPart]));
    },
    deliver: async () => {
      for (const f of files) downloadBlob(new Blob(f.parts, { type: 'application/zip' }), f.name);
    },
    clean: async () => undefined,
  };
}

export interface BackupOptions {
  /** Include the keys of the services. */
  keys?: boolean;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  /** Where the files go, and the size past which another one is started (tests). */
  delivery?: Delivery;
  partBytes?: number;
}

const EXTENSIONS: Record<string, string> = { 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif', 'image/bmp': 'bmp' };
const imageName = (page: string, type: string) => `${page}.${EXTENSIONS[type] ?? 'jpg'}`;

/** Saves the whole library and the settings; how many chapters, in how many files. */
export async function saveBackup({ keys = false, signal, onProgress, delivery, partBytes = PART_BYTES }: BackupOptions = {}): Promise<{ chapters: number; files: number }> {
  const chapters = await listChapters();
  const to = delivery ?? (isNativeApp() ? await toShareSheet() : toDownloads());
  const now = new Date();
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  const start = (part: number) => ({
    zip: new ZipWriter(to.open(`WebTrad ${day}${part > 1 ? ` (${part})` : ''}.zip`), now),
    manifest: { format: FORMAT, v: 1, at: now.toISOString(), part, more: false, chapters: [] } as Manifest,
  });
  const finish = async (file: ReturnType<typeof start>, more: boolean) => {
    await file.zip.add('webtrad.json', json({ ...file.manifest, more }));
    await file.zip.end();
  };
  try {
    let file = start(1);
    await file.zip.add('settings.json', json(settingsToSave(keys)));
    for (const [n, chapter] of chapters.entries()) {
      onProgress?.(n, chapters.length);
      if (file.zip.size > partBytes) {
        await finish(file, true);
        file = start(file.manifest.part + 1);
      }
      const pages = await getPages(chapter.id);
      const folder = `${safeName(chapter.title)} [${chapter.id.slice(0, 8)}]`;
      // (The colours of a page are made again: they are not kept.)
      for (const { blob, tint: _, ...page } of pages) {
        signal?.throwIfAborted();
        const type = blob.type || 'image/jpeg';
        const name = `${folder}/${String(page.index + 1).padStart(3, '0')}`;
        await file.zip.add(imageName(name, type), new Uint8Array(await blob.arrayBuffer()));
        await file.zip.add(`${name}.json`, json({ ...page, type } satisfies SavedPage));
      }
      await file.zip.add(`${folder}/chapter.json`, json({ chapter, position: loadPosition(chapter.id) }));
      file.manifest.chapters.push({ id: chapter.id, title: chapter.title, pages: pages.length, origin: chapter.origin, folder });
    }
    await finish(file, false);
    onProgress?.(chapters.length, chapters.length);
    logInfo('app', `Sauvegarde prête : ${chapters.length} chapitre(s), ${file.manifest.part} fichier(s)`, { clés: keys });
    await to.deliver();
    return { chapters: chapters.length, files: file.manifest.part };
  } finally {
    await to.clean();
  }
}

// --- bringing back --------------------------------------------------------------------

export interface OpenedBackup {
  at: string;
  /** `there`: this library already has the chapter. */
  chapters: { id: string; title: string; folder: string; part: number; there: boolean }[];
  settings?: SavedSettings;
  /** Not all its files were chosen. */
  incomplete: boolean;
  parts: Map<string, ZipEntry>[];
}

/** Reads what is in a backup (one or more of its files), without bringing anything back yet. */
export async function openBackup(files: Blob[]): Promise<OpenedBackup> {
  const library = await listChapters();
  const out: OpenedBackup = { at: '', chapters: [], incomplete: false, parts: [] };
  const found: Manifest[] = [];
  for (const file of files) {
    let entries: Map<string, ZipEntry>;
    let manifest: Manifest;
    try {
      // Zipped again from its folder on a computer: everything is one level down.
      const list = await readZip(file);
      const root = list.map((e) => /^(.*?)webtrad\.json$/.exec(e.path)?.[1]).find((r) => r !== undefined) ?? '';
      entries = new Map(list.map((e) => [e.path.startsWith(root) ? e.path.slice(root.length) : e.path, e]));
      manifest = await parse<Manifest>(entries, 'webtrad.json');
    } catch {
      throw new Error('NOT_A_BACKUP');
    }
    if (manifest.format !== FORMAT || manifest.v !== 1) throw new Error('NOT_A_BACKUP');
    found.push(manifest);
    const part = out.parts.push(entries) - 1;
    for (const c of manifest.chapters) {
      if (out.chapters.some((x) => x.id === c.id)) continue;
      const there = library.some((x) => x.id === c.id || (c.origin !== undefined && x.origin === c.origin && x.title === c.title));
      out.chapters.push({ id: c.id, title: c.title, folder: c.folder, part, there });
    }
    // Several backups at once: the settings of the latest.
    if (entries.has('settings.json') && manifest.at >= out.at) out.settings = await parse<SavedSettings>(entries, 'settings.json');
    if (manifest.at > out.at) out.at = manifest.at;
  }
  const has = (at: string, part: number) => found.some((m) => m.at === at && m.part === part);
  out.incomplete = found.some((m) => (m.part > 1 && !has(m.at, m.part - 1)) || (m.more && !has(m.at, m.part + 1)));
  return out;
}

async function restoreChapter(entries: Map<string, ZipEntry>, folder: string): Promise<void> {
  const { chapter, position } = await parse<{ chapter: Chapter; position: ReadingPosition | null }>(entries, `${folder}/chapter.json`);
  const names = [...entries.keys()].filter((p) => p.startsWith(`${folder}/`) && p.endsWith('.json') && p !== `${folder}/chapter.json`).sort();
  if (names.length === 0) throw new Error('no pages');
  const ids: string[] = [];
  const sizes: number[] = [];
  let batch: Page[] = [];
  for (const name of names) {
    const { type, ...page } = await parse<SavedPage>(entries, name);
    const image = entries.get(imageName(name.slice(0, -'.json'.length), type));
    if (!image) throw new Error(`missing: image of ${name}`);
    // A page being translated when the backup was made is translated again.
    const status = page.status === 'ocr' || page.status === 'translating' ? 'pending' : page.status;
    batch.push({ ...page, status, chapterId: chapter.id, blob: new Blob([(await image.read()) as BlobPart], { type }) });
    ids.push(page.id);
    sizes.push(page.width, page.height);
    if (batch.length === 8 || ids.length === names.length) {
      await savePages(batch);
      batch = [];
    }
  }
  // The chapter last: one cut short is not in the library, and comes back whole the next time.
  await saveChapter({ ...chapter, pageIds: ids, sizes });
  if (position && !loadPosition(chapter.id)) savePosition(chapter.id, position);
}

export interface RestoreOptions {
  /** Bring back the settings and the voices of the characters too. */
  settings: boolean;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

/** Brings back the chapters this library does not have; the others are left as they are. */
export async function restoreBackup(backup: OpenedBackup, { settings, signal, onProgress }: RestoreOptions): Promise<{ added: number; failed: number }> {
  const todo = backup.chapters.filter((c) => !c.there);
  let added = 0;
  let failed = 0;
  if (settings && backup.settings) restoreSettings(backup.settings);
  for (const [n, c] of todo.entries()) {
    onProgress?.(n, todo.length);
    if (signal?.aborted) break;
    try {
      await restoreChapter(backup.parts[c.part], c.folder);
      added++;
    } catch (err) {
      // No room left: the next ones would fail too.
      if ((err as Error).name === 'QuotaExceededError') throw err;
      failed++;
      logWarn('app', `Chapitre non restauré : « ${c.title} » (${(err as Error).message})`);
    }
  }
  onProgress?.(todo.length, todo.length);
  logInfo('app', `Sauvegarde du ${backup.at.slice(0, 10)} restaurée : ${added} chapitre(s), ${failed} en échec`, { réglages: settings });
  return { added, failed };
}
