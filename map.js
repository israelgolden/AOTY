/* The map. Land is computed from the positions in albums.json, so moving an album or adding
   one redraws the coastline by itself. Each record owns the land nearest to it, sized by its
   running time and, once visited, coloured by its cover. */
(() => {
'use strict';
const { title, year, playlists, islands, places: P, crossings } = DATA;
const $ = id => document.getElementById(id);
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const W = 1020, H = 1500;
const INK = '#17384a', GUIDE = '#b0126f';
const by = Object.fromEntries(P.map((p, i) => [p.id, i]));
const d2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/* ---- the named sea crossings ---- */
const routes = crossings.map(([a, b]) => ({ a: by[a], b: by[b] }));

/* ---- islands: where they are and what is on them ---- */
const ISLES = {};
for (const k in islands) {
  const all = P.map((_, i) => i).filter(i => P[i].island === k); if (!all.length) continue;
  ISLES[k] = { ...islands[k], all, x: all.reduce((t, i) => t + P[i].x, 0) / all.length, y: all.reduce((t, i) => t + P[i].y, 0) / all.length };
}
const reached = k => ISLES[k].all.some(i => visited.has(i));
/* where a ship from i would land on island k: the nearest place not yet visited */
const landing = (i, k) => [...ISLES[k].all].sort((a, b) => visited.has(a) - visited.has(b) || d2(P[i], P[a]) - d2(P[i], P[b]))[0];

/* ---- progress, remembered between visits ---- */
const KEY = 'album-map-2026';
let visited = new Set(), here = -1, teaser = false;   // teaser: the opening view, all land in colour
try { const s = JSON.parse(localStorage.getItem(KEY)); if (s) { visited = new Set(s.v.map(k => by[k]).filter(i => i >= 0)); here = by[s.h] ?? -1; } } catch (e) {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ v: [...visited].map(i => P[i].id), h: P[here]?.id })); } catch (e) {} };

/* ---- terrain ---- */
const hash = (x, y) => { let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) | 0; n = Math.imul(n ^ n >>> 13, 1274126177); return ((n ^ n >>> 16) >>> 0) / 4294967296; };
P.forEach((p, i) => {
  p.r = Math.max(26, Math.min(68, 8.2 * Math.sqrt(p.mins || 35)));
  const sw = p.sw || '8fa9a0'.repeat(144);
  p.px = new Uint8Array(sw.length / 2).map((_, k) => parseInt(sw.substr(k * 2, 2), 16));
  const mid = [0, 1, 2].map(c => { let t = 0; for (let k = c; k < p.px.length; k += 3) t += p.px[k]; return Math.round(t / (p.px.length / 3)); });
  p.mean = `rgb(${mid})`;
});
const PAD = 46;                            // margin round a record's land for the shallows
const tile = P.map(() => null), shown = P.map((_, i) => visited.has(i) ? 1 : 0), rise = P.map(() => 1);
const thumbs = P.map(p => { const im = new Image(); im.onload = () => wake(); im.src = `thumb/${p.id}.jpg`; return im; });

/* ---- sailing: a ship goes round the land, not over it ---- */
const CELL = 20, GW = Math.ceil(W / CELL) + 1, GH = Math.ceil(H / CELL) + 1;
/* the same coastline the workers draw (see terrain.js), sampled coarsely so the ship knows where it is */
const noise = (x, y) => { const i = Math.floor(x), j = Math.floor(y), s = t => t * t * (3 - 2 * t), u = s(x - i), v = s(y - j); return (hash(i, j) * (1 - u) + hash(i + 1, j) * u) * (1 - v) + (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v; };
const fbm = (x, y) => noise(x, y) * .55 + noise(x * 2.1 + 9, y * 2.1 + 4) * .28 + noise(x * 4.3 + 3, y * 4.3 + 8) * .17;
function height(x, y) {
  const X = x + (fbm(x / 34, y / 34) - .5) * 44, Y = y + (fbm(x / 34 + 50, y / 34 + 20) - .5) * 44, sum = {}; let best = -9;
  for (const p of P) { const l = 1 - Math.hypot(p.x - X, p.y - Y) / p.r; if (l > best) best = l; if (l > -1.2) sum[p.island] = (sum[p.island] || 0) + ((l + 1.2) / 2.2) ** 3; }
  for (const k in sum) best = Math.max(best, Math.cbrt(sum[k]) * 2.2 - 1.2);
  return best;
}
const FINE = 10, LW = W / FINE + 1, LH = H / FINE + 1;
const land = Uint8Array.from({ length: LW * LH }, (_, k) => height((k % LW) * FINE, (k / LW | 0) * FINE) > -.05 ? 1 : 0);
/* how much of a ship floating at x,y would be covering land: 0 is open water */
const aground = (x, y) => { let t = 0; for (let v = -4; v <= 1; v++) for (let u = -3; u <= 3; u++) t += land[Math.max(0, Math.min(LH - 1, Math.round(y / FINE) + v)) * LW + Math.max(0, Math.min(LW - 1, Math.round(x / FINE) + u))]; return t / 42; };
const toll = Float32Array.from({ length: GW * GH }, (_, k) => { const x = (k % GW) * CELL, y = (k / GW | 0) * CELL; return height(x, y) > -.2 ? 400 : 1 + 14 * aground(x, y); });
/* every record gets a port: the handiest bit of open water off its own shore, beside it if possible
   so the ship stays in view above the card */
const ports = [];
P.forEach((p, i) => {
  let best = null;
  for (let a = 0; a < 48; a++) {
    const c = Math.cos(a * Math.PI / 24), s = Math.sin(a * Math.PI / 24); let shore = 0;
    for (let d = 16; d < p.r + 170; d += 4) {
      const x = p.x + c * d, y = p.y + s * d; if (x < 34 || x > W - 34 || y < 60 || y > H - 20) break;
      if (height(x, y) > 0) { shore = d; continue; }
      const wet = aground(x, y); if (wet > .08 || height(x, y) > -.2) continue;
      const sx = p.x + c * shore, sy = p.y + s * shore, stray = P.some((q, j) => j !== i && Math.hypot(q.x - sx, q.y - sy) < Math.hypot(p.x - sx, p.y - sy));
      const score = d + wet * 200 + Math.abs(s) * 35 + (stray ? 90 : 0) + (ports.some(q => Math.hypot(q.x - x, q.y - y) < 62) ? 70 : 0);
      if (!best || score < best.score) best = { x, y, sx, sy, score }; break;
    }
  }
  ports.push(best || { x: p.x, y: p.y, sx: p.x, sy: p.y });
});
function sail(a, b) {
  const at = p => Math.round(p.y / CELL) * GW + Math.round(p.x / CELL), s = at(ports[a]), e = at(ports[b]);
  const cost = new Float64Array(GW * GH).fill(Infinity), from = new Int32Array(GW * GH).fill(-1), heap = [[0, s]]; cost[s] = 0;
  while (heap.length) {
    const top = heap[0], last = heap.pop();
    if (heap.length) { let i = 0; for (;;) { let c = i * 2 + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[c][0] >= last[0]) break; heap[i] = heap[c]; i = c; } heap[i] = last; }
    const [c, k] = top; if (k === e) break; if (c > cost[k]) continue;
    const x = k % GW, y = k / GW | 0;
    for (let v = -1; v < 2; v++) for (let u = -1; u < 2; u++) {
      if (!u && !v || x + u < 0 || y + v < 0 || x + u >= GW || y + v >= GH) continue;
      const n = (y + v) * GW + x + u, t = c + Math.hypot(u, v) * toll[n]; if (t >= cost[n]) continue;
      cost[n] = t; from[n] = k; let i = heap.push([t, n]) - 1;
      while (i) { const q = i - 1 >> 1; if (heap[q][0] <= heap[i][0]) break; [heap[q], heap[i]] = [heap[i], heap[q]]; i = q; }
    }
  }
  let pts = []; for (let k = e; k >= 0; k = from[k]) pts.unshift({ x: (k % GW) * CELL, y: (k / GW | 0) * CELL });
  pts = [{ x: ports[a].x, y: ports[a].y }, ...pts.slice(1, -1).filter((_, i) => i % 2 === 1), { x: ports[b].x, y: ports[b].y }];
  for (let n = 0; n < 3; n++) { const o = [pts[0]]; for (let i = 0; i < pts.length - 1; i++) { const p = pts[i], q = pts[i + 1]; o.push({ x: p.x * .75 + q.x * .25, y: p.y * .75 + q.y * .25 }, { x: p.x * .25 + q.x * .75, y: p.y * .25 + q.y * .75 }); } o.push(pts.at(-1)); pts = o; }
  return pts;
}
routes.forEach(r => { r.pts = sail(r.a, r.b); });
const measure = pts => { let t = 0; return pts.map((p, i) => t += i ? Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) : 0); };

