// Each test text cut out, read by the recogniser: node read-crops.mjs <dir> <out.json>
import { readFile, writeFile } from 'node:fs/promises';
const [dir, out, part = '1/1'] = process.argv.slice(2);
const [k, of] = part.split('/').map(Number);
const list = JSON.parse(await readFile(`${dir}/liste.json`, 'utf8')).filter((_, i) => i % of === k - 1);
const key = (t) => t.toUpperCase().replace(/[^A-Z0-9]/g, '');
const distance = (a, b) => { let row = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next; } return row[b.length]; };
const ways = {};
const one = async (e) => {
  const image = (await readFile(`${dir}/${e.file}`)).toString('base64');
  const a = await (await fetch('http://localhost:5199/read', { method: 'POST', body: JSON.stringify({ image, languages: ['en'] }) })).json();
  e.lines = a.lines ?? []; e.error = a.error;
  e.said = e.lines.map((l) => l.text).join(' '); e.d = distance(key(e.text), key(e.said));
  const w = (ways[e.way] ??= { n: 0, ok: 0, none: 0, wrong: 0, chars: 0 });
  w.n++; if (e.d === 0) w.ok++; if (!key(e.said)) w.none++; w.wrong += Math.min(e.d, key(e.text).length); w.chars += key(e.text).length;
};
const queue = [...list];
await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) await one(queue.shift()); }));
for (const [k, w] of Object.entries(ways)) console.log(`${k} · juste ${w.ok}/${w.n} · rien ${w.none} · lettres fausses ${((w.wrong / w.chars) * 100).toFixed(1)} %`);
await writeFile(out, JSON.stringify(list, null, 1));
