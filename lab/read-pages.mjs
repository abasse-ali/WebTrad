// What the device reads of texts lettered over drawings: node read-pages.mjs <baseUrl> <dir of pages> <outDir> [part/parts]
import { chromium } from 'playwright-core';
import { mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
const [base, dir, out, part = '1/1'] = process.argv.slice(2);
await mkdir(out, { recursive: true });
const [k, of] = part.split('/').map(Number);
const names = (await readdir(dir)).filter((f) => f.endsWith('_o.jpg')).map((f) => f.slice(0, -6)).sort().filter((_, i) => i % of === k - 1);
const browser = await chromium.launch({ channel: process.env.CHANNEL ?? 'msedge', headless: true });
const page = await (await browser.newContext({ viewport: { width: 900, height: 900 }, locale: 'fr-FR' })).newPage();
page.on('console', (m) => /^DBG/.test(m.text()) && console.log('   ', m.text().replace(/\n/g, ' / ')));
page.on('pageerror', (e) => console.log('pageerror ' + e.message));
await page.route('**/lab-pages/**', async (r) => r.fulfill({ body: await readFile(`${dir}/${new URL(r.request().url()).pathname.split('/').pop()}`), contentType: 'image/jpeg' }));
await page.goto(base + '/#/');
await page.waitForSelector('.app');
let ok = 0, near = 0, miss = 0, extra = 0, chars = 0, wrong = 0, ms = 0;
const key = (t) => t.toUpperCase().replace(/[^A-Z0-9]/g, '');
const distance = (a, b) => { let row = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next; } return row[b.length]; };
const all = [];
for (const name of names) {
  const texts = JSON.parse(await readFile(`${dir}/${name}.json`, 'utf8'));
  const res = await page.evaluate(async (name) => {
    const [ocr, settings] = await Promise.all([import('/src/lib/ocr.ts'), import('/src/lib/settings.ts')]);
    const bitmap = await createImageBitmap(await (await fetch(`/lab-pages/${name}_o.jpg`)).blob());
    const decoded = { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => {} };
    const start = performance.now();
    const read = await ocr.ocrPage(decoded, 'en', { minConfidence: settings.getSettings().minConfidence });
    const ms = Math.round(performance.now() - start);
    const c = document.createElement('canvas'); c.width = bitmap.width; c.height = bitmap.height; const g = c.getContext('2d'); g.drawImage(bitmap, 0, 0); g.lineWidth = 3; g.strokeStyle = '#f0f';
    for (const r of read) g.strokeRect(r.box.x, r.box.y, r.box.w, r.box.h);
    return { ms, read: read.map((r) => ({ box: r.box, text: r.text, confidence: r.confidence })), picture: c.toDataURL('image/jpeg', 0.7) };
  }, name);
  ms += res.ms;
  const used = new Set();
  console.log(`== ${name} · ${res.ms} ms`);
  for (const t of texts) {
    const mine = res.read.map((r, i) => [r, i]).filter(([r]) => { const x = Math.min(r.box.x + r.box.w, t.x + t.w) - Math.max(r.box.x, t.x), y = Math.min(r.box.y + r.box.h, t.y + t.h) - Math.max(r.box.y, t.y); return x > 0 && y > 0 && x * y > 0.3 * Math.min(r.box.w * r.box.h, t.w * t.h); });
    mine.forEach(([, i]) => used.add(i));
    const said = mine.map(([r]) => r.text.replace(/\n/g, ' ')).join(' + ');
    const want = key(t.text), got = key(said), d = distance(want, got);
    chars += want.length; wrong += Math.min(d, want.length);
    const state = d === 0 ? 'ok' : got ? 'MAL' : 'MANQUE';
    if (d === 0) ok++; else if (got) near++; else miss++;
    if (d) console.log(`  ${state.padEnd(6)} ${t.style} ${t.size}px ${t.angle}° · « ${t.text.replace(/\n/g, ' ')} »${said ? ` → « ${said} »` : ''}`);
    all.push({ page: name, ...t, said, d, state });
  }
  const more = res.read.filter((_, i) => !used.has(i)).map((r) => `${r.text.replace(/\n/g, ' ')} (${Math.round(r.confidence)})`);
  extra += more.length;
  if (more.length) console.log('  en trop : ' + more.join(' | '));
  await writeFile(`${out}/${name}.jpg`, Buffer.from(res.picture.split(',')[1], 'base64'));
}
await writeFile(`${out}/textes-${k}.json`, JSON.stringify(all, null, 1));
console.log(`BILAN lus juste ${ok}/${all.length} · mal lus ${near} · manqués ${miss} · en trop ${extra} · lettres fausses ${((wrong / chars) * 100).toFixed(1)} % · ${Math.round(ms / names.length)} ms/page`);
await browser.close();
