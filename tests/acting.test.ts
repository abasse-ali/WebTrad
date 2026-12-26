import { beforeEach, describe, expect, it, vi } from 'vitest';
import { actedText, actingOf, forceOf, goesOn, pauseAfter, tonesOf } from '../src/lib/acting';
import { believed, castOf, charactersFor, rememberSpeakers, rememberVoices, updateMember } from '../src/lib/cast';
import { updateSettings } from '../src/lib/settings';
import { echo, levelGain, voiced } from '../src/lib/sound';
import { freshPitch, toneOf } from '../src/lib/tone';
import type { Bubble } from '../src/lib/types';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
beforeEach(() => {
  store.clear();
  updateSettings({ voiceTones: undefined });
});

const b = (over: Partial<Bubble>): Bubble => ({ id: Math.random().toString(36), x: 0, y: 0, w: 1, h: 1, original: '', translation: 'Salut.', ...over });

describe('how a line is acted', () => {
  it('a calm line is said as it is', () => {
    expect(actingOf({ text: 'Bonjour.', kind: 'dialogue' })).toEqual({ pace: 1, pitch: 1, gain: 1 });
    expect(actingOf({ tags: '[unheard of]', text: 'Bonjour.' })).toEqual({ pace: 1, pitch: 1, gain: 1 });
  });

  it('a shout is louder, higher and faster than a whisper', () => {
    const shout = actingOf({ tags: '[shouting]', text: 'Attention !!' });
    const whisper = actingOf({ tags: '[whispers]', text: 'Chut.' });
    expect(shout.gain).toBeGreaterThan(1.4);
    expect(shout.pitch).toBeGreaterThan(1.03);
    expect(shout.pace).toBeGreaterThan(1.04);
    expect(whisper.gain).toBeLessThan(0.65);
    expect(whisper.pace).toBeLessThan(1);
  });

  it('as strong as the AI says it, never beyond what a voice can do', () => {
    const [touch, clear, most] = [1, 2, 3].map((force) => actingOf({ tags: '[sad]', force }));
    expect(touch.pace).toBeGreaterThan(clear.pace);
    expect(clear.pace).toBeGreaterThan(most.pace);
    expect(most.gain).toBeLessThan(clear.gain);
    const all = actingOf({ tags: '[shouting] [angry] [excited]', force: 3, text: 'NON !!!' }, { pitch: 1.1, pace: 1.1 });
    expect(all.pace).toBeLessThanOrEqual(1.2);
    expect(all.pitch).toBeLessThanOrEqual(1.14);
    expect(all.gain).toBeLessThanOrEqual(1.75);
    expect([forceOf('3'), forceOf(2.2), forceOf(0), forceOf(9), forceOf('fort'), forceOf(undefined)]).toEqual([3, 2, undefined, undefined, undefined, undefined]);
    expect(tonesOf('[angry] [shouting] [nope]')).toEqual(['angry', 'shouting']);
  });

  it('the narrator is moved, never carried away; a thought is an inner voice', () => {
    const line = { tags: '[shouting]', text: 'La ville brûle !!' };
    const [said, told] = [actingOf({ ...line, kind: 'dialogue' }), actingOf({ ...line, kind: 'narration' })];
    expect(told.gain).toBeGreaterThan(1);
    expect(told.gain).toBeLessThan(1 + (said.gain - 1) / 2);
    const thought = actingOf({ text: 'Qui est-ce ?', kind: 'thought' });
    expect(thought.inner).toBe(true);
    expect(thought.gain).toBeLessThan(0.9);
    expect(actingOf({ text: 'Qui est-ce ?' }).inner).toBeUndefined();
  });

  it('its punctuation follows its tone, for the voices that act from it', () => {
    expect(actedText('Tu vas me le payer.', '[angry]')).toBe('Tu vas me le payer !');
    expect(actedText('Je suis fatigué.', '[tired]')).toBe('Je suis fatigué…');
    expect(actedText('Vraiment ?', '[shouting]')).toBe('Vraiment ?');
    expect(actedText('Bonjour.', '[happy]')).toBe('Bonjour.');
    expect(actedText('Bonjour.')).toBe('Bonjour.');
  });
});

