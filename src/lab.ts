/** Essai : pose une bibliothèque, puis se promène dans les écrans pendant que l'iPhone simulé est filmé. */
import { createChapter } from './lib/importers';
import { getPages, listChapters, patchChapter, patchPage } from './lib/db';
import { startChapter } from './lib/pipeline';
import { getSettings, updateSettings } from './lib/settings';

const say = (...a: unknown[]) => console.log('LAB ' + a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const COLOURS = ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff', '#00ffff'];
const mark = document.createElement('div');
mark.style.cssText = 'position:fixed;right:0;top:0;width:26px;height:26px;z-index:99999;background:#000;pointer-events:none';
let step = 0;
const next = (name: string) => {
  mark.style.background = COLOURS[step++ % COLOURS.length];
  say('étape', step, name, Math.round(performance.now()));
};

async function seed(): Promise<void> {
  updateSettings({ uiLang: 'fr', targetLang: 'fr' });
  const jpgs: Blob[] = [];
  for (let k = 1; k <= 10; k++) jpgs.push(await (await fetch(`./lab/${String(k).padStart(2, '0')}.jpg`)).blob());
  const lines = ['Je ne te laisserai jamais passer !', 'Tu crois vraiment pouvoir me vaincre avec ça ?', 'Le forgeron légendaire est de retour.', 'Attention, derrière toi !', 'C’est donc ça, le pouvoir d’un roi…'];
  const make = async (title: string, blobs: Blob[]) => {
    const ch = await createChapter({ title, images: blobs.map((blob, i) => ({ name: `${String(i + 1).padStart(3, '0')}.jpg`, blob })), sourceLang: 'en', targetLang: 'fr', layout: 'webtoon' });
    for (const p of await getPages(ch.id)) {
      const n = Math.max(4, Math.round(p.height / 220));
      const bubbles = Array.from({ length: n }, (_, k) => {
        const x = 60 + ((k * 173 + p.index * 57) % 380), y = 60 + k * 205, w = 260, h = 96, look = k % 3;
        return { id: `${p.id}-${k}`, x, y, w, h, area: { x: x - 14, y: y - 12, w: w + 28, h: h + 24 }, original: 'I will never let you pass!', translation: lines[(k + p.index) % lines.length], confidence: 95, fontSize: look === 2 ? 34 : 24, fill: '#ffffff', color: look === 1 ? '#ffffff' : '#17131f', ...(look === 1 ? { outline: true, outlineColor: '#101018' } : {}), kind: 'dialogue' as const };
      });
      await patchPage(p.id, { status: 'done', bubbles });
    }
    await patchChapter(ch.id, { stats: { done: blobs.length, errors: 0, total: blobs.length } });
    return ch.id;
  };
  for (const t of ['Le Forgeron', 'Lame de Lune', 'Retour du Roi', 'Tour Infinie', 'Rang S', 'Dragon Bleu']) await make(`${t} - Chapitre 1`, jpgs.slice(0, 2));
  for (let n = 1; n < 12; n++) await make(`La Grande Saga - Chapitre ${n}`, [jpgs[n % 8]]);
  await make('La Grande Saga - Chapitre 12', [...jpgs, ...jpgs, ...jpgs]);
}

/** The time between two images drawn, while something is done. */
async function gaps(name: string, run: () => Promise<void>): Promise<void> {
  const all: number[] = [];
  let last = performance.now();
  let on = true;
  const tick = (t: number) => {
    all.push(t - last);
    last = t;
    if (on) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  await run();
  on = false;
  const s = all.slice(1).sort((a, b) => a - b);
  const at = (q: number) => Math.round(s[Math.min(s.length - 1, Math.floor(s.length * q))]);
  say(name, { images: s.length, médiane: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1), 'plus de 50 ms': s.filter((x) => x > 50).length });
}

async function scroll(speed: number, ms: number): Promise<void> {
  const from = performance.now();
  const y0 = window.scrollY;
  await new Promise<void>((done) => {
    const tick = () => {
      const t = performance.now() - from;
      window.scrollTo(0, y0 + (t * speed) / 1000);
      if (t < ms) requestAnimationFrame(tick);
      else done();
    };
    requestAnimationFrame(tick);
  });
}

async function run(): Promise<void> {
  document.body.append(mark);
  if (!localStorage.getItem('lab.pret') && !location.search.includes('traduction')) {
    say('graine');
    await seed();
    localStorage.setItem('lab.pret', '1');
    say('graine posée, relance');
    location.hash = '#/';
    location.reload();
    return;
  }
  if (location.search.includes('traduction')) {
    await wait(1500);
    await translating();
    say('fini');
    return;
  }
  await wait(4000);
  const click = (sel: string, text?: string) => {
    const el = [...document.querySelectorAll<HTMLElement>(sel)].find((e) => !text || e.textContent?.includes(text));
    if (!el) say('introuvable', sel, text ?? '');
    el?.click();
  };
  say('départ', { offscreen: typeof OffscreenCanvas, fil: typeof Worker, fondu: 'startViewTransition' in document, écran: [innerWidth, innerHeight, devicePixelRatio] });
  next('série');
  click('.cover-link', 'La Grande Saga');
  await wait(2200);
  next('réglages');
  click('.dock-tabs a:nth-child(2)');
  await wait(2200);
  next('sous-page');
  click('a[href^="#/settings/"]');
  await wait(2200);
  next('retour réglages');
  location.hash = '#/settings';
  await wait(2200);
  next('bibliothèque');
  click('.dock-tabs a:nth-child(1)');
  await wait(2200);
  next('chapitre');
  const long = (await listChapters()).find((c) => c.title.endsWith('Chapitre 12'))!;
  const t0 = performance.now();
  location.hash = `#/read/${long.id}`;
  while (!document.querySelector('#page-0 img')) await wait(4);
  say('première image posée en', Math.round(performance.now() - t0), 'ms');
  await wait(2500);
  next('défilement lent');
  await gaps('défilement 700 px/s', () => scroll(700, 9000));
  await wait(600);
  next('défilement rapide');
  await gaps('défilement 2600 px/s', () => scroll(2600, 7000));
  await wait(600);
  next('remonte');
  await gaps('remontée 2600 px/s', () => scroll(-2600, 4000));
  await wait(600);
  next('retour série');
  location.hash = '#/series/' + encodeURIComponent('s:la grande saga');
  await wait(2200);
  next('traduction');
  await translating();
  next('fin');
  say('fini');
}

/** A chapter translated while it is being read: the AI is a fake one that takes no image, the texts are read by the iPhone. */
async function translating(): Promise<void> {
  updateSettings({ ocrEngine: 'vision', provider: 'llm', llm: { ...getSettings().llm, preset: 'nvidia', baseUrl: 'https://integrate.api.nvidia.com/v1', model: 'nvidia/nemotron-3.5-super-vl-120b-a12b', apiKey: 'x' } });
  let texts = 0, images = 0;
  (globalThis as { labAI?: unknown }).labAI = async (url: string, body: { messages: { content: unknown }[] }) => {
    if (url.endsWith('/models')) return { status: 200, text: JSON.stringify({ data: [{ id: 'nvidia/nemotron-3.5-super-vl-120b-a12b' }] }) };
    await wait(700);
    const said = JSON.stringify(body.messages);
    if (/data:image/.test(said)) return images++, { status: 503, text: '{"error":{"message":"content safety screening is temporarily unavailable"}}' };
    texts++;
    const payload = body.messages.map((m) => (typeof m.content === 'string' ? m.content : '')).find((c) => /^\s*\{/.test(c) && /"bubbles"/.test(c));
    const answer = payload ? { translations: (JSON.parse(payload).bubbles as { id: string; text: string }[]).map((b) => ({ id: b.id, text: b.text })) } : { translations: [], fixes: [] };
    return { status: 200, text: JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }) };
  };
  const blobs: Blob[] = [];
  for (let k = 1; k <= 6; k++) blobs.push(await (await fetch(`./lab/lu-${k}.jpg`)).blob());
  const ch = await createChapter({ title: 'Page à Page - Chapitre 1', images: blobs.map((blob, i) => ({ name: `${String(i + 1).padStart(3, '0')}.jpg`, blob })), sourceLang: 'en', targetLang: 'fr', layout: 'webtoon' });
  location.hash = `#/read/${ch.id}`;
  await wait(2500);
  const from = performance.now();
  let done = false;
  const job = startChapter(ch.id).catch((e) => say('échec du chapitre', String(e))).then(() => (done = true));
  await gaps('écran pendant la traduction', async () => {
    for (let k = 0; !done && k < 60; k++) {
      await scroll(k % 2 ? -500 : 500, 1500);
      await wait(100);
    }
  });
  await job;
  say('traduit en', Math.round(performance.now() - from), 'ms', { texts, images });
  for (const p of await getPages(ch.id)) say('page', p.index + 1, p.status, p.error ?? '', (p.bubbles ?? []).map((b) => `${b.original} [${Math.round(b.x)},${Math.round(b.y)},${Math.round(b.w)},${Math.round(b.h)} t${Math.round(b.fontSize ?? 0)}${b.patch ? ' effacé' : ''}]`));
  const lines = ['webtrad.log.v1', 'webtrad.log.tail'].flatMap((k) => JSON.parse(localStorage.getItem(k) ?? '[]') as { level: string; msg: string }[]);
  for (const l of lines.filter((l) => l.level !== 'info' || /fil|lettres|Fin de/.test(l.msg)).slice(-14)) say('journal', l.level, l.msg.slice(0, 220));
  for (let k = 0; k < 6; k++) {
    document.querySelector(`#page-${k}`)?.scrollIntoView();
    await wait(900);
  }
}
window.addEventListener('error', (e) => say('erreur', e.message));
window.addEventListener('unhandledrejection', (e) => say('rejet', String(e.reason)));
void run().catch((e) => say('échec', String(e?.stack ?? e)));
