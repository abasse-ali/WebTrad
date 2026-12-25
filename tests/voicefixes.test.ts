import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { castOf, heroKey, isNarrator, rememberSpeakers, roleOf, sameCharacter, updateMember } from '../src/lib/cast';
import { googleLine, googleReady } from '../src/lib/dub';
import { googleResting, googleSpeech } from '../src/lib/google';
import { firstPerson, isNobody } from '../src/lib/labels';
import { googleVoiceOf } from '../src/lib/mix';
import { closeLoop, drumsTrack, LOOP, RATE, stringsTrack } from '../src/lib/music';
import { updateSettings } from '../src/lib/settings';
import { sceneAfter } from '../src/lib/sfx';
import { readable } from '../src/lib/speakers';
import { speakerOf } from '../src/lib/translate/llm';
import type { Bubble, Chapter, Page } from '../src/lib/types';
import { speak, spokenText } from '../src/lib/voices';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
beforeEach(() => {
  store.clear();
  updateSettings({ voiceEngine: 'mix', voiceRate: 1, google: { apiKey: 'AIza-test' } });
});
afterEach(() => vi.useRealTimers());

const OG = 'Overgeared (Remake) Chapitre 72';
const OTHER = 'Solo Leveling Chapitre 3';
const b = (over: Partial<Bubble>): Bubble => ({ id: Math.random().toString(36), x: 0, y: 0, w: 100, h: 40, original: '', translation: 'Salut.', ...over });
const many = (over: Partial<Bubble>, n: number) => Array.from({ length: n }, () => b(over));

describe('someone the AI could not tell', () => {
  it('is no character, whatever the word', () => {
    for (const label of ['unknown', 'Inconnu', 'inconnue', '???', '…', 'n/a', 'Someone', 'quelqu’un', 'Unidentified man', 'unknown (male)', 'Homme inconnu', 'speaker', 'a man', 'Voix off', '', undefined]) expect(isNobody(label), String(label)).toBe(true);
    for (const label of ['Grid', 'masked man', 'homme masqué', 'old man', 'A', 'D', 'Mina', '그리드', 'Boss']) expect(isNobody(label), label).toBe(false);
    expect(isNarrator('system')).toBe(true);
  });

  it('keeps the gender such a label tells', () => {
    expect(speakerOf({ speaker: 'Unknown woman', kind: 'dialogue' })).toMatchObject({ speaker: undefined, gender: 'female' });
    expect(speakerOf({ speaker: 'inconnu', gender: 'unknown' })).toMatchObject({ speaker: undefined, gender: undefined });
    expect(speakerOf({ speaker: 'masked man' }).speaker).toBe('masked man');
  });
});

describe('an inner voice', () => {
  it('is told by its first person', () => {
    for (const text of ['Je dois finir cette épée.', 'J’ai réussi !', 'Il me regarde.', 'Mon heure est venue…', 'I have to win.', 'I’m done.']) expect(firstPerson(text), text).toBe(true);
    for (const text of ['Une mine d’or.', 'Il a eu peur.', 'À mi-chemin du village…', 'Le roi dit : « Je pars. »', 'Acte I', 'Jeune homme !', 'La guilde Tzedakah.']) expect(firstPerson(text), text).toBe(false);
  });

  it('is said by the hero when the AI calls it narration, by the one it names otherwise', () => {
    expect(roleOf(OG, b({ kind: 'narration', speaker: 'narrator', translation: 'Je suis devenu le forgeron légendaire.' }))).toMatchObject({ key: 'grid', narrator: false, gender: 'male' });
    expect(googleVoiceOf(OG, b({ kind: 'narration', translation: 'Mon épée est prête.' }))).toBe('Fenrir');
    expect(roleOf(OG, b({ kind: 'narration', speaker: 'Irene', translation: 'Je l’attendrai.' })).key).toBe('irene');
    // The story, a sign, a series whose hero is not known: the narrator.
    expect(roleOf(OG, b({ kind: 'narration', speaker: 'Irene', translation: 'Irene, fille du comte.' })).narrator).toBe(true);
    expect(roleOf(OG, b({ kind: 'sign', translation: 'Mon atelier' })).narrator).toBe(true);
    expect(roleOf(OTHER, b({ kind: 'narration', translation: 'Je suis seul.' })).narrator).toBe(true);
  });

  it('never gives the hero the narrator’s label', () => {
    const role = roleOf(OG, b({ kind: 'narration', speaker: 'narrator', translation: 'Je suis là.' }));
    updateMember(OG, role.key, { gender: 'male' }, role.label);
    expect(castOf(OG).find((m) => m.key === 'grid')?.label).toBe('Grid');
  });
});