/* ---- monsters: they surface when a ship comes near, and now and then for no reason ---- */
const beasts = [['boar', 735, 945], ['narwhal', 600, 250], ['whale', 400, 590], ['tower', 72, 870], ['skate', 165, 765], ['fang', 690, 1385], ['spout', 470, 1370], ['horse', 320, 1265]]
  .map(([kind, x, y], i) => ({ kind, x, y, up: 0, until: 0, beat: i * 1.7, flip: kind === 'spout' || kind === 'horse' ? -1 : 1 }));
/* engravings cut from two Ortelius maps (see sea/SOURCES.md): width on the map, how far down the
   picture the waterline falls, and what the map's own key says about each one, in short */
const SEA = {
  boar: [168, .9, 'Seldom seen, and easily mistaken for a small island'],
  narwhal: [140, .88, 'The narwhal. Its tusk has been sold as a unicorn’s horn'],
  whale: [112, .9, 'Bigger in the head than in the body. Its teeth make good chessmen'],
  tower: [44, .97, 'Known to stand on its tail for a whole day. Very dangerous'],
  skate: [142, .88, 'Covered in bristles. Overturns ships with its fins'],
  fang: [158, .9, 'The English whale, thirty ells long'],
  spout: [112, .93, 'Gentle and tame. Defends fishermen against other whales'],
  horse: [150, .92, 'The sea horse. Gives fishermen a terrible fright'],
  gulper: [300, .93, 'A hundred and thirty ells long, and not a tooth in its head'],
  hog: [300, .9, 'The sea hog, with spare eyes along its side'],
  collar: [250, .86, 'Can swallow a seal in a single bite'],
  cow: [270, .95, 'The sea cow. Comes ashore now and then to graze'],
  seal: [230, .88, 'Sleeps twelve hours at a time, hanging from a rock by its teeth'],
  ship: [66, .95, ''] };
for (const k in SEA) { const im = new Image(); im.onload = () => wake(); SEA[k].push(im); }
/* the open sea either side of the islands, which only a wide screen can see, and the creatures that
   surface there a few at a time (kind, place, size against the one above, facing) */
const MARGIN = [['collar', -1060, 260, 1, 1], ['gulper', -330, 270, 1, 1], ['horse', -1040, 760, 2.1, 1], ['hog', -440, 800, 1, 1], ['seal', -215, 1290, 1, -1], ['fang', -900, 1290, 1.9, 1],
  ['cow', 1270, 360, 1, 1], ['skate', 1260, 1110, 1.7, -1], ['tower', 1590, 900, 2, 1], ['boar', 1850, 420, 1.8, -1], ['spout', 1900, 1180, 2.2, -1], ['whale', -700, 500, 2, 1], ['narwhal', 1330, 720, 1.6, -1]].map(([kind, x, y, s, flip], i) => ({ kind, x, y, s, flip, up: 0, until: 0, beat: i * 1.3 }));
const fetchSea = () => { for (const k in SEA) { const im = SEA[k][3]; if (!im.src && (k === 'ship' || beasts.some(b => b.kind === k) || wide())) im.src = `sea/${k}.png?v=5`; } };
const ROSE = { x: 880, y: 1375, r: 84 };

/* a few background workers draw the land: what you are looking at first, then the rest */
const paint = (buf, n) => { const c = document.createElement('canvas'); c.width = c.height = n; c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(buf), n, n), 0, 0); return c; };
const asked = new Set();
function hire() {
  const w = new Worker('terrain.js?v=5');
  const next = () => {
    const todo = P.map((_, i) => i).filter(i => !asked.has(i)); if (!todo.length) return w.terminate();
    const rank = i => (i === here || i === bound ? 0 : visited.has(i) ? 1 : 2);
    const i = todo.sort((a, b) => rank(a) - rank(b))[0]; asked.add(i); w.postMessage({ i });
  };
  w.onmessage = ({ data: t }) => { tile[t.i] = { R: t.R, plain: paint(t.plain, t.n), full: paint(t.full, t.n) }; wake(); next(); };
  w.postMessage({ places: P.map(({ x, y, r, px, island }) => ({ x, y, r, px, island })) });
  next();
}

