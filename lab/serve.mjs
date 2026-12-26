// The recogniser of the iPhone app, on this Mac, asked over HTTP: node serve.mjs <binary> <dir of what was read>
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import { mkdirSync, writeFileSync } from 'node:fs';
const [binary, dir] = process.argv.slice(2);
mkdirSync(dir, { recursive: true });
const reader = spawn(binary, [], { stdio: ['pipe', 'pipe', 'inherit'] });
const waiting = new Map();
createInterface({ input: reader.stdout }).on('line', (l) => {
  const a = JSON.parse(l);
  waiting.get(a.id)?.(a);
  waiting.delete(a.id);
});
let n = 0;
createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', async () => {
    const id = ++n;
    const { image, languages } = JSON.parse(body);
    const start = Date.now();
    const answer = await new Promise((done) => {
      waiting.set(id, done);
      reader.stdin.write(JSON.stringify({ id, image, languages }) + '\n');
    });
    const name = `${dir}/${String(id).padStart(3, '0')}`;
    writeFileSync(`${name}.jpg`, Buffer.from(image, 'base64'));
    writeFileSync(`${name}.json`, JSON.stringify({ ms: Date.now() - start, ...answer }, null, 1));
    res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
    res.end(JSON.stringify(answer));
  });
}).listen(5199, () => console.log('lecteur prêt'));
