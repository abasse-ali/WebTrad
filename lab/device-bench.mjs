// What the device alone reads of the drawn pages: node device-bench.mjs <baseUrl> <outDir>
import { chromium } from 'playwright-core';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
const [base, out] = process.argv.slice(2);
await mkdir(out, { recursive: true });
const art = await readFile(new URL('./art.js', import.meta.url), 'utf8');
const only = process.env.PAGES ? `globalThis.__only=${JSON.stringify(process.env.PAGES.split(','))};\n` : '';
const cases = only + (await readFile(new URL('./bubble-cases.js', import.meta.url), 'utf8'));
const browser = await chromium.launch({ channel: process.env.CHANNEL ?? 'msedge', headless: true });
const page = await (await browser.newContext({ viewport: { width: 900, height: 900 }, locale: 'fr-FR' })).newPage();
page.on('console', (m) => /^DBG/.test(m.text()) && console.log('   ', m.text().replace(/\n/g, ' / ')));
await page.goto(base + '/#/');
await page.waitForSelector('.app');
const result = await page.evaluate(async ([artCode, caseCode]) => {
  const load = (code) => import(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
  const [lib, cs] = [await load(artCode), await load(caseCode)];
  const [pipeline, ocr, layout, exporter, settings] = await Promise.all([import('/src/lib/pipeline.ts'), import('/src/lib/ocr.ts'), import('/src/lib/layout.ts'), import('/src/lib/exporter.ts'), import('/src/lib/settings.ts')]);
  settings.updateSettings({ uiLang: 'fr', targetLang: 'fr' });
  await exporter.fontsReady();
  await document.fonts.load('700 30px "Comic Neue"');
  const key = (t) => t.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const reports = [], images = [];
  for (const p of await cs.drawPages(lib)) {
    const blob = await new Promise((done) => p.canvas.toBlob(done, 'image/jpeg', 0.9));
    const bitmap = await createImageBitmap(blob);
    const decoded = { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => {} };
    const start = performance.now();
    const read = await (ocr.readPage ?? ocr.ocrPage)(decoded, 'en', { minConfidence: settings.getSettings().minConfidence });
    const ms = Math.round(performance.now() - start);
    const used = new Set();
    const texts = p.texts.map((t) => {
      const near = read.map((r, i) => [r, i]).filter(([r]) => r.box.x + r.box.w / 2 > t.x - 20 && r.box.x + r.box.w / 2 < t.x + t.w + 20 && r.box.y + r.box.h / 2 > t.y - 20 && r.box.y + r.box.h / 2 < t.y + t.h + 20);
      near.forEach(([, i]) => used.add(i));
      const said = near.map(([r]) => r.text.replace(/\n/g, ' ')).join(' + ');
      return { name: t.name, text: t.text.replace(/\n/g, ' '), said, ok: key(said) === key(t.text) };
    });
    reports.push({ page: p.name, ms, texts, extra: read.filter((_, i) => !used.has(i)).map((r) => r.text.replace(/\n/g, ' ')) });
    const c = document.createElement('canvas');
    c.width = bitmap.width; c.height = bitmap.height;
    const g = c.getContext('2d');
    g.drawImage(bitmap, 0, 0);
    g.lineWidth = 4;
    for (const r of read) { g.strokeStyle = '#f0f'; g.strokeRect(r.box.x, r.box.y, r.box.w, r.box.h); }
    images.push({ name: p.name, data: c.toDataURL('image/jpeg', 0.8) });
  }
  (globalThis.dbgCrops ?? []).forEach((d, i) => images.push({ name: `z-lettres-${String(i).padStart(2, '0')}`, data: d }));
  return { reports, images };
}, [art, cases]);
let ok = 0, near = 0, all = 0;
for (const r of result.reports) {
  console.log(`== ${r.page} · ${r.ms} ms · en trop : ${r.extra.join(' | ') || '-'}`);
  for (const t of r.texts) { all++; if (t.ok) ok++; else { if (t.said) near++; console.log(`  ${t.said ? 'MAL   ' : 'MANQUE'} ${t.name} · « ${t.text} »${t.said ? ` → « ${t.said} »` : ''}`); } }
}
console.log(`lus juste ${ok}/${all}, mal lus ${near}, manqués ${all - ok - near}`);
for (const im of result.images) await writeFile(`${out}/${im.name}.jpg`, Buffer.from(im.data.split(',')[1], 'base64'));
await browser.close();