/* soundings: the real distance to the nearest land, printed as chart depths */
const depths = [];
for (let y = 30 - 62 * 3; y < H + 190; y += 62) for (let x = 24 - 66 * 26; x < W + 66 * 24; x += 66) {
  const X = x + (hash(x, y) - .5) * 40, Y = y + (hash(y, x) - .5) * 36;
  const far = Math.min(...P.map(p => Math.hypot(p.x - X, p.y - Y) - p.r));
  if (far > 48 && Math.hypot(X - ROSE.x, Y - ROSE.y) > ROSE.r + 18 && (Math.abs(X - 845) > 125 || Math.abs(Y - 150) > 32) && beasts.every(b => Math.abs(b.x - X) > 90 || Math.abs(b.y - 25 - Y) > 75)) depths.push([X, Y, Math.round(far / 3), MARGIN.find(b => { const w = SEA[b.kind][0] * b.s; return Math.abs(b.x - X) < w * .62 && Y < b.y + 70 && Y > b.y - w * (b.kind === 'tower' ? 3 : .75); })]);
}

/* ---- drawing ---- */
const cv = $('chart'), g = cv.getContext('2d');
const cam = { x: W / 2, y: H / 2, z: .4 };
let tide = 0, vw = 0, vh = 0, dpr = 1, awake = false, flight = null, boat = null, lastT = 0, voyage = null, ship = null;
const fit = () => Math.min(vw / W, vh / H);
const sx = x => (x - cam.x) * cam.z + vw / 2, sy = y => (y - cam.y) * cam.z + vh / 2;
const wake = () => { if (!awake) { awake = true; lastT = 0; requestAnimationFrame(frame); } };
const along = ([a, c, b], t) => ({ x: (1 - t) ** 2 * a.x + 2 * t * (1 - t) * c.x + t * t * b.x, y: (1 - t) ** 2 * a.y + 2 * t * (1 - t) * c.y + t * t * b.y });

function frame(now) {
  const dt = lastT ? Math.min(50, now - lastT) : 16; lastT = now; tide += dt / 1000;
  let busy = false;
  if (flight) {
    const t = Math.min(1, (now - flight.t0) / flight.ms), e = t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
    const f = flight, dip = Math.sin(Math.PI * t) * f.dip;
    cam.x = f.x0 + (f.x1 - f.x0) * e; cam.y = f.y0 + (f.y1 - f.y0) * e; cam.z = (f.z0 + (f.z1 - f.z0) * e) * (1 - dip);
    if (f.path) boat = along(f.path, e);
    if (t >= 1) { flight = null; f.done?.(); } else busy = true;
  }
  if (voyage) {
    const v = voyage, t = Math.min(1, (now - v.t0) / v.ms), e = t < .5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2, goal = e * v.at.at(-1);
    let n = 1; while (n < v.at.length - 1 && v.at[n] < goal) n++;
    const a = v.pts[n - 1], b = v.pts[n], f = (goal - v.at[n - 1]) / (v.at[n] - v.at[n - 1] || 1), k = 1 - Math.exp(-dt / 240);
    ship = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, flip: Math.abs(b.x - a.x) > 1 ? Math.sign(b.x - a.x) : ship?.flip || 1 };
    cam.x += (ship.x - cam.x) * k; cam.y += (ship.y - cam.y) * k; cam.z += (1.2 - cam.z) * k;
    busy = true; if (t >= 1) { voyage = null; v.done(); }
  }
  for (const b of beasts) {
    if (calm.matches) { b.up = 1; continue; }
    const want = now < b.until || (ship && Math.hypot(ship.x - b.x, ship.y - b.y) < 175) ? 1 : 0;
    b.up += Math.max(-dt / 700, Math.min(dt / 900, want - b.up)); if (b.up > 0 || want) busy = true;
  }
  let slow = false;                       // the outer creatures move gently, so fewer frames will do
  if (wide()) for (const b of MARGIN) {
    if (calm.matches) { b.up = 1; continue; }
    const want = now < b.until ? 1 : 0; b.up += Math.max(-dt / 1100, Math.min(dt / 1300, want - b.up)); if (b.up > 0 || want) slow = true;
  }
  P.forEach((_, i) => {
    if (!tile[i]) return;                  // its land is still being drawn
    const v = teaser || visited.has(i) ? 1 : 0;
    if (calm.matches) { shown[i] = v; return; }
    if (shown[i] !== v) { shown[i] = v ? Math.min(1, shown[i] + dt / 1100) : Math.max(0, shown[i] - dt / 700); busy = true; }
  });
  const label = here >= 0 && !travelling && !$('sheet').classList.contains('open') && zoomedOut() ? 'My ship' : 'Known world';
  if ($('worldBtn').textContent !== label) $('worldBtn').textContent = label;
  draw();
  if (busy || flight) requestAnimationFrame(frame);
  else if (slow) setTimeout(() => requestAnimationFrame(frame), 30);
  else awake = false;
}

