/**
 * Reading pages and images of websites from the app: directly when the
 * website allows it, else through free relays. A route that answers with
 * something else than what was asked (an anti-bot page, half a file) leaves
 * the next one its chance.
 */
import { decodeImage } from './image';
import { readImageFile } from './imagefile';
import { logInfo, logWarn } from './log';

/**
 * Builds the proxied address. The template may contain `{url}` and
 * `{referer}`; without `{url}` the encoded address is appended.
 */
export function proxied(url: string, proxy: string, referer?: string): string {
  const p = proxy.trim();
  if (!p) return url;
  const withReferer = p.replace('{referer}', encodeURIComponent(referer ?? url));
  return withReferer.includes('{url}')
    ? withReferer.replace('{url}', encodeURIComponent(url))
    : withReferer + encodeURIComponent(url);
}

// Free public services used when a website does not allow cross-site reads:
// r.jina.ai renders the page (JavaScript included) and returns its HTML,
// wsrv.nl relays images with the CORS header that lets us read their pixels.
// allorigins / codetabs are last-resort generic relays.
const PAGE_RELAY = 'https://r.jina.ai/';
const IMAGE_RELAY = 'https://wsrv.nl/?url=';
const GENERIC_RELAYS = ['https://api.allorigins.win/raw?url=', 'https://api.codetabs.com/v1/proxy?quest='];

type Kind = 'page' | 'image';

interface Route {
  id: string;
  url: string;
  init?: RequestInit;
  /** Public relays are shared and sometimes refuse a burst: worth one retry. */
  retry?: boolean;
}

export function routesFor(url: string, kind: Kind, proxy: string, referer?: string): Route[] {
  const routes: Route[] = [{ id: 'direct', url, init: { referrerPolicy: 'no-referrer' } }];
  if (proxy.trim()) routes.push({ id: 'proxy', url: proxied(url, proxy, referer) });
  routes.push(
    kind === 'page'
      ? { id: 'jina', url: PAGE_RELAY + url, init: { headers: { 'X-Return-Format': 'html' } }, retry: true }
      : { id: 'wsrv', url: IMAGE_RELAY + encodeURIComponent(url), retry: true },
  );
  GENERIC_RELAYS.forEach((r, i) => routes.push({ id: `relay${i + 1}`, url: r + encodeURIComponent(url) }));
  return routes;
}

/** Remembers which route works for each host so we don't retry dead ends. */
const preferredRoute = new Map<string, string>();

/**
 * Recognises the page an anti-bot service shows instead of the website
 * (Cloudflare "Just a moment…" / "Access denied", DDoS-Guard…). Relays get
 * these with a 200 status: without this check the block page was taken for
 * the chapter and its title ("Access denied | … used Cloudflare to restrict
 * access") became the chapter title. Returns the service name, or null.
 */
export function blockedBy(html: string): string | null {
  const title = html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() ?? '';
  if (
    /^(just a moment\.*|attention required!?.*cloudflare.*|access denied \|.*cloudflare.*|.*used cloudflare to restrict access.*|checking your browser.*)$/i.test(title) ||
    /cf_chl_opt|cf-error-details|id="challenge-error-text"|cf-browser-verification/i.test(html)
  ) {
    return 'Cloudflare';
  }
  if (/^ddos-guard$/i.test(title) || /ddos-guard\.net\/(?:js|images)/i.test(html)) return 'DDoS-Guard';
  return null;
}

export class ImportError extends Error {
  constructor(
    readonly code: 'PAGE_UNREACHABLE' | 'PAGE_BLOCKED' | 'IMAGE_UNREACHABLE',
    readonly url: string,
    detail: string,
  ) {
    super(`${code}: ${url} (${detail})`);
    this.name = 'ImportError';
  }
}

/** Aborts when the caller cancels or after `ms` (a hung route must not block the import). */
function withTimeout(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const timeout = AbortSignal.timeout(ms);
  const any = (AbortSignal as unknown as { any?: (s: AbortSignal[]) => AbortSignal }).any;
  return signal && any ? any([signal, timeout]) : (signal ?? timeout);
}

const DIRECT_TIMEOUT = 15_000;
/** An image can be several megabytes, on a phone's connection. */
const IMAGE_TIMEOUT = 40_000;
const RELAY_TIMEOUT = 60_000;

/** Waits, or rejects as soon as the caller cancels. */
export function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    if (signal?.aborted) return stop();
    signal?.addEventListener('abort', stop, { once: true });
  });
}

