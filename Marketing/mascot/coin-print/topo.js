// Topographic contour loops for the "topo" coin back: marching squares on a few smooth hills.
// Writes topo-lines.scad: topo_loops = [ [[x,y],...], ... ] (closed loops, mm, coin-centred).
const fs = require('fs');
const hills = [[-5.5, 3.5, 1.0, 7.5], [7, -5, 0.8, 6.5], [4.5, 9.5, 0.45, 4.2], [-9, -9, 0.35, 5]];
const f = (x, y) => hills.reduce((s, [cx, cy, h, w]) => s + h * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * w * w)), 0);
const N = 220, L = 30, step = (2 * L) / N;
const levels = []; for (let v = 0.1; v < 1.0; v += 0.12) levels.push(v);
const loops = [];
for (const lv of levels) {
  // segments per cell
  const segs = [];
  const P = (i, j) => [-L + i * step, -L + j * step];
  const interp = (a, b, fa, fb) => { const t = (lv - fa) / (fb - fa); return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]; };
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const c = [P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)];
    const v = c.map(([x, y]) => f(x, y));
    const e = [];
    for (let k = 0; k < 4; k++) { const a = k, b = (k + 1) % 4; if ((v[a] >= lv) !== (v[b] >= lv)) e.push(interp(c[a], c[b], v[a], v[b])); }
    if (e.length === 2) segs.push(e); else if (e.length === 4) { segs.push([e[0], e[1]]); segs.push([e[2], e[3]]); }
  }
  // chain segments into loops
  const key = (p) => p[0].toFixed(4) + ',' + p[1].toFixed(4);
  const adj = new Map();
  segs.forEach((s, idx) => { for (const p of s) { const k = key(p); if (!adj.has(k)) adj.set(k, []); adj.get(k).push(idx); } });
  const used = new Set();
  for (let s0 = 0; s0 < segs.length; s0++) {
    if (used.has(s0)) continue;
    used.add(s0);
    const loop = [segs[s0][0], segs[s0][1]];
    for (;;) {
      const last = loop[loop.length - 1];
      const next = (adj.get(key(last)) || []).find((i) => !used.has(i));
      if (next === undefined) break;
      used.add(next);
      const s = segs[next];
      loop.push(key(s[0]) === key(last) ? s[1] : s[0]);
    }
    // thin out points
    const thin = loop.filter((_, i) => i % 3 === 0);
    if (thin.length > 8) loops.push(thin);
  }
}
const txt = 'topo_loops = [\n' + loops.map((l) => '[' + l.map(([x, y]) => `[${x.toFixed(2)},${y.toFixed(2)}]`).join(',') + ']').join(',\n') + '];\n';
fs.writeFileSync(__dirname + '/topo-lines.scad', txt);
console.log(loops.length, 'loops');
