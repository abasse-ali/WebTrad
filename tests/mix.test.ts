import { beforeEach, describe, expect, it, vi } from 'vitest';
import { castOf, rememberSpeakers } from '../src/lib/cast';
import { fixedText } from '../src/lib/direction';
import { mixChoice, mixDevicePick, mixProvider, naturalVoices, nativeSpeakers, type Sources } from '../src/lib/mix';
import { bubbleTails } from '../src/lib/tails';
import type { BubbleRegion } from '../src/lib/imageproc';
import type { Bubble } from '../src/lib/types';
import { voicesFor } from '../src/lib/voices';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
beforeEach(() => store.clear());

const voice = (name: string, kind = 'compact') =>
  ({ name, voiceURI: `com.apple.${kind}.fr-FR.${name}`, lang: 'fr-FR', localService: true, default: false }) as SpeechSynthesisVoice;
const b = (over: Partial<Bubble>): Bubble => ({ id: Math.random().toString(36), x: 0, y: 0, w: 1, h: 1, original: '', translation: 'Salut.', ...over });

describe('the device voices given with the three sources', () => {
  it('are the natural ones, each person once, the best first', () => {
    const list = voicesFor(
      [voice('Thomas'), voice('Eddy', 'eloquence'), voice('Thomas (Enhanced)', 'voice.enhanced'), voice('Amélie'), voice('Grandpa', 'eloquence')],
      'fr',
    );
    expect(naturalVoices(list).map((v) => v.voice.name)).toEqual(['Thomas (Enhanced)', 'Amélie']);
  });
});

describe('a natural voice per character, from three sources', () => {
  const TITLE = 'Overgeared (Remake) Chapitre 70';
  const device = voicesFor([voice('Thomas'), voice('Daniel'), voice('Amélie'), voice('Audrey'), voice('Eddy', 'eloquence')], 'fr');
  const all: Sources = { eleven: true, magpie: true, lang: 'fr', device };

  it('gives NVIDIA’s French voice to the narrator, ElevenLabs to the main characters, then native voices, then the device’s', () => {
    expect(nativeSpeakers('fr')).toEqual(['Pascal', 'Louise']);
    const said = (speaker: string, n: number, gender: 'male' | 'female') => Array.from({ length: n }, () => b({ speaker, gender }));
    rememberSpeakers(TITLE, [
      ...said('Grid', 9, 'male'),
      ...said('Irene', 8, 'female'),
      ...said('Huroi', 7, 'male'),
      ...said('Lauel', 6, 'male'),
      ...said('Mercedes', 3, 'female'),
      ...said('Nurse', 2, 'female'),
      ...said('Guard', 2, 'male'),
      ...said('Knight', 1, 'male'),
      ...said('Priest', 1, 'male'),
    ]);
    expect(mixProvider(TITLE, { kind: 'narration' }, all)).toBe('magpie');
    expect(mixChoice(TITLE, { kind: 'narration' })).toEqual({ via: 'magpie', speaker: 'Pascal' });
    for (const name of ['Grid', 'Irene', 'Huroi', 'Lauel']) expect(mixProvider(TITLE, { speaker: name, kind: 'dialogue' }, all)).toBe('eleven');
    // Louise for the first woman after them; Pascal is the narrator's alone.
    expect(mixProvider(TITLE, { speaker: 'Mercedes', kind: 'dialogue' }, all)).toBe('magpie');
    expect(mixChoice(TITLE, { speaker: 'Mercedes' })?.speaker).toBe('Louise');
    // Then the device's voices of their gender, one each (never the robotic ones).
    expect(mixProvider(TITLE, { speaker: 'Nurse', kind: 'dialogue' }, all)).toBe('device');
    expect(['Amélie', 'Audrey']).toContain(mixChoice(TITLE, { speaker: 'Nurse' })?.voice);
    const men = ['Guard', 'Knight'].map((name) => (mixProvider(TITLE, { speaker: name, kind: 'dialogue' }, all), mixChoice(TITLE, { speaker: name })?.voice));
    expect(new Set(men)).toEqual(new Set(['Thomas', 'Daniel']));
    // No natural man's voice left: the least used one is shared, a little higher or lower.
    expect(mixProvider(TITLE, { speaker: 'Priest', kind: 'dialogue' }, all)).toBe('device');
    const priest = mixChoice(TITLE, { speaker: 'Priest' })!;
    expect(['Thomas', 'Daniel']).toContain(priest.voice);
    expect(priest.pitch).not.toBe(1);
    expect(mixDevicePick(TITLE, { speaker: 'Priest' }, device)?.voice?.name).toBe(priest.voice);
    // Kept: the same source and voice the next time, whatever the counts become.
    rememberSpeakers(TITLE, said('Guard', 30, 'male'));
    expect(mixProvider(TITLE, { speaker: 'Guard', kind: 'dialogue' }, all)).toBe('device');
    expect(castOf(TITLE).find((m) => m.key === 'grid')?.via).toBe('eleven');
  });

  it('lends another voice for the session when a character’s own cannot speak, and keeps theirs', () => {
    const T = 'Another series';
    rememberSpeakers(T, [b({ speaker: 'Grid', gender: 'male' })]);
    expect(mixProvider(T, { speaker: 'Grid', kind: 'dialogue' }, all)).toBe('eleven');
    // Credits spent.
    expect(mixProvider(T, { speaker: 'Grid', kind: 'dialogue' }, { ...all, eleven: false })).toBe('device');
    expect(castOf(T).find((m) => m.key === 'grid')?.via).toBe('eleven');
    expect(mixProvider(T, { speaker: 'Grid', kind: 'dialogue' }, all)).toBe('eleven');
  });

  it('speaks with NVIDIA’s accented voices only when nothing else speaks the language', () => {
    const T = 'Third series';
    rememberSpeakers(T, [b({ speaker: 'Grid', gender: 'male' }), b({ speaker: 'Grid' })]);
    rememberSpeakers(T, [b({ speaker: 'Huroi', gender: 'male' })]);
    const nvidiaOnly: Sources = { eleven: false, magpie: true, lang: 'fr', device: [] };
    expect(mixProvider(T, { kind: 'narration' }, nvidiaOnly)).toBe('magpie');
    expect(mixProvider(T, { speaker: 'Grid', kind: 'dialogue' }, nvidiaOnly)).toBe('magpie');
    const grid = mixChoice(T, { speaker: 'Grid' })!.speaker!;
    expect(grid).not.toBe('Pascal');
    expect(['Diego', 'Jason', 'Leo', 'Ray']).toContain(grid);
    // With the device's voices, a man is never given an accented one.
    const T2 = 'Fourth series';
    rememberSpeakers(T2, [b({ speaker: 'Grid', gender: 'male' })]);
    expect(mixProvider(T2, { speaker: 'Grid', kind: 'dialogue' }, { ...nvidiaOnly, device })).toBe('device');
  });

  it('does not let someone the AI could not tell take a character’s voice', () => {
    const T = 'Fifth series';
    const src: Sources = { eleven: false, magpie: true, lang: 'fr', device };
    expect(mixProvider(T, { kind: 'dialogue', gender: 'female' }, src)).toBe('magpie');
    expect(castOf(T).some((m) => m.key.startsWith('?'))).toBe(false);
    rememberSpeakers(T, [b({ speaker: 'Irene', gender: 'female' })]);
    mixProvider(T, { speaker: 'Irene', kind: 'dialogue' }, src);
    expect(mixChoice(T, { speaker: 'Irene' })).toEqual({ via: 'magpie', speaker: 'Louise' });
  });
});