describe('the silence between two lines', () => {
  const grid = (text: string) => ({ text, key: 'grid', told: false });
  const khan = (text: string) => ({ text, key: 'khan', told: false });
  const told = (text: string) => ({ text, key: '', told: true });

  it('knows a sentence that goes on in the next bubble', () => {
    expect(goesOn('Je pensais…', '…que tu viendrais.')).toBe(true);
    expect(goesOn('Si tu bouges,', 'je te tue.')).toBe(true);
    expect(goesOn('Je pensais que', 'tu viendrais.')).toBe(true);
    expect(goesOn('Je pensais…', 'Quoi ?')).toBe(false);
    expect(goesOn('Il est parti.', 'Où ça ?')).toBe(false);
    expect(goesOn('Il est parti !', 'et toi ?')).toBe(false);
  });

  it('is short inside a sentence, long where the story goes elsewhere', () => {
    const same = pauseAfter(grid('Je pensais…'), grid('…que tu viendrais.'));
    const next = pauseAfter(grid('Bonjour.'), grid('Ça va ?'));
    const answer = pauseAfter(grid('Bonjour.'), khan('Salut.'));
    const story = pauseAfter(grid('Bonjour.'), told('Le lendemain.'));
    expect(same).toBeLessThan(next);
    expect(next).toBeLessThan(answer);
    expect(answer).toBeLessThan(story);
    expect(pauseAfter(grid('Bonjour.'), { ...khan('Salut.'), apart: 3 })).toBeGreaterThan(answer + 300);
    // Cut short by the other one.
    expect(pauseAfter(grid('Attends, je —'), khan('Tais-toi !'))).toBeLessThan(60);
    expect(pauseAfter(grid('Bonjour.'))).toBeGreaterThan(0);
  });
});

describe('the sound of a line', () => {
  const RATE = 24_000;
  const tone = (seconds: number, loud: number, before = 0, after = 0) => {
    const n = Math.round((before + seconds + after) * RATE);
    const out = new Float32Array(n);
    for (let i = Math.round(before * RATE); i < Math.round((before + seconds) * RATE); i++) out[i] = loud * Math.sin((2 * Math.PI * 180 * i) / RATE);
    return out;
  };

  it('its words are found in their silence', () => {
    const v = voiced(tone(1, 0.3, 0.4, 0.7), RATE);
    expect(v.from / RATE).toBeCloseTo(0.35, 1);
    expect(v.to / RATE).toBeCloseTo(1.52, 1);
    expect(v.loud).toBeCloseTo(0.3 / Math.SQRT2, 1);
    expect(v.peak).toBeCloseTo(0.3, 2);
  });

  it('silence, and nothing at all, are left as they are', () => {
    expect(voiced(new Float32Array(1000), RATE)).toMatchObject({ from: 0, to: 1000, loud: 0 });
    expect(voiced(new Float32Array(0), RATE)).toMatchObject({ from: 0, to: 0, loud: 0 });
    expect(levelGain({ loud: 0, peak: 0 }, 1.2)).toBe(1.2);
  });

  it('two voices are heard as loud as each other, and never break up', () => {
    const soft = voiced(tone(1, 0.08), RATE);
    const loud = voiced(tone(1, 0.24), RATE);
    expect(soft.loud * levelGain(soft)).toBeCloseTo(loud.loud * levelGain(loud), 2);
    expect(loud.peak * levelGain(loud, 9)).toBeLessThanOrEqual(0.98);
  });

  it('the echo of an inner voice comes a little after it, and dies away', () => {
    const e = echo(RATE);
    expect(e.slice(0, Math.round(RATE * 0.017)).every((v) => v === 0)).toBe(true);
    const power = (from: number, to: number) => e.slice(Math.round(from * RATE), Math.round(to * RATE)).reduce((s, v) => s + v * v, 0);
    expect(power(0, 0.6)).toBeCloseTo(1, 3);
    expect(power(0.02, 0.15)).toBeGreaterThan(power(0.3, 0.6) * 5);
  });
});

