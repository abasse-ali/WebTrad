// The app under test asks the recogniser of this Mac, as it asks the iPhone's.
import { readFileSync, writeFileSync } from 'node:fs';
const p = 'src/lib/native.ts';
let s = readFileSync(p, 'utf8');
const put = (a, b) => { if (!s.includes(a)) throw new Error('absent : ' + a); s = s.replace(a, b); };
put("return nativeHas('readText');", 'return true;');
put('return (await WebTradBrowser.readText({ image, languages })).lines;', "const a = await (await fetch('http://localhost:5199/read', { method: 'POST', body: JSON.stringify({ image, languages }) })).json(); if (a.error) throw new Error(a.error); return a.lines;");
writeFileSync(p, s);
// What each reading of a text said.
const q = 'src/lib/ocr.ts';
let o = readFileSync(q, 'utf8');
const say = (a, b) => { if (!o.includes(a)) throw new Error('absent : ' + a); o = o.replace(a, b); };
say('    const raw = await read(t, shown);\n', "    const raw = await read(t, shown);\n    console.log('DBG lu', [t.x, t.y, t.w, t.h].map(Math.round).join(','), t.marks + 'm', 'h' + Math.round(t.letter), shown, Math.round(raw?.confidence ?? 0), JSON.stringify(raw?.text ?? ''), 'avant', JSON.stringify(was.map((w) => w.text)));\n");
say('    const res = raw && (await mended(raw));\n', "    const res = raw && (await mended(raw));\n    if (res !== raw) console.log('DBG repris', JSON.stringify(raw?.text), '->', JSON.stringify(res?.text));\n");
writeFileSync(q, o);