/** A bubble region from a test of its inside, row by row. */
function region(inside: (x: number, y: number) => boolean, W = 400, H = 400): BubbleRegion {
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (inside(x, y)) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
  const h = y1 - y0 + 1;
  const spans = new Int32Array(h * 2).fill(-1);
  for (let r = 0; r < h; r++) {
    for (let x = x0; x <= x1; x++) {
      if (!inside(x, y0 + r)) continue;
      if (spans[r * 2] < 0) spans[r * 2] = x;
      spans[r * 2 + 1] = x;
    }
  }
  return { x: x0, y: y0, w: x1 - x0 + 1, h, spans, area: 0, inkBox: { x: 0, y: 0, w: 0, h: 0 }, ink: 0 };
}

const oval = (x: number, y: number) => ((x - 200) / 120) ** 2 + ((y - 150) / 70) ** 2 <= 1;
/** A narrowing tail from the bottom of the oval, down and to the right, ending at (290, 290). */
const tail = (x: number, y: number) => {
  if (y < 200 || y > 290) return false;
  const t = (y - 200) / 90;
  const cx = 230 + t * 60;
  return Math.abs(x - cx) <= 14 * (1 - t) + 1;
};

describe('the tails of a bubble', () => {
  it('finds a tail and the way it points', () => {
    const tails = bubbleTails(region((x, y) => oval(x, y) || tail(x, y)), 400, 400);
    expect(tails).toHaveLength(1);
    expect(tails[0].y).toBeGreaterThan(280);
    expect(tails[0].x).toBeGreaterThan(270);
    expect(tails[0].dy).toBeGreaterThan(0.5);
    expect(tails[0].dx).toBeGreaterThan(0.2);
  });

  it('finds none on a plain oval or a box', () => {
    expect(bubbleTails(region(oval), 400, 400)).toEqual([]);
    expect(bubbleTails(region((x, y) => x >= 60 && x <= 340 && y >= 80 && y <= 220), 400, 400)).toEqual([]);
  });

  it('says nothing of a bubble cut by the edge of the image', () => {
    expect(bubbleTails(region((x, y) => oval(x, y + 85) || tail(x, y + 85)), 400, 400)).toEqual([]);
  });

  it('ends a tail where it touches something as light (a white hat)', () => {
    const hat = (x: number, y: number) => y > 290 && y < 340 && Math.abs(x - 290) < 40;
    const tails = bubbleTails(region((x, y) => oval(x, y) || tail(x, y) || hat(x, y)), 400, 400);
    expect(tails).toHaveLength(1);
    expect(tails[0].y).toBeLessThanOrEqual(292);
  });
});

describe('a text read from the image, corrected by the AI', () => {
  it('takes the corrected reading of the same text, not another text', () => {
    expect(fixedText('QUI AURAIT PENSE QUE LE PAPE DEVRIGO TERNIRAIT', 'Qui aurait pensé que le pape Devrigo ternirait')).toBe('Qui aurait pensé que le pape Devrigo ternirait');
    expect(fixedText('JE PORTE ENORMEMENT D’ESPOlR EN TOI', 'Je porte énormément d’espoir en toi')).toBe('Je porte énormément d’espoir en toi');
    expect(fixedText('Je suis prêt.', 'Je suis prêt.')).toBeUndefined();
    expect(fixedText('Je suis prêt.', 'Dites-moi quels sont les artefacts.')).toBeUndefined();
    expect(fixedText('Je suis prêt.', '')).toBeUndefined();
  });
});
