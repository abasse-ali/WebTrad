import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined, key: () => null, length: 0 });

const { translateTexts } = await import('../src/lib/translate');
const { plain } = await import('../src/lib/translate/mymemory');
const { translate } = await import('../src/i18n');

const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('the free translators', () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date('2026-12-25T10:00:00Z') }));
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('reads what MyMemory writes for a web page', () => {
    expect(plain('J&#39;ai dit &quot;non&quot; &amp; c&#x27;est tout')).toBe('J\'ai dit "non" & c\'est tout');
    expect(plain('R&D; &unknown; &#0;')).toBe('R&D; &unknown; &#0;');
  });

  it('asks one that refused again an hour later, not for the rest of the session', async () => {
    let refuse = true;
    const asked: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        asked.push(url.includes('mymemory') ? 'mymemory' : 'google');
        if (url.includes('mymemory')) return answer({ responseStatus: 200, responseData: { translatedText: 'l&#39;épée' } });
        return refuse ? answer({}, 400) : answer([[['une épée', 'a sword']]]);
      }),
    );
    expect((await translateTexts(['the sword'], 'en', 'fr', undefined, 'google')).translations).toEqual(["l'épée"]);
    expect(asked.splice(0)).toEqual(['google', 'mymemory']);
    refuse = false;
    await translateTexts(['a sword'], 'en', 'fr', undefined, 'google');
    expect(asked.splice(0)).toEqual(['mymemory']);
    vi.setSystemTime(new Date('2026-12-25T11:01:00Z'));
    expect((await translateTexts(['a sword'], 'en', 'fr', undefined, 'google', true)).translations).toEqual(['une épée']);
    expect(asked).toEqual(['google']);
  });
});

describe('French texts of the app', () => {
  it('keep their punctuation on the same line as the word before', () => {
    expect(translate('fr', 'batch.error', { done: 2, message: 'réseau' })).toBe('Arrêté après 2 chapitres\u00a0: réseau');
    expect(translate('en', 'batch.error', { done: 2, message: 'x' })).toBe('Stopped after 2 chapters: x');
    expect(translate('fr', 'missing.here', { n: 3 })).toBe('Il manque 3 pages ici');
  });
});
