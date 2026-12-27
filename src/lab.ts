/** À refaire avant de publier un changement des couleurs : poser cette branche sur la nouvelle version, la pousser, lire le journal (« LAB … ») et les photos.
 * Essai : les couleurs sur l'iPhone simulé, pour des pages de toutes les tailles, puis les palettes par les boutons de l'app, filmées ; enfin le temps d'une page, étape par étape. */
import { bytesOf } from './lib/bytes';
import { getPages, patchChapter, patchPage } from './lib/db';
import { seeColours } from './lib/eye';
import { bitmapPixels, coverOf, decodeImage, thumbnailOf } from './lib/image';
import { createChapter } from './lib/importers';
import { tintPage, tryPalettes } from './lib/pagework';
import { updateSettings } from './lib/settings';
import { TintNet } from './lib/smallnets';
import { Cut } from './lib/tint';

const say = (...a: unknown[]) => console.log('LAB ' + a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean, most = 90_000): Promise<number> {
  const since = performance.now();
  while (!ok()) {
    if (performance.now() - since > most) return -1;
    await wait(20);
  }
  return Math.round(performance.now() - since);
}
const tints = () => [...document.querySelectorAll('.page')].map((p) => p.querySelector<HTMLImageElement>('img.tint')?.src ?? '');
const press = async (sel: string, text = '') => {
  const find = () => [...document.querySelectorAll<HTMLElement>(sel)].find((b) => b.textContent?.includes(text));
  // (A slow Mac: the button comes later.)
  const late = await until(() => Boolean(find()), 60_000);
  if (late > 100) say('bouton', text || sel, 'attendu', late, 'ms');
  const el = find();
  if (!el) return say('échec : pas de bouton', sel, text);
  el.scrollIntoView({ block: 'nearest', inline: 'center' });
  el.click();
};
async function photo(name: string): Promise<void> {
  say('photo', name);
  await wait(9000);
}
const [W, H] = [832, 1184];
/** How light a layer is (0: black). */
async function light(src: string): Promise<number> {
  if (!src) return -1;
  const image = new Image();
  image.src = src;
  await image.decode();
  const c = document.createElement('canvas');
  c.width = c.height = 24;
  const x = c.getContext('2d')!;
  x.drawImage(image, 0, 0, 24, 24);
  const { data } = x.getImageData(0, 0, 24, 24);
  let v = 0;
  for (let i = 0; i < data.length; i += 4) v += data[i] + data[i + 1] + data[i + 2];
  return Math.round(v / 24 / 24 / 3);
}

/** How light a picture is, and how much of it is in colour. */
async function told(src: string): Promise<string> {
  const image = new Image();
  image.src = src;
  await image.decode();
  const c = document.createElement('canvas');
  c.width = c.height = 48;
  const x = c.getContext('2d')!;
  x.drawImage(image, 0, 0, 48, 48);
  const { data } = x.getImageData(0, 0, 48, 48);
  let [v, far] = [0, 0];
  for (let i = 0; i < data.length; i += 4) {
    v += data[i] + data[i + 1] + data[i + 2];
    if (Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) > 24) far++;
  }
  return `${image.naturalWidth}x${image.naturalHeight} clarté ${Math.round(v / 48 / 48 / 3)} coloré ${Math.round((100 * far) / 48 / 48)} %`;
}

/** Pages of all sizes, most of them with a height that is rounded up at the width where the page is looked at. */
const SIZES = [[1200, 1680], [1080, 1536], [844, 1200], [800, 1133], [1350, 1921], [2160, 1537], [690, 1013], [1115, 1600]];
async function sized(k: number): Promise<Blob> {
  const [w, h] = SIZES[k - 1];
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d')!;
  const wide = w > h;
  for (let n = 0; n < (wide ? 2 : 1); n++) {
    const image = await createImageBitmap(await (await fetch(`./lab/${((k - 1 + n) % 8) + 1}.jpg`)).blob());
    x.drawImage(image, (n * w) / 2, 0, wide ? w / 2 : w, h);
  }
  return new Promise((done) => c.toBlob((b) => done(b!), 'image/jpeg', 0.93));
}

async function sizes(blobs: Blob[]): Promise<void> {
  const drawn = { luck: 119, known: new Float32Array(0) };
  for (const [i, blob] of blobs.entries()) {
    const page = { id: `essai${i}`, index: i, blob, bubbles: [] } as never;
    const since = performance.now();
    const made = await tintPage(page, [], drawn, new AbortController().signal);
    const ms = Math.round(performance.now() - since);
    say(`page ${i + 1} ${SIZES[i].join('x')} calque :`, made ? await told(made.layer) : 'aucun', ms, 'ms');
    if (i < 2) for (const [k, url] of ((await tryPalettes(page, [], { ...drawn, tried: ['natural', 'neon'] })) ?? []).entries()) say(`page ${i + 1} aperçu ${k} :`, await told(url));
  }
  // Covers (880 and 940 wide came out all black) and small ones, and a zone read alone.
  for (const w of [880, 940, 822, 700, 900]) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = Math.round(w * 1.42);
    c.getContext('2d')!.drawImage(await createImageBitmap(blobs[0]), 0, 0, c.width, c.height);
    const image = await decodeImage(await new Promise<Blob>((done) => c.toBlob((b) => done(b!), 'image/jpeg', 0.93)));
    const px = bitmapPixels(image, 1.7, { x: w - 100.3, y: c.height - 90.2, w: 100.4, h: 90.4 });
    let v = 0;
    for (let i = 0; i < px.data.length; i += 4) v += px.data[i];
    say(`image large de ${w} : couverture`, await told(await coverOf(image, 480)), '; vignette', await told(await thumbnailOf(image)), '; coin lu', Math.round((4 * v) / px.data.length));
  }
}