function draw() {
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#dfecef'; g.fillRect(0, 0, vw, vh);
  const z = cam.z;
  rose(z); if (!teaser) dragons(z);
  if (wide()) openSea(z);
  if (z > (wide() ? .4 : .5)) {
    g.fillStyle = 'rgba(23,56,74,.34)'; g.font = `italic 400 ${Math.max(8, Math.min(15, 12 * z + 2))}px "Alegreya Sans", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const [x, y, d, m] of depths) { const X = sx(x), Y = sy(y); g.globalAlpha = m ? 1 - m.up : 1; if (X > -20 && X < vw + 20 && Y > -20 && Y < vh + 20) g.fillText(d, X, Y); }
    g.globalAlpha = 1;
  }
  const onScreen = (p, m) => { const X = sx(p.x), Y = sy(p.y); return X > -m && X < vw + m && Y > -m && Y < vh + m; };
  P.forEach((p, i) => {
    if (!rise[i] || !onScreen(p, (p.r + PAD + 14) * z)) return;
    const t = tile[i]; if (!t) return;
    const s = t.R * 2 * z, X = sx(p.x) - s / 2, Y = sy(p.y) - s / 2;
    g.globalAlpha = rise[i];
    if (shown[i] < 1) g.drawImage(t.plain, X, Y, s, s);
    if (shown[i] > 0) {
      if (shown[i] < 1) { const e = 1 - (1 - shown[i]) ** 3; g.save(); g.beginPath(); g.arc(sx(p.x), sy(p.y), s * .72 * e, 0, 7); g.clip(); g.drawImage(t.full, X, Y, s, s); g.restore(); }
      else g.drawImage(t.full, X, Y, s, s);
    }
    g.globalAlpha = 1;
  });
  g.lineCap = 'round';
  for (const r of routes) {
    const known = (visited.has(r.a) || visited.has(r.b)) && rise[r.a] && rise[r.b] && tile[r.a] && tile[r.b]; if (!known) continue;
    g.globalAlpha = Math.min(rise[r.a], rise[r.b]);
    for (const [w, col] of [[4.5, 'rgba(251,252,250,.75)'], [1.8, GUIDE]]) {
      g.lineWidth = w; g.strokeStyle = col; g.setLineDash([1, 7]); g.lineWidth = w;
      g.beginPath(); for (const q of r.pts) g.lineTo(sx(q.x), sy(q.y)); g.stroke();
    }
    g.globalAlpha = 1;
  }
  g.setLineDash([]);
  for (const b of beasts) if (b.up > .01 && onScreen(b, 120)) beast(b, z);
  // the walk ashore, from each port you have used
  if (!teaser) ports.forEach((q, i) => {
    if (!visited.has(i) || !tile[i]) return;
    for (const [w, col] of [[4.5, 'rgba(251,252,250,.75)'], [1.8, GUIDE]]) { g.lineWidth = w; g.strokeStyle = col; g.setLineDash([1, 7]); g.beginPath(); g.moveTo(sx(q.sx), sy(q.sy)); g.lineTo(sx(P[i].x), sy(P[i].y)); g.stroke(); }
  });
  g.setLineDash([]);
  if (!teaser && z > .5) ports.forEach((q, i) => { if (tile[i] && onScreen(q, 60)) anchor(q, z); });
  P.forEach((p, i) => {
    if (!tile[i] || !rise[i] || !onScreen(p, 60) || teaser) return;
    const X = sx(p.x), Y = sy(p.y);
    if (visited.has(i) && shown[i] > .25 && thumbs[i].complete && thumbs[i].naturalWidth) {
      const s = Math.max(20, Math.min(52, 38 * z)) * (i === here ? 1.25 : 1) * Math.min(1, (shown[i] - .25) * 3);
      g.fillStyle = '#fbfcfa'; g.fillRect(X - s / 2 - 2, Y - s / 2 - 2, s + 4, s + 4);
      g.drawImage(thumbs[i], X - s / 2, Y - s / 2, s, s);
      if (i === here && !boat && !ship) { g.strokeStyle = GUIDE; g.lineWidth = 3; g.strokeRect(X - s / 2 - 4, Y - s / 2 - 4, s + 8, s + 8); }
    } else {
      const r = Math.max(5, Math.min(9, 7 * z));
      g.globalAlpha = rise[i]; g.fillStyle = '#fbfcfa'; g.strokeStyle = GUIDE; g.lineWidth = 2.5; g.beginPath(); g.arc(X, Y, r, 0, 7); g.fill(); g.stroke(); g.globalAlpha = 1;
    }
  });
  if (!teaser) for (const k in ISLES) {
    const I = ISLES[k], known = reached(k), seen = I.all.filter(i => rise[i] > .5 && tile[i]); if (!seen.length) continue;
    const X = sx(seen.reduce((t, i) => t + P[i].x, 0) / seen.length), Y = sy(Math.max(...seen.map(i => P[i].y + P[i].r))) + 20;
    if (known) { scroll(I.name, X, Y, Math.max(13, Math.min(22, 18 * z))); continue; }
    g.font = `italic 400 ${Math.max(22, Math.min(34, 28 * z))}px "IM Fell English", Georgia, serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round'; g.lineWidth = 5; g.strokeStyle = 'rgba(223,236,239,.9)'; g.fillStyle = INK;
    g.strokeText('?', X, Y); g.fillText('?', X, Y);
  }
  if (ship) vessel(ship, z); else if (!teaser && here >= 0 && z > .5) { const i = travelling ? bound : here; vessel({ ...ports[i], flip: Math.sign(P[i].x - ports[i].x) || 1 }, z); }   // moored
  if (boat) { g.fillStyle = GUIDE; g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); g.arc(sx(boat.x), sy(boat.y), 9, 0, 7); g.stroke(); g.fill(); }
}

