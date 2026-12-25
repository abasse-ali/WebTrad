// Drawn pages and covers for the screenshots (runs in the page): no real manhwa is used.
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const PALETTES = {
  night: ['#1a1446', '#4b2a8c', '#c35ba3', '#ffd9a0'],
  forge: ['#1b0d14', '#6e1f1f', '#e0662c', '#ffd27a'],
  forest: ['#06281f', '#0f5b48', '#6bbf87', '#eaf7c6'],
  ice: ['#0e2145', '#2c62a8', '#86c8ec', '#f3fbff'],
  sakura: ['#4a1d49', '#b3497f', '#f7a8b8', '#fff1ea'],
  arena: ['#2a1208', '#8a4b1d', '#e3a34a', '#fff0c7'],
};

function sky(g, W, H, p) {
  const s = g.createLinearGradient(0, 0, 0, H);
  s.addColorStop(0, p[0]);
  s.addColorStop(0.45, p[1]);
  s.addColorStop(0.8, p[2]);
  s.addColorStop(1, p[3]);
  g.fillStyle = s;
  g.fillRect(0, 0, W, H);
}

function moon(g, x, y, r, color) {
  const glow = g.createRadialGradient(x, y, r * 0.4, x, y, r * 3.2);
  glow.addColorStop(0, 'rgba(255,250,235,.75)');
  glow.addColorStop(1, 'rgba(255,250,235,0)');
  g.fillStyle = glow;
  g.fillRect(x - r * 4, y - r * 4, r * 8, r * 8);
  g.fillStyle = color;
  g.beginPath();
  g.arc(x, y, r, 0, 7);
  g.fill();
}

function stars(g, W, H, rand, n) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = `rgba(255,255,255,${0.2 + rand() * 0.7})`;
    const s = 0.6 + rand() * 2.2;
    g.fillRect(rand() * W, rand() * H * 0.55, s, s);
  }
}

function ridge(g, W, H, base, amp, color, rand) {
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(0, H);
  let y = base;
  for (let x = 0; x <= W; x += W / 14) {
    y = base + (rand() - 0.5) * amp;
    g.lineTo(x, y);
  }
  g.lineTo(W, H);
  g.fill();
}

function city(g, W, H, base, color, rand, light) {
  let x = -20;
  while (x < W + 20) {
    const w = 38 + rand() * 70;
    const h = 90 + rand() * H * 0.28;
    g.fillStyle = color;
    g.fillRect(x, base - h, w, H - base + h);
    g.beginPath();
    g.moveTo(x, base - h);
    g.lineTo(x + w / 2, base - h - 30 - rand() * 60);
    g.lineTo(x + w, base - h);
    g.fill();
    g.fillStyle = light;
    for (let i = 0; i < 10; i++) if (rand() > 0.55) g.fillRect(x + 7 + rand() * (w - 18), base - h + 16 + rand() * (h - 20), 5, 9);
    x += w + rand() * 12;
  }
}

/** A hero seen from behind or from the side: cape, spiky hair, a sword. */
export function hero(g, x, y, s, color, rim, sword = true) {
  g.save();
  g.translate(x, y);
  g.scale(s, s);
  g.fillStyle = color;
  g.strokeStyle = rim;
  g.lineWidth = 3 / s;
  // cape
  g.beginPath();
  g.moveTo(-30, -96);
  g.bezierCurveTo(-90, -40, -120, 60, -96, 118);
  g.bezierCurveTo(-60, 96, -30, 128, 0, 112);
  g.bezierCurveTo(36, 130, 64, 96, 88, 120);
  g.bezierCurveTo(112, 40, 74, -52, 30, -96);
  g.closePath();
  g.fill();
  g.stroke();
  // shoulders and head
  g.beginPath();
  g.ellipse(0, -84, 44, 26, 0, 0, 7);
  g.fill();
  g.beginPath();
  g.arc(0, -128, 24, 0, 7);
  g.fill();
  // hair
  g.beginPath();
  g.moveTo(-28, -120);
  for (const [a, b] of [[-40, -140], [-26, -146], [-30, -168], [-10, -156], [2, -178], [12, -156], [32, -166], [26, -144], [42, -134], [28, -118]]) g.lineTo(a, b);
  g.closePath();
  g.fill();
  g.stroke();
  // legs
  g.fillRect(-22, 100, 17, 74);
  g.fillRect(6, 100, 17, 74);
  if (sword) {
    g.save();
    g.rotate(0.62);
    g.fillStyle = rim;
    g.fillRect(-4, -210, 8, 170);
    g.fillStyle = color;
    g.fillRect(-20, -46, 40, 8);
    g.fillRect(-4, -40, 8, 30);
    g.restore();
  }
  g.restore();
}

