import { describe, expect, it } from 'vitest';
import { noiseLike } from '../src/lib/direction';
import type { DetectedText } from '../src/lib/ocr';
import { spokenFrom } from '../src/lib/pipeline';
import { isWatermark, withoutWatermark } from '../src/lib/text';
import { spokenText } from '../src/lib/voices';

const found = (text: string, y: number, area = false): DetectedText => ({
  box: { x: 10, y, w: 200, h: 40 },
  ...(area ? { area: { x: 0, y: y - 10, w: 220, h: 60 } } : {}),
  text,
  confidence: 90,
  vertical: false,
  fontSize: 20,
  fill: '#ffffff',
  outline: false,
});

describe('texts that were left unsaid', () => {
  it('a sentence ending before "ME", "TO"… is no site address', () => {
    for (const text of ['LAISSE-MOI. ME TUER ?', 'ATTENDS. ME DIS PAS ÇA !', 'C’EST FINI. TO BE CONTINUED', 'Laisse-moi. Me tuer ?']) {
      expect(isWatermark(text)).toBe(false);
      expect(withoutWatermark(text)).toBe(text);
    }
    expect(spokenText('LAISSE-MOI. ME TUER ?')).toBe('Laisse-moi. Me tuer ?');
  });

  it('a short bubble under the site’s address is said; the site’s own lines are not', () => {
    expect(withoutWatermark('QUOI ?! blossom-scans.com')).toBe('QUOI ?!');
    expect(withoutWatermark('blossom-scans.com NON')).toBe('NON');
    expect(withoutWatermark('Lisez sur blossom-scans.com')).toBeNull();
    expect(withoutWatermark('Lisez gratuitement sur blossom-scans .com !')).toBeNull();
    expect(withoutWatermark('TOOMICS.COM')).toBeNull();
    expect(isWatermark('TOOMICS.COM')).toBe(true);
    expect(spokenText('IL EST LÀ blossom-scans.com !')).toBe('Il est là !');
  });

  it('a word shouted alone is said even when its bubble was not found; a noise is not', () => {
    const texts = spokenFrom([found('NON !', 0), found('GRRRR', 100), found('GRID !', 200), found('WAAAAH !', 300)], 'fr').map((b) => b.original);
    expect(texts).toEqual(['NON !', 'GRID !']);
  });

  it('only a noise is left unsaid when the AI calls a text a sound effect', () => {
    expect(noiseLike('SSK SSK')).toBe(true);
    expect(noiseLike('WAAAH')).toBe(true);
    expect(noiseLike('<VAGUE> !!!')).toBe(false);
    expect(noiseLike('MON CORPS BOUGE TOUT SEUL...')).toBe(false);
  });
});
