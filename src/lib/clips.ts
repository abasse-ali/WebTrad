/**
 * Sounds already made by ElevenLabs (lines said by a voice, sound effects,
 * ambiences, voice samples), kept on the device: reading a chapter again, or
 * the same sound in another chapter, costs no credit. A database of its own,
 * apart from the library's. Kept as bytes, not Blobs: WebKit loses the
 * database's Blobs on iPhone when the app is suspended.
 */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

export type ClipKind = 'line' | 'sfx' | 'ambience' | 'sample';

export interface Clip {
  key: string;
  kind: ClipKind;
  bytes: ArrayBuffer;
  type: string;
  at: number;
}

interface ClipsDB extends DBSchema {
  clips: { key: string; value: Clip; indexes: { kind: ClipKind } };
}

let dbPromise: Promise<IDBPDatabase<ClipsDB>> | null = null;

function db(): Promise<IDBPDatabase<ClipsDB>> {
  dbPromise ??= openDB<ClipsDB>('webtrad-sounds', 1, {
    upgrade(database) {
      const store = database.createObjectStore('clips', { keyPath: 'key' });
      store.createIndex('kind', 'kind');
    },
    terminated() {
      dbPromise = null;
    },
  });
  return dbPromise;
}

async function again<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (!/transaction|closing|closed|InvalidStateError|connection/i.test(`${(err as Error).name} ${(err as Error).message}`)) throw err;
    dbPromise = null;
    return run();
  }
}

export function getClip(key: string): Promise<Clip | undefined> {
  return again(async () => (await db()).get('clips', key)).catch(() => undefined);
}

export function putClip(key: string, kind: ClipKind, bytes: Uint8Array, type = 'audio/mpeg'): Promise<void> {
  const copy = bytes.slice().buffer as ArrayBuffer;
  return again(async () => {
    await (await db()).put('clips', { key, kind, bytes: copy, type, at: Date.now() });
  }).catch(() => undefined);
}

/** Space taken by the kept sounds, by kind. */
export async function clipsSize(): Promise<{ count: number; bytes: number }> {
  try {
    const all = await again(async () => (await db()).getAll('clips'));
    return { count: all.length, bytes: all.reduce((n, c) => n + c.bytes.byteLength, 0) };
  } catch {
    return { count: 0, bytes: 0 };
  }
}

/** Forgets the kept sounds (of one kind, or all). */
export async function clearClips(kind?: ClipKind): Promise<void> {
  await again(async () => {
    const database = await db();
    if (!kind) return database.clear('clips');
    const tx = database.transaction('clips', 'readwrite');
    for (const key of await tx.store.index('kind').getAllKeys(kind)) await tx.store.delete(key);
    await tx.done;
  }).catch(() => undefined);
}

/** A short stable key for a text (FNV-1a, 2 × 32 bits). */
export function hashKey(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ (c + i), 0x01000193) >>> 0;
  }
  return a.toString(36) + b.toString(36);
}