export function face(g, x, y, s, skin, hair, eyes, long) {
  g.save();
  g.translate(x, y);
  g.scale(s, s);
  g.fillStyle = hair;
  if (long) {
    g.beginPath();
    g.moveTo(-78, -40);
    g.bezierCurveTo(-120, 60, -100, 170, -70, 220);
    g.lineTo(78, 220);
    g.bezierCurveTo(110, 150, 120, 50, 78, -40);
    g.fill();
  }
  g.fillStyle = skin;
  g.fillRect(-20, 60, 40, 60);
  g.beginPath();
  g.moveTo(-62, -30);
  g.bezierCurveTo(-64, 40, -34, 84, 0, 98);
  g.bezierCurveTo(34, 84, 64, 40, 62, -30);
  g.bezierCurveTo(50, -90, -50, -90, -62, -30);
  g.fill();
  g.fillStyle = hair;
  g.beginPath();
  g.moveTo(-74, 6);
  for (const [a, b] of [[-86, -60], [-60, -104], [-20, -122], [30, -120], [70, -94], [84, -50], [74, 8], [60, -34], [40, -14], [30, -48], [6, -10], [-8, -50], [-30, -8], [-44, -44], [-60, -10]]) g.lineTo(a, b);
  g.closePath();
  g.fill();
  for (const d of [-1, 1]) {
    g.fillStyle = '#fff';
    g.beginPath();
    g.ellipse(d * 28, 14, 16, 10, 0, 0, 7);
    g.fill();
    g.fillStyle = eyes;
    g.beginPath();
    g.arc(d * 28, 14, 8, 0, 7);
    g.fill();
    g.strokeStyle = hair;
    g.lineWidth = 5;
    g.beginPath();
    g.moveTo(d * 12, 0);
    g.lineTo(d * 46, -6);
    g.stroke();
  }
  g.strokeStyle = '#7a3b32';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(-14, 62);
  g.quadraticCurveTo(0, 68, 16, 60);
  g.stroke();
  g.fillStyle = hair;
  g.beginPath();
  g.moveTo(-120, 240);
  g.bezierCurveTo(-110, 130, -60, 116, -20, 112);
  g.lineTo(0, 136);
  g.lineTo(20, 112);
  g.bezierCurveTo(60, 116, 110, 130, 120, 240);
  g.fill();
  g.restore();
}

function sparks(g, W, H, rand, color) {
  for (let i = 0; i < 120; i++) {
    g.fillStyle = color;
    g.globalAlpha = rand();
    const s = 1 + rand() * 4;
    g.beginPath();
    g.arc(rand() * W, rand() * H, s, 0, 7);
    g.fill();
  }
  g.globalAlpha = 1;
}

function speed(g, x, y, W, H, rand, color) {
  g.strokeStyle = color;
  for (let i = 0; i < 70; i++) {
    const a = rand() * Math.PI * 2;
    const r = 150 + rand() * 60;
    g.lineWidth = 1 + rand() * 5;
    g.globalAlpha = 0.25 + rand() * 0.6;
    g.beginPath();
    g.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    g.lineTo(x + Math.cos(a) * (W + H), y + Math.sin(a) * (W + H));
    g.stroke();
  }
  g.globalAlpha = 1;
}

function scene(g, W, H, kind, seed) {
  const p = PALETTES[kind];
  const rand = rng(seed);
  sky(g, W, H, p);
  if (kind === 'night' || kind === 'ice') {
    stars(g, W, H, rand, 160);
    moon(g, W * (0.3 + rand() * 0.4), H * 0.26, W * 0.12, '#fff6df');
    ridge(g, W, H, H * 0.62, H * 0.12, p[1], rand);
    city(g, W, H, H * 0.8, p[0], rand, 'rgba(255,214,140,.9)');
  } else if (kind === 'forge' || kind === 'arena') {
    moon(g, W * 0.5, H * 0.42, W * 0.18, p[3]);
    ridge(g, W, H, H * 0.66, H * 0.16, p[1], rand);
    ridge(g, W, H, H * 0.8, H * 0.1, p[0], rand);
    sparks(g, W, H, rand, '#ffd27a');
  } else {
    moon(g, W * 0.68, H * 0.24, W * 0.1, '#fffbe9');
    ridge(g, W, H, H * 0.55, H * 0.14, p[2], rand);
    ridge(g, W, H, H * 0.68, H * 0.14, p[1], rand);
    ridge(g, W, H, H * 0.84, H * 0.08, p[0], rand);
    if (kind === 'sakura') sparks(g, W, H, rand, '#ffe3ea');
  }
  return { p, rand };
}

