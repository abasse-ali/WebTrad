import { describe, expect, it } from 'vitest';
import { layoutBubble } from '../src/lib/layout';
import { TEXT_V, emptyRows, joinPieces, needsText, ownTexts, rowsToGutter, spokenFrom } from '../src/lib/pipeline';
import { linesBefore } from '../src/lib/speakers';
import type { DetectedText } from '../src/lib/ocr';
import type { Bubble, Chapter, Page } from '../src/lib/types';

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

const found = (text: string, y = 100, x = 100, h = 80): DetectedText => ({
  box: { x, y, w: 300, h },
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
    expect(needsText(page({ textRead: TEXT_V }), chapter())).toBe(false);
    // Read the first way, each image alone (a bubble cut between two said in halves): read again.
    expect(needsText(page({ textRead: true }), chapter())).toBe(true);
    const asDrawn: Bubble = { id: 'b', x: 0, y: 0, w: 10, h: 10, original: 'Oui', translation: 'Oui', asDrawn: true };
    expect(needsText(page({ textRead: true, bubbles: [asDrawn] }), chapter())).toBe(true);
    expect(needsText(page({ textRead: TEXT_V, bubbles: [asDrawn] }), chapter())).toBe(false);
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

/** Busy rows (rowBusy) of an image: `n` rows of drawing, then the rest. */
const rows = (...runs: [number, number][]): Uint16Array => {
  const out: number[] = [];
  for (const [count, value] of runs) for (let i = 0; i < count; i++) out.push(value);
  return Uint16Array.from(out);
};

const bubble = (y: number, h: number, text = 'Texte'): Bubble => ({ id: `${y}`, x: 100, y, w: 300, h, original: text, translation: text, asDrawn: true });

describe('a bubble the site cut between two images', () => {
  it('reads the image around the join up to the gutter, none when the join is in one', () => {
    // 800 wide: a gutter is 24 empty rows.
    expect(emptyRows(rows([5, 0], [3, 40]))).toBe(5);
    expect(emptyRows(rows([3, 40], [7, 0]), true)).toBe(7);
    // The page ends on 30 empty rows: nothing crosses the join.
    expect(rowsToGutter(rows([100, 50]), 800, 30)).toBe(0);
    // 10 empty rows on the page, 20 on the next image: a gutter all the same.
    expect(rowsToGutter(rows([20, 0], [100, 50]), 800, 10)).toBe(0);
    // A bubble's end: 140 drawn rows on the next image, then the gutter.
    expect(rowsToGutter(rows([140, 60], [40, 0], [300, 60]), 800, 0)).toBe(140);
    // A line space (8 empty rows) is not a gutter.
    expect(rowsToGutter(rows([60, 60], [8, 0], [60, 60], [30, 0], [200, 60]), 800, 0)).toBe(128);
    // A tall panel: no further than 1.2 widths.
    expect(rowsToGutter(rows([3000, 60]), 800, 0)).toBe(960);
  });

  it('says each text with the page it begins on, whole', () => {
    // 150 rows of the image above, the page (1000 rows), 200 rows of the one below.
    const read = [bubble(40, 160, 'Begun above'), bubble(400, 100, 'Here'), bubble(1080, 160, 'Cut at the end'), bubble(1180, 80, 'Below')];
    const own = ownTexts(read, 150, 1000);
    expect(own.map((b) => b.original)).toEqual(['Here', 'Cut at the end']);
    expect(own[0]).toMatchObject({ y: 250, h: 100 });
    // Its start on the page, cut at the page's end.
    expect(own[1]).toMatchObject({ y: 930, h: 70 });
  });

  it('joins the pieces of one text read apart, not two texts', () => {
    // One block read in two pieces: one line under the other, the sentence going on.
    const one = joinPieces([found('JE NE PENSAIS PAS', 100, 100, 40), found('TE REVOIR ICI.', 150, 110, 40)]);
    expect(one).toHaveLength(1);
    expect(one[0].text).toBe('JE NE PENSAIS PAS\nTE REVOIR ICI.');
    expect(one[0].box).toEqual({ x: 100, y: 100, w: 310, h: 90 });
    const [said] = spokenFrom([found('JE NE PENSAIS PAS', 100, 100, 40), found('TE REVOIR ICI.', 150, 110, 40)], 'fr');
    expect(said.translation.replace(/\s+/g, ' ')).toBe('Je ne pensais pas te revoir ici.');
    // A finished sentence, a text far below, a text beside: apart.
    expect(joinPieces([found('QUOI ?', 100, 100, 40), found('TU ES LÀ.', 150, 100, 40)])).toHaveLength(2);
    expect(joinPieces([found('ATTENDS', 100, 100, 40), found('NON', 300, 100, 40)])).toHaveLength(2);
    expect(joinPieces([found('ATTENDS', 100, 100, 40), found('NON', 150, 500, 40)])).toHaveLength(2);
  });
});

describe('who speaks', () => {
  it('tells the AI the last lines of the page before, with who said them', () => {
    const prev = page({
      bubbles: [
        { ...bubble(100, 50, 'Tu viens ?'), speaker: 'Grid' },
        { ...bubble(300, 50, 'Plus tard.'), speaker: 'Irene', id: 'i' },
        { ...bubble(500, 50, 'Trois jours plus tard.'), kind: 'narration', id: 'n' },
      ],
    });
    expect(linesBefore(prev)).toBe('- Grid: Tu viens ?\n- Irene: Plus tard.\n- narrator: Trois jours plus tard.');
    expect(linesBefore(undefined)).toBeUndefined();
    expect(linesBefore(page())).toBeUndefined();
  });
});
