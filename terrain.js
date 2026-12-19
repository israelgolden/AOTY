/* Works out the land for one record at a time, off the main thread so the page stays smooth. */
'use strict';
let P = [];
const hash = (x, y) => { let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) | 0; n = Math.imul(n ^ n >>> 13, 1274126177); return ((n ^ n >>> 16) >>> 0) / 4294967296; };
const noise = (x, y) => { const i = Math.floor(x), j = Math.floor(y), s = t => t * t * (3 - 2 * t), u = s(x - i), v = s(y - j); return (hash(i, j) * (1 - u) + hash(i + 1, j) * u) * (1 - v) + (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v; };
const fbm = (x, y) => noise(x, y) * .55 + noise(x * 2.1 + 9, y * 2.1 + 4) * .28 + noise(x * 4.3 + 3, y * 4.3 + 8) * .17;
/* height above the waterline from one record: 0 at its edge, 1 at its centre, negative offshore */
const lift = (p, x, y) => { const dx = p.x - x, dy = p.y - y; return 1 - Math.sqrt(dx * dx + dy * dy) / p.r; };
/* smooth noise sampled every few pixels and blended between, which is far cheaper than
   working it out for each one and looks the same */
const COARSE = 5;
function field(n, at) {
  const m = Math.ceil(n / COARSE) + 2, c = new Float32Array(m * m), out = new Float32Array(n * n);
  for (let v = 0; v < m; v++) for (let u = 0; u < m; u++) c[v * m + u] = at(u * COARSE, v * COARSE);
  for (let v = 0, k = 0; v < n; v++) {
    const j = v / COARSE | 0, fv = v / COARSE - j;
    for (let u = 0; u < n; u++, k++) {
      const i = u / COARSE | 0, fu = u / COARSE - i, o = j * m + i;
      out[k] = (c[o] * (1 - fu) + c[o + 1] * fu) * (1 - fv) + (c[o + m] * (1 - fu) + c[o + m + 1] * fu) * fv;
    }
  }
  return out;
}
const Q = 2, PAD = 46;                     // tile pixels per map unit; margin for the shallows
function survey(i) {
  const p = P[i], R = Math.ceil(p.r + PAD + 14), n = R * 2 * Q;
  const a = new Uint8ClampedArray(n * n * 4), b = new Uint8ClampedArray(n * n * 4);
  const hgt = new Float32Array(n * n), own = new Uint8Array(n * n);
  const all = [p, ...p.mates], x0 = p.x - R, y0 = p.y - R;
  const warpX = field(n, (u, v) => (fbm((x0 + u / Q) / 34, (y0 + v / Q) / 34) - .5) * 44);
  const warpY = field(n, (u, v) => (fbm((x0 + u / Q) / 34 + 50, (y0 + v / Q) / 34 + 20) - .5) * 44);
  const wobble = field(n, (u, v) => (fbm((u + p.x * Q) / 26, (v + p.y * Q) / 26) - .5) * 3.4);
  for (let v = 0, k = 0; v < n; v++) for (let u = 0; u < n; u++, k++) {
    const jx = x0 + u / Q + warpX[k], jy = y0 + v / Q + warpY[k];
    let mine = -9, best = -9, sum = 0;
    for (let m = 0; m < all.length; m++) {
      const l = lift(all[m], jx, jy); if (m === 0) mine = l; if (l > best) best = l;
      if (l > -1.2 && all[m].island === p.island) { const t = (l + 1.2) / 2.2; sum += t * t * t; }
    }
    own[k] = mine >= best ? 1 : 0;
    hgt[k] = Math.max(best, Math.cbrt(sum) * 2.2 - 1.2);      // neighbours on an island run together
  }
  const S = 12;
  for (let v = 1, k; v < n - 1; v++) for (let u = 1; u < n - 1; u++) {
    k = v * n + u; if (!own[k]) continue;
    const h = hgt[k], o = k * 4;
    if (h > 0) {
      const gap = .17, level = Math.floor(h / gap);
      const coast = hgt[k - 1] <= 0 || hgt[k + 1] <= 0 || hgt[k - n] <= 0 || hgt[k + n] <= 0;
      const ring = Math.floor(hgt[k + 1] / gap) !== level || Math.floor(hgt[k + n] / gap) !== level;
      const edge = !own[k + 1] || !own[k + n];
      let c = [240, 232, 206];
      if (coast) c = [23, 56, 74]; else if (ring) c = [205, 193, 158];
      a[o] = c[0]; a[o + 1] = c[1]; a[o + 2] = c[2]; a[o + 3] = 255;
      // the cover, laid over the land and broken into the steps of the contours
      const wob = wobble[k], span = p.r * 1.12 * Q * 2;
      const cx = Math.max(0, Math.min(S - 1, Math.floor(((u - n / 2) / span + .5) * S + wob)));
      const cy = Math.max(0, Math.min(S - 1, Math.floor(((v - n / 2) / span + .5) * S + wob)));
      const q = (cy * S + cx) * 3, up = Math.min(5, level) * 5 - 6;
      for (let z = 0; z < 3; z++) { let t = p.px[q + z] + up; if (ring || edge) t = t > 120 ? t * .8 : t + 34; if (coast) t = [23, 56, 74][z]; b[o + z] = Math.max(0, Math.min(255, t)); }
      b[o + 3] = 255;
    } else if (h > -.62) {
      // water lining: each ring of shallows a little fainter than the last
      const step = Math.floor(-h / .155), was = Math.floor(-hgt[k + 1] / .155), was2 = Math.floor(-hgt[k + n] / .155);
      const line = step !== was || step !== was2;
      const c = line ? [120, 166, 182] : [183 + step * 9, 216 + step * 5, 226 + step * 3];
      a[o] = b[o] = c[0]; a[o + 1] = b[o + 1] = c[1]; a[o + 2] = b[o + 2] = c[2];
      a[o + 3] = b[o + 3] = line ? 210 - step * 42 : 215 - step * 45;
    }
  }
  return { i, R, n, plain: a.buffer, full: b.buffer };
}
onmessage = e => {
  if (e.data.places) { P = e.data.places; P.forEach((p, i) => { p.mates = P.filter((q, j) => j !== i && Math.hypot(p.x - q.x, p.y - q.y) < 260); }); return; }
  const t = survey(e.data.i); postMessage(t, [t.plain, t.full]);
};
