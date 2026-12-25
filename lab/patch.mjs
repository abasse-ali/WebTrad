// The app under test asks the recogniser of this Mac, as it asks the iPhone's.
import { readFileSync, writeFileSync } from 'node:fs';
const p = 'src/lib/native.ts';
let s = readFileSync(p, 'utf8');
const put = (a, b) => { if (!s.includes(a)) throw new Error('absent : ' + a); s = s.replace(a, b); };
put("return nativeHas('readText');", 'return true;');
put('return (await WebTradBrowser.readText({ image, languages })).lines;', "const a = await (await fetch('http://localhost:5199/read', { method: 'POST', body: JSON.stringify({ image, languages }) })).json(); if (a.error) throw new Error(a.error); return a.lines;");
writeFileSync(p, s);
