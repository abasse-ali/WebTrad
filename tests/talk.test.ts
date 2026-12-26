import { beforeEach, describe, expect, it, vi } from 'vitest';
import { genderTold, settle, type Line, type Told } from '../src/lib/talk';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
beforeEach(() => store.clear());

const line = (text: string, told?: Told, over: Partial<Line> = {}): Line => ({ text, told, form: 'round', ...over });
const grid: Told = { speaker: 'Grid', gender: 'male', kind: 'dialogue' };
const irene: Told = { speaker: 'Irene', gender: 'female', kind: 'dialogue' };
const nobody: Told = { kind: 'dialogue', unsure: true };
const who = (list: (Told | undefined)[]) => list.map((t) => t?.speaker ?? (t?.kind === 'narration' ? 'narrator' : '?'));

describe('the words that tell who speaks', () => {
  it('a woman by what she says of herself', () => {
    const women = ['Je suis désolée.', 'Je suis prête !', 'Je me suis trompée…', 'J’étais si heureuse', 'Je suis venue te voir', 'Je ne suis pas une… non, je suis perdue', 'Je suis toute seule', 'Je suis née ici', 'J’ai été blessée', 'Je suis contente', 'Je suis encore vivante', 'Je suis ta mère.', 'Je suis la reine', 'Oppa ! Attends-moi', 'Je suis folle', 'Je suis très attentive', 'Je serai forte'];
    for (const t of women) expect(genderTold(t), t).toBe('female');
  });

  it('a man only by words that cannot be a translator’s habit', () => {
    for (const t of ['Je suis ton père.', 'Je suis le roi', 'Hyung ! Par ici', 'Je suis le fils de la reine']) expect(genderTold(t), t).toBe('male');
    for (const t of ['Je suis désolé.', 'Je suis triste', 'Je suis dingue', 'Je suis unique', 'Je suis en retard', 'Je suis là', 'Tu es blessée ?', 'Elle est partie', 'Je suis détective', 'Je suis une légende', 'Je suis capable de tout', 'Je suis honnête', 'Je suis hypocrite', 'Je suis magnifique', 'Je suis encore jeune', 'Bonjour.', 'Je suis sincère', 'Je suis athée']) expect(genderTold(t), t).toBeUndefined();
  });
});

describe('an answer put right by the page', () => {
  it('two bubbles of one mouth have one voice', () => {
    const lines = [line('Tu viens ?', grid), line('Plus tard.', irene), line('Dépêche-toi.', nobody), line('Non.', { ...grid, unsure: true })];
    expect(who(settle(lines, [{ a: 0, b: 2, joined: false }, { a: 1, b: 3, joined: false }]))).toEqual(['Grid', 'Irene', 'Grid', 'Irene']);
  });

  it('a sure answer stands against two close mouths, not against one bubble', () => {
    const lines = [line('Tu viens ?', grid), line('Encore toi.', grid), line('Plus tard.', irene)];
    expect(who(settle(lines, [{ a: 1, b: 2, joined: false }]))).toEqual(['Grid', 'Grid', 'Irene']);
    expect(who(settle(lines, [{ a: 0, b: 1, joined: true }, { a: 1, b: 2, joined: true }]))).toEqual(['Grid', 'Grid', 'Grid']);
  });

  it('the narrator has no tail, and does not shout', () => {
    const told: Told = { speaker: 'narrator', kind: 'narration' };
    const out = settle([line('Il est tard.', told, { tails: 1 }), line('Attention !', told, { form: 'spiky' }), line('Ce soir-là…', told, { form: 'box' }), line('Qui est-ce ?', grid, { form: 'cloud' })], []);
    expect(out.map((t) => t?.kind)).toEqual(['dialogue', 'dialogue', 'narration', 'thought']);
    expect(who(out).slice(0, 2)).toEqual(['?', '?']);
  });

  it('a sentence over two bubbles is said by one', () => {
    expect(who(settle([line('Je pensais…', grid), line('…que tu viendrais.', nobody)], []))).toEqual(['Grid', 'Grid']);
    expect(who(settle([line('Je pensais…', nobody), line('…que tu viendrais.', irene)], []))).toEqual(['Irene', 'Irene']);
    // Elsewhere, later: not the same sentence.
    expect(who(settle([line('Je pensais…', grid), line('…que tu viendrais.', nobody, { apart: true })], []))).toEqual(['Grid', '?']);
  });

  it('in a conversation of two, the one who could not be told is the other one', () => {
    const lines = [line('Tu viens ?', grid), line('Plus tard.', irene), line('Maintenant.', grid), line('J’ai dit non.', nobody)];
    expect(who(settle(lines, []))).toEqual(['Grid', 'Irene', 'Grid', 'Irene']);
    // Their gender says otherwise.
    expect(who(settle([...lines.slice(0, 3), line('Hum.', { ...nobody, gender: 'male' })], []))[3]).toBe('?');
    // Three people: no one can say.
    expect(who(settle([line('Moi aussi.', { speaker: 'Khan', kind: 'dialogue' }), ...lines], []))[4]).toBe('?');
    // From the page before.
    expect(who(settle([line('J’ai dit non.', nobody)], [], [irene, grid]))).toEqual(['Irene']);
    // Two in a row: they go on answering each other.
    expect(who(settle([...lines, line('Quoi ?', nobody)], []))).toEqual(['Grid', 'Irene', 'Grid', 'Irene', 'Grid']);
  });

  it('their gender is what most of their lines say, the words counting twice', () => {
    const elder = (gender?: 'male' | 'female'): Told => ({ speaker: 'Rin', gender, kind: 'dialogue' });
    const out = settle([line('Bonjour.', elder('male')), line('Je suis désolée.', elder()), line('À demain.', elder())], []);
    expect(out.map((t) => t?.gender)).toEqual(['female', 'female', 'female']);
    expect(settle([line('Je suis prête.', nobody)], [])[0]).toMatchObject({ gender: 'female' });
  });

  it('a line without an answer stays without one', () => {
    expect(settle([line('Bonjour.')], [])).toEqual([undefined]);
  });
});