describe('characters who share a voice', () => {
  const TITLE = 'Le Forgeron - Chapitre 12';

  it('are each a little higher or lower, by their age and unlike the others', () => {
    expect(freshPitch({ age: 'child' }, [])).toBeGreaterThan(1.06);
    expect(freshPitch({ age: 'old' }, [])).toBeLessThan(0.97);
    expect(freshPitch({ voiceDesc: 'deep, gravelly voice' }, [])).toBeLessThan(1);
    const taken: number[] = [];
    for (let i = 0; i < 6; i++) {
      const p = freshPitch({ age: 'young adult' }, taken);
      expect(taken.every((x) => Math.abs(x - p) >= 0.014)).toBe(true);
      taken.push(p);
    }
  });

  it('keep it for the series; the narrator, the hero and strangers speak as they are', () => {
    rememberSpeakers(TITLE, [
      ...Array.from({ length: 5 }, () => b({ speaker: 'Rex', gender: 'male' })),
      b({ speaker: 'Marcus', gender: 'male' }),
      b({ speaker: 'Olaf', gender: 'male' }),
    ]);
    updateMember(TITLE, 'rex', { hero: true });
    const marcus = toneOf(TITLE, { speaker: 'Marcus' });
    const olaf = toneOf(TITLE, { speaker: 'Olaf' });
    expect(Math.abs(marcus.pitch - olaf.pitch)).toBeGreaterThan(0.013);
    expect(toneOf('Le Forgeron - Chapitre 13', { speaker: 'Marcus' })).toEqual(marcus);
    for (const said of [{ speaker: 'Rex' }, { speaker: 'narrator' }, { gender: 'male' as const }]) expect(toneOf(TITLE, said)).toEqual({ pitch: 1, pace: 1 });
    updateSettings({ voiceTones: false });
    expect(toneOf(TITLE, { speaker: 'Marcus' })).toEqual({ pitch: 1, pace: 1 });
  });

  it('one given a voice of their own by the reader speaks as it is', () => {
    rememberSpeakers(TITLE, [b({ speaker: 'Marcus', gender: 'male' })]);
    updateMember(TITLE, 'marcus', { picked: true, google: 'Puck' });
    expect(toneOf(TITLE, { speaker: 'Marcus' })).toEqual({ pitch: 1, pace: 1 });
  });
});

describe('what is believed of a character', () => {
  const TITLE = 'Le Forgeron - Chapitre 20';
  const say = (gender: 'male' | 'female', n = 1) => rememberSpeakers(TITLE, Array.from({ length: n }, () => b({ speaker: 'Mira', gender })));
  const mira = () => castOf(TITLE).find((m) => m.key === 'mira')!;

  it('is what was said most often', () => {
    expect(believed(undefined, undefined, 'a')).toEqual({ value: 'a', sure: 1 });
    expect(believed('a', 1, 'a')).toEqual({ value: 'a', sure: 2 });
    expect(believed('a', 2, 'b')).toEqual({ value: 'a', sure: 1 });
    expect(believed('a', 0, 'b')).toEqual({ value: 'b', sure: 1 });
    // Right a hundred times, then wrong: not a hundred times to mend it.
    let kept = { value: 'a', sure: 0 };
    for (let i = 0; i < 100; i++) kept = believed(kept.value, kept.sure, 'a');
    expect(kept.sure).toBeLessThanOrEqual(6);
  });

  it('a woman taken once for a man is a woman again, with a woman’s voice', () => {
    say('male');
    updateMember(TITLE, 'mira', { magpie: { speaker: 'Leo' }, tone: 0.97 });
    say('female', 3);
    expect(mira().gender).toBe('female');
    expect(mira().magpie).toBeUndefined();
    expect(mira().tone).toBeUndefined();
    // One wrong answer later changes nothing.
    say('male');
    expect(mira().gender).toBe('female');
  });

  it('what the reader says stays', () => {
    say('male', 2);
    updateMember(TITLE, 'mira', { gender: 'female', told: true });
    say('male', 8);
    expect(mira().gender).toBe('female');
  });

  it('their age and voice come with their lines', () => {
    say('female');
    rememberVoices(TITLE, [
      { label: 'Mira', voice: 'young woman, bright voice', age: 'teen' },
      { label: 'Mira', voice: 'another one', age: 'teen' },
      { label: 'Mira', age: 'old' },
      { label: 'Mira', age: 'ageless' },
      { label: 'narrator', age: 'old' },
      { label: 'Nobody', age: 'old' },
    ]);
    expect(mira()).toMatchObject({ voiceDesc: 'young woman, bright voice', age: 'teen' });
    expect(castOf(TITLE).some((m) => m.label === 'Nobody')).toBe(false);
  });

  it('the AI is told who the hero is', () => {
    say('female', 4);
    updateMember(TITLE, 'mira', { hero: true });
    expect(charactersFor(TITLE)).toBe('- Mira (female; the hero)');
  });
});