describe('one character, one voice', () => {
  it('knows the hero under all their names', () => {
    rememberSpeakers(OG, [b({ speaker: 'Youngwoo' }), b({ speaker: 'Shin Youngwoo' }), b({ speaker: 'Grid' }), b({ speaker: 'Grid (Shin Youngwoo)' })]);
    expect(castOf(OG).map((m) => [m.key, m.label, m.seen])).toEqual([['grid', 'Grid', 4]]);
    expect(heroKey(OG)).toBe('grid');
    expect(googleVoiceOf(OG, { speaker: 'Youngwoo' })).toBe('Fenrir');
  });

  it('does not take a known character, or someone of the other gender, for another', () => {
    rememberSpeakers(OG, [b({ speaker: 'Irene' }), b({ speaker: 'Khan' })]);
    sameCharacter(OG, 'Irene', 'Khan');
    expect(roleOf(OG, { speaker: 'Irene' }).key).toBe('irene');
    rememberSpeakers(OTHER, [...many({ speaker: 'Jinwoo', gender: 'male' }, 4), ...many({ speaker: 'Baek Yoonho', gender: 'male' }, 4), b({ speaker: 'red-haired woman' })]);
    sameCharacter(OTHER, 'red-haired woman', 'Jinwoo');
    sameCharacter(OTHER, 'Baek Yoonho', 'Jinwoo');
    expect(castOf(OTHER).map((m) => m.key).sort()).toEqual(['baek yoonho', 'jinwoo', 'red haired woman']);
    // A description named at last still is.
    rememberSpeakers(OTHER, [b({ speaker: 'man in black', gender: 'male' })]);
    sameCharacter(OTHER, 'man in black', 'Jinwoo');
    expect(roleOf(OTHER, { speaker: 'man in black' }).key).toBe('jinwoo');
  });

  it('puts right a cast kept from before', () => {
    const series = Object.keys(JSON.parse((rememberSpeakers(OG, [b({ speaker: 'Grid' })]), store.get('webtrad.cast.v1')!)))[0];
    store.set(
      'webtrad.cast.v1',
      JSON.stringify({
        [series]: {
          grid: { label: 'Grid', seen: 30, gender: 'male' },
          youngwoo: { label: 'Youngwoo', seen: 12, gender: 'male', magpie: { speaker: 'Leo', chosen: true } },
          'hooded man': { label: 'hooded man', seen: 2, sameAs: 'youngwoo' },
          inconnu: { label: 'inconnu', seen: 9 },
          irene: { label: 'Irene', seen: 8, gender: 'female', sameAs: 'grid' },
          narrateur: { label: 'Narrateur', seen: 0, magpie: { speaker: 'Pascal' } },
        },
      }),
    );
    store.set('webtrad.cast.rules', '2');
    const cast = castOf(OG);
    expect(cast.map((m) => m.key).sort()).toEqual(['grid', 'irene', 'narrateur']);
    expect(cast.find((m) => m.key === 'grid')).toMatchObject({ label: 'Grid', seen: 34, magpie: { speaker: 'Leo', chosen: true } });
    expect(roleOf(OG, { speaker: 'hooded man' }).key).toBe('grid');
    expect(cast.find((m) => m.key === 'narrateur')?.magpie?.speaker).toBe('Pascal');
  });
});

describe('the order of the bubbles', () => {
  const ids = (list: Bubble[], layout?: Chapter['layout']) => readable(list, layout).map((x) => x.id);

  it('begins with the one that starts higher, side by side or not', () => {
    // A tall bubble on the right, the answer at its lower left.
    expect(ids([b({ id: 'answer', x: 0, y: 300, w: 200, h: 80 }), b({ id: 'tall', x: 300, y: 100, w: 200, h: 320 })])).toEqual(['tall', 'answer']);
    // Hardly lower: from the left.
    expect(ids([b({ id: 'right', x: 300, y: 100, w: 200, h: 100 }), b({ id: 'left', x: 0, y: 125, w: 200, h: 100 })])).toEqual(['left', 'right']);
    // The same, in a manga: from the right.
    expect(ids([b({ id: 'left', x: 0, y: 100, w: 90, h: 200 }), b({ id: 'right', x: 300, y: 190, w: 90, h: 200 })], 'manga')).toEqual(['right', 'left']);
  });

  it('is the same however the bubbles come', () => {
    const list = [b({ id: '1', x: 0, y: 0, w: 200, h: 100 }), b({ id: '2', x: 250, y: 30, w: 200, h: 100 }), b({ id: '3', x: 500, y: 60, w: 200, h: 100 }), b({ id: '4', x: 0, y: 140, w: 200, h: 60 })];
    const order = ids(list);
    for (const shuffled of [[3, 2, 1, 0], [1, 3, 0, 2], [2, 0, 3, 1]]) expect(ids(shuffled.map((i) => list[i]))).toEqual(order);
    expect(order).toEqual(['1', '2', '3', '4']);
  });
});