/* an island's name on a strip of parchment, rolled at both ends */
function scroll(text, X, Y, n) {
  g.font = `800 ${n}px "Alegreya Sans", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  const w = g.measureText(text).width / 2 + n * .55, h = n * .78, r = n * .24;
  g.fillStyle = '#f6efd9'; g.strokeStyle = INK; g.lineWidth = 1.3;
  g.fillRect(X - w, Y - h, w * 2, h * 2); g.beginPath(); for (const y of [Y - h, Y + h]) { g.moveTo(X - w, y); g.lineTo(X + w, y); } g.stroke();
  for (const x of [X - w, X + w]) {
    const t = Y - h - n * .14, b = Y + h + n * .14;
    g.beginPath(); g.ellipse(x, t, r, r * .5, 0, Math.PI, 0); g.ellipse(x, b, r, r * .5, 0, 0, Math.PI); g.closePath(); g.fill(); g.stroke();
    g.beginPath(); g.ellipse(x, t, r, r * .5, 0, 0, Math.PI); g.stroke();
  }
  g.fillStyle = INK; g.fillText(text, X, Y + n * .04);
}
/* the compass rose, with its bearings running out across the whole sea as on a portolan chart */
function rose(z) {
  const X = sx(ROSE.x), Y = sy(ROSE.y), R = ROSE.r * z, far = 4200 * z;
  g.strokeStyle = 'rgba(23,56,74,.10)'; g.lineWidth = 1; g.beginPath();
  for (let k = 0; k < 32; k++) { const a = k * Math.PI / 16; g.moveTo(X + Math.cos(a) * R, Y + Math.sin(a) * R); g.lineTo(X + Math.cos(a) * far, Y + Math.sin(a) * far); }
  g.stroke();
  if (X < -R * 1.5 || X > vw + R * 1.5 || Y < -R * 1.5 || Y > vh + R * 1.5) return;
  g.save(); g.translate(X, Y); g.scale(z, z); g.lineWidth = 1.1; g.strokeStyle = INK; g.lineJoin = 'miter';
  for (const r of [58, 54]) { g.beginPath(); g.arc(0, 0, r, 0, 7); g.stroke(); }
  for (let k = 0; k < 32; k++) { const a = k * Math.PI / 16; g.beginPath(); g.moveTo(Math.cos(a) * 54, Math.sin(a) * 54); g.lineTo(Math.cos(a) * 58, Math.sin(a) * 58); g.stroke(); }
  // half of every point is dark and half light, so each one looks folded
  for (const [turn, len, w, dark] of [[.125, 44, 6, '#7aa6b6'], [.375, 44, 6, '#7aa6b6'], [.25, 54, 9, INK], [0, 70, 12, GUIDE]])
    for (let k = 0; k < 4; k++) {
      g.save(); g.rotate(k * Math.PI / 2 + turn * Math.PI);
      for (const side of [-1, 1]) { g.beginPath(); g.moveTo(0, 0); g.lineTo(side * w, -w * 1.15); g.lineTo(0, -len); g.closePath(); g.fillStyle = side < 0 ? dark : '#fbfcfa'; g.fill(); g.stroke(); }
      g.restore();
    }
  g.beginPath(); g.arc(0, 0, 4, 0, 7); g.fillStyle = '#fbfcfa'; g.fill(); g.stroke();
  g.fillStyle = INK; g.font = '800 17px "Alegreya Sans", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  [['N', 0, -81], ['E', 81, 0], ['S', 0, 82], ['W', -82, 0]].forEach(([c, x, y]) => g.fillText(c, x, y));
  g.restore();
}

function openSea(z) {
  for (const b of MARGIN) if (b.up > .01) { const w = SEA[b.kind][0] * b.s * z; if (sx(b.x) > -w && sx(b.x) < vw + w) beast(b, z); }
}
function beast(b, z) {
  const [w, line, , im] = SEA[b.kind]; if (!im.complete || !im.naturalWidth) return;
  const t = calm.matches ? b.beat : (b.s ? tide : performance.now() / 1000) + b.beat, k = b.s ? z * b.s : teaser ? Math.max(.3, z) : Math.max(.55, z), up = b.up * b.up * (3 - 2 * b.up), h = w * im.naturalHeight / im.naturalWidth;
  g.save(); g.translate(sx(b.x), sy(b.y) + 20 * k); g.scale(k, k); g.lineCap = 'round';
  // everything below the waterline is cut off, so sinking looks like ducking under
  g.save(); g.beginPath(); g.moveTo(-w, -h * 1.4); g.lineTo(w, -h * 1.4); for (let x = w; x >= -w; x -= 6) g.lineTo(x, Math.sin(x / 8 + t * 2) * 1.8); g.closePath(); g.clip();
  g.scale(b.flip, 1); g.translate(0, (1 - up) * h * 1.1 + Math.sin(t * 1.7) * 2); g.rotate(Math.sin(t * 1.3) * .035);
  g.drawImage(im, -w / 2, -h * line, w, h); g.restore();
  g.globalAlpha = Math.min(1, b.up * 3); waves(w * .56, t); g.restore();
}
/* a line of curling breakers, with long swells running below it */
function waves(w, t) {
  g.strokeStyle = '#3f6475'; g.lineJoin = 'round'; const step = 17, roll = (t * 5) % step;
  for (let x = -w - step + roll; x < w; x += step) {
    const s = Math.max(0, 1 - (Math.abs(x + step / 2) / (w + 4)) ** 4) * (1 + .18 * Math.sin(x * .7 + t)); if (s < .25) continue;   // smaller towards the ends
    g.lineWidth = 1.15; g.beginPath(); g.moveTo(x, 2);
    g.bezierCurveTo(x + 6, 2, x + 6.5, 2 - 9 * s, x + 12.5, 2 - 9 * s);              // up the back
    g.bezierCurveTo(x + 17.5, 2 - 9 * s, x + 18, 2 - 4 * s, x + 14.6, 2 - 3.6 * s);  // over, and curling under
    g.moveTo(x + 11.6, 2 - 5.4 * s); g.quadraticCurveTo(x + 11.5, 1.6, x + step, 2); g.stroke();
  }
  g.lineWidth = .9;
  for (let row = 1; row < 4; row++) {
    const half = w * (1.08 - row * .2), y = 3 + row * 4.2; g.beginPath();
    for (let x = -half; x <= half; x += 2) { const X = x + row * 6, Y = y + Math.sin(x / 5.6 + row * 2 + t * 1.3) * 1.9 * (1 - (x / half) ** 2 * .7); if (x === -half || Math.sin(x / 13 + row * 2.4) > .93) g.moveTo(X, Y); else g.lineTo(X, Y); }
    g.stroke();
  }
}
/* a chart's own sign for an anchorage, on the shore where the ship puts in */
function anchor(q, z) {
  const k = Math.max(.75, Math.min(1.25, z)), far = Math.hypot(q.x - q.sx, q.y - q.sy) || 1;
  g.save(); g.translate(sx(q.sx + (q.x - q.sx) / far * 9), sy(q.sy + (q.y - q.sy) / far * 9)); g.scale(k, k); g.lineCap = 'round';
  for (const [w, col] of [[5, '#fbfcfa'], [1.8, GUIDE]]) {
    g.lineWidth = w; g.strokeStyle = col; g.beginPath(); g.arc(0, -6.5, 2, 0, 7); g.moveTo(0, -4.5); g.lineTo(0, 7); g.moveTo(-3.5, -2); g.lineTo(3.5, -2); g.moveTo(-6, 2); g.quadraticCurveTo(-5, 7, 0, 7); g.quadraticCurveTo(5, 7, 6, 2); g.stroke();
  }
  g.restore();
}
function vessel(at, z) {
  const [w, line, , im] = SEA.ship; if (!im.complete || !im.naturalWidth) return;
  const t = performance.now() / 1000, k = Math.max(.8, z), h = w * im.naturalHeight / im.naturalWidth;
  g.save(); g.translate(sx(at.x), sy(at.y) + 3 * k); g.scale(k, k); g.lineCap = 'round';
  g.save(); g.scale(-at.flip, 1); g.rotate(Math.sin(t * 2.2) * .06); g.drawImage(im, -w / 2, -h * line + Math.sin(t * 3) * 1.2, w, h); g.restore();   // the engraving sails left
  waves(w * .6, t * 1.6); g.restore();
}
/* the old warning, lettered on the emptiest water */
function dragons(z) {
  if (z < .34) return;
  const X = sx(845), Y = sy(150), n = Math.max(13, 27 * z); if (X < -200 || X > vw + 200 || Y < -60 || Y > vh + 60) return;
  g.fillStyle = 'rgba(23,56,74,.72)'; g.font = `italic 400 ${n}px "IM Fell English", "Iowan Old Style", Georgia, serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('Here be dragons', X, Y);
}

/* ---- moving the view ---- */
const bounds = () => { cam.z = Math.max(fit() * .85, Math.min(3, cam.z)); cam.x = Math.max(0, Math.min(W, cam.x)); cam.y = Math.max(0, Math.min(H, cam.y)); };
function fly(x1, y1, z1, opt = {}) {
  const far = Math.hypot(x1 - cam.x, y1 - cam.y), done = opt.done;
  if (calm.matches) { Object.assign(cam, { x: x1, y: y1, z: z1 }); wake(); done?.(); return; }
  flight = { t0: performance.now(), ms: opt.ms || Math.min(2200, 650 + far * 1.5), x0: cam.x, y0: cam.y, z0: cam.z, x1, y1, z1, dip: far > 260 ? .4 : .08, path: opt.path, done };
  wake();
}
const wide = () => vw >= 760;
function centreOn(i, opt) {
  const z = wide() ? 1.7 : 1.45, p = P[i];
  // sit the place in the part of the screen the sheet leaves uncovered
  fly(p.x + (wide() ? 208 / z : 0), p.y + (wide() ? 0 : vh * .31 / z), z, opt);
}
const wideZ = () => Math.min(vw / W * .97, (vh - 160) / (H - 40)), zoomedOut = () => cam.z < wideZ() * 1.15;
const overview = opt => { const z = wideZ(); fly(W / 2, H / 2 + 22 / z, z, opt); };   // leaves room for the buttons

