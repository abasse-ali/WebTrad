import { beforeEach, describe, expect, it, vi } from 'vitest';
import { billingMonth, FREE_CHARS, googleLimitReached, googleSpeech, googleUsage, MONTH_LIMIT } from '../src/lib/google';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});

let calls = 0;
beforeEach(() => {
  store.clear();
  calls = 0;
  vi.stubGlobal('fetch', async () => {
    calls++;
    return { status: 200, text: async () => JSON.stringify({ audioContent: btoa('ID3') }) };
  });
});

const used = (chars: number) => store.set('webtrad.google.usage.v1', JSON.stringify({ month: billingMonth(), chars }));

describe('Google voices stay free', () => {
  it('stops well under the free characters of the month', () => {
    expect(MONTH_LIMIT).toBeLessThan(FREE_CHARS);
    expect(googleUsage()).toEqual({ used: 0, limit: MONTH_LIMIT, left: MONTH_LIMIT });
  });

  it('counts every character sent, spaces too', async () => {
    await googleSpeech('Je suis Grid !', 'Fenrir', 'fr', 1, 'KEY');
    await googleSpeech('Salut.', 'Leda', 'fr', 1, 'KEY');
    expect(googleUsage().used).toBe('Je suis Grid !'.length + 'Salut.'.length);
    expect(calls).toBe(2);
  });

  it('refuses a line that would go past the limit, without asking Google', async () => {
    used(MONTH_LIMIT - 5);
    await googleSpeech('Salut', 'Leda', 'fr', 1, 'KEY');
    expect(googleLimitReached()).toBe(true);
    await expect(googleSpeech('Salut', 'Leda', 'fr', 1, 'KEY')).rejects.toMatchObject({ code: 'limit' });
    expect(calls).toBe(1);
    expect(googleUsage().used).toBe(MONTH_LIMIT);
  });

  it('starts again with Google’s month, in Pacific time', () => {
    store.set('webtrad.google.usage.v1', JSON.stringify({ month: '2000-01', chars: MONTH_LIMIT }));
    expect(googleUsage().used).toBe(0);
    expect(googleLimitReached()).toBe(false);
    // Midnight in Paris on the 1st is still the last day of the month in California.
    expect(billingMonth(new Date('2026-12-01T05:00:00Z'))).toBe('2026-11');
    expect(billingMonth(new Date('2026-12-01T09:00:00Z'))).toBe('2026-12');
  });
});
