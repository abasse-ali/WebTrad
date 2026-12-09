import { describe, expect, it } from 'vitest';
import { nextUrlOf, sameSeries } from '../src/lib/batch';

describe('download the rest of a series', () => {
  it('starts from the link to the next chapter, else guesses it from the address', () => {
    expect(nextUrlOf({ nextUrl: 'https://site.com/manga/solo/chapitre-13', origin: 'https://site.com/manga/solo/chapitre-12' })).toBe('https://site.com/manga/solo/chapitre-13');
    expect(nextUrlOf({ origin: 'https://site.com/manga/solo/chapitre-12' })).toBe('https://site.com/manga/solo/chapitre-13');
    expect(nextUrlOf({ origin: 'https://cdn.site.com/img/001.jpg' })).toBeNull();
    expect(nextUrlOf({})).toBeNull();
  });

  it('stops when a page is not a chapter of the same series', () => {
    expect(sameSeries('Solo Leveling – Chapitre 12', 'Solo Leveling – Chapitre 13')).toBe(true);
    expect(sameSeries('Solo Leveling – Chapitre 12', 'Tower of God – Chapitre 1')).toBe(false);
  });
});