/* ---- arriving ---- */
let bound = -1, travelling = false, news = '';   // news waits until the card is closed, so it isn't hidden behind it
function arrive(i) {
  travelling = false; boat = ship = null;
  const first = !visited.has(i); here = i; visited.add(i);
  if (first && visited.size === P.length) news = 'You have seen the whole map';
  save(); tally(); wake(); openSheet(i);
}
function travel(i) {
  if (travelling) return;
  closeSheet(false); leaveIntro(); travelling = true; bound = i; $('dock').hidden = true; $('toast').classList.remove('on');
  if (i === here) return arrive(i);
  const q = ports[i], walk = { ms: 800, path: [{ x: q.sx, y: q.sy }, { x: (q.sx + P[i].x) / 2, y: (q.sy + P[i].y) / 2 }, P[i]], done: () => arrive(i) };
  if (here < 0 || calm.matches) return centreOn(i, { done: () => arrive(i) });
  const r = routes.find(r => (r.a === here && r.b === i) || (r.b === here && r.a === i));
  const pts = r ? (r.a === here ? r.pts : [...r.pts].reverse()) : sail(here, i), at = measure(pts);
  flight = null; voyage = { pts, at, t0: performance.now(), ms: Math.min(6500, 1000 + at.at(-1) * 7), done: () => { ship = null; centreOn(i, walk); } };
  wake();
}
function drift() {
  let pool = P.map((_, i) => i).filter(i => !visited.has(i));
  if (!pool.length) pool = P.map((_, i) => i).filter(i => i !== here);
  travel(pool[Math.floor(Math.random() * pool.length)]);
}
let toastT; const say = m => { $('toast').textContent = m; $('toast').classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => $('toast').classList.remove('on'), 4200); };
const tally = () => { $('count').textContent = `${visited.size} / ${P.length}`; $('count').setAttribute('aria-label', `${visited.size} of ${P.length} found`); };
const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const ext = (href, text) => `<a href="${esc(href)}" target="_blank" rel="noopener">${text}</a>`;
const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3v18l15-9z"/></svg>';

const enlarge = big => { const v = $('sVideo'); v.classList.toggle('big', big); const b = v.querySelector('.size'); if (b) b.textContent = big ? 'Back to the sidebar' : 'Make the video bigger'; };
function openSheet(i) {
  const p = P[i], el = $('sheet');
  el.style.setProperty('--land', p.mean);
  const isleName = ISLES[p.island].name, album = p.album.replace(/ - EP$/, '');
  $('sIsle').textContent = isleName; $('sVibe').textContent = ISLES[p.island].vibe || '';
  $('sAlbum').innerHTML = `<b>${esc(album)}</b> by ${esc(p.artist)}`;
  $('sNote').textContent = p.note || ''; $('sNote').hidden = !p.note;
  /* the cover is the play button. On a wide screen the video opens large over the map and can be
     sent back to the card; it is only ever moved with CSS, so it never stops playing */
  const v = $('sVideo'); v.classList.remove('big'); const cover = `<img src="art/${p.id}.jpg" alt="Cover of ${esc(p.album)}" width="132" height="132">`; v.innerHTML = p.yt ? '' : cover;
  if (p.yt) {
    const b = document.createElement('button');
    b.innerHTML = `<span class="sleeve">${cover}<i>${PLAY}</i></span><span><b>Favorite track: click to play</b><em>${esc(p.song)}</em></span>`;
    b.onclick = () => {
      v.innerHTML = `<div class="playing">${cover}<span><b>Now playing</b><em>${esc(p.song)}</em></span></div><p><b>Favorite track:</b> ${esc(p.song)}</p><div class="screen"><iframe src="https://www.youtube-nocookie.com/embed/${p.yt}?autoplay=1&playsinline=1&rel=0" title="${esc(p.song)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe><button class="plain size"></button></div>`;
      v.querySelector('.size').onclick = () => enlarge(!v.classList.contains('big')); enlarge(wide());
    };
    v.append(b);
  }
  $('sLinks').innerHTML = [p.bandcamp && ext(p.bandcamp, 'Support the artist on Bandcamp').replace('<a ', '<a class="support" '), p.apple && ext(p.apple, 'Apple Music'), ext(p.spotify || `https://open.spotify.com/search/${encodeURIComponent(p.artist + ' ' + p.album.replace(/ - EP$/, ''))}`, 'Spotify'), p.yt && ext(`https://www.youtube.com/watch?v=${p.yt}`, 'YouTube')].filter(Boolean).join('');
  /* where to next. The two handiest moves: the nearest thing you have not seen on this island, and
     the nearest other island with something left on it. On a phone they stay at the foot of the card */
  const go = (j, text, small, pic) => {
    const b = document.createElement('button'), turn = Math.atan2(P[j].y - p.y, P[j].x - p.x) * 180 / Math.PI;
    b.innerHTML = `${pic ? `<img src="thumb/${P[pic - 1].id}.jpg" alt="">` : `<i aria-hidden="true"><svg viewBox="0 0 24 24" style="transform:rotate(${turn}deg)"><path d="M3 12h17M13 5l7 7-7 7"/></svg></i>`}<span><b>${esc(text)}</b><small>${esc(small)}</small></span>`;
    b.onclick = () => travel(j); return b;
  };
  const left = k => ISLES[k].all.filter(j => !visited.has(j)).length, seen = j => visited.has(j);
  const ashore = ISLES[p.island].all.filter(j => j !== i).sort((a, b) => seen(a) - seen(b) || d2(p, P[a]) - d2(p, P[b]));
  const away = Object.keys(ISLES).filter(k => k !== p.island).map(k => [k, landing(i, k)]).sort(([a, x], [b, y]) => !left(a) - !left(b) || d2(p, P[x]) - d2(p, P[y]));
  const spot = j => [j, seen(j) ? P[j].album : 'Unexplored'], isle = ([k, j]) => [j, reached(k) ? ISLES[k].name : 'Mystery island'];
  const first = ashore.length && (!seen(ashore[0]) || !left(away[0][0])) ? ashore.shift() : -1, quick = away.splice(0, first < 0 ? 2 : 1);
  $('sQuick').replaceChildren(...(first < 0 ? [] : [go(...spot(first), 'On this island')]), ...quick.map(q => go(...isle(q), 'Set sail')));
  const fill = (id, head, rows) => { $(id).replaceChildren(...rows.map(b => { const li = document.createElement('li'); li.append(b); return li; })); $(head).hidden = !rows.length; };
  fill('sNext', 'hShore', ashore.map(j => go(...spot(j), seen(j) ? P[j].artist : bearing(p, P[j]), seen(j) ? j + 1 : 0)));
  $('hShore').textContent = `Also on ${isleName}`;
  /* the compass: in each of the eight directions, the nearest island, those with something left first */
  const heads = {};
  Object.keys(ISLES).filter(k => k !== p.island).map(k => [k, landing(i, k)]).sort(([a, x], [b, y]) => !left(a) - !left(b) || d2(p, P[x]) - d2(p, P[y])).forEach(([k, j]) => { heads[octant(p, P[j])] ??= [k, j]; });
  $('sSail').innerHTML = needle(heads);
  POINTS.forEach((name, o) => {
    if (!heads[o]) return;
    const [k, j] = heads[o], b = document.createElement('button'); b.className = name;
    b.innerHTML = `<b>${esc(reached(k) ? ISLES[k].name : 'Mystery island')}</b><small>${reached(k) ? `${ISLES[k].all.length - left(k)} of ${ISLES[k].all.length} found` : 'Unexplored'}</small>`;
    b.setAttribute('aria-label', `Sail ${name} to ${reached(k) ? ISLES[k].name : 'a mystery island'}`); b.onclick = () => travel(j); $('sSail').append(b);
  });
  el.scrollTop = 0; el.inert = false; el.classList.add('open'); $('dock').hidden = true;
  el.focus({ preventScroll: true });
}
const POINTS = ['east', 'southeast', 'south', 'southwest', 'west', 'northwest', 'north', 'northeast'];
const octant = (a, b) => (Math.round(Math.atan2(b.y - a.y, b.x - a.x) / (Math.PI / 4)) + 8) % 8;
const bearing = (a, b) => 'Heading ' + POINTS[octant(a, b)];
/* the same rose as on the map; its points turn magenta where there is an island to sail to */
const needle = heads => `<svg viewBox="-84 -84 168 168" aria-hidden="true"><circle r="54"/><circle r="50"/>${[1, 3, 5, 7, 0, 2, 4, 6].map(o => {
  const len = o % 2 ? 60 : 68, w = o % 2 ? 9 : 12, on = heads[o] ? 'on' : '';
  return `<g transform="rotate(${o * 45 + 90})" class="${on}"><path class="dark" d="M0 0L${-w} ${-w * 1.15}L0 ${-len}Z"/><path d="M0 0L${w} ${-w * 1.15}L0 ${-len}Z"/></g>`; }).join('')}<circle r="4"/><text y="-71">N</text></svg>`;