/**
 * Asks each route in turn, until `take` accepts an answer. `take` reads the
 * answer too: one cut half-way (the connection lost, the time out) goes on
 * to the next route like any other failure.
 */
async function throughRoutes<T>(
  url: string,
  kind: Kind,
  proxy: string,
  signal: AbortSignal | undefined,
  referer: string | undefined,
  take: (res: Response, route: string) => Promise<T>,
  /** Only the route that already works for this website: a guess is not worth asking everyone. */
  quick = false,
): Promise<T> {
  const host = `${kind}:${new URL(url).host}`;
  let routes = routesFor(url, kind, proxy, referer);
  const preferred = preferredRoute.get(host);
  if (preferred) routes.sort((a, b) => Number(b.id === preferred) - Number(a.id === preferred));
  if (quick) routes = routes.slice(0, 1);
  const errors: string[] = [];
  let blocked: string | null = null;
  for (const route of routes) {
    for (let attempt = 0; attempt < (route.retry && !quick ? 2 : 1); attempt++) {
      if (attempt > 0) await pause(1500, signal);
      try {
        const timeout = route.id !== 'direct' ? RELAY_TIMEOUT : kind === 'image' ? IMAGE_TIMEOUT : DIRECT_TIMEOUT;
        const res = await fetch(route.url, { ...route.init, signal: withTimeout(signal, timeout) });
        const type = res.headers.get('content-type') ?? '';
        if (!res.ok) {
          errors.push(`${route.id}: HTTP ${res.status}`);
          // Only rate limits and server hiccups are worth a second try.
          if (res.status === 401 || res.status === 429 || res.status >= 500) continue;
          break;
        }
        if (kind === 'image' && !type.startsWith('image/') && !/^(?:application|binary)\/octet-stream/.test(type)) {
          errors.push(`${route.id}: ${type || 'not an image'}`);
          break;
        }
        if (kind === 'page' && !type.startsWith('image/')) {
          const by = blockedBy(await res.clone().text());
          if (by) {
            // The anti-bot page, not the chapter: another route may get through.
            blocked = by;
            errors.push(`${route.id}: ${by}`);
            break;
          }
        }
        const taken = await take(res, route.id);
        preferredRoute.set(host, route.id);
        if (kind === 'page') logInfo('import', `Page lue via ${route.id} : ${url}`);
        return taken;
      } catch (err) {
        if (signal?.aborted) throw err;
        errors.push(`${route.id}: ${(err as Error).message}`);
      }
    }
  }
  if (!quick) logWarn('import', `${kind === 'page' ? 'Page' : 'Image'} illisible${blocked ? ` (bloquée par ${blocked})` : ''} : ${url}`, { essais: errors.join(' · ').slice(0, 280) });
  throw new ImportError(kind === 'page' ? (blocked ? 'PAGE_BLOCKED' : 'PAGE_UNREACHABLE') : 'IMAGE_UNREACHABLE', url, errors.join(' · '));
}

export function fetchAny(url: string, kind: Kind, proxy: string, signal?: AbortSignal, referer?: string): Promise<{ res: Response; route: string }> {
  return throughRoutes(url, kind, proxy, signal, referer, async (res, route) => ({ res, route }));
}

/** The page through the relay that runs its scripts (images the website adds by itself). */
export async function fetchRendered(url: string, signal?: AbortSignal): Promise<string | null> {
  try {
    const res = await fetch(PAGE_RELAY + url, { headers: { 'X-Return-Format': 'html' }, signal: withTimeout(signal, RELAY_TIMEOUT) });
    const html = res.ok ? await res.text() : '';
    return html && !blockedBy(html) ? html : null;
  } catch (err) {
    if (signal?.aborted) throw err;
    return null;
  }
}

export interface ImageGot {
  blob: Blob;
  width: number;
  height: number;
}

/** An image file, whole, with its size; rejects for anything else (half a file, a page saying "error"). */
export async function checkedImage(blob: Blob): Promise<ImageGot> {
  const file = readImageFile(new Uint8Array(await blob.arrayBuffer()));
  if (file && !file.whole) throw new Error('file cut short');
  if (file) return { blob: blob.type === file.type ? blob : new Blob([blob], { type: file.type }), width: file.width, height: file.height };
  const bitmap = await decodeImage(blob);
  const got = { blob, width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return got;
}

export function fetchImage(url: string, proxy: string, signal?: AbortSignal, referer?: string, quick = false): Promise<ImageGot> {
  return throughRoutes(url, 'image', proxy, signal, referer, async (res) => checkedImage(await res.blob()), quick);
}
