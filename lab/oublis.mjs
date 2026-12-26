// An AI that leaves out one text in three and places the others roughly: what the device puts back.
// node oublis.mjs <baseUrl> <dir of pages> <outDir> [part/parts] [noise] [share left out]      FAKE=1: a reader that is always right (no device)
import { chromium } from 'playwright-core';
import { mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
const [base, dir, out, part = '1/1', noise = '3', share = '0.34'] = process.argv.slice(2);
await mkdir(out, { recursive: true });
const [k, of] = part.split('/').map(Number);
const names = (await readdir(dir)).filter((f) => f.endsWith('_o.jpg')).map((f) => f.slice(0, -6)).sort().filter((_, i) => i % of === k - 1);
const browser = await chromium.launch({ channel: process.env.CHANNEL ?? 'msedge', headless: true });
const page = await (await browser.newContext({ viewport: { width: 900, height: 900 }, locale: 'fr-FR' })).newPage();
const errors = [];
page.on('console', (m) => (/^DBG/.test(m.text()) ? console.log('   ', m.text().replace(/\n/g, ' / ')) : m.type() === 'error' && errors.push(m.text().slice(0, 200))));
page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
await page.route('**/lab-pages/**', async (r) => r.fulfill({ body: await readFile(`${dir}/${new URL(r.request().url()).pathname.split('/').pop()}`), contentType: 'image/jpeg' }));
const patch = (glob, f) => page.route(glob, async (r) => { const res = await r.fetch(); await r.fulfill({ response: res, body: f(await res.text()) }); });
if (process.env.FAKE) {
  await patch('**/src/lib/native.ts*', (c) => c.replace(/export function canReadText\(\)\s*\{/, '$& return true;'));
  await patch('**/src/lib/ocr.ts*', (c) => c.replace(/export async function readSeen\(([^)]*)\)\s*\{/, '$& return globalThis.__truth(px, t);'));
}
await page.goto(base + '/#/');
await page.waitForSelector('.app');
const key = (t) => t.toUpperCase().replace(/[^A-Z0-9]/g, '');
const sum = { said: 0, saidOk: 0, saidOff: 0, left: 0, back: 0, wrong: 0, extra: 0, blank: 0, ms: 0 };
const all = [];
for (const [n, name] of names.entries()) {
  if (process.env.ONLY && !process.env.ONLY.split(",").includes(name)) continue;
  const texts = JSON.parse(await readFile(`${dir}/${name}.json`, 'utf8'));
  const res = await page.evaluate(async ([name, texts, n, noise, share]) => {
    const [pipeline, settings, layout] = await Promise.all([import('/src/lib/pipeline.ts'), import('/src/lib/settings.ts'), import('/src/lib/layout.ts')]);
    const s = settings.getSettings();
    settings.updateSettings({ uiLang: 'fr', targetLang: 'fr', provider: 'llm', ocrEngine: 'vision', llm: { ...s.llm, preset: 'custom', baseUrl: 'http://localhost:9/v1', model: 'test', apiKey: 'x' } });
    const bitmap = await createImageBitmap(await (await fetch(`/lab-pages/${name}_o.jpg`)).blob());
    const W = bitmap.width, H = bitmap.height;
    let seed = 11 + n * 97;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 5; i++) rand();
    const left = texts.map(() => rand() < share);
    const off = () => (rand() - 0.5) * 2 * noise;
    const items = texts.flatMap((t, i) => {
      const dx = off() * Math.min(12, t.w * 0.06), dy = off() * Math.min(12, t.h * 0.12);
      if (left[i]) return [];
      return [{ box_2d: [((t.y + dy) / H) * 1000, ((t.x + dx) / W) * 1000, ((t.y + t.h + dy) / H) * 1000, ((t.x + t.w + dx) / W) * 1000].map(Math.round), kind: t.kind, speaker: '', gender: '', text: t.text, translation: t.fr }];
    });
    globalThis.__truth = async (px, t) => {
      const x = ((t.x + t.w / 2) / px.width) * W, y = ((t.y + t.h / 2) / px.height) * H;
      const it = texts.find((o) => x > o.x && x < o.x + o.w && y > o.y && y < o.y + o.h);
      return it ? { text: it.text, confidence: 95, lines: [], fontSize: it.size } : null;
    };
    let images = 0, apart = 0;
    const realFetch = window.fetch;
    window.fetch = async (url, init) => {
      if (!String(url).includes('/chat/completions')) return realFetch(url, init);
      const body = JSON.parse(init.body);
      const last = body.messages[body.messages.length - 1].content;
      let content;
      if (typeof last === 'string' && last.startsWith('{"source_language"')) { apart++; content = { translations: JSON.parse(last).bubbles.map((b) => ({ id: b.id, text: 'Traduit : ' + b.text.toLowerCase() })) }; }
      else content = { source_language: 'en', bubbles: images++ ? [] : items };
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const chapter = { id: 'x', title: 'Essai', sourceLang: 'en', targetLang: 'fr', createdAt: 0, updatedAt: 0 };
    const start = performance.now();
    let bubbles = [], error;
    try { bubbles = await pipeline.visionPage({ source: bitmap, width: W, height: H, close: () => {} }, chapter, new AbortController().signal, undefined); } catch (e) { error = String(e?.stack ?? e); }
    window.fetch = realFetch;
    const ms = Math.round(performance.now() - start);
    const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'); g.drawImage(bitmap, 0, 0);
    layout.clearLayoutCache();
    const ls = bubbles.map((b) => layout.layoutBubble(b, { width: W, height: H }, { font: 'comic', letterCase: 'original', target: 'fr' })).filter(Boolean);
    const patches = new Map();
    for (const l of ls) if (l.patch) { const im = new Image(); im.src = l.patch; await im.decode(); patches.set(l.patch, im); }
    layout.drawLayouts(g, ls, patches);
    return { ms, error, left, images, apart, bubbles: bubbles.map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h, original: b.original, translation: b.translation, patch: Boolean(b.patch) })), picture: c.toDataURL('image/jpeg', 0.8) };
  }, [name, texts, n, Number(noise), Number(share)]);
  sum.ms += res.ms;
  console.log(`== ${name} · ${res.ms} ms · ${res.images} image(s) envoyée(s), ${res.apart} demande(s) de texte${res.error ? ' · ERREUR ' + res.error : ''}`);
  const used = new Set();
  texts.forEach((t, i) => {
    const cx = t.x + t.w / 2, cy = t.y + t.h / 2;
    const away = (b) => Math.hypot(b.x + b.w / 2 - cx, b.y + b.h / 2 - cy);
    const here = (b) => b.x + b.w / 2 > t.x - 12 && b.x + b.w / 2 < t.x + t.w + 12 && b.y + b.h / 2 > t.y - 12 && b.y + b.h / 2 < t.y + t.h + 12;
    const free = res.bubbles.map((b, j) => [b, j]).filter(([, j]) => !used.has(j));
    const mine = free.filter(([b]) => key(b.original) === key(t.text)).sort((a, b) => away(a[0]) - away(b[0]))[0] ?? free.filter(([b]) => here(b)).sort((a, b) => away(a[0]) - away(b[0]))[0];
    if (mine) used.add(mine[1]);
    const b = mine?.[0];
    const right = b && key(b.original) === key(t.text);
    const state = !b ? 'MANQUE' : !here(b) ? 'AILLEURS' : right ? 'ok' : 'MAL LU';
    if (b && !b.translation.trim()) sum.blank++;
    if (res.left[i]) { sum.left++; if (state === 'ok') sum.back++; else if (state === 'MAL LU') sum.wrong++; }
    else { sum.said++; if (state === 'ok') sum.saidOk++; else if (state === 'AILLEURS') sum.saidOff++; }
    if (state !== 'ok') console.log(`  ${state.padEnd(8)} ${res.left[i] ? 'oublié par l’IA' : 'donné par l’IA'} · ${t.style} ${t.size}px ${t.angle}° · « ${t.text.replace(/\n/g, ' ')} »${b && !right ? ` → « ${b.original.replace(/\n/g, ' ')} »` : ''}${b ? ` à ${Math.round(away(b))} px` : ''}`);
    all.push({ page: name, ...t, left: res.left[i], state, said: b?.original });
  });
  const more = res.bubbles.filter((_, j) => !used.has(j));
  sum.extra += more.length;
  if (more.length) console.log('  en trop : ' + more.map((b) => b.original.replace(/\n/g, ' ')).join(' | '));
  await writeFile(`${out}/${name}.jpg`, Buffer.from(res.picture.split(',')[1], 'base64'));
}
await writeFile(`${out}/oublis-${k}.json`, JSON.stringify(all, null, 1));
console.log(`BILAN donnés par l’IA : ${sum.saidOk}/${sum.said} à leur place, ${sum.saidOff} ailleurs · oubliés : ${sum.back}/${sum.left} rattrapés, ${sum.wrong} mal lus · en trop ${sum.extra} · sans traduction ${sum.blank} · ${Math.round(sum.ms / names.length)} ms/page`);
if (errors.length) console.log('ERREURS', [...new Set(errors)].slice(0, 5));
await browser.close();
