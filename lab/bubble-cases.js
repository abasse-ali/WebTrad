// Drawn pages holding every kind of bubble (runs in the page).
const FONT = (size) => `700 ${size}px "Comic Neue", "Comic Sans MS", sans-serif`;

function canvas(W, H) {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  return c;
}

/** Letters a text on the drawing, and gives the tight box of its lines. */
function letter(g, lines, cx, cy, size, { color = '#111', outline, lh = 1.16, font, outline2, shadow, glow, fade, soft } = {}) {
  g.save();
  g.font = font ?? FONT(size);
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  const total = lines.length * size * lh;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  lines.forEach((line, i) => {
    const y = cy - total / 2 + size * lh * (i + 0.5) + size * 0.33;
    // The same page without its texts: only where they would be is measured.
    if (!globalThis.__blank) {
      g.save();
      g.lineJoin = 'round';
      if (soft) g.filter = `blur(${soft}px)`;
      if (glow) {
        g.shadowColor = glow;
        g.shadowBlur = size * 0.5;
        g.fillStyle = glow;
        for (let k = 0; k < 3; k++) g.fillText(line, cx, y);
      }
      if (shadow) {
        g.fillStyle = shadow;
        g.fillText(line, cx + size * 0.09, y + size * 0.09);
      }
      if (outline2) {
        g.lineWidth = size * 0.42;
        g.strokeStyle = outline2;
        g.strokeText(line, cx, y);
      }
      if (outline) {
        g.lineWidth = size * 0.22;
        g.strokeStyle = outline;
        g.strokeText(line, cx, y);
      }
      if (fade) {
        const t = g.createLinearGradient(0, y - size * 0.8, 0, y);
        t.addColorStop(0, color);
        t.addColorStop(1, fade);
        g.fillStyle = t;
      } else g.fillStyle = color;
      g.fillText(line, cx, y);
      g.restore();
    }
    const m = g.measureText(line);
    x0 = Math.min(x0, cx - m.actualBoundingBoxLeft);
    x1 = Math.max(x1, cx + m.actualBoundingBoxRight);
    y0 = Math.min(y0, y - m.actualBoundingBoxAscent);
    y1 = Math.max(y1, y + m.actualBoundingBoxDescent);
  });
  g.restore();
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function oval(g, x, y, rx, ry, { fill = '#fff', stroke = '#111', lw = 3, tail } = {}) {
  g.save();
  g.fillStyle = fill;
  g.strokeStyle = stroke;
  g.lineWidth = lw;
  g.beginPath();
  if (tail) {
    g.moveTo(x - 18, y + ry * 0.7);
    g.lineTo(x + tail[0], y + ry + tail[1]);
    g.lineTo(x + 18, y + ry * 0.7);
  }
  g.stroke();
  g.fill();
  g.beginPath();
  g.ellipse(x, y, rx, ry, 0, 0, 7);
  g.fill();
  g.stroke();
  if (tail) {
    g.beginPath();
    g.moveTo(x - 16, y + ry * 0.75);
    g.lineTo(x + tail[0], y + ry + tail[1] - 4);
    g.lineTo(x + 16, y + ry * 0.75);
    g.fill();
  }
  g.restore();
}

function spiky(g, x, y, rx, ry, n, depth, { fill = '#fff', stroke = '#111', lw = 3 } = {}) {
  g.save();
  g.beginPath();
  for (let i = 0; i <= n * 2; i++) {
    const a = (i / (n * 2)) * Math.PI * 2;
    const k = i % 2 ? 1 : 1 + depth * (0.7 + 0.6 * Math.abs(Math.sin(i * 7.3)));
    const px = x + Math.cos(a) * rx * k;
    const py = y + Math.sin(a) * ry * k;
    if (i) g.lineTo(px, py);
    else g.moveTo(px, py);
  }
  g.closePath();
  g.fillStyle = fill;
  g.strokeStyle = stroke;
  g.lineWidth = lw;
  g.fill();
  g.stroke();
  g.restore();
}

function box(g, x, y, w, h, r, { fill = '#fff', stroke = '#111', lw = 3 } = {}) {
  g.save();
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  g.fillStyle = fill;
  g.strokeStyle = stroke;
  g.lineWidth = lw;
  g.fill();
  if (lw) g.stroke();
  g.restore();
}

function panel(g, lib, x, y, w, h, kind, seed, who) {
  const c = canvas(w, h);
  const k = c.getContext('2d');
  lib.scene ? lib.scene(k, w, h, kind, seed) : fallback(k, w, h, kind);
  if (who === 'face') lib.face(k, w * 0.5, h * 0.5, Math.min(w, h) / 420, '#ffe0cf', '#3b2140', '#7a4bd6', true);
  if (who === 'hero') lib.hero(k, w * 0.5, h * 0.6, Math.min(w, h) / 380, '#171122', '#ffcf87');
  g.drawImage(c, x, y);
  g.strokeStyle = '#111';
  g.lineWidth = 4;
  g.strokeRect(x, y, w, h);
}
function fallback(k, w, h, kind) {
  const p = { night: ['#1a1446', '#c35ba3'], forge: ['#1b0d14', '#e0662c'], ice: ['#0e2145', '#86c8ec'], sakura: ['#4a1d49', '#f7a8b8'], forest: ['#06281f', '#6bbf87'], arena: ['#2a1208', '#e3a34a'] }[kind];
  const s = k.createLinearGradient(0, 0, w, h);
  s.addColorStop(0, p[0]);
  s.addColorStop(1, p[1]);
  k.fillStyle = s;
  k.fillRect(0, 0, w, h);
  let seed = w * 31 + h;
  for (let i = 0; i < 40; i++) {
    seed = (seed * 16807) % 2147483647;
    const a = seed / 2147483647;
    seed = (seed * 16807) % 2147483647;
    const b = seed / 2147483647;
    k.strokeStyle = `rgba(255,255,255,${0.05 + a * 0.16})`;
    k.lineWidth = 1 + b * 5;
    k.beginPath();
    k.moveTo(a * w, 0);
    k.lineTo(b * w, h);
    k.stroke();
  }
}

export async function drawPages(lib) {
  const pages = [];
  const make = (name, W, H, paper, draw) => {
    if (globalThis.__only && !globalThis.__only.some((o) => name.startsWith(o))) return;
    const c = canvas(W, H);
    const g = c.getContext('2d');
    g.fillStyle = paper;
    g.fillRect(0, 0, W, H);
    const texts = [];
    const say = (nameOf, lines, fr, cx, cy, size, opts = {}) => {
      const b = letter(g, lines, cx, cy, size, opts);
      texts.push({ name: nameOf, text: lines.join(' '), fr, size, ...b, kind: opts.kind, forgotten: opts.forgotten, lost: opts.lost });
    };
    say.add = (nameOf, text, fr, b, size, kind, more = {}) => texts.push({ name: nameOf, text, fr, size, ...b, kind, ...more });
    draw(g, say);
    pages.push({ name, canvas: c, texts });
  };

  make('1-rondes', 800, 1900, '#fff', (g, say) => {
    panel(g, lib, 30, 60, 740, 520, 'night', 3, 'face');
    oval(g, 230, 170, 170, 84, { tail: [60, 40] });
    say('ronde courte', ['WHAT ARE YOU', 'DOING HERE?!'], 'QU’EST-CE QUE TU FABRIQUES ICI ?!', 230, 170, 30);
    oval(g, 600, 470, 130, 74);
    say('ronde petite', ['I SEE...'], 'JE VOIS…', 600, 470, 30);
    panel(g, lib, 30, 660, 740, 560, 'forge', 5, 'hero');
    oval(g, 150, 900, 74, 178);
    say('étroite et haute', ['I', 'DON’T', 'WANT', 'TO DIE', 'IN A', 'PLACE', 'LIKE', 'THIS!'], 'JE NE VEUX SURTOUT PAS MOURIR DANS UN ENDROIT PAREIL !', 150, 900, 29);
    oval(g, 590, 780, 150, 84);
    say('longue traduction', ['IT CAN’T', 'BE HELPED.'], 'ON N’Y PEUT VRAIMENT RIEN, MALHEUREUSEMENT.', 590, 780, 30);
    oval(g, 590, 1130, 160, 60, { fill: '#fdf6e3' });
    say('crème', ['SO THAT WAS IT.'], 'C’ÉTAIT DONC ÇA.', 590, 1130, 27);
    // Without any panel behind: on the white of the page.
    oval(g, 260, 1360, 190, 90, { lw: 2.5 });
    say('sur page blanche', ['MASTER, WE FOUND', 'THE LEGENDARY', 'BLACKSMITH!'], 'MAÎTRE, NOUS AVONS TROUVÉ LE FORGERON LÉGENDAIRE !', 260, 1360, 27);
    say('sans bulle, sur blanc', ['(MY HEART WON’T', 'STOP RACING.)'], '(MON CŒUR N’ARRÊTE PAS DE S’EMBALLER.)', 610, 1380, 26, { kind: 'thought' });
    panel(g, lib, 30, 1500, 740, 360, 'sakura', 8, 'face');
    oval(g, 210, 1590, 150, 74);
    oval(g, 330, 1700, 150, 74);
    g.fillStyle = '#fff';
    g.beginPath();
    g.ellipse(270, 1645, 60, 30, 0.7, 0, 7);
    g.fill();
    say('soudée 1', ['LISTEN TO ME', 'CAREFULLY.'], 'ÉCOUTE-MOI BIEN ATTENTIVEMENT.', 210, 1586, 27);
    say('soudée 2', ['I’LL ONLY SAY', 'IT ONCE.'], 'JE NE LE DIRAI QU’UNE SEULE FOIS.', 330, 1704, 27);
  });

  make('2-cris-et-boites', 800, 1950, '#fff', (g, say) => {
    panel(g, lib, 30, 40, 740, 560, 'arena', 4, 'hero');
    spiky(g, 230, 190, 160, 90, 15, 0.22);
    say('pointue', ['GET OUT', 'OF MY WAY!!'], 'DÉGAGE DE MON CHEMIN !!', 230, 190, 34);
    spiky(g, 600, 480, 110, 62, 12, 0.3);
    say('cri seul', ['MASTER!!'], 'MAÎTRE !!', 600, 480, 34);
    box(g, 60, 640, 680, 92, 4);
    say('boîte narration', ['THE GAME ‘SATISFY’ WAS RELEASED', 'TWO YEARS AGO.'], 'LE JEU « SATISFY » EST SORTI IL Y A MAINTENANT DEUX ANS DE CELA.', 400, 686, 27, { kind: 'narration' });
    panel(g, lib, 30, 780, 740, 520, 'ice', 6, 'face');
    box(g, 60, 810, 330, 120, 0, { fill: '#0d0d12', stroke: '#0d0d12' });
    say('boîte noire', ['I HAD NOTHING', 'LEFT TO LOSE.'], 'JE N’AVAIS PLUS RIEN À PERDRE.', 225, 870, 28, { color: '#fff', kind: 'narration' });
    // A game window: blue, translucent, light border, light letters.
    g.save();
    g.fillStyle = 'rgba(20,60,130,.86)';
    g.fillRect(250, 1060, 480, 200);
    g.strokeStyle = '#8fd3ff';
    g.lineWidth = 4;
    g.strokeRect(258, 1068, 464, 184);
    g.restore();
    say('fenêtre de jeu', ['[YOU HAVE LEVELED UP!]', 'STRENGTH HAS RISEN', 'BY 10 POINTS.'], '[VOUS AVEZ GAGNÉ UN NIVEAU !] LA FORCE A AUGMENTÉ DE 10 POINTS.', 490, 1160, 28, { color: '#eaf7ff', kind: 'sign' });
    panel(g, lib, 30, 1360, 740, 540, 'forest', 7, 'hero');
    say('sur le dessin, contour noir', ['HOW LONG HAS', 'IT BEEN...?'], 'ÇA FAIT COMBIEN DE TEMPS… ?', 220, 1450, 32, { color: '#fff', outline: '#111', kind: 'thought' });
    say('sur le dessin, contour blanc', ['MY BODY WON’T MOVE.'], 'MON CORPS REFUSE DE BOUGER.', 520, 1840, 28, { color: '#111', outline: '#fff', kind: 'thought' });
    oval(g, 610, 1450, 120, 58, { fill: '#e9e9ef', stroke: '#555' });
    say('grise', ['THIS IS BAD.'], 'ÇA SENT MAUVAIS.', 610, 1450, 27);
  });

  make('3-difficiles', 800, 2000, '#101018', (g, say) => {
    panel(g, lib, 20, 40, 680, 520, 'night', 9, 'hero');
    oval(g, 190, 150, 140, 80);
    say('forgeron', ['GRID! BEHIND', 'YOU!'], 'GRID ! DERRIÈRE TOI !', 190, 150, 28);
    oval(g, 540, 460, 128, 66, { fill: '#16161d', stroke: '#d9d9e8' });
    say('bulle noire ronde', ['KNEEL BEFORE', 'ME, HUMAN.'], 'À GENOUX DEVANT MOI, HUMAIN.', 540, 460, 27, { color: '#fff' });
    panel(g, lib, 20, 600, 680, 460, 'sakura', 2, 'face');
    spiky(g, 200, 720, 120, 66, 11, 0.28, { stroke: '#c01d2e', lw: 4 });
    say('cri rouge', ['NO WAY!'], 'IMPOSSIBLE !', 200, 720, 36, { color: '#c01d2e' });
    oval(g, 520, 930, 150, 90);
    say('mot très long', ['UNFORTUNATELY,', 'THAT’S', 'IMPOSSIBLE.'], 'MALHEUREUSEMENT, C’EST RIGOUREUSEMENT IMPOSSIBLE.', 520, 930, 27);
    panel(g, lib, 20, 1110, 680, 420, 'forge', 3, 'hero');
    oval(g, 180, 1220, 120, 60);
    say('nom seul crié', ['PASCAL!'], 'PASCAL !!', 180, 1220, 30);
    oval(g, 520, 1420, 140, 70);
    say('oubliée', ['WAIT FOR ME,', 'PLEASE!'], 'ATTENDS-MOI, S’IL TE PLAÎT !', 520, 1420, 28);
    // Tilted lettering on the drawing.
    g.save();
    g.translate(220, 1450);
    g.rotate(-0.16);
    const tilted = letter(g, ['TODAY I WILL', 'SURPASS YOU.'], 0, 0, 30, { color: '#fff', outline: '#111' });
    g.restore();
    say.add('penché sur le dessin', 'TODAY I WILL SURPASS YOU.', 'AUJOURD’HUI, JE VAIS TE SURPASSER.', { x: 220 - 102, y: 1450 - 48, w: 204, h: 96 }, 30, 'thought');
    panel(g, lib, 20, 1580, 680, 380, 'ice', 12, 'face');
    box(g, 60, 1620, 300, 70, 35);
    say('pilule', ['HMPH. FINE.'], 'HMPF. TRÈS BIEN.', 210, 1655, 28);
    box(g, 380, 1860, 300, 80, 2, { fill: '#f4ecd8', stroke: '#7b6a45' });
    say('panneau', ['ROYAL SMITHY'], 'FORGE ROYALE', 530, 1900, 30, { kind: 'sign' });
  });

  // Texts without any bubble: on the drawing, on characters, on objects.
  make('4-sans-bulle', 800, 2000, '#fff', (g, say) => {
    panel(g, lib, 0, 0, 800, 560, 'night', 3, 'face');
    say('blanc sur le personnage', ['I SWORE THAT DAY...', 'THAT I WOULD NEVER', 'LOSE AGAIN.'], 'CE JOUR-LÀ, J’AI JURÉ… QUE JE NE PERDRAIS PLUS JAMAIS.', 400, 470, 30, { color: '#fff', outline: '#111', kind: 'thought' });
    say('blanc sans contour', ['IS THIS REALLY', 'A GAME?'], 'C’EST VRAIMENT UN JEU ?', 170, 110, 28, { color: '#fff', kind: 'thought' });
    say('noir sur la peau', ['HUH?'], 'HEIN ?', 402, 372, 24, { color: '#111', kind: 'thought' });
    panel(g, lib, 0, 600, 800, 560, 'forest', 7, 'hero');
    // Across the whole width.
    say('toute la largeur', ['AND SO THE LEGEND OF THE BLACKSMITH BEGAN.'], 'ET C’EST AINSI QUE COMMENÇA LA LÉGENDE DU FORGERON.', 400, 660, 32, { color: '#fff', outline: '#111', kind: 'narration' });
    say('noir sur la cape', ['HE’S STRONG...'], 'IL EST FORT…', 400, 940, 30, { color: '#ffdf8a', kind: 'thought' });
    // Two texts very close to each other.
    say('serré 1', ['TOO SLOW.'], 'TROP LENT.', 640, 1040, 30, { color: '#fff', outline: '#111', kind: 'dialogue' });
    say('serré 2', ['WAY TOO SLOW!'], 'BEAUCOUP TROP LENT !', 640, 1076, 30, { color: '#fff', outline: '#111', kind: 'dialogue' });
    panel(g, lib, 0, 1200, 800, 420, 'forge', 3, null);
    // A shop sign, a phone, a book.
    box(g, 60, 1240, 260, 96, 4, { fill: '#5b3a1e', stroke: '#2b1a0c', lw: 6 });
    say('enseigne en bois', ['WEAPON SHOP'], 'ARMURERIE', 190, 1288, 32, { color: '#ffd98a', kind: 'sign' });
    box(g, 420, 1230, 200, 340, 26, { fill: '#15161c', stroke: '#333', lw: 6 });
    say('téléphone', ['MOM:', 'WHERE ARE YOU?', 'DINNER IS READY.'], 'MAMAN : T’ES OÙ ? LE DÎNER EST PRÊT.', 520, 1330, 21, { color: '#e8ecff', kind: 'sign' });
    g.save();
    g.translate(200, 1470);
    g.rotate(0.14);
    box(g, -110, -80, 220, 160, 6, { fill: '#8c1f2d', stroke: '#3d0a12', lw: 5 });
    letter(g, ['BASIC', 'SWORDSMANSHIP'], 0, 0, 24, { color: '#ffe9c0' });
    g.restore();
    say.add('livre penché', 'BASIC SWORDSMANSHIP', 'ESCRIME DE BASE', { x: 200 - 106, y: 1470 - 40, w: 212, h: 80 }, 24, 'sign');
    // White narration on a plain black stretch.
    g.fillStyle = '#000';
    g.fillRect(0, 1640, 800, 360);
    say('narration blanche sur noir', ['THAT WAS THE FIRST TIME', 'I FELT TRUE FEAR.'], 'C’ÉTAIT LA PREMIÈRE FOIS QUE JE RESSENTAIS UNE VRAIE PEUR.', 400, 1720, 30, { color: '#fff', kind: 'narration' });
    say('cri blanc sur noir', ['RUN!!'], 'FUYEZ !!', 400, 1900, 54, { color: '#fff', kind: 'dialogue' });
  });

  // Only light texts, no bubble at all: were such passages read?
  make('5-texte-clair-seul', 800, 1200, '#05050a', (g, say) => {
    panel(g, lib, 0, 300, 800, 600, 'ice', 5, 'hero');
    say('ligne sur noir', ['TEN YEARS AGO,', 'EVERYTHING WAS TAKEN FROM ME.'], 'IL Y A DIX ANS, ON M’A TOUT PRIS.', 400, 150, 29, { color: '#f4f4ff', kind: 'narration' });
    say('pensée sur le dessin', ['I WILL TAKE IT ALL BACK.'], 'JE REPRENDRAI TOUT.', 420, 820, 30, { color: '#fff', outline: '#111', kind: 'thought' });
  });
  // --- pages in the manga format: tall narrow bubbles, one word a line, slanted panels, small letters ---
  /** A slanted panel: its picture cut to a polygon. */
  const slanted = (g, pts, kind, seed, who, at = [0.5, 0.5], k = 1) => {
    const xs = pts.map((q) => q[0]);
    const ys = pts.map((q) => q[1]);
    const [x, y] = [Math.min(...xs), Math.min(...ys)];
    const [w, h] = [Math.max(...xs) - x, Math.max(...ys) - y];
    const c = canvas(w, h);
    const d = c.getContext('2d');
    fallback(d, w, h, kind);
    if (who === 'face') lib.face(d, w * at[0], h * at[1], (Math.min(w, h) / 420) * k, '#ffe0cf', '#5a3a26', '#3a2a20', true);
    if (who === 'hero') lib.hero(d, w * at[0], h * at[1], (Math.min(w, h) / 380) * k, '#171122', '#ffcf87');
    g.save();
    g.beginPath();
    pts.forEach((q, n) => (n ? g.lineTo(...q) : g.moveTo(...q)));
    g.closePath();
    g.clip();
    g.drawImage(c, x, y);
    g.restore();
    g.beginPath();
    pts.forEach((q, n) => (n ? g.lineTo(...q) : g.moveTo(...q)));
    g.closePath();
    g.strokeStyle = '#0a0a0a';
    g.lineWidth = 7;
    g.stroke();
  };
  const inside = (g, pts, draw) => {
    g.save();
    g.beginPath();
    pts.forEach((q, n) => (n ? g.lineTo(...q) : g.moveTo(...q)));
    g.closePath();
    g.clip();
    draw();
    g.restore();
    g.beginPath();
    pts.forEach((q, n) => (n ? g.lineTo(...q) : g.moveTo(...q)));
    g.closePath();
    g.strokeStyle = '#0a0a0a';
    g.lineWidth = 7;
    g.stroke();
  };
  const mangaPage = (name, k, quality) => {
    make(name, Math.round(840 * k), Math.round(1240 * k), '#fff', (g, say0) => {
      g.scale(k, k);
      const say = (n, lines, fr, x, y, size, o = {}) => {
        const b = letter(g, lines, x, y, size, o);
        say0.add(n, lines.join(' '), fr, { x: b.x * k, y: b.y * k, w: b.w * k, h: b.h * k }, size * k, o.kind);
      };
      // A white corner of a slanted panel, open on the drawing: no bubble outline of its own.
      const P1 = [[60, 30], [560, 30], [585, 420], [130, 420]];
      slanted(g, P1, 'sakura', 3, 'face', [0.68, 0.45], 1.05);
      inside(g, P1, () => {
        g.fillStyle = '#fff';
        g.beginPath();
        g.moveTo(40, 20);
        g.lineTo(265, 20);
        g.quadraticCurveTo(292, 210, 270, 430);
        g.lineTo(40, 430);
        g.closePath();
        g.fill();
        g.strokeStyle = '#1a1020';
        g.lineWidth = 2;
        g.stroke();
      });
      say('coin blanc', ['I’LL', 'FORGE', 'YOU', 'AN', 'EVEN', 'BETTER', 'SWORD.'], 'JE VAIS TE FORGER UNE ÉPÉE ENCORE PLUS PUISSANTE.', 188, 215, 27);
      // A tall panel on the right, a tall oval.
      slanted(g, [[600, 30], [805, 30], [805, 420], [622, 420]], 'ice', 5, 'hero', [0.5, 0.72], 1.1);
      oval(g, 712, 150, 62, 108);
      say('ovale haute', ['WHERE', 'HAVE', 'YOU', 'BEEN?'], 'OÙ EST-CE QUE TU ÉTAIS PASSÉ ?', 712, 150, 25);
      // Two narrow bubbles drawn joined, side by side.
      const P2 = [[30, 450], [420, 450], [398, 830], [30, 830]];
      slanted(g, P2, 'forest', 7, 'face', [0.62, 0.62], 1);
      oval(g, 105, 570, 62, 104);
      oval(g, 205, 610, 66, 112);
      g.fillStyle = '#fff';
      g.beginPath();
      g.ellipse(154, 590, 18, 62, 0, 0, 7);
      g.fill();
      say('jumelle gauche', ['DID', 'YOU', 'REALLY', 'THINK'], 'TU CROYAIS VRAIMENT', 100, 566, 24);
      say('jumelle droite', ['I', 'WOULD', 'LET', 'YOU', 'WIN?'], 'QUE JE TE LAISSERAIS GAGNER ?', 210, 614, 24);
      // A small bubble cut by the panel's edge.
      const P3 = [[440, 450], [805, 470], [805, 830], [418, 830]];
      slanted(g, P3, 'ice', 9, 'face', [0.42, 0.6], 1.15);
      inside(g, P3, () => oval(g, 778, 520, 52, 40, { lw: 2.5 }));
      say('petite au bord', ['OKAY?'], 'D’ACCORD ?', 770, 520, 17);
      // An aside beside the face, no bubble, small letters.
      say('aparté', ['(HE’S SO', 'LOUD...)'], '(IL EST TELLEMENT BRUYANT…)', 730, 740, 18, { color: '#111', outline: '#fff', kind: 'thought' });
      // Bubbles cut by the edge of the page, and one half on the white between panels.
      slanted(g, [[0, 860], [500, 860], [470, 1210], [0, 1210]], 'arena', 4, 'hero', [0.62, 0.62], 1);
      oval(g, 32, 1010, 100, 122);
      say('coupée par la page', ['YOU', 'CAN’T', 'STOP', 'ME', 'NOW!'], 'TU NE PEUX PLUS M’ARRÊTER MAINTENANT !', 64, 1010, 25);
      oval(g, 512, 930, 58, 74);
      say('à cheval', ['HURRY', 'UP!'], 'DÉPÊCHE-TOI !', 512, 930, 24);
      slanted(g, [[590, 860], [840, 860], [840, 1210], [560, 1210]], 'forge', 6, 'face', [0.4, 0.55], 1.1);
      oval(g, 770, 1060, 56, 118, { fill: '#ffeef3', stroke: '#b3476f' });
      say('rosée', ['PLEASE', 'LISTEN', 'TO', 'WHAT', 'I', 'SAY.'], 'S’IL TE PLAÎT, ÉCOUTE CE QUE JE DIS.', 770, 1060, 23);
    });
  };
  mangaPage('6-manga', 1);
  mangaPage('7-manga-petit', 0.78);

  // Small open bubbles, whispers, letters tight against the rim, lower case.
  make('8-manga-serre', 840, 1240, '#fff', (g, say) => {
    slanted(g, [[30, 30], [810, 30], [810, 400], [30, 430]], 'night', 3, 'face', [0.5, 0.55], 1.1);
    oval(g, 130, 170, 78, 118);
    say('texte serré contre le bord', ['EVERYONE', 'IS', 'WATCHING', 'US...'], 'TOUT LE MONDE NOUS REGARDE…', 130, 170, 26);
    oval(g, 700, 130, 84, 66);
    say('minuscules', ['Is that', 'really you?'], 'C’est vraiment toi ?', 700, 130, 26);
    oval(g, 690, 320, 70, 60, { lw: 2 });
    say('un mot long', ['SERIOUSLY?'], 'SÉRIEUSEMENT ?', 690, 320, 21);
    slanted(g, [[30, 460], [400, 440], [400, 830], [30, 830]], 'sakura', 11, 'hero', [0.6, 0.6], 1);
    spiky(g, 125, 590, 66, 98, 13, 0.24);
    say('pointue et haute', ['GIVE', 'IT', 'BACK', 'TO', 'ME!!'], 'RENDS-LE-MOI TOUT DE SUITE !!', 125, 590, 26);
    say('sans bulle, étroit', ['WHY', 'IS', 'MY', 'HEART', 'BEATING', 'SO FAST?'], 'POURQUOI MON CŒUR BAT-IL SI VITE ?', 330, 560, 22, { color: '#fff', outline: '#5a2148', kind: 'thought' });
    slanted(g, [[430, 440], [810, 440], [810, 830], [430, 830]], 'forest', 12, 'face', [0.5, 0.5], 1.1);
    box(g, 446, 456, 74, 230, 0, { lw: 2.5 });
    say('case étroite', ['THE', 'NEXT', 'MORN-', 'ING...'], 'LE LENDEMAIN MATIN…', 483, 571, 21, { kind: 'narration' });
    oval(g, 745, 700, 56, 92, { fill: '#fff' });
    say('trois points', ['...', 'UM...', 'SORRY.'], '… EUH… PARDON.', 745, 700, 22);
    slanted(g, [[30, 860], [810, 860], [810, 1210], [30, 1210]], 'arena', 13, 'hero', [0.5, 0.6], 1);
    oval(g, 140, 1000, 70, 110);
    oval(g, 236, 1090, 66, 96);
    say('se touchent 1', ['I', 'KNEW', 'IT WAS', 'YOU.'], 'JE SAVAIS QUE C’ÉTAIT TOI.', 136, 996, 24);
    say('se touchent 2', ['WHO', 'ELSE', 'COULD', 'IT BE?'], 'QUI D’AUTRE, SINON ?', 240, 1094, 24);
    oval(g, 720, 1010, 72, 112);
    say('cri en italique', ['STAY', 'AWAY', 'FROM', 'HIM!!'], 'NE T’APPROCHE PAS DE LUI !!', 720, 1010, 27, { font: 'italic 700 27px "Comic Neue", "Comic Sans MS", sans-serif' });
  });

  // --- what is under the letters: screen tones, hatching, hair, speed lines, walls, soft colours ---
  const dots = (g, x, y, w, h, step, r, ink = '#111', grow = 0) => {
    g.save();
    g.beginPath();
    g.rect(x, y, w, h);
    g.clip();
    g.fillStyle = ink;
    let row = 0;
    for (let yy = y; yy < y + h + step; yy += step / 2, row++)
      for (let xx = x + (row % 2 ? step / 2 : 0); xx < x + w + step; xx += step) {
        const rr = r * (grow ? 0.35 + (grow * (yy - y)) / h : 1);
        g.beginPath();
        g.arc(xx, yy, rr, 0, 7);
        g.fill();
      }
    g.restore();
  };
  const strokes = (g, x, y, w, h, n, ink, width, make) => {
    g.save();
    g.beginPath();
    g.rect(x, y, w, h);
    g.clip();
    g.strokeStyle = ink;
    for (let k = 0; k < n; k++) {
      g.lineWidth = width * (0.5 + ((k * 7919) % 100) / 100);
      g.beginPath();
      make(g, k);
      g.stroke();
    }
    g.restore();
  };
  const frame = (g, x, y, w, h) => {
    g.strokeStyle = '#111';
    g.lineWidth = 4;
    g.strokeRect(x, y, w, h);
  };
  make('9-trames', 840, 1500, '#fff', (g, say) => {
    dots(g, 20, 20, 390, 220, 7, 2.1);
    frame(g, 20, 20, 390, 220);
    say('trame fine, noir liseré blanc', ['I CAN’T', 'LOSE HERE.'], 'JE NE PEUX PAS PERDRE ICI.', 215, 130, 34, { outline: '#fff', kind: 'thought' });
    dots(g, 430, 20, 390, 220, 12, 4.2);
    frame(g, 430, 20, 390, 220);
    say('trame large, blanc liseré noir', ['WHO IS', 'THAT MAN?'], 'QUI EST CET HOMME ?', 625, 130, 34, { color: '#fff', outline: '#111', kind: 'thought' });
    dots(g, 20, 260, 390, 240, 8, 5, '#222', 0.85);
    frame(g, 20, 260, 390, 240);
    say('trame en dégradé', ['TEN YEARS', 'LATER...'], 'DIX ANS PLUS TARD…', 215, 380, 34, { outline: '#fff', kind: 'narration' });
    strokes(g, 430, 260, 390, 240, 70, '#111', 1.6, (c, k) => {
      c.moveTo(430 + k * 9 - 200, 500);
      c.lineTo(430 + k * 9 + 40, 260);
    });
    frame(g, 430, 260, 390, 240);
    say('hachures', ['SOMETHING', 'IS WRONG.'], 'QUELQUE CHOSE NE VA PAS.', 625, 380, 32, { outline: '#fff', kind: 'thought' });
    g.fillStyle = '#17151d';
    g.fillRect(20, 520, 390, 260);
    strokes(g, 20, 520, 390, 260, 46, '#8d8798', 2, (c, k) => {
      c.moveTo(20 + k * 11, 510);
      c.bezierCurveTo(60 + k * 9, 600, -10 + k * 12, 690, 40 + k * 8, 800);
    });
    frame(g, 20, 520, 390, 260);
    say('sur les cheveux', ['DON’T TURN', 'AROUND.'], 'NE TE RETOURNE PAS.', 215, 650, 34, { color: '#fff', outline: '#17151d', kind: 'dialogue' });
    strokes(g, 430, 520, 390, 260, 90, '#111', 1.8, (c, k) => {
      const a = (k / 90) * Math.PI * 2;
      c.moveTo(625 + Math.cos(a) * (70 + ((k * 37) % 40)), 650 + Math.sin(a) * (50 + ((k * 53) % 34)));
      c.lineTo(625 + Math.cos(a) * 420, 650 + Math.sin(a) * 420);
    });
    frame(g, 430, 520, 390, 260);
    say('lignes de vitesse', ['TAKE THIS!!'], 'PRENDS ÇA !!', 625, 740, 38, { outline: '#fff', kind: 'dialogue' });
    // A brick wall, a wooden floor.
    g.fillStyle = '#b98a6b';
    g.fillRect(20, 800, 800, 220);
    for (let r = 0; r < 8; r++)
      for (let c = -1; c < 13; c++) {
        g.fillStyle = `hsl(${14 + ((r * 5 + c * 3) % 6)},42%,${44 + ((r * 13 + c * 7) % 9)}%)`;
        g.fillRect(24 + c * 66 + (r % 2 ? 33 : 0), 804 + r * 27, 60, 22);
      }
    frame(g, 20, 800, 800, 220);
    say('mur de briques', ['THE CAPITAL,', 'THAT SAME EVENING'], 'LA CAPITALE, LE MÊME SOIR', 420, 910, 34, { color: '#fff', outline: '#111', kind: 'narration' });
    // A hard edge between two tones, letters across.
    g.fillStyle = '#d9d9de';
    g.fillRect(20, 1040, 800, 200);
    g.fillStyle = '#2a2a33';
    g.beginPath();
    g.moveTo(20, 1240);
    g.lineTo(330, 1040);
    g.lineTo(560, 1040);
    g.lineTo(420, 1240);
    g.fill();
    dots(g, 560, 1040, 260, 200, 8, 2.4, '#444');
    frame(g, 20, 1040, 800, 200);
    say('à travers deux tons', ['THIS IS WHERE', 'IT ALL BEGINS.'], 'C’EST ICI QUE TOUT COMMENCE.', 420, 1140, 38, { color: '#fff', outline: '#111', kind: 'thought' });
    // Plain black letters straight on a light tone.
    dots(g, 20, 1260, 800, 220, 7, 1.5, '#666');
    frame(g, 20, 1260, 800, 220);
    say('noir sans contour sur trame', ['I WONDER WHAT', 'SHE IS THINKING.'], 'JE ME DEMANDE À QUOI ELLE PENSE.', 420, 1370, 34, { kind: 'thought' });
  });

  make('10-couleurs', 840, 1700, '#fff', (g, say) => {
    const sky = (x, y, w, h, stops) => {
      const t = g.createLinearGradient(x, y, x + w * 0.3, y + h);
      stops.forEach((c, k) => t.addColorStop(k / (stops.length - 1), c));
      g.fillStyle = t;
      g.fillRect(x, y, w, h);
    };
    sky(20, 20, 800, 260, ['#24335f', '#7a5a96', '#f2a28b', '#ffe0b0']);
    for (let k = 0; k < 14; k++) {
      g.fillStyle = `rgba(255,240,220,${0.08 + (k % 4) * 0.05})`;
      g.beginPath();
      g.arc(60 + ((k * 137) % 740), 40 + ((k * 71) % 220), 14 + ((k * 13) % 34), 0, 7);
      g.fill();
    }
    say('lueur sur un ciel', ['ONCE UPON A TIME,', 'THERE WAS A KING.'], 'IL ÉTAIT UNE FOIS UN ROI.', 420, 150, 36, { color: '#fff', glow: '#3a2a66', kind: 'narration' });
    sky(20, 300, 390, 260, ['#f6d8c8', '#e9b79f', '#c98a72']);
    g.fillStyle = '#5b2b22';
    g.beginPath();
    g.ellipse(120, 400, 60, 90, 0.4, 0, 7);
    g.fill();
    say('deux contours', ['NOT', 'TODAY!'], 'PAS AUJOURD’HUI !', 215, 430, 46, { color: '#ffd84a', outline: '#7a1010', outline2: '#fff', kind: 'dialogue' });
    sky(430, 300, 390, 260, ['#0c3b3a', '#2f8f7a', '#c9efb8']);
    strokes(g, 430, 300, 390, 260, 24, 'rgba(240,255,220,.35)', 5, (c, k) => {
      c.moveTo(430 + k * 18, 300);
      c.quadraticCurveTo(500 + k * 14, 430, 420 + k * 19, 570);
    });
    say('ombre portée', ['LOOK UP', 'THERE...'], 'REGARDE LÀ-HAUT…', 625, 430, 40, { color: '#fff', shadow: '#0a2020', kind: 'dialogue' });
    sky(20, 580, 800, 260, ['#1a0f2e', '#3b1d5e', '#8e3b8a']);
    for (let k = 0; k < 60; k++) {
      g.fillStyle = `rgba(255,255,255,${0.3 + (k % 5) * 0.14})`;
      g.beginPath();
      g.arc(30 + ((k * 211) % 780), 590 + ((k * 97) % 240), 1 + (k % 3) * 0.8, 0, 7);
      g.fill();
    }
    say('lettres en dégradé', ['THE FINAL BOSS', 'HAS APPEARED'], 'LE BOSS FINAL EST APPARU', 420, 710, 44, { color: '#fff3b0', fade: '#ff8a2a', outline: '#2a0a1a', kind: 'sign' });
    panel(g, lib, 20, 860, 800, 400, 'sakura', 21, 'face');
    say('noir sur un visage', ['WHAT IS THIS', 'FEELING?'], 'C’EST QUOI, CETTE SENSATION ?', 420, 1170, 32, { color: '#111', outline: '#fff', kind: 'thought' });
    panel(g, lib, 20, 1280, 800, 400, 'forge', 22, 'hero');
    say('petit et flou', ['I MUST NOT LET HIM NOTICE', 'THAT I AM AFRAID.'], 'IL NE DOIT PAS VOIR QUE J’AI PEUR.', 420, 1340, 21, { color: '#fff', soft: 0.7, kind: 'thought' });
    say('sur la cape et le ciel', ['YOU SHOULD NOT', 'HAVE COME BACK.'], 'TU N’AURAIS PAS DÛ REVENIR.', 420, 1580, 36, { color: '#fff', outline: '#3a1020', kind: 'dialogue' });
  });

  // Bubbles that are not of one plain colour: shaded, toned, with a watermark, a system window.
  make('11-ombres', 840, 1500, '#fff', (g, say) => {
    const shaded = (x, y, rx, ry, stops, stroke = '#111') => {
      const t = g.createLinearGradient(x, y - ry, x, y + ry);
      stops.forEach((c, k) => t.addColorStop(k / (stops.length - 1), c));
      oval(g, x, y, rx, ry, { fill: t, stroke });
    };
    const within = (x, y, rx, ry, draw) => {
      g.save();
      g.beginPath();
      g.ellipse(x, y, rx - 2, ry - 2, 0, 0, 7);
      g.clip();
      draw();
      g.restore();
    };
    panel(g, lib, 20, 20, 800, 440, 'night', 31, 'face');
    shaded(220, 130, 170, 90, ['#ffffff', '#f4f1fb', '#b9a9dc']);
    say('dégradé dans la bulle', ['DO YOU REMEMBER', 'THAT DAY?'], 'TU TE SOUVIENS DE CE JOUR-LÀ ?', 220, 130, 30);
    oval(g, 620, 140, 170, 96);
    within(620, 140, 170, 96, () => dots(g, 450, 140, 340, 100, 7, 1.7, '#777'));
    say('trame dans la bulle', ['I’M STARTING TO', 'FEEL DIZZY...'], 'JE COMMENCE À AVOIR LA TÊTE QUI TOURNE…', 620, 140, 30);
    shaded(230, 360, 180, 80, ['#3a1f5c', '#1a0f2e', '#05030a'], '#c8a6ff');
    say('bulle sombre en dégradé', ['KNEEL BEFORE', 'YOUR KING.'], 'À GENOUX DEVANT TON ROI.', 230, 360, 30, { color: '#fff' });
    shaded(620, 360, 170, 78, ['#ffd9d0', '#ff9c8a', '#e2503f'], '#7a1010');
    say('colère en dégradé', ['HOW DARE', 'YOU?!'], 'COMMENT OSES-TU ?!', 620, 360, 36);
    panel(g, lib, 20, 490, 800, 460, 'ice', 32, 'hero');
    // A system window: its own light, a border, lines behind.
    g.save();
    const t = g.createLinearGradient(60, 520, 780, 720);
    t.addColorStop(0, 'rgba(18,40,92,.94)');
    t.addColorStop(1, 'rgba(38,120,190,.9)');
    g.fillStyle = t;
    g.fillRect(60, 520, 720, 190);
    g.strokeStyle = '#a9e4ff';
    g.lineWidth = 3;
    g.strokeRect(60, 520, 720, 190);
    g.restore();
    say('fenêtre système', ['[HIDDEN QUEST UNLOCKED]', 'DEFEAT THE GUARDIAN ALONE', 'BEFORE SUNRISE.'], '[QUÊTE CACHÉE DÉBLOQUÉE] TERRASSEZ LE GARDIEN SEUL AVANT L’AUBE.', 420, 615, 30, { color: '#eafaff', glow: '#4fc3ff', kind: 'narration' });
    oval(g, 420, 840, 220, 84);
    within(420, 840, 220, 84, () => strokes(g, 200, 750, 440, 180, 24, 'rgba(120,120,130,.45)', 1.4, (c, k) => {
      c.moveTo(180 + k * 24, 930);
      c.lineTo(240 + k * 24, 750);
    }));
    say('hachures dans la bulle', ['SOMETHING ABOUT HIM', 'FEELS OFF...'], 'QUELQUE CHOSE CLOCHE CHEZ LUI…', 420, 840, 30);
    // A tall panel in tones, narration straight on it, dark to light.
    const f = g.createLinearGradient(0, 980, 0, 1470);
    f.addColorStop(0, '#0b0b10');
    f.addColorStop(1, '#e9e9ee');
    g.fillStyle = f;
    g.fillRect(20, 980, 800, 490);
    dots(g, 20, 1240, 800, 230, 6, 1.4, 'rgba(20,20,30,.5)');
    frame(g, 20, 980, 800, 490);
    say('blanc en haut du dégradé', ['SINCE THEN,', 'NOBODY HAS SEEN HIM.'], 'DEPUIS, PERSONNE NE L’A REVU.', 420, 1070, 34, { color: '#fff', kind: 'narration' });
    say('noir en bas du dégradé', ['BUT I KNOW', 'HE IS ALIVE.'], 'MAIS JE SAIS QU’IL EST VIVANT.', 420, 1370, 34, { outline: '#fff', kind: 'narration' });
  });
  return pages;
}