describe('Google’s voices when something goes wrong', () => {
  const ok = { status: 200, text: async () => JSON.stringify({ audioContent: btoa('ID3') }) };
  const page = { id: 'p', index: 0, bubbles: [], status: 'done' } as unknown as Page;
  const chapter = { id: 'c', title: OG, targetLang: 'fr' } as Chapter;

  it('asks again after a cut in the network', async () => {
    vi.useFakeTimers();
    const answers: (typeof ok | Error)[] = [new TypeError('Failed to fetch'), ok];
    vi.stubGlobal('fetch', async () => {
      const next = answers.shift()!;
      if (next instanceof Error) throw next;
      return next;
    });
    const line = googleSpeech('Salut', 'Leda', 'fr', 1, 'KEY');
    await vi.advanceTimersByTimeAsync(5000);
    await expect(line).resolves.toHaveLength(3);
  });

  it('rests a minute after too many requests, then speaks again', async () => {
    vi.useFakeTimers();
    let calls = 0;
    vi.stubGlobal('fetch', async () => (calls++, { status: 429, text: async () => '{"error":{"message":"Quota exceeded"}}' }));
    const line = googleSpeech('Salut', 'Leda', 'fr', 1, 'KEY');
    const failed = expect(line).rejects.toMatchObject({ code: 'quota' });
    await vi.advanceTimersByTimeAsync(5000);
    await failed;
    expect(calls).toBe(3);
    expect([googleResting(), googleReady()]).toEqual([true, false]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect([googleResting(), googleReady()]).toEqual([false, true]);
  });

  it('makes a line once for all speeds, and once for two readings at the same time', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', async () => (calls++, ok));
    const bubble = b({ id: 'x', speaker: 'Grid', translation: 'Je forge.' });
    const first = new AbortController();
    const a = googleLine(chapter, page, bubble, { signal: first.signal }).catch((e: Error) => e.name);
    await Promise.resolve();
    updateSettings({ voiceRate: 1.4 });
    const again = googleLine(chapter, page, bubble, {});
    first.abort();
    expect(await a).toBe('AbortError');
    expect((await again).bytes.byteLength).toBe(3);
    expect(calls).toBe(1);
  });
});

describe('the music of the fight', () => {
  it('is taken up again where the reading starts', () => {
    const fight = { ambience: 'battle' };
    expect(sceneAfter([undefined, fight, { ambience: 'none' }]).id).toBe('battle');
    expect(sceneAfter([fight, { ambience: 'forest' }]).id).toBe('forest');
    expect(sceneAfter([fight, {}, {}, {}]).id).toBeNull();
    expect(sceneAfter([])).toEqual({ id: null, calm: 0 });
  });

  it('is made by the app: nothing missing, nothing broken, a loop that closes', async () => {
    const [drums, strings] = await Promise.all([drumsTrack(), stringsTrack()]);
    for (const track of [drums, strings]) {
      for (let bar = 0; bar < 32; bar++) {
        const from = Math.round((bar / 32) * LOOP * RATE);
        let power = 0;
        for (let i = from; i < from + LOOP * RATE * (1 / 32) - 1; i++) power += track.left[i] ** 2;
        // Never silent, no sound card error (NaN).
        expect(power).toBeGreaterThan(10);
      }
    }
    const { left, right } = closeLoop(drums.left, drums.right);
    expect(left.length).toBe(Math.round(LOOP * RATE));
    let peak = 0;
    for (const side of [left, right]) for (const v of side) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBeCloseTo(0.89, 2);
    // What rings after the end goes on at the start.
    expect(left[1000]).not.toBeCloseTo(drums.left[1000], 5);
  });
});

describe('what the voice says', () => {
  it('leaves hearts, notes and arrows out', () => {
    expect(spokenText('Merci ♥♥ !')).toBe('Merci !');
    expect(spokenText('♪ La la ♪')).toBe('La la');
    expect(spokenText('Niveau 1 → 2 ★')).toBe('Niveau 1 2');
    expect(spokenText('Il fait 30° ici')).toBe('Il fait 30° ici');
  });

  it('says a line again when the system cut it at its start', async () => {
    const said: string[] = [];
    let cut = 1;
    class Utterance {
      onend?: () => void;
      onerror?: (e: { error: string }) => void;
      rate = 1;
      constructor(readonly text: string) {}
    }
    vi.stubGlobal('SpeechSynthesisUtterance', Utterance);
    const speech = {
      speak: (u: Utterance) => {
        said.push(u.text);
        setTimeout(() => (cut-- > 0 ? u.onerror?.({ error: 'interrupted' }) : u.onend?.()));
      },
      cancel() {},
    };
    vi.stubGlobal('window', { speechSynthesis: speech });
    vi.stubGlobal('speechSynthesis', speech);
    await speak('Attends-moi !', 'fr', { pitch: 1, rate: 1, volume: 1 }, 1, new AbortController().signal);
    expect(said).toEqual(['Attends-moi !', 'Attends-moi !']);
    // Stopped by the reader: not said again.
    cut = 1;
    const stop = new AbortController();
    const line = speak('Encore.', 'fr', { pitch: 1, rate: 1, volume: 1 }, 1, stop.signal);
    stop.abort();
    await line;
    expect(said).toHaveLength(3);
  });
});