async function greys(k: number): Promise<Uint8ClampedArray<ArrayBuffer>> {
  const image = await createImageBitmap(await (await fetch(`./lab/${k}.jpg`)).blob());
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d')!;
  x.drawImage(image, 0, 0, W, H);
  const { data } = x.getImageData(0, 0, W, H);
  const out = new Uint8ClampedArray(W * H);
  for (let i = 0; i < out.length; i++) out[i] = data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114;
  return out;
}

async function run(): Promise<void> {
  await wait(2500);
  updateSettings({ uiLang: 'fr', targetLang: 'fr' });
  const blobs: Blob[] = [];
  for (let k = 1; k <= 8; k++) blobs.push(await sized(k));
  await sizes(blobs).catch((e) => say('échec des tailles', String(e?.stack ?? e)));
  const ch = await createChapter({ title: 'Lame de Lune - Chapitre 1', images: blobs.map((blob, i) => ({ name: `${i + 1}.jpg`, blob })), sourceLang: 'en', targetLang: 'fr', layout: 'comic' });
  for (const p of await getPages(ch.id)) await patchPage(p.id, { status: 'done', bubbles: [] });
  await patchChapter(ch.id, { stats: { done: blobs.length, errors: 0, total: blobs.length } });
  say('départ');
  await wait(12_000);
  location.hash = `#/read/${ch.id}`;
  await until(() => Boolean(document.querySelector('#page-0 img')));
  await wait(3500);
  await photo('noir et blanc');
  if (!document.querySelector('button[aria-label="Plus d’actions"]')) say('pas de bouton ⋯');
  await press('button[aria-label="Plus d’actions"]');
  await wait(900);
  await photo('menu');
  await press('.menu .sheet-item', 'Mettre en couleur');
  say('première page en couleur après', await until(() => Boolean(tints()[0])), 'ms ; tous les aperçus', await until(() => document.querySelectorAll('.palette-page img').length === 15), 'ms de plus');
  await wait(900);
  await photo('palettes');
  for (const name of ['Sakura', 'Néon', 'Froide', 'Naturelle']) {
    const before = tints()[0];
    await press('.palette', name);
    say(name, 'après', await until(() => tints()[0] !== before && Boolean(tints()[0])), 'ms');
    await wait(1200);
    if (name !== 'Naturelle') await photo(name);
  }
  const before = tints()[0];
  await press('.palette-sheet .btn', 'Mélanger');
  say('mélange après', await until(() => tints()[0] !== before && Boolean(tints()[0])), 'ms');
  await wait(2500);
  await photo('mélange');
  await press('.palette-sheet button[aria-label="Fermer"]');
  const since = performance.now();
  for (;;) {
    const all = await getPages(ch.id);
    const last = all.map((p) => p.tint?.layer ?? '');
    const same = all.every((p) => p.tint?.layer && p.tint.luck === all[0].tint?.luck && p.tint.palette === all[0].tint?.palette);
    if (same || performance.now() - since > 90_000) {
      say('toutes les pages en couleur', same, Math.round(performance.now() - since), 'ms après la fermeture ; clarté', await Promise.all(last.map(light)));
      break;
    }
    await wait(50);
  }
  await wait(1500);
  for (const n of [0, 2, 4, 6]) {
    document.getElementById(`page-${n}`)!.scrollIntoView({ block: 'start' });
    await wait(1500);
    await photo(`page ${n + 1}`);
  }
  // Step by step.
  const url = (await import('./assets/tint.bin?url&inline')).default;
  const file = bytesOf(url.slice(url.indexOf(',') + 1));
  const net = new TintNet(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
  for (let k = 1; k <= 4; k++) {
    const grey = new Uint8Array((await greys(k)).buffer);
    await wait(400);
    const a = performance.now();
    const told = net.run(grey, W, H);
    const b = performance.now();
    const cut = new Cut(grey, W, H, told, net.shades);
    const c = performance.now();
    cut.paint({ luck: 119, known: new Float32Array(0) });
    const d = performance.now();
    cut.small({ luck: 119, known: new Float32Array(0), palette: 'neon' });
    say('page', k, 'réseau', Math.round(b - a), 'ms, découpe', Math.round(c - b), 'ms, peinture', Math.round(d - c), 'ms, aperçu', Math.round(performance.now() - d), 'ms');
  }
  for (let k = 1; k <= 4; k++) {
    const g = await greys(k);
    await wait(400);
    const since = performance.now();
    const seen = await seeColours(g, W, H, { luck: 119, known: new Float32Array(0) });
    say('à part, page', k, Math.round(performance.now() - since), 'ms', Boolean(seen));
  }
  say('fini');
}
window.addEventListener('error', (e) => say('erreur', e.message));
window.addEventListener('unhandledrejection', (e) => say('rejet', String(e.reason)));
void run().catch((e) => say('échec', String(e?.stack ?? e)));