function closeSheet(dock = true) {
  const el = $('sheet'); if (!el.classList.contains('open')) { if (dock) $('dock').hidden = false; return; }
  el.classList.remove('open'); el.inert = true; $('sVideo').innerHTML = ''; $('sVideo').classList.remove('big'); $('dock').hidden = !dock;
  if (dock && news) { say(news); news = ''; }
  if (dock) { $('driftBtn').focus({ preventScroll: true }); if (here >= 0 && !wide()) fly(P[here].x, P[here].y, Math.min(cam.z, 1.05), { ms: 600 }); }
}
function leaveIntro() { teaser = false; wake(); $('intro').classList.add('gone'); $('intro').inert = true; $('top').hidden = false; }

/* ---- fingers, mouse, wheel ---- */
const touches = new Map(); let moved = 0, vel = { x: 0, y: 0 }, pinch = 0, lastMove = 0;
cv.addEventListener('pointerdown', e => { if (voyage) voyage.t0 = -1e9; if (travelling) return;   // a tap mid-voyage skips to the landing
  flight = null; cv.setPointerCapture(e.pointerId); touches.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (touches.size === 1) { moved = 0; vel = { x: 0, y: 0 }; } pinch = 0; });
cv.addEventListener('pointermove', e => {
  const was = touches.get(e.pointerId); if (!was) return;
  const dx = e.clientX - was.x, dy = e.clientY - was.y; touches.set(e.pointerId, { x: e.clientX, y: e.clientY }); moved += Math.hypot(dx, dy);
  if (touches.size === 2) {
    const [a, b] = [...touches.values()], gap = Math.hypot(a.x - b.x, a.y - b.y); if (pinch) zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, gap / pinch); pinch = gap; moved = 99;
    cam.x -= dx / 2 / cam.z; cam.y -= dy / 2 / cam.z;
  } else { cam.x -= dx / cam.z; cam.y -= dy / cam.z; vel = { x: vel.x * .5 + dx * .5, y: vel.y * .5 + dy * .5 }; lastMove = performance.now(); }
  bounds(); wake();
});
const lift_ = e => {
  if (!touches.delete(e.pointerId)) return; pinch = 0; if (touches.size) return;
  if (moved < 9 && e.type === 'pointerup') return tap(e.clientX, e.clientY);
  if (performance.now() - lastMove < 60 && !calm.matches && Math.hypot(vel.x, vel.y) > 3) fly(Math.max(0, Math.min(W, cam.x - vel.x * 9 / cam.z)), Math.max(0, Math.min(H, cam.y - vel.y * 9 / cam.z)), cam.z, { ms: 10 });
  if (flight) { const f = flight; flight = null; glide(f.x1, f.y1); }
};
function glide(x, y) { const s = () => { if (touches.size || flight) return; cam.x += (x - cam.x) * .12; cam.y += (y - cam.y) * .12; wake(); if (Math.hypot(x - cam.x, y - cam.y) > .5) requestAnimationFrame(s); }; s(); }
cv.addEventListener('pointerup', lift_); cv.addEventListener('pointercancel', lift_);
function zoomAt(x, y, k) { const wx = (x - vw / 2) / cam.z + cam.x, wy = (y - vh / 2) / cam.z + cam.y; cam.z = Math.max(fit() * .85, Math.min(3, cam.z * k)); cam.x = wx - (x - vw / 2) / cam.z; cam.y = wy - (y - vh / 2) / cam.z; }
cv.addEventListener('wheel', e => { e.preventDefault(); if (travelling) return; flight = null; if (e.ctrlKey || !e.deltaX && Math.abs(e.deltaY) >= 40) zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.ctrlKey ? .01 : .0016))); else { cam.x += e.deltaX / cam.z; cam.y += e.deltaY / cam.z; } bounds(); wake(); }, { passive: false });
function tap(x, y) {
  let hit = -1, best = 34;
  P.forEach((p, i) => { const d = Math.hypot(sx(p.x) - x, sy(p.y) - y); if (d < best) { best = d; hit = i; } });
  const far = wide() && MARGIN.find(b => { const w = SEA[b.kind][0] * b.s * cam.z; return b.up > .3 && Math.abs(sx(b.x) - x) < w / 2 && Math.abs(sy(b.y) - w * .25 - y) < w * .45; });
  const b = far || beasts.find(b => b.up > .3 && Math.hypot(sx(b.x) - x, sy(b.y) - 25 * cam.z - y) < 65 * Math.max(.5, cam.z));
  if (hit >= 0) travel(hit); else if (b) { say(SEA[b.kind][2]); b.until = performance.now() + 4200; wake(); } else if ($('sheet').classList.contains('open')) closeSheet();
}

