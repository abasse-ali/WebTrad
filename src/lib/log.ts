/**
 * Activity log of the app: what it did, when, with which engine or model,
 * how long it took and what failed. Kept on the device only (localStorage),
 * shown in Settings → Activity log, and exportable as text to report a
 * problem. API keys are never written: values that look like keys are masked.
 */
import { useSyncExternalStore } from 'react';

export type LogLevel = 'info' | 'warn' | 'error';

/** Areas of the app, used to filter the log. */
export type LogCategory = 'app' | 'import' | 'ocr' | 'ia' | 'translate' | 'job' | 'export' | 'settings' | 'voix';

export interface LogEntry {
  /** Time in ms since 1970. */
  t: number;
  level: LogLevel;
  cat: LogCategory;
  msg: string;
  data?: Record<string, string | number | boolean | undefined>;
}

const KEY = 'webtrad.log.v1';
const MAX = 2000;
/**
 * The last lines are kept apart, this many at most: a translating chapter
 * logs a lot, and the whole log was written again every second.
 */
const TAIL_KEY = 'webtrad.log.tail';
const TAIL = 150;

function stored(key: string): LogEntry[] {
  try {
    const list = JSON.parse(localStorage.getItem(key) ?? '[]') as LogEntry[];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

let entries: LogEntry[] = typeof localStorage === 'undefined' ? [] : [...stored(KEY), ...stored(TAIL_KEY)].slice(-MAX);
/** The lines not in the main part yet. */
let tail: LogEntry[] = typeof localStorage === 'undefined' ? [] : stored(TAIL_KEY);
/** The log as the screen that shows it sees it: made again only when it looks. */
let snapshot: readonly LogEntry[] | null = null;
const listeners = new Set<() => void>();
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function write(): void {
  if (tail.length <= TAIL) return localStorage.setItem(TAIL_KEY, JSON.stringify(tail));
  localStorage.setItem(KEY, JSON.stringify(entries));
  localStorage.removeItem(TAIL_KEY);
  tail = [];
}

function save(): void {
  if (saveTimer) return;
  // At most once a second.
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      write();
    } catch {
      // Storage full: keep the most recent half.
      entries = entries.slice(-Math.floor(MAX / 2));
      try {
        localStorage.setItem(KEY, JSON.stringify(entries));
        localStorage.removeItem(TAIL_KEY);
        tail = [];
      } catch {
        /* the log lives in memory only */
      }
    }
  }, 1000);
}

/** Masks anything that looks like a secret (API keys, bearer tokens). */
export function redact(value: string): string {
  return value
    .replace(/\b(nvapi|sk-or|sk|gsk|AIza)[-_A-Za-z0-9]{8,}/g, (m) => `${m.slice(0, 6)}…`)
    .replace(/(Bearer\s+)\S+/gi, '$1…');
}

function clean(data: LogEntry['data']): LogEntry['data'] {
  if (!data) return undefined;
  const out: NonNullable<LogEntry['data']> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined || v === '') continue;
    if (/key|token|secret|password|authorization/i.test(k)) continue;
    out[k] = typeof v === 'string' ? redact(v).slice(0, 300) : v;
  }
  return out;
}

export type LogLine = [level: LogLevel, cat: LogCategory, msg: string, data?: LogEntry['data']];

/** Where the lines go instead of the log kept here: the thread of the pages sends them to the app. */
let sink: ((line: LogLine) => void) | undefined;

export function setLogSink(to: (line: LogLine) => void): void {
  sink = to;
}

export function log(...line: LogLine): void {
  if (sink) sink(line);
  else writeLog(...line);
}

export function writeLog(level: LogLevel, cat: LogCategory, msg: string, data?: LogEntry['data']): void {
  const entry: LogEntry = { t: Date.now(), level, cat, msg: redact(msg).slice(0, 500), data: clean(data) };
  entries.push(entry);
  tail.push(entry);
  // (Shortened a good bit at a time.)
  if (entries.length > MAX * 1.1) entries = entries.slice(-MAX);
  snapshot = null;
  listeners.forEach((l) => l());
  save();
}

export const logInfo = (cat: LogCategory, msg: string, data?: LogEntry['data']) => log('info', cat, msg, data);
export const logWarn = (cat: LogCategory, msg: string, data?: LogEntry['data']) => log('warn', cat, msg, data);
export const logError = (cat: LogCategory, msg: string, data?: LogEntry['data']) => log('error', cat, msg, data);

export function clearLog(): void {
  entries = [];
  tail = [];
  snapshot = null;
  listeners.forEach((l) => l());
  try {
    localStorage.removeItem(KEY);
    localStorage.removeItem(TAIL_KEY);
  } catch {
    /* ignore */
  }
}

export function useLog(): readonly LogEntry[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => (snapshot ??= entries.slice(-MAX)),
  );
}

/** "2026-11-15 01:22:07.431" in local time. */
export function formatTime(t: number): string {
  const d = new Date(t);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

export function formatData(data: LogEntry['data']): string {
  return data
    ? Object.entries(data)
        .map(([k, v]) => `${k}=${v}`)
        .join(' ')
    : '';
}

/** The log as plain text, one line per entry, oldest first. */
export function logAsText(list: readonly LogEntry[]): string {
  return list.map((e) => `${formatTime(e.t)} ${e.level.toUpperCase().padEnd(5)} [${e.cat}] ${e.msg}${e.data ? ' · ' + formatData(e.data) : ''}`).join('\n');
}

/** Milliseconds since `start`, rounded. */
export const since = (start: number) => Math.round(performance.now() - start);

let installed = false;

/** Records uncaught errors and the start of the app. */
export function installLogging(info: Record<string, string>): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  logInfo('app', 'Démarrage de l’app', info);
  window.addEventListener('error', (e) => logError('app', `Erreur : ${e.message}`, { source: e.filename?.split('/').pop(), line: e.lineno }));
  window.addEventListener('unhandledrejection', (e) => {
    const reason = e.reason as Error | string | undefined;
    if ((reason as Error)?.name === 'AbortError') return;
    // Where it came from: the name and the first lines of the stack (the
    // message alone, "The object is in an invalid state.", said nothing).
    const where = typeof reason === 'object' && reason?.stack ? reason.stack.split('\n').slice(0, 3).join(' ← ').slice(0, 300) : undefined;
    logError('app', `Erreur non gérée : ${typeof reason === 'string' ? reason : (reason?.message ?? String(reason))}`, {
      type: typeof reason === 'object' ? reason?.name : undefined,
      origine: where,
    });
  });
}
