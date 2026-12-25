/**
 * Sounds already made by ElevenLabs (lines said by a voice, sound effects,
 * ambiences, voice samples), kept on the device: reading a chapter again, or
 * the same sound in another chapter, costs no credit. A database of its own,
 * apart from the library's. Kept as bytes, not Blobs: WebKit loses the
 * database's Blobs on iPhone when the app is suspended.
 *
 * Reading aloud adds some 25 KB per line: beyond a limit, the oldest lines go
 * (the sounds and ambiences, which cost credits and serve again, stay).
 */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

export type ClipKind = 'line' | 'sfx' | 'ambience' | 'sample';

export interface Clip {
  key: string;
  kind: ClipKind;
  bytes: ArrayBuffer;
  type: string;
  at: number;
  /** Bytes of the sound, in an index with its date: added up without loading the sounds. */
  size?: number;
}

interface ClipsDB extends DBSchema {
  clips: { key: string; value: Clip; indexes: { kind: ClipKind; size: [ClipKind, number, number] } };
}

/** Room for the kept sounds; past it the oldest lines go, down to a little under it. */
export const CLIPS_MAX = 600 * 1024 * 1024;
const CLIPS_AFTER = 0.85;
/** The room is looked at after so many new sounds. */
const CHECK_EVERY = 200;

let dbPromise: Promise<IDBPDatabase<ClipsDB>> | null = null;

function db(): Promise<IDBPDatabase<ClipsDB>> {
  dbPromise ??= openDB<ClipsDB>('webtrad-sounds', 2, {
    async upgrade(database, from, _to, tx) {
      if (from < 1) database.createObjectStore('clips', { keyPath: 'key' }).createIndex('kind', 'kind');
      const store = tx.objectStore('clips');
      store.createIndex('size', ['kind', 'at', 'size']);
      // Sounds kept before their size was noted (one at a time: together they may not fit in memory).
      for (let cursor = await store.openCursor(); cursor; cursor = await cursor.continue()) {
        if (cursor.value.size === undefined) await cursor.update({ ...cursor.value, size: cursor.value.bytes.byteLength });
      }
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
    await (await db()).put('clips', { key, kind, bytes: copy, type, at: Date.now(), size: copy.byteLength });
    if (added++ % CHECK_EVERY === 0) void pruneClips();
  }).catch(() => undefined);
}

/** Forgets one kept sound (it could not be read: it is made again). */
export function dropClip(key: string): Promise<void> {
  return again(async () => (await db()).delete('clips', key)).catch(() => undefined);
}

/** Sounds kept since the app was opened (the first one has the room looked at). */
let added = 0;

/** Key, date and size of the kept sounds of some kinds (read from the index: the sounds are not loaded). */
async function sizes(kinds?: ClipKind[]): Promise<{ key: string; at: number; size: number }[]> {
  const out: { key: string; at: number; size: number }[] = [];
  const tx = (await db()).transaction('clips');
  for (let cursor = await tx.store.index('size').openKeyCursor(); cursor; cursor = await cursor.continue()) {
    const [kind, at, size] = cursor.key;
    if (!kinds || kinds.includes(kind)) out.push({ key: cursor.primaryKey, at, size });
  }
  return out;
}

/** Space taken by the kept sounds. */
export async function clipsSize(): Promise<{ count: number; bytes: number }> {
  try {
    const all = await again(() => sizes());
    return { count: all.length, bytes: all.reduce((n, c) => n + c.size, 0) };
  } catch {
    return { count: 0, bytes: 0 };
  }
}

/** Past the room allowed: the oldest lines and samples go. How many went. */
export async function pruneClips(max = CLIPS_MAX): Promise<number> {
  try {
    let { bytes } = await clipsSize();
    if (bytes <= max) return 0;
    const old = (await again(() => sizes(['line', 'sample']))).sort((a, b) => a.at - b.at);
    const gone: string[] = [];
    for (const c of old) {
      if (bytes <= max * CLIPS_AFTER) break;
      bytes -= c.size;
      gone.push(c.key);
    }
    await again(async () => {
      const tx = (await db()).transaction('clips', 'readwrite');
      for (const key of gone) void tx.store.delete(key);
      await tx.done;
    });
    return gone.length;
  } catch {
    return 0;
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