/* ---- the plain list, for anyone who would rather not sail ---- */
function openMenu() {
  $('playlists').innerHTML = [['apple', 'Apple Music'], ['spotify', 'Spotify']].filter(([k]) => playlists[k]).map(([k, name]) => ext(playlists[k], name).replace('<a ', '<a class="plain" ')).join('');
  const ul = $('all'); ul.innerHTML = '';
  P.map((p, i) => i).sort((a, b) => P[a].artist.localeCompare(P[b].artist)).forEach(i => {
    const p = P[i], li = document.createElement('li'), b = document.createElement('button');
    b.innerHTML = `<img src="thumb/${p.id}.jpg" alt="" loading="lazy"><span>${esc(p.artist)}<small>${esc(p.album)}</small></span>`;
    b.onclick = () => { $('menu').close(); travel(i); }; li.append(b); ul.append(li);
  });
  $('menu').showModal(); $('menu').scrollTop = 0;
}
$('menuBtn').onclick = openMenu;
/* one tap out to the whole map, and one tap back to wherever you are moored */
$('worldBtn').onclick = () => {
  if (travelling) return;
  const back = $('worldBtn').textContent === 'My ship'; closeSheet();
  if (back) fly(P[here].x, P[here].y, 1.05); else overview();
};
$('closeBtn').onclick = () => closeSheet();
$('driftBtn').onclick = drift;
$('listBtn').onclick = () => {
  const player = (href, name, src, h) => href ? `<p>${ext(href, `Add to ${name}`).replace('<a ', '<a class="plain" ')}</p><iframe src="${esc(src)}" height="${h}" title="${name} playlist" allow="autoplay *; encrypted-media *; fullscreen *; clipboard-write"></iframe>` : '';
  $('players').innerHTML = player(playlists.apple, 'Apple Music', playlists.apple.replace('//music.', '//embed.music.'), 450) + player(playlists.spotify, 'Spotify', playlists.spotify.replace('.com/', '.com/embed/'), 420);
  $('lists').showModal(); $('lists').scrollTop = 0;
};
$('lists').addEventListener('close', () => { $('players').innerHTML = ''; });   // stops the music
$('exploreBtn').onclick = () => { leaveIntro(); $('dock').hidden = false; overview(); say('Sail anywhere you like, or drift'); };
/* asks once more before forgetting where you have been */
let sure = 0;
$('resetBtn').onclick = () => {
  const b = $('resetBtn'), calmDown = () => { sure = 0; b.textContent = 'Start over'; };
  if (!sure && visited.size) { b.textContent = 'Tap again to erase your voyage'; sure = setTimeout(calmDown, 4000); return; }
  try { localStorage.removeItem(KEY); } catch (e) {} location.reload();
};
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('menu').open && $('sheet').classList.contains('open')) { if ($('sVideo').classList.contains('big')) enlarge(false); else closeSheet(); } });

/* ---- start ---- */
function size() { vw = innerWidth; vh = innerHeight; dpr = Math.min(2, devicePixelRatio || 1); cv.width = vw * dpr; cv.height = vh * dpr; fetchSea(); bounds(); wake(); }
addEventListener('resize', size);
$('title').textContent = title; $('year').textContent = year; document.title = `${title} ${year}`;
$('lede').textContent = `An unranked voyage of my favorite music releases of ${year}. Set sail!`;
size(); tally();
if (visited.size) { leaveIntro(); $('dock').hidden = false; cam.z = 1; if (here >= 0) { cam.x = P[here].x; cam.y = P[here].y; } bounds(); }
else {
  teaser = true; shown.fill(1);
  // fit the map into whatever the opening panel leaves free
  const box = $('intro').getBoundingClientRect(), free = wide() ? vh : box.top;
  cam.z = Math.min((wide() ? vw - box.right : vw) / (W * .96), free / (H * .99)); cam.x = W / 2 - (wide() ? box.right / 2 / cam.z : 0); cam.y = H * .5 + (vh - free) / 2 / cam.z;
}
for (let k = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 1)); k--;) hire();
/* one of the outer creatures comes up somewhere in view, unless its twin is already among the islands */
function surface() {
  if (document.hidden || calm.matches || !wide() || $('menu').open || $('lists').open) return;
  const box = $('intro').getBoundingClientRect(), right = vw - ($('sheet').classList.contains('open') ? 416 : 0);
  const near = MARGIN.filter(b => { const X = sx(b.x), Y = sy(b.y), w = SEA[b.kind][0] * b.s * cam.z / 2; return b.up === 0 && b !== surface.last && X > w * .7 && X < right - w * .7 && Y > 60 && Y < vh - 20 && !(teaser && X - w < box.right && Y > box.top) && !beasts.some(o => o.up > 0 && o.kind === b.kind); });
  if (!near.length) return;
  const b = surface.last = near[Math.floor(Math.random() * near.length)]; b.until = performance.now() + 6500 + Math.random() * 4000; wake();
}
for (const t of [300, 900, 1700]) setTimeout(surface, t);
setInterval(surface, 2600);
setInterval(() => {                       // an idle sea still has things in it
  if (document.hidden || calm.matches || travelling || $('menu').open || ($('sheet').classList.contains('open') && !wide())) return;
  const near = beasts.filter(b => b.up === 0 && !(wide() && MARGIN.some(m => m.up > 0 && m.kind === b.kind)) && sx(b.x) > 30 && sx(b.x) < vw - 30 && sy(b.y) > 60 && sy(b.y) < vh - 60); if (!near.length) return;
  near[Math.floor(Math.random() * near.length)].until = performance.now() + 4800; wake();
}, 4200);
wake(); for (const face of ['italic 20px "IM Fell English"', 'italic 400 14px "Alegreya Sans"', 'italic 500 14px "Alegreya Sans"', '800 18px "Alegreya Sans"']) document.fonts?.load(face).then(wake, () => {});   // a canvas won't fetch these itself document.fonts?.ready.then(wake);
})();