const canvasOf = (W, H) => {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  return c;
};
const blobOf = (c, q = 0.86) => new Promise((done) => c.toBlob(done, 'image/jpeg', q));

export async function cover(title, kind, seed, who) {
  const c = canvasOf(600, 800);
  const g = c.getContext('2d');
  const { p } = scene(g, 600, 800, kind, seed);
  if (who === 'face') face(g, 300, 390, 1.9, '#ffe0cf', p[0], p[2], true);
  else hero(g, 300, 500, 1.55, p[0], p[3]);
  const shade = g.createLinearGradient(0, 470, 0, 800);
  shade.addColorStop(0, 'rgba(0,0,0,0)');
  shade.addColorStop(1, 'rgba(0,0,0,.72)');
  g.fillStyle = shade;
  g.fillRect(0, 470, 600, 330);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.font = '900 64px "Arial Black", Impact, sans-serif';
  const words = title.toUpperCase().split(' ');
  const lines = [];
  for (const w of words) {
    const last = lines[lines.length - 1];
    if (last && g.measureText(last + ' ' + w).width < 540) lines[lines.length - 1] = last + ' ' + w;
    else lines.push(w);
  }
  lines.forEach((l, i) => g.fillText(l, 300, 745 - (lines.length - 1 - i) * 62));
  return blobOf(c);
}

function bubble(g, x, y, w, h, lines, tail, size = 34) {
  g.fillStyle = '#fff';
  g.strokeStyle = '#17131f';
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(x + w * 0.42, y + h * 0.86);
  g.lineTo(x + w * 0.5 + tail, y + h + 46);
  g.lineTo(x + w * 0.58, y + h * 0.86);
  g.fill();
  g.stroke();
  g.beginPath();
  g.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, 7);
  g.fill();
  g.stroke();
  g.fillStyle = '#fff';
  g.beginPath();
  g.moveTo(x + w * 0.43, y + h * 0.86);
  g.lineTo(x + w * 0.5 + tail * 0.9, y + h + 34);
  g.lineTo(x + w * 0.57, y + h * 0.86);
  g.fill();
  g.fillStyle = '#17131f';
  g.font = `700 ${size}px "Comic Neue", "Comic Sans MS", sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const lh = size * 1.12;
  lines.forEach((l, i) => g.fillText(l, x + w / 2, y + h / 2 + (i - (lines.length - 1) / 2) * lh));
}

function box(g, x, y, w, h, lines, size = 30) {
  g.fillStyle = '#fffdf6';
  g.strokeStyle = '#17131f';
  g.lineWidth = 4;
  g.fillRect(x, y, w, h);
  g.strokeRect(x, y, w, h);
  g.fillStyle = '#17131f';
  g.font = `700 ${size}px "Comic Neue", "Comic Sans MS", sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const lh = size * 1.12;
  lines.forEach((l, i) => g.fillText(l, x + w / 2, y + h / 2 + (i - (lines.length - 1) / 2) * lh));
}

