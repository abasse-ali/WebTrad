import { describe, expect, it } from 'vitest';
import { layoutBubble } from '../src/lib/layout';
import { needsText, spokenFrom } from '../src/lib/pipeline';
import type { DetectedText } from '../src/lib/ocr';
import type { Chapter, Page } from '../src/lib/types';

const chapter = (over: Partial<Chapter> = {}): Chapter => ({
  id: 'c',
  title: 'Overgeared (Remake) Chapitre 72',
  createdAt: 0,
  updatedAt: 0,
  sourceLang: 'fr',
  targetLang: 'fr',
  pageIds: ['p'],
  raw: true,
  sameLanguage: true,
  ...over,
});

const page = (over: Partial<Page> = {}): Page => ({
  id: 'p',
  chapterId: 'c',
  index: 0,
  name: '1.jpg',
  width: 800,
  height: 1200,
  blob: new Blob(),
  status: 'done',
  bubbles: [],
  ...over,
});

const found = (text: string, y = 100): DetectedText => ({
  box: { x: 100, y, w: 300, h: 80 },
  text,
  confidence: 91.6,
  vertical: false,
  fontSize: 22,
  fill: '#ffffff',
  outline: false,
});

describe('reading aloud a chapter read as it is', () => {
  it('reads the texts of its pages once, only for such a chapter', () => {
    expect(needsText(page(), chapter())).toBe(true);
    // Imported without translating (not found to be in the reader's language) too.
    expect(needsText(page(), chapter({ sameLanguage: undefined, sourceLang: 'auto' }))).toBe(true);
    expect(needsText(page({ textRead: true }), chapter())).toBe(false);
    // A translated chapter has its texts already.
    expect(needsText(page(), chapter({ raw: undefined, sameLanguage: undefined }))).toBe(false);
    expect(needsText(page({ status: 'pending' }), chapter())).toBe(false);
  });

  it('says whole words in sentence case, without the site’s watermark', () => {
    const said = spokenFrom([found('MIO CON- FESSED TO ME.'), found('BLOSSOM-SCANS.COM', 900), found('...', 500)], 'en');
    expect(said).toHaveLength(1);
    expect(said[0].original).toBe('MIO CON- FESSED TO ME.');
    expect(said[0].translation.toLowerCase()).toBe('mio confessed to me.');
    expect(said[0].translation).not.toBe('MIO CONFESSED TO ME.');
    expect(said[0].asDrawn).toBe(true);
  });

  it('never letters them over the drawing, which already shows them', () => {
    const [b] = spokenFrom([found('JE SUIS LÀ.')], 'fr');
    const opts = { font: 'comic' as const, letterCase: 'original' as const, target: 'fr' };
    expect(b.translation).toBe('Je suis là.');
    expect(layoutBubble(b, { width: 800, height: 1200 }, opts)).toBeNull();
  });
});
