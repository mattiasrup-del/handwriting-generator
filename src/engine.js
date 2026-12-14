/* Handwriter engine: turns handwriting fonts into single-line pen strokes and lays PDF text out as
   plotter-ready handwriting. All geometry is in em (glyphs) or mm (pages). */
(function (G) {
  'use strict';

  // ---------- random ----------
  function rngFrom(seed) {
    let a = seed >>> 0;
    const r = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    r.g = () => { let u = 0, v = 0; while (u === 0) u = r(); v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
    r.u = (a, b) => a + (b - a) * r();
    r.gc = (lim) => Math.max(-lim, Math.min(lim, r.g() * lim / 2)); // gaussian clipped to ±lim (lim ≈ 2σ)
    return r;
  }

  // ---------- skeletonization ----------
  const E = 220; // render size in px per em

  function thin(b, w, h) { // Zhang–Suen
    let changed = true; const del = [];
    while (changed) {
      changed = false;
      for (let pass = 0; pass < 2; pass++) {
        del.length = 0;
        for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
          const i = y * w + x; if (!b[i]) continue;
          const p2 = b[i - w], p3 = b[i - w + 1], p4 = b[i + 1], p5 = b[i + w + 1], p6 = b[i + w], p7 = b[i + w - 1], p8 = b[i - 1], p9 = b[i - w - 1];
          const B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9; if (B < 2 || B > 6) continue;
          const A = (!p2 && p3) + (!p3 && p4) + (!p4 && p5) + (!p5 && p6) + (!p6 && p7) + (!p7 && p8) + (!p8 && p9) + (!p9 && p2);
          if (A !== 1) continue;
          if (pass === 0) { if (p2 && p4 && p6) continue; if (p4 && p6 && p8) continue; }
          else { if (p2 && p4 && p8) continue; if (p2 && p6 && p8) continue; }
          del.push(i);
        }
        for (const i of del) b[i] = 0;
        if (del.length) changed = true;
      }
    }
    // remove staircase corners so the skeleton is 8-thin
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x; if (!b[i]) continue;
      const N = b[i - w], S = b[i + w], Ea = b[i + 1], W = b[i - 1];
      if (!((N && Ea) || (N && W) || (S && Ea) || (S && W))) continue;
      const p = [b[i - w], b[i - w + 1], b[i + 1], b[i + w + 1], b[i + w], b[i + w - 1], b[i - 1], b[i - w - 1]];
      const B = p.reduce((s, v) => s + v, 0); if (B < 2) continue;
      let A = 0; for (let k = 0; k < 8; k++) if (!p[k] && p[(k + 1) % 8]) A++;
      if (A === 1) b[i] = 0;
    }
  }

  const NB = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1]]; // 4-neighbours first

  function skeletonStrokes(alpha, w, h, swRef) {
    const n = w * h, bin = new Uint8Array(n);
    let ink = 0;
    for (let i = 0; i < n; i++) if (alpha[i] > 110) { bin[i] = 1; ink++; }
    for (let x = 0; x < w; x++) { bin[x] = 0; bin[(h - 1) * w + x] = 0; }
    for (let y = 0; y < h; y++) { bin[y * w] = 0; bin[y * w + w - 1] = 0; }
    // connected components of ink (to find dots)
    const comp = new Int32Array(n).fill(-1), comps = [];
    for (let i = 0; i < n; i++) {
      if (!bin[i] || comp[i] >= 0) continue;
      const id = comps.length, st = [i]; comp[i] = id; let area = 0, sx = 0, sy = 0, x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
      while (st.length) {
        const j = st.pop(), x = j % w, y = (j / w) | 0; area++; sx += x; sy += y;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        for (const [dx, dy] of NB) { const k = (y + dy) * w + x + dx; if (bin[k] && comp[k] < 0) { comp[k] = id; st.push(k); } }
      }
      comps.push({ area, cx: sx / area, cy: sy / area, bw: x1 - x0 + 1, bh: y1 - y0 + 1 });
    }
    const sk = bin.slice(); thin(sk, w, h);
    let skLen = 0; for (let i = 0; i < n; i++) skLen += sk[i];
    const sw = swRef || Math.max(2, skLen ? ink / skLen : 4); // mean stroke width in px

    const strokes = [];
    // dots: small round components
    for (let c = 0; c < comps.length; c++) {
      const C = comps[c];
      if (Math.max(C.bw, C.bh) <= sw * 3.6 && Math.min(C.bw, C.bh) >= Math.max(C.bw, C.bh) * 0.62 && C.area > C.bw * C.bh * 0.5) {
        for (let i = 0; i < n; i++) if (comp[i] === c) sk[i] = 0;
        strokes.push({ dot: true, pts: [[C.cx, C.cy]] });
      }
    }
    // degrees
    const deg = new Uint8Array(n), pix = [];
    for (let i = 0; i < n; i++) if (sk[i]) {
      pix.push(i); const x = i % w, y = (i / w) | 0; let d = 0;
      for (const [dx, dy] of NB) d += sk[(y + dy) * w + x + dx];
      deg[i] = d;
    }
    // cluster node pixels (deg != 2)
    const node = new Int32Array(n).fill(-1), nodes = [];
    for (const i of pix) {
      if (deg[i] === 2 || node[i] >= 0) continue;
      const id = nodes.length, st = [i]; node[i] = id; let sx = 0, sy = 0, cnt = 0, members = [];
      while (st.length) {
        const j = st.pop(), x = j % w, y = (j / w) | 0; sx += x; sy += y; cnt++; members.push(j);
        for (const [dx, dy] of NB) { const k = (y + dy) * w + x + dx; if (sk[k] && deg[k] !== 2 && node[k] < 0) { node[k] = id; st.push(k); } }
      }
      nodes.push({ x: sx / cnt, y: sy / cnt, end: cnt === 1 && deg[i] <= 1, members });
    }
    // trace edges
    const vis = new Uint8Array(n), edges = [];
    const P = (j) => [j % w, (j / w) | 0];
    for (let id = 0; id < nodes.length; id++) for (const p of nodes[id].members) {
      const [px, py] = P(p);
      for (const [dx, dy] of NB) {
        const q = (py + dy) * w + px + dx; if (!sk[q] || node[q] === id) continue;
        if (node[q] >= 0) { if (id < node[q]) edges.push({ a: id, b: node[q], pts: [[nodes[id].x, nodes[id].y], [nodes[node[q]].x, nodes[node[q]].y]] }); continue; }
        if (vis[q]) continue;
        const path = [p, q]; vis[q] = 1; let prev = p, cur = q, endNode = -1;
        for (let guard = 0; guard < n; guard++) {
          const [cx, cy] = P(cur); let next = -1, hitNode = -1;
          for (const [ex, ey] of NB) {
            const k = (cy + ey) * w + cx + ex; if (!sk[k] || k === prev) continue;
            if (node[k] >= 0) { if (node[k] !== id || path.length > 3) { hitNode = k; break; } continue; }
            if (!vis[k] && next < 0) next = k;
          }
          if (hitNode >= 0) { path.push(hitNode); endNode = node[hitNode]; break; }
          if (next < 0) break;
          vis[next] = 1; path.push(next); prev = cur; cur = next;
        }
        const pts = path.map(P);
        pts[0] = [nodes[id].x, nodes[id].y];
        if (endNode >= 0) pts[pts.length - 1] = [nodes[endNode].x, nodes[endNode].y];
        edges.push({ a: id, b: endNode, pts });
      }
    }
    // pure loops (no nodes), e.g. "o"
    for (const i of pix) {
      if (vis[i] || node[i] >= 0 || !sk[i]) continue;
      const path = [i]; vis[i] = 1; let cur = i;
      for (;;) {
        const [cx, cy] = P(cur); let next = -1;
        for (const [ex, ey] of NB) { const k = (cy + ey) * w + cx + ex; if (sk[k] && !vis[k]) { next = k; break; } }
        if (next < 0) break; vis[next] = 1; path.push(next); cur = next;
      }
      if (path.length > 3) { const pts = path.map(P); pts.push(pts[0].slice()); edges.push({ a: -1, b: -1, pts, loop: true }); }
    }
    // prune spurs
    const len = (e) => { let L = 0; for (let k = 1; k < e.pts.length; k++) L += Math.hypot(e.pts[k][0] - e.pts[k - 1][0], e.pts[k][1] - e.pts[k - 1][1]); return L; };
    let live = edges.slice();
    for (let it = 0; it < 6; it++) {
      const dg = new Map(); const inc = (v) => { if (v >= 0) dg.set(v, (dg.get(v) || 0) + 1); };
      for (const e of live) { inc(e.a); inc(e.b); }
      const before = live.length;
      live = live.filter(e => {
        if (e.loop) return len(e) > sw * 1.2;
        const da = e.a < 0 ? 1 : dg.get(e.a), db = e.b < 0 ? 1 : dg.get(e.b), L = len(e);
        if ((da === 1 && db >= 3) || (db === 1 && da >= 3)) return L > sw * 0.62;
        if (da === 1 && db === 1) return L > sw * 0.25 || (strokes.push({ dot: true, pts: [[(e.pts[0][0] + e.pts[e.pts.length - 1][0]) / 2, (e.pts[0][1] + e.pts[e.pts.length - 1][1]) / 2]] }), false);
        return true;
      });
      if (live.length === before) break;
    }
    // pair edges through nodes and chain into strokes
    const ends = new Map(); // node -> [{e, atA}]
    live.forEach(e => { if (e.loop) return; for (const atA of [true, false]) { const v = atA ? e.a : e.b; if (v < 0) continue; if (!ends.has(v)) ends.set(v, []); ends.get(v).push({ e, atA }); } });
    const dirAt = (e, atA) => {
      const pts = atA ? e.pts : e.pts.slice().reverse(); const o = pts[0]; let k = 1, L = 0;
      while (k < pts.length - 1 && L < sw * 1.6) { L += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]); k++; }
      const dx = pts[k][0] - o[0], dy = pts[k][1] - o[1], m = Math.hypot(dx, dy) || 1; return [dx / m, dy / m];
    };
    const mate = new Map(); const key = (e, atA) => (live.indexOf(e) * 2 + (atA ? 0 : 1));
    for (const [v, list] of ends) {
      if (list.length < 2) continue;
      const cand = [];
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        if (list[i].e === list[j].e) continue;
        const a = dirAt(list[i].e, list[i].atA), b = dirAt(list[j].e, list[j].atA), dot = a[0] * b[0] + a[1] * b[1];
        if (list.length === 2 || dot < -0.45) cand.push([dot, i, j]);
      }
      cand.sort((p, q) => p[0] - q[0]); const used = new Set();
      for (const [, i, j] of cand) {
        if (used.has(i) || used.has(j)) continue; used.add(i); used.add(j);
        mate.set(key(list[i].e, list[i].atA), list[j]); mate.set(key(list[j].e, list[j].atA), list[i]);
      }
    }
    const done = new Set();
    const chainFrom = (e, atA) => { // start at end atA of e, walk forward
      const out = []; let cur = e, fromA = atA;
      for (let g = 0; g < 200 && cur && !done.has(cur); g++) {
        done.add(cur);
        const pts = fromA ? cur.pts : cur.pts.slice().reverse();
        if (out.length) out.pop(); out.push(...pts);
        const nxt = mate.get(key(cur, !fromA));
        if (!nxt) break; cur = nxt.e; fromA = nxt.atA;
      }
      return out;
    };
    for (const e of live) if (!e.loop && !done.has(e)) {
      // only start from a free end
      for (const atA of [true, false]) if (!done.has(e) && !mate.has(key(e, atA))) {
        const pts = chainFrom(e, atA); if (pts.length > 1) strokes.push({ pts, open: [!(atA ? nodes[e.a] : nodes[e.b]) || (atA ? nodes[e.a] : nodes[e.b]).end] });
      }
    }
    for (const e of live) if (!done.has(e)) { const pts = e.loop ? e.pts : chainFrom(e, true); if (pts.length > 1) strokes.push({ pts, closed: true }); }
    return { strokes, sw };
  }

  function smooth(pts, r, closed) {
    if (pts.length < 3 || r < 1) return pts;
    const n = pts.length, out = [];
    for (let i = 0; i < n; i++) {
      if (!closed && (i === 0 || i === n - 1)) { out.push(pts[i]); continue; }
      let sx = 0, sy = 0, c = 0;
      for (let k = -r; k <= r; k++) {
        let j = i + k;
        if (closed) j = (j + n - 1) % (n - 1); else if (j < 0 || j >= n) continue;
        sx += pts[j][0]; sy += pts[j][1]; c++;
      }
      out.push([sx / c, sy / c]);
    }
    if (closed) out[n - 1] = out[0].slice();
    return out;
  }
  function rdp(pts, eps) {
    if (pts.length < 3) return pts;
    const f = pts[0], l = pts[pts.length - 1];
    if (Math.hypot(f[0] - l[0], f[1] - l[1]) < eps * 2) { // closed: split at the farthest point
      let md = -1, mi = 1;
      for (let i = 1; i < pts.length - 1; i++) { const d = Math.hypot(pts[i][0] - f[0], pts[i][1] - f[1]); if (d > md) { md = d; mi = i; } }
      if (mi <= 0 || mi >= pts.length - 1) return pts;
      const a = rdp(pts.slice(0, mi + 1), eps), b = rdp(pts.slice(mi), eps);
      return a.concat(b.slice(1));
    }
    const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
    const st = [[0, pts.length - 1]];
    while (st.length) {
      const [a, b] = st.pop(); let md = 0, mi = -1;
      const [x1, y1] = pts[a], [x2, y2] = pts[b], dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1e-9;
      for (let i = a + 1; i < b; i++) { const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + x2 * y1 - y2 * x1) / L; if (d > md) { md = d; mi = i; } }
      if (md > eps) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
    }
    return pts.filter((_, i) => keep[i]);
  }

  // ---------- fonts ----------
  let scratch = null;
  function scratchCtx(w, h) {
    if (!scratch) scratch = document.createElement('canvas');
    if (scratch.width < w) scratch.width = w; if (scratch.height < h) scratch.height = h;
    const c = scratch.getContext('2d', { willReadFrequently: true });
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, scratch.width, scratch.height);
    return c;
  }

  const SUB = '₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₒₓₙ', SUBB = '0123456789+-=()aeoxn';
  const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿᴬᴮᴰᴱᴳᴴᴵᴶᴷᴸᴹᴺᴼᴾᴿᵀᵁᵂᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐᵒᵖʳˢᵗᵘᵛʷˣʸᶻ', SUPB = '0123456789+-=()nABDEGHIJKLMNOPRTUWabcdefghijklmoprstuvwxyz';
  const ALIAS = { '‘': "'", '’': "'", '‚': ',', '“': '"', '”': '"', '′': "'", '″': '"', ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ', '­': '-', '‐': '-', '‑': '-', '∕': '/', '⁄': '/', '∗': '*', '−': '−' };

  function cleanText(s) {
    return s.replace(/ﬀ/g, 'ff').replace(/ﬁ/g, 'fi').replace(/ﬂ/g, 'fl').replace(/ﬃ/g, 'ffi').replace(/ﬄ/g, 'ffl').replace(/[ﬅﬆ]/g, 'st')
      .replace(/…/g, '...').replace(/[\t\r\n]/g, ' ');
  }

  class HandFont {
    constructor(family, opts = {}) { this.family = family; this.cache = new Map(); this.opts = opts; }
    has(ch) {
      const c = scratchCtx(4, 4);
      c.font = `60px "${this.family}", monospace`; const a = c.measureText(ch + ch + ch).width;
      c.font = `60px "${this.family}", serif`; const b = c.measureText(ch + ch + ch).width;
      c.font = `60px monospace`; const m = c.measureText(ch + ch + ch).width;
      return Math.abs(a - b) < 0.01 && (Math.abs(a - m) > 0.01 || ch === ' ');
    }
    raw(ch, family) {
      const fam = family || this.family;
      const c0 = scratchCtx(4, 4); c0.font = `${E}px "${fam}"`;
      const m = c0.measureText(ch), pad = 12;
      const L = Math.ceil(m.actualBoundingBoxLeft || 0), R = Math.ceil(m.actualBoundingBoxRight || m.width), A = Math.ceil(m.actualBoundingBoxAscent || E), D = Math.ceil(m.actualBoundingBoxDescent || 0);
      const w = Math.max(8, L + R + 2 * pad), h = Math.max(8, A + D + 2 * pad);
      const c = scratchCtx(w, h); c.font = `${E}px "${fam}"`; c.fillStyle = '#000'; c.textBaseline = 'alphabetic';
      const ox = pad + L, oy = pad + A; c.fillText(ch, ox, oy);
      const d = c.getImageData(0, 0, w, h).data, alpha = new Uint8Array(w * h);
      for (let i = 0; i < w * h; i++) alpha[i] = d[i * 4 + 3];
      const { strokes, sw } = skeletonStrokes(alpha, w, h, family ? null : this.swRef());
      const r = Math.max(1, Math.round(sw * 0.28));
      const out = [];
      for (const s of strokes) {
        let pts = s.pts;
        if (s.dot) {
          const [cx, cy] = pts[0], q = sw * 0.09; // a pen dot: a tiny tick
          out.push([[(cx - q - ox) / E, (cy + q * 0.3 - oy) / E], [(cx + q - ox) / E, (cy - q * 0.3 - oy) / E]]); continue;
        }
        pts = smooth(pts, r, !!s.closed);
        pts = smooth(pts, r, !!s.closed);
        if (!s.closed) { // extend free ends by ~half the stroke width (skeleton stops short)
          for (const atStart of [true, false]) {
            const a = atStart ? pts[0] : pts[pts.length - 1], b = atStart ? pts[Math.min(3, pts.length - 1)] : pts[Math.max(0, pts.length - 4)];
            const dx = a[0] - b[0], dy = a[1] - b[1], L2 = Math.hypot(dx, dy) || 1, ex = sw * 0.42;
            const p = [a[0] + dx / L2 * ex, a[1] + dy / L2 * ex];
            if (atStart) pts.unshift(p); else pts.push(p);
          }
        }
        pts = rdp(pts, 0.45);
        out.push(pts.map(([x, y]) => [(x - ox) / E, (y - oy) / E]));
      }
      out.sort((a, b) => Math.min(...a.map(p => p[0])) - Math.min(...b.map(p => p[0])));
      return { adv: m.width / E, strokes: out, sw: sw / E };
    }
    swRef() {
      if (this._sw === undefined) { this._sw = null; const a = this.raw('l').sw, b = this.raw('H').sw, c = this.raw('o').sw; this._sw = [a, b, c].sort((p, q) => p - q)[1] * E; }
      return this._sw;
    }
    metrics() {
      if (this._m) return this._m;
      const bb = (g) => { let y0 = 0; for (const s of g.strokes) for (const p of s) y0 = Math.min(y0, p[1]); return -y0; };
      const x = this.glyph('x'), H = this.glyph('H');
      const xh = bb(x) || 0.45, cap = bb(H) || 0.7;
      return (this._m = { xh, cap, sw: H.sw || 0.06 });
    }
    glyph(ch) {
      if (this.cache.has(ch)) return this.cache.get(ch);
      let g;
      if (ALIAS[ch] !== undefined && ALIAS[ch] !== ch) g = this.glyph(ALIAS[ch]);
      else if (ch === ' ') { const c = scratchCtx(4, 4); c.font = `${E}px "${this.family}"`; g = { adv: c.measureText(' ').width / E, strokes: [] }; }
      else if (SUB.includes(ch)) g = this.scaled(SUBB[SUB.indexOf(ch)], 0.62, 0.16);
      else if (SUP.includes(ch)) g = this.scaled(SUPB[SUP.indexOf(ch)], 0.62, -0.42);
      else if (ch === '¹') g = this.scaled('1', 0.62, -0.42);
      else if (SYMBOLS[ch] && !(this.has(ch) && !FORCE_SYM.has(ch))) g = SYMBOLS[ch](this);
      else if (this.has(ch)) g = this.raw(ch);
      else if (/[̀-ͯ]/.test(ch.normalize('NFD')) && ch.normalize('NFD')[0] !== ch) g = this.glyph(ch.normalize('NFD')[0]);
      else g = this.raw(ch, 'Helvetica, Arial, sans-serif');
      this.cache.set(ch, g);
      return g;
    }
    scaled(base, k, shiftCapFrac) {
      const g = this.glyph(base), M = this.metrics();
      const dy = shiftCapFrac > 0 ? shiftCapFrac * M.xh * 1.6 : shiftCapFrac * M.cap * 1.0 - 0.0;
      return { adv: g.adv * k + 0.01, strokes: g.strokes.map(s => s.map(([x, y]) => [x * k + 0.01, y * k + dy])) };
    }
  }

  // hand-drawn fallbacks for symbols handwriting fonts usually lack (em units, baseline y=0, up is negative)
  const FORCE_SYM = new Set(['&', '1', 'F', '·', "'", '"', '→', '←', '↔', '≠', 'Δ', '≈', '≤', '≥', '½', '¼', '¾', 'Å', '÷', '×', '°', '•', '−', '–', '—']);
  const line = (x1, y1, x2, y2, n = 4) => { const o = []; for (let i = 0; i <= n; i++) o.push([x1 + (x2 - x1) * i / n, y1 + (y2 - y1) * i / n]); return o; };
  const arc = (cx, cy, rx, ry, a0, a1, n = 14) => { const o = []; for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; o.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]); } return o; };
  const SYMBOLS = {
    'F': f => { const { cap: c } = f.metrics(); return { adv: c * 0.68, strokes: [[[0.6 * c, -1.0 * c], [0.36 * c, -1.01 * c], [0.12 * c, -0.99 * c], [0.11 * c, -0.5 * c], [0.1 * c, 0]], [[0.12 * c, -0.52 * c], [0.3 * c, -0.53 * c], [0.47 * c, -0.535 * c]]] }; },
    '&': f => { const { cap } = f.metrics(), c = cap; const P = [[0.66, 0], [0.42, -0.25], [0.2, -0.55], [0.16, -0.78], [0.24, -0.95], [0.36, -1], [0.46, -0.93], [0.47, -0.8], [0.38, -0.65], [0.16, -0.48], [0.06, -0.3], [0.08, -0.12], [0.2, -0.01], [0.36, 0], [0.52, -0.12], [0.64, -0.36]]; return { adv: c * 0.8, strokes: [P.map(([x, y]) => [x * c, y * c])] }; },
    '1': f => { const g = f.raw('1'), { cap } = f.metrics(); let x0 = 1e9, x1 = -1e9; for (const s of g.strokes) for (const p of s) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); } const xc = x1 - Math.min(cap * 0.12, (x1 - x0) * 0.3); return { adv: g.adv, strokes: [[[xc - cap * 0.2, -cap * 0.78], [xc - cap * 0.07, -cap * 0.9], [xc, -cap], [xc - cap * 0.01, -cap * 0.5], [xc - cap * 0.015, 0]]] }; },
    '·': f => { const { xh } = f.metrics(); return { adv: xh * 0.55, strokes: [[[xh * 0.25, -xh * 0.47], [xh * 0.29, -xh * 0.5]]] }; },
    "'": f => { const { cap, xh } = f.metrics(); return { adv: xh * 0.42, strokes: [[[xh * 0.2, -cap * 1.0], [xh * 0.18, -cap * 0.86], [xh * 0.15, -cap * 0.7]]] }; },
    '"': f => { const { cap, xh } = f.metrics(); return { adv: xh * 0.7, strokes: [[[xh * 0.2, -cap * 1.0], [xh * 0.18, -cap * 0.86], [xh * 0.15, -cap * 0.7]], [[xh * 0.46, -cap * 1.0], [xh * 0.44, -cap * 0.86], [xh * 0.41, -cap * 0.7]]] }; },
    '→': f => { const { xh } = f.metrics(), y = -xh * 0.48, L = xh * 1.55, hd = xh * 0.3; return { adv: L + xh * 0.32, strokes: [line(xh * 0.12, y + 0.004, L, y), [[L - hd * 1.05, y - hd * 0.85], [L - hd * 0.4, y - hd * 0.3], [L + 0.01, y], [L - hd * 0.45, y + hd * 0.35], [L - hd * 1.05, y + hd * 0.85]]] }; },
    '←': f => { const g = SYMBOLS['→'](f), W = g.adv; return { adv: W, strokes: g.strokes.map(s => s.map(([x, y]) => [W - x, y])) }; },
    '↔': f => { const g = SYMBOLS['→'](f), W = g.adv; return { adv: W, strokes: g.strokes.concat([g.strokes[1].map(([x, y]) => [W - x, y])]) }; },
    '−': f => { const { xh } = f.metrics(); return { adv: xh * 1.05, strokes: [line(xh * 0.12, -xh * 0.47, xh * 0.9, -xh * 0.49)] }; },
    '–': f => { const { xh } = f.metrics(); return { adv: xh * 1.15, strokes: [line(xh * 0.1, -xh * 0.45, xh * 1.0, -xh * 0.47)] }; },
    '—': f => { const { xh } = f.metrics(); return { adv: xh * 1.9, strokes: [line(xh * 0.1, -xh * 0.45, xh * 1.75, -xh * 0.48)] }; },
    '×': f => { const { xh } = f.metrics(), s = xh * 0.62, c = -xh * 0.48, x0 = xh * 0.16; return { adv: s + xh * 0.4, strokes: [line(x0, c - s / 2, x0 + s, c + s / 2), line(x0 + s, c - s / 2, x0, c + s / 2)] }; },
    '÷': f => { const { xh } = f.metrics(), c = -xh * 0.48, w = xh * 0.85, d = xh * 0.05; return { adv: w + xh * 0.3, strokes: [line(xh * 0.1, c, xh * 0.1 + w, c), [[xh * 0.1 + w / 2 - d, c - xh * 0.33], [xh * 0.1 + w / 2 + d, c - xh * 0.35]], [[xh * 0.1 + w / 2 - d, c + xh * 0.35], [xh * 0.1 + w / 2 + d, c + xh * 0.33]]] }; },
    '°': f => { const { cap } = f.metrics(), r = cap * 0.14; return { adv: r * 2 + cap * 0.18, strokes: [arc(cap * 0.08 + r, -cap + r, r, r, -Math.PI / 2, Math.PI * 1.55)] }; },
    '•': f => { const { xh } = f.metrics(), r = xh * 0.13; return { adv: xh * 0.6, strokes: [arc(xh * 0.28, -xh * 0.5, r, r, 0, Math.PI * 4, 18)] }; },
    '≈': f => { const { xh } = f.metrics(), w = xh * 0.9, wave = (y) => { const o = []; for (let i = 0; i <= 10; i++) { const t = i / 10; o.push([xh * 0.1 + w * t, y - Math.sin(t * Math.PI * 2) * xh * 0.08]); } return o; }; return { adv: w + xh * 0.3, strokes: [wave(-xh * 0.62), wave(-xh * 0.32)] }; },
    '≠': f => { const g = f.glyph('='), { xh } = f.metrics(); return { adv: g.adv, strokes: g.strokes.concat([line(g.adv * 0.32, xh * 0.02, g.adv * 0.66, -xh * 0.95)]) }; },
    '≤': f => { const g = f.glyph('<'), { xh } = f.metrics(); return { adv: g.adv, strokes: g.strokes.map(s => s.map(([x, y]) => [x, y - xh * 0.12])).concat([line(g.adv * 0.15, -xh * 0.02, g.adv * 0.85, -xh * 0.04)]) }; },
    '≥': f => { const g = f.glyph('>'), { xh } = f.metrics(); return { adv: g.adv, strokes: g.strokes.map(s => s.map(([x, y]) => [x, y - xh * 0.12])).concat([line(g.adv * 0.15, -xh * 0.04, g.adv * 0.85, -xh * 0.02)]) }; },
    'Δ': f => { const { cap } = f.metrics(), w = cap * 0.82; return { adv: w + cap * 0.22, strokes: [[[cap * 0.08, -0.01], [cap * 0.08 + w * 0.5, -cap], [cap * 0.08 + w, 0], [cap * 0.04, 0.005]]] }; },
    'Å': f => { const g = f.glyph('A'), { cap } = f.metrics(); let x0 = 1e9, x1 = -1e9; for (const s of g.strokes) for (const p of s) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); } const r = cap * 0.11; return { adv: g.adv, strokes: g.strokes.concat([arc((x0 + x1) / 2, -cap - r * 1.9, r, r, Math.PI / 2, Math.PI * 2.45)]) }; },
    '½': f => frac(f, '1', '2'), '¼': f => frac(f, '1', '4'), '¾': f => frac(f, '3', '4'),
  };
  function frac(f, a, b) {
    const { cap } = f.metrics(), A = f.glyph(a), B = f.glyph(b), k = 0.55;
    const s1 = A.strokes.map(s => s.map(([x, y]) => [x * k + 0.01, y * k - cap * 0.45]));
    const sx = A.adv * k + 0.02;
    const sl = [line(sx, 0.0, sx + cap * 0.38, -cap, 3)];
    const s2 = B.strokes.map(s => s.map(([x, y]) => [x * k + sx + cap * 0.3, y * k]));
    return { adv: sx + cap * 0.3 + B.adv * k + 0.02, strokes: s1.concat(sl, s2) };
  }

  // ---------- page layout ----------
  const BOLD_RE = /bold|black|heavy|semibold|demi|extrabold/i, ITAL_RE = /italic|oblique/i;

  /* items: [{str, x, y, ang, size, w, bold, italic}] in mm (baseline origin). Returns merged lines. */
  function buildRuns(items) {
    const runs = []; let cur = null;
    for (const it of items) {
      const str = cleanText(it.str);
      if (!str.trim()) { if (cur) cur.pendSpace = true; continue; }
      let merge = false, gap = 0;
      if (cur && Math.abs(it.ang - cur.ang) < 0.02 && Math.abs(it.size - cur.size) < 0.25 * cur.size) {
        const c = Math.cos(cur.ang), s = Math.sin(cur.ang), dx = it.x - cur.x, dy = it.y - cur.y;
        const along = dx * c + dy * s, across = -dx * s + dy * c;
        gap = along - cur.w;
        if (Math.abs(across) < 0.3 * cur.size && gap > -0.6 * cur.size && gap < 1.1 * cur.size) merge = true;
      }
      if (!merge) { cur = { x: it.x, y: it.y, ang: it.ang, size: it.size, w: 0, segs: [] }; runs.push(cur); gap = 0; }
      const seg = { str, bold: it.bold, italic: it.italic, start: cur.segs.length ? gap + cur.w : 0, w: it.w, gap: cur.segs.length ? gap : 0 };
      if (cur.segs.length) {
        const last = cur.segs[cur.segs.length - 1];
        if ((cur.pendSpace || gap > 0.2 * cur.size) && !/\s$/.test(last.str) && !/^\s/.test(str)) seg.str = ' ' + seg.str, seg.lead = true;
      }
      cur.pendSpace = false;
      cur.segs.push(seg);
      cur.w = Math.max(cur.w, seg.start + it.w);
    }
    return runs;
  }

  const DEF = { size: 1.0, mess: 1.0, slant: 0, margin: 0.35, pitch: 0.15, tilt: 0.35, tremor: 0.04, sizeVar: 0.06, waver: 0.18, slantVar: 1.5, pressure: 0.05, habits: 1, bold: 'double', stretch: false, squeeze: 0.78, seed: 7, plan: true };

  /* Lay out runs into strokes (mm). Returns {lines:[{strokes:[[x,y]...], bold:[...]}], stats} */
  function layoutPage(runs, font, P, pageSeed, aiMap) {
    P = Object.assign({}, DEF, P);
    const R = rngFrom((P.seed * 7919 + pageSeed * 104729) >>> 0);
    const M = font.metrics(), m = P.mess;
    const out = [];
    // tremor field (per page)
    const tre = [];
    for (let k = 0; k < 4; k++) { const wl = R.u(0.5, 1.8), th = R.u(0, Math.PI * 2); tre.push({ kx: Math.cos(th) * 2 * Math.PI / wl, ky: Math.sin(th) * 2 * Math.PI / wl, p: R.u(0, 6.3), q: R.u(0, 6.3) }); }
    const TA = P.tremor / Math.sqrt(2);
    const tremor = (x, y) => { let dx = 0, dy = 0; for (const t of tre) { const a = t.kx * x + t.ky * y; dx += Math.sin(a + t.p); dy += Math.sin(a + t.q); } return [x + dx * TA / 1.4, y + dy * TA / 1.4]; };
    // slow page-wide size field: writing grows/shrinks over regions of the page, slightly bigger toward the bottom (fatigue)
    const szw = [];
    for (let k = 0; k < 3; k++) { const wl = R.u(45, 160), th = R.u(0, Math.PI * 2); szw.push({ kx: Math.cos(th) * 2 * Math.PI / wl, ky: Math.sin(th) * 2 * Math.PI / wl, p: R.u(0, 6.3), a: R.u(0.5, 1) }); }
    const szA = szw.reduce((a, w) => a + w.a, 0);
    const sizeField = (X, Y) => { let v = 0; for (const w of szw) v += w.a * Math.sin(w.kx * X + w.ky * Y + w.p); return v / szA * 1.3 + (Y / 297 - 0.5) * 0.5; };
    // the writer: habits that stay the same on every page, and 3 versions (allographs) of each letter
    const VR = rngFrom((P.seed * 2654435761 + 17) >>> 0), H = P.habits;
    const habit = { dotDx: VR.u(0.01, 0.06) * H, dotDy: VR.u(-0.03, 0.01) * H, dotAng: VR.u(-0.9, 0.3), xbarDy: VR.u(-0.02, 0.02) * H };
    const VAR = new Map();
    const variant = (ch, k) => {
      let a = VAR.get(ch); if (!a) VAR.set(ch, a = []);
      while (a.length <= k) a.push({ w1: VR.g() * 0.014 * H, w2: VR.g() * 0.014 * H, f1: VR.u(0.8, 2.2), f2: VR.u(0.8, 2.2), p1: VR.u(0, 6.3), p2: VR.u(0, 6.3),
        asp: 1 + VR.g() * 0.035 * H, rot: VR.g() * 0.015 * H, sk: VR.g() * 0.02 * H, so: [] });
      return a[k];
    };
    const strokeOff = (v, k) => { while (v.so.length <= k) v.so.push([VR.g() * 0.014 * H, VR.g() * 0.014 * H]); return v.so[k]; };
    let slantWalk = 0;
    let pitchWalk = 0;
    for (const run of runs) {
      // per-line nuisance: margin jitter, pitch drift, baseline tilt
      const mx = R.u(-P.margin, P.margin);
      pitchWalk = Math.max(-P.pitch, Math.min(P.pitch, pitchWalk * 0.6 + R.u(-P.pitch, P.pitch) * 0.8));
      const tilt = R.u(-P.tilt, P.tilt) * Math.PI / 180;
      const ang = run.ang + tilt, ca = Math.cos(ang), sa = Math.sin(ang);
      const ox = run.x + mx * Math.cos(run.ang) - pitchWalk * Math.sin(run.ang), oy = run.y + mx * Math.sin(run.ang) + pitchWalk * Math.cos(run.ang);
      // size: match x-height of the source (Helvetica-ish 0.52 em)
      let s = run.size * 0.523 * P.size / M.xh; // mm per glyph-em
      // size variation: line factor = mean of the page field over the line + a per-line wobble
      const lineRand = R.g() * 0.35;
      const fAt = (X) => 1 + P.sizeVar * Math.max(-1.6, Math.min(1.6, sizeField(X, run.y) + lineRand));
      let fl = 0; for (let k = 0; k < 5; k++) fl += fAt(run.x + run.w * k / 4) / 5;
      s *= fl;
      // baseline that isn't level: slow wave + slight bow, starting on the line (0 at the left edge)
      const wA = P.waver, wl1 = R.u(25, 75), wl2 = R.u(7, 18), wp1 = R.u(0, 6.3), wp2 = R.u(0, 6.3), bow = R.g() * 0.5 * wA, Lw = Math.max(run.w, 5);
      const wav0 = (t) => wA * (0.7 * Math.sin(2 * Math.PI * t / wl1 + wp1) + 0.3 * Math.sin(2 * Math.PI * t / wl2 + wp2)) + bow * Math.pow(t / Lw, 2);
      const w00 = wav0(0), wave = (t) => wav0(t) - w00;
      // per-line slant drift + letter-spacing habit
      slantWalk = slantWalk * 0.7 + R.g() * P.slantVar * 0.7;
      const lineSk = slantWalk * Math.PI / 180, lineSp = 1 + R.g() * 0.03 * m;
      const lineStrokes = [], boldStrokes = [];
      let drift = 0;
      let maxLx = 0;
      // flow the whole line as one stream; only re-anchor at wide (tab-like) gaps
      // pieces: one per character, or (AI mode) one per model-written chunk plus symbol glyphs in between
      const segGl = run.segs.map((seg, si) => {
        if (!aiMap) return Array.from(seg.str).map(ch => ({ ch, g: font.glyph(ch) }));
        const o = [];
        aiPieces(seg.str).forEach((pc, pi) => {
          const res = pc.ai && aiMap[runs.indexOf(run) + ':' + si + ':' + pi];
          if (res) o.push({ ch: pc.t, g: aiGlyph(res, M) });
          else for (const ch of pc.t) o.push({ ch, g: font.glyph(ch) });
        });
        return o;
      });
      const natAll = segGl.reduce((a, gl) => a + gl.reduce((b, p) => b + p.g.adv * (p.g.ai ? 1 : lineSp), 0), 0) * s;
      let xs = 1, ss = s, extraAll = 0;
      if (run.w > 0.3 && natAll > 0) {
        const r = run.w * (aiMap ? 0.96 : 1) / natAll; // model writing fills the whole line: keep a little gutter
        if (r < 1) { xs = Math.max(r, P.squeeze); if (xs > r) ss = s * r / xs; }
        else if (P.stretch) { const n = segGl.reduce((a, gl) => a + gl.length, 0); if (n > 1) extraAll = Math.min((run.w - natAll) / (n - 1), 0.08 * s); }
      }
      // crowding: letters spread at the start of a line and bunch toward the end (more so when squeezed)
      const crowd = (xs < 0.999 || ss < s * 0.999) ? 0.05 : 0.025;
      let x = 0, wk = 0, wordSlope = 0, wordBy = 0;
      for (let si = 0; si < run.segs.length; si++) {
        const seg = run.segs[si], gl = segGl[si].map(p => p.g), chars = segGl[si].map(p => p.ch), extra = extraAll;
        if (!gl.length) continue;
        if (si > 0 && seg.gap > 0.45 * run.size) x = Math.max(x, seg.start - (seg.lead ? gl[0].adv * ss * xs : 0));
        for (let i = 0; i < chars.length; i++) {
          const g = gl[i], isAI = !!g.ai, am = isAI ? 0 : 1;
          // per-letter size field / crowding / spacing jitter: for a model-written chunk (often a whole line) these
          // would stretch the entire chunk, so it takes only the line-level size; the model spaces its own letters
          const fg = isAI ? 1 : fAt(run.x + x) / fl, gs = ss * fg; // this glyph's size, following the page field
          const tl = Math.min(1, x / Math.max(run.w, 1)), cf = isAI ? 1 : 1 + crowd * (1 - 2 * tl);
          const adv = g.adv * gs * xs * (isAI ? 1 : lineSp) * cf;
          if (!g.strokes.length) { x += adv / cf * Math.max(0.9, cf) * Math.max(0.85, 1 + R.g() * 0.12 * m) + extra; wk = 0; continue; }
          if (wk === 0) { wordSlope = R.g() * 0.005 * m; wordBy = R.g() * 0.012 * m; }
          // word rhythm: first letter a touch bigger, later letters slightly smaller and sliding
          const wf = 1 + (wk === 0 ? 0.025 : 0) * m - Math.min(wk, 10) * 0.003 * m;
          // model-written chunks already vary letter by letter: only line-level effects apply to them
          const V = isAI ? NOVAR : variant(chars[i], (() => { const q = R.u(0, 1); return q < 0.5 ? 0 : q < 0.8 ? 1 : 2; })());
          drift = drift * 0.88 + R.g() * 0.012 * m;
          const rot = V.rot + R.g() * (isAI ? 0.004 : 0.016) * m, sc = isAI ? 1 : (1 + R.g() * 0.03 * m) * wf;
          const sk = Math.tan((P.slant + (seg.italic ? 9 : 0)) * Math.PI / 180 + lineSk + V.sk + R.g() * 0.024 * m * am);
          const by = drift + wordBy + wk * wordSlope * am + R.g() * 0.01 * m * am; // em
          const gx = x + R.g() * 0.012 * m * gs;
          const w1 = R.g() * 0.01 * m * am, w2 = R.g() * 0.01 * m * am, f1 = R.u(1, 2.5), f2 = R.u(1, 2.5), p1 = R.u(0, 6.3), p2 = R.u(0, 6.3);
          const cr = Math.cos(rot), sr = Math.sin(rot);
          const tf = (u, v) => {
            u += V.w1 * Math.sin(2 * Math.PI * V.f1 * v + V.p1) + w1 * Math.sin(2 * Math.PI * f1 * v + p1);
            v += V.w2 * Math.sin(2 * Math.PI * V.f2 * u + V.p2) + w2 * Math.sin(2 * Math.PI * f2 * u + p2);
            u = (u - sk * v) * sc * xs * V.asp; v = v * sc;
            const uu = u * cr - v * sr, vv = u * sr + v * cr;
            const lx = gx + uu * gs, ly = (vv + by) * gs + wave(lx); // line-local mm
            if (lx > maxLx) maxLx = lx;
            return [ox + lx * ca - ly * sa, oy + lx * sa + ly * ca];
          };
          const glyphStrokes = [], multi = !isAI && g.strokes.length > 1 && /\p{L}/u.test(chars[i]);
          for (let k = 0; k < g.strokes.length; k++) {
            let pts = g.strokes[k].slice();
            const isDot = !isAI && pts.length === 2 && Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]) < 0.06;
            if (isDot) { // a dot is a quick tick: varied length and angle, i/j dots land where this writer puts them
              const cx = (pts[0][0] + pts[1][0]) / 2, cy = (pts[0][1] + pts[1][1]) / 2, high = cy < -M.xh * 0.9;
              const q = Math.max(0.012, Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]) / 2) * R.u(0.6, 1.5), an = habit.dotAng + R.g() * 0.6;
              const dx = high ? habit.dotDx + R.g() * 0.025 * m : R.g() * 0.008, dy = high ? habit.dotDy + R.g() * 0.02 * m : R.g() * 0.006;
              pts = [[cx + dx - q * Math.cos(an), cy + dy + q * Math.sin(an)], [cx + dx + q * Math.cos(an), cy + dy - q * Math.sin(an)]];
            } else if (multi) { // separate pen strokes don't land exactly where the font joins them
              const [ox0, oy0] = strokeOff(V, k), jx = ox0 + R.g() * 0.01 * m, jy = oy0 + R.g() * 0.01 * m;
              const flat = pts.length >= 2 && Math.abs(pts[pts.length - 1][1] - pts[0][1]) < 0.3 * Math.abs(pts[pts.length - 1][0] - pts[0][0]);
              pts = pts.map(([u, v]) => [u + jx, v + jy + (flat ? habit.xbarDy : 0)]);
            }
            if (!isDot && !isAI && pts.length >= 2) { // tiny over/undershoot at stroke ends
              const e0 = R.g() * 0.012 * m, e1 = R.g() * 0.012 * m;
              const a = pts[0], b = pts[1], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
              pts[0] = [a[0] - (b[0] - a[0]) / L * e0, a[1] - (b[1] - a[1]) / L * e0];
              const z = pts[pts.length - 1], y = pts[pts.length - 2], L2 = Math.hypot(z[0] - y[0], z[1] - y[1]) || 1;
              pts[pts.length - 1] = [z[0] + (z[0] - y[0]) / L2 * e1, z[1] + (z[1] - y[1]) / L2 * e1];
            }
            glyphStrokes.push(resample(pts.map(([u, v]) => tf(u, v)), 0.18).map(([X, Y]) => tremor(X, Y)));
          }
          // pen order inside the glyph: nearest next stroke, either direction (less pen-up travel)
          let pen = lineStrokes.length ? lineStrokes[lineStrokes.length - 1].slice(-1)[0] : null;
          const ordered = P.plan && !isAI ? orderStrokes(glyphStrokes, pen) : glyphStrokes; // AI strokes keep the real writing order
          for (const mm of ordered) {
            lineStrokes.push(mm);
            if (seg.bold && P.bold === 'double') { // go back over the stroke right away, like retracing a bold word
              const off = Math.max(0.07, 0.035 * gs), oa = R.u(-0.4, 0.4) + Math.PI / 4;
              lineStrokes.push(mm.map(([X, Y], k) => [X + off * Math.cos(oa) + Math.sin(k * 0.7) * 0.01, Y - off * Math.sin(oa) * 0.6]).reverse());
            } else if (P.pressure > 0) { // pressure: down-strokes come out a little heavier (thin tapered second pass)
              const sw = swell(mm, gs * M.xh * 0.45, P.pressure * R.u(0.6, 1.2), R);
              if (sw) lineStrokes.push(sw);
            }
          }
          wk++;
          x += isAI ? adv + extra : adv * (1 + (sc * V.asp - 1) * 0.6) * (1 + R.g() * 0.025 * m) + extra; // a bigger/wider letter takes more room
        }
      }
      out.push({ strokes: lineStrokes, bold: boldStrokes, ovf: maxLx - run.w, w: run.w, fl, r: run.w / natAll });
    }
    return P.plan ? planPage(out) : out;
  }
  // the longest mostly-vertical run of a stroke gets a tapered offset copy, drawn back toward where it began
  function swell(pts, minLen, w, R) {
    if (pts.length < 4 || R.u(0, 1) > 0.75) return null;
    let best = null, i0 = 0, len = 0;
    for (let i = 1; i <= pts.length; i++) {
      const ok = i < pts.length && Math.abs(pts[i][1] - pts[i - 1][1]) > 1.2 * Math.abs(pts[i][0] - pts[i - 1][0]);
      if (ok) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      else { if (len > minLen && (!best || len > best[2])) best = [i0, i - 1, len]; i0 = i; len = 0; }
    }
    if (!best) return null;
    const [a, b] = best, n = b - a, s0 = a + Math.round(n * 0.12), s1 = b - Math.round(n * 0.12);
    if (s1 - s0 < 2) return null;
    const side = R.u(0, 1) < 0.5 ? -1 : 1, o = [];
    for (let i = s0; i <= s1; i++) {
      const p = pts[Math.max(0, i - 1)], q = pts[Math.min(pts.length - 1, i + 1)], dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy) || 1;
      const t = (i - s0) / (s1 - s0), k = Math.sin(Math.PI * Math.pow(t, 0.8)) * w * side;
      o.push([pts[i][0] - dy / L * k, pts[i][1] + dx / L * k]);
    }
    return o.reverse();
  }
  // ---------- AI handwriting (strokes written by the handwriting-synthesis model, see ai/) ----------
  // characters the model writes well ('#' is in its alphabet but comes out garbled)
  const AI_OK = new Set(Array.from(' !"\'(),-.0123456789:;?ABCDEFGHIJKLMNOPRSTUVWYabcdefghijklmnopqrstuvwxyz'));
  // acronyms: the generator writes capitals spaced out, then closes the gaps. Capital H is still unreliable unless a
  // lowercase letter follows (NADH, H2O, H+ lose the crossbar and read "II"), so those H's are drawn by the glyph engine
  const aiOK = (str, i) => AI_OK.has(str[i]) && !(str[i] === 'H' && !/[a-z]/.test(str[i + 1] || ''));
  const LIGA = { 'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬀ': 'ff', 'ﬃ': 'ffi', 'ﬄ': 'ffl', '’': "'", '‘': "'", '“': '"', '”': '"' };
  const NOVAR = { w1: 0, w2: 0, f1: 1, f2: 1, p1: 0, p2: 0, asp: 1, rot: 0, sk: 0, so: [] };
  // split text into chunks the model can write and single characters it can't (drawn from the font / symbols)
  function aiPieces(str) {
    const o = []; let cur = '';
    const flush = () => {
      if (!cur) return;
      const lead = cur.match(/^ */)[0], trail = cur.match(/ *$/)[0], core = cur.trim();
      if (lead) o.push({ t: lead, ai: false });
      if (core) { // the model writes at most ~60 characters well: split long chunks at a space
        let rest = core;
        while (rest.length > 60) { let k = rest.lastIndexOf(' ', 50); if (k < 10) k = 50; o.push({ t: rest.slice(0, k), ai: true }); o.push({ t: ' ', ai: false }); rest = rest.slice(k).trimStart(); }
        o.push({ t: rest, ai: true });
      }
      if (trail && trail !== cur) o.push({ t: trail, ai: false });
      cur = '';
    };
    const cs = Array.from(str.replace(/[ﬁﬂﬀﬃﬄ’‘“”]/g, (c) => LIGA[c]));
    cs.forEach((ch, i) => { if (aiOK(cs, i)) cur += ch; else { flush(); o.push({ t: ch, ai: false }); } });
    flush();
    return o;
  }
  // chunks the model has to write for one page: id -> text, and the width/x-height ratio of the original
  function aiChunks(runs) {
    const o = [];
    runs.forEach((run, ri) => {
      const total = run.segs.reduce((a, sg) => a + sg.str.length, 0) || 1, xhOrig = run.size * 0.523;
      run.segs.forEach((seg, si) => aiPieces(seg.str).forEach((pc, pi) => {
        if (pc.ai) o.push({ id: ri + ':' + si + ':' + pi, t: pc.t, target: run.w * pc.t.length / total / xhOrig, bold: !!seg.bold });
      }));
    });
    return o;
  }
  function aiGlyph(res, M) {
    const k = M.xh, lead = 0.07 * k;
    return { ai: true, adv: (res.w + 0.2) * k + lead, strokes: res.strokes.map(s => s.map(([x, y]) => [x * k + lead, y * k])) };
  }
  function orderStrokes(strokes, pen) {
    const left = strokes.slice(), o = [];
    if (!pen) return left;
    while (left.length) {
      let bi = 0, br = false, bd = Infinity;
      for (let i = 0; i < left.length; i++) {
        const s = left[i], a = s[0], b = s[s.length - 1];
        const da = (a[0] - pen[0]) ** 2 + (a[1] - pen[1]) ** 2, db = (b[0] - pen[0]) ** 2 + (b[1] - pen[1]) ** 2;
        if (da < bd) { bd = da; bi = i; br = false; }
        if (db < bd) { bd = db; bi = i; br = true; }
      }
      const s = left.splice(bi, 1)[0], t = br ? s.slice().reverse() : s;
      o.push(t); pen = t[t.length - 1];
    }
    return o;
  }
  // plotter plan: order lines by nearest start (lines keep their writing direction), join strokes that
  // touch (pen stays down) and drop points the plotter can't resolve (RDP 0.008 mm)
  function planPage(lines) {
    const left = lines.filter(l => l.strokes.length), o = [];
    let pen = [0, 0];
    while (left.length) {
      let bi = 0, bd = Infinity;
      for (let i = 0; i < left.length; i++) { const a = left[i].strokes[0][0], d = (a[0] - pen[0]) ** 2 + (a[1] - pen[1]) ** 2; if (d < bd) { bd = d; bi = i; } }
      const l = left.splice(bi, 1)[0], st = [];
      for (const s of l.strokes) {
        const t = rdp(s, 0.008), prev = st[st.length - 1];
        if (prev) { const z = prev[prev.length - 1]; if (Math.hypot(t[0][0] - z[0], t[0][1] - z[1]) < 0.06) { for (let k = 1; k < t.length; k++) prev.push(t[k]); continue; } }
        st.push(t.slice());
      }
      o.push({ strokes: st, bold: [], ovf: l.ovf, w: l.w, fl: l.fl, r: l.r });
      const ls = st[st.length - 1]; pen = ls[ls.length - 1];
    }
    return o;
  }
  // resample along a smooth curve through the points (chord-scaled Hermite); sharp corners (> 55° turn) stay sharp
  function resample(pts, maxSeg) {
    const n = pts.length, o = [pts[0]];
    if (n < 3) { for (let i = 1; i < n; i++) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], k = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / maxSeg); for (let j = 1; j <= k; j++) o.push([x0 + (x1 - x0) * j / k, y0 + (y1 - y0) * j / k]); } return o; }
    const unit = (x, y) => { const L = Math.hypot(x, y) || 1; return [x / L, y / L]; };
    const tan = pts.map((p, i) => {
      if (i === 0) return unit(pts[1][0] - p[0], pts[1][1] - p[1]);
      if (i === n - 1) return unit(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]);
      const a = unit(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]), b = unit(pts[i + 1][0] - p[0], pts[i + 1][1] - p[1]);
      if (a[0] * b[0] + a[1] * b[1] < 0.57) return null; // corner
      return unit(a[0] + b[0], a[1] + b[1]);
    });
    for (let i = 1; i < n; i++) {
      const p = pts[i - 1], q = pts[i], L = Math.hypot(q[0] - p[0], q[1] - p[1]), k = Math.max(1, Math.ceil(L / maxSeg));
      const d = unit(q[0] - p[0], q[1] - p[1]), m0 = tan[i - 1] || d, m1 = tan[i] || d;
      for (let j = 1; j <= k; j++) {
        const t = j / k, t2 = t * t, t3 = t2 * t, h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
        o.push([h00 * p[0] + h10 * L * m0[0] + h01 * q[0] + h11 * L * m1[0], h00 * p[1] + h10 * L * m0[1] + h01 * q[1] + h11 * L * m1[1]]);
      }
    }
    return o;
  }

  // ---------- output ----------
  function toSVG(pages, opt) {
    // one SVG per page: [{wmm,hmm,lines}]
    return pages.map(pg0 => {
      const f = (v) => (Math.round(v * 100) / 100).toString();
      const pg = Object.assign({}, pg0); // snap near-A4 pages to exactly 210 × 297 mm
      if (Math.abs(pg.wmm - 210) < 1.5 && Math.abs(pg.hmm - 297) < 1.5) { pg.wmm = 210; pg.hmm = 297; } else if (Math.abs(pg.wmm - 297) < 1.5 && Math.abs(pg.hmm - 210) < 1.5) { pg.wmm = 297; pg.hmm = 210; }
      const pathOf = (strokes) => strokes.map(s => 'M' + s.map(p => f(p[0]) + ' ' + f(p[1])).join('L')).join('');
      const body = pg.lines.map(l => {
        let d = pathOf(l.strokes); if (l.bold.length) d += pathOf(l.bold);
        return d ? `<path d="${d}"/>` : '';
      }).join('\n');
      return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${f(pg.wmm)}mm" height="${f(pg.hmm)}mm" viewBox="0 0 ${f(pg.wmm)} ${f(pg.hmm)}">\n<g inkscape:groupmode="layer" inkscape:label="1-handwriting" fill="none" stroke="${opt.color}" stroke-width="${opt.pen}" stroke-linecap="round" stroke-linejoin="round">\n${body}\n</g>\n</svg>\n`;
    });
  }
  function drawCanvas(ctx, pg, pxPerMm, opt) {
    ctx.save(); ctx.scale(pxPerMm, pxPerMm);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = opt.pen; ctx.strokeStyle = opt.color; ctx.globalAlpha = opt.alpha || 0.92;
    ctx.beginPath();
    for (const l of pg.lines) for (const s of l.strokes.concat(l.bold)) { ctx.moveTo(s[0][0], s[0][1]); for (let i = 1; i < s.length; i++) ctx.lineTo(s[i][0], s[i][1]); if (s.length === 1) ctx.lineTo(s[0][0] + 0.01, s[0][1]); }
    ctx.stroke(); ctx.restore();
  }
  function stats(pg) {
    let n = 0, draw = 0, travel = 0, last = null;
    for (const l of pg.lines) for (const s of l.strokes.concat(l.bold)) {
      n++; if (last) travel += Math.hypot(s[0][0] - last[0], s[0][1] - last[1]);
      for (let i = 1; i < s.length; i++) draw += Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]);
      last = s[s.length - 1];
    }
    return { strokes: n, drawMm: draw, travelMm: travel };
  }

  G.HW = { aiChunks, aiPieces, HandFont, buildRuns, layoutPage, toSVG, drawCanvas, stats, rngFrom, BOLD_RE, ITAL_RE, cleanText, DEF };
})(window);