/** The pages of a chapter with their bubbles (English drawn, French as the translation). */
export async function chapterPages() {
  const out = [];
  const W = 800;
  const H = 1400;
  const page = async (draw, bubbles) => {
    const c = canvasOf(W, H);
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, W, H);
    draw(g);
    const list = bubbles.map((b, i) => ({
      x: b.t[0],
      y: b.t[1],
      w: b.t[2],
      h: b.t[3],
      area: { x: b.a[0], y: b.a[1], w: b.a[2], h: b.a[3] },
      original: b.en,
      translation: b.fr,
      confidence: 95,
      fontSize: b.size ?? 24,
      fill: b.fill ?? '#ffffff',
      color: '#17131f',
      speaker: b.who,
      gender: b.g,
      kind: b.kind ?? 'dialogue',
      n: i,
    }));
    out.push({ blob: await blobOf(c, 0.9), bubbles: list });
  };
  const panel = (g, x, y, w, h, kind, seed, more) => {
    g.save();
    g.beginPath();
    g.rect(x, y, w, h);
    g.clip();
    g.translate(x, y);
    const s = scene(g, w, h, kind, seed);
    more?.(s, w, h);
    g.restore();
    g.strokeStyle = '#17131f';
    g.lineWidth = 6;
    g.strokeRect(x, y, w, h);
  };
  await page(
    (g) => {
      panel(g, 40, 60, 720, 760, 'night', 7, (s, w, h) => hero(g, w * 0.6, h * 0.68, 1.5, '#120d2e', '#ffd9a0'));
      box(g, 40, 90, 430, 120, ['REIDAN, THE CITY', 'NOBODY COULD TAKE.']);
      panel(g, 40, 880, 720, 460, 'forge', 11, (s, w, h) => face(g, w * 0.68, h * 0.46, 1.6, '#ffd9c2', '#241019', '#e0662c', false));
      bubble(g, 70, 900, 340, 200, ["I'LL FORGE IT", 'TONIGHT.'], 90);
    },
    [
      { t: [70, 118, 370, 64], a: [52, 100, 406, 100], en: 'REIDAN, THE CITY NOBODY COULD TAKE.', fr: 'REIDAN, LA VILLE QUE PERSONNE N’A PU PRENDRE.', fill: '#fffdf6', who: 'narrator', kind: 'narration' },
      { t: [110, 962, 262, 76], a: [112, 926, 256, 148], en: "I'LL FORGE IT TONIGHT.", fr: 'JE LA FORGERAI CETTE NUIT.', who: 'Grid', g: 'male' },
    ],
  );
  await page(
    (g) => {
      panel(g, 40, 60, 720, 560, 'sakura', 21, (s, w, h) => face(g, w * 0.32, h * 0.5, 1.7, '#ffe4d8', '#5b1f52', '#b3497f', true));
      bubble(g, 400, 110, 330, 200, ['ARE YOU', 'REALLY READY?'], -90);
      panel(g, 40, 680, 720, 660, 'arena', 31, (s, w, h) => {
        speed(g, w * 0.5, h * 0.52, w, h, s.rand, '#fff3d6');
        hero(g, w * 0.5, h * 0.58, 1.55, '#1c0d06', '#ffe0a0');
      });
      bubble(g, 70, 720, 330, 200, ['OF COURSE', 'I AM!'], 80, 40);
    },
    [
      { t: [440, 172, 250, 76], a: [440, 136, 250, 148], en: 'ARE YOU REALLY READY?', fr: 'TU ES VRAIMENT PRÊT ?', who: 'Irene', g: 'female' },
      { t: [115, 776, 240, 88], a: [110, 746, 250, 148], en: 'OF COURSE I AM!', fr: 'BIEN SÛR QUE OUI !', who: 'Grid', g: 'male', size: 30 },
    ],
  );
  await page(
    (g) => {
      panel(g, 40, 60, 720, 1280, 'ice', 44, (s, w, h) => hero(g, w * 0.42, h * 0.6, 2.3, '#0a1733', '#cdeeff'));
      bubble(g, 390, 200, 340, 210, ['THEN LET US', 'BEGIN.'], -110);
      bubble(g, 90, 1080, 330, 200, ['OPEN THE', 'GATES!'], 40, 38);
    },
    [
      { t: [430, 262, 260, 80], a: [432, 228, 256, 154], en: 'THEN LET US BEGIN.', fr: 'ALORS COMMENÇONS.', who: 'Piaro', g: 'male' },
      { t: [140, 1138, 230, 84], a: [130, 1106, 250, 148], en: 'OPEN THE GATES!', fr: 'OUVREZ LES PORTES !', who: 'Grid', g: 'male', size: 28 },
    ],
  );
  await page(
    (g) => {
      panel(g, 40, 60, 720, 620, 'forest', 52, (s, w, h) => hero(g, w * 0.7, h * 0.72, 1.2, '#04201a', '#eaf7c6'));
      panel(g, 40, 740, 720, 600, 'night', 61, (s, w, h) => face(g, w * 0.64, h * 0.52, 1.8, '#ffe0cf', '#1a1446', '#4b2a8c', false));
      bubble(g, 70, 800, 340, 200, ['TO BE', 'CONTINUED…'], 70);
    },
    [{ t: [115, 862, 250, 76], a: [112, 826, 256, 148], en: 'TO BE CONTINUED…', fr: 'À SUIVRE…', who: 'Grid', g: 'male' }],
  );
  return out;
}
