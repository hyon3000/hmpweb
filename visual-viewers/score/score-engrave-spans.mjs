// Engraver mixin: ties, slurs (continued across system breaks), hairpins and the spanner kinds of FORMAT.md (ottava, hairpin, trill,
// pedal, gliss, tremolo, bracket, volta, slurx, lyricx). Spanners are resolved once per block from events and the keyframe `sp` list. MIT.
import { KINDS, WHOLE } from './score-model.mjs?v=ea6c3712';
import { GL } from './score-glyphs.mjs?v=65187dec';
import { wave } from './score-engrave-marks.mjs?v=95f4e15f';

export const spansMixin = {
  // Resolve every spanner of a block. preps = prepared measures of the block (index k). Returns [{kind, st, e, a:{k,t}, z:{k,t}|null, contL, contR}].
  collectSpans(preps) {
    const spans = [], waiting = [];
    if (!preps.length) return spans;
    const first = preps[0].m;
    for (const o of first.sp || []) { const { st, v, ...e } = o; const sp = { kind: e.t, st, e: { k: 'o', ...e }, a: { k: 0, t: 0 }, len: o.len, contL: true, z: null }; spans.push(sp); if (o.len < 0) waiting.push(sp); }
    preps.forEach((P, k) => P.m.v.forEach((sv, s) => sv.forEach((voice, vi) => {
      let t = 0;
      for (let ii = 0; ii < voice.length; ii++) {
        const e = voice[ii];
        if (e.k === 'o' && e.t === 'end') { for (let i = waiting.length - 1; i >= 0; i--) if (waiting[i].st === s && waiting[i].kind === e.of && !waiting[i].z) { waiting[i].z = { k, t }; waiting.splice(i, 1); break; } }
        else if (e.k === 'o' && KINDS[e.t] && KINDS[e.t].span) { const sp = { kind: e.t, st: s, e, a: { k, t }, len: e.len === undefined ? 0 : e.len, contL: false, z: null, ref: [P.m.m, s, vi, ii] }; spans.push(sp); if (sp.len < 0) waiting.push(sp); }
        if (!(e.k === 'x' || e.k === 'o' || e.gr)) t += evT(e);
      }
    })));
    for (const sp of spans) {
      if (sp.len < 0) { sp.contR = !sp.z; continue; }
      let rem = sp.len, idx = sp.a.k, tick = sp.a.t;
      for (; idx < preps.length; idx++) {
        const avail = preps[idx].len - tick;
        if (rem <= avail) { sp.z = { k: idx, t: tick + rem }; break; }
        rem -= avail; tick = 0;
      }
      sp.contR = !sp.z;
    }
    return spans;
  },
  // ---- ties and slurs
  incomingTies(C) {
    const { L, recs } = C, P = L.preps[L.sys.a], prev = P.prevM; if (!prev) return;
    const sp = this.sp, mp = C.mpos[0]; if (!mp) return;
    C.g.fillStyle = this.ink;
    prev.v.forEach((sv, s) => { if (!C.vis[s]) return; sv.forEach((voice, vi) => {
      let last = null; for (let k = voice.length - 1; k >= 0; k--) if (voice[k].k === 'n' || voice[k].k === 'c') { last = voice[k]; break; }
      if (!last) return;
      const lp = last.k === 'n' ? [last.p] : last.p, tied = lp.filter((p, q) => last.k === 'n' ? last.tie : (last.tie || (last.nd && last.nd[q] && last.nd[q].tie)));
      if (!tied.length) return;
      const cur = P.m.v[s] && P.m.v[s][vi] || []; let idx = -1; for (let i = 0; i < cur.length; i++) if ((cur[i].k === 'n' || cur[i].k === 'c') && !cur[i].gr) { idx = i; break; }
      if (idx < 0) return;
      const r = recs.get(P.m.m + ':' + s + ':' + vi + ':' + idx); if (!r || !r.ps) return;
      const ep = cur[idx].k === 'n' ? [cur[idx].p] : cur[idx].p;
      for (const p of tied) { const k = ep.indexOf(p); if (k < 0) continue; const up = this.tieUp(r, last), y = r.ys[k] + (up ? -0.5 : 0.5) * sp, x1 = r.headX(k) - 0.2 * sp, x0 = Math.min(mp.x0 + 0.2 * sp, x1 - 1.5 * sp); this.arc(C.g, x0, y, x1, y, (up ? -1 : 1) * Math.min(1.2 * sp, Math.max(0.6 * sp, (x1 - x0) * 0.15)), 0.1 * sp); }
    }); });
  },
  tieUp(r, e) { const d = (e && (e.tied || e.sld)) || r.e.tied || r.e.sld; if (d) return d === 'u'; return r.dir !== 'u'; },
  finishArcs(g, L, C) {
    const sp = this.sp, xEnd = C.xEnd, { recs } = C; g.strokeStyle = this.ink; g.fillStyle = this.ink;
    this.incomingTies(C);
    const lastM = L.preps[L.sys.b - 1].m.m;
    const nextRec = (r, s, vi, m, i) => {
      for (let mm = m, ii = i + 1; mm <= lastM; mm++, ii = 0) {
        const P = L.preps.find(p => p.m.m === mm); if (!P) return null;
        const arr = P.m.v[s] && P.m.v[s][vi] || [];
        for (; ii < arr.length; ii++) { const k = recs.get(mm + ':' + s + ':' + vi + ':' + ii); if (k && !k.grace && (k.ps || k.rest)) return k.ps ? k : null; }
      }
      return null;
    };
    for (const t of C.ties) {
      const { r } = t, e = r.e, up = this.tieUp(r, e), nx = nextRec(r, t.s, t.vi, t.m, t.i), pstr = e.k === 'n' ? [e.p] : e.p;
      const hw = r.hw || this.hwOf(4);
      for (let k = 0; k < r.ys.length; k++) {
        if (e.k === 'c' && !(e.tie || (e.nd && e.nd[k] && e.nd[k].tie))) continue;
        const x0 = r.headX(k) + hw + 0.2 * sp, y = r.ys[k] + (up ? -0.5 : 0.5) * sp;
        let x1;
        if (nx) { const q = nx.e.k === 'n' ? [nx.e.p] : nx.e.p, kk = q.indexOf(pstr[k]); x1 = kk < 0 ? x0 + 2.5 * sp : nx.headX(kk) - 0.2 * sp; if (x1 < x0 + sp) x1 = x0 + 2.5 * sp; }
        else x1 = L.total && t.m >= L.total - 1 ? Math.min(xEnd, x0 + 3 * sp) : Math.max(x0 + 2 * sp, xEnd - 0.3 * sp);
        { const tl = e.nd && e.nd[k] && e.nd[k].tl !== undefined ? e.nd[k].tl : e.tl; if (tl) x1 = Math.max(x0 + sp, x1 + tl * sp); }   // optional tie length adjust (staff spaces), set from the notehead settings
        const h = Math.min(1.4 * sp, Math.max(0.7 * sp, (x1 - x0) * 0.12));
        this.arc(g, x0, y, x1, y, (up ? -1 : 1) * h, 0.16 * sp);
      }
    }
    // slurs: pair starts and ends per (staff, voice, level)
    const groups = new Map();
    for (const q of C.slurs) { if (q.hp) continue; const key = q.s + ':' + q.vi + ':' + q.lvl; (groups.get(key) || groups.set(key, []).get(key)).push(q); }
    const sin = L.preps[L.sys.a].slurIn || [];
    sin.forEach((vs, si) => vs.forEach((d, vi) => { if (d > 0 && C.vis[si] && !groups.has(si + ':' + vi + ':1')) this.drawSlur(g, C, null, null, 1, true, true, si); }));
    const mp0 = C.mpos[0], xStart = mp0 ? mp0.cx : C.lx;
    for (const list of groups.values()) {
      list.sort((a, b) => a.m - b.m || a.i - b.i);
      const stack = [], f0 = list[0], din = f0.lvl === 1 && L.preps[L.sys.a].slurIn && L.preps[L.sys.a].slurIn[f0.s] ? (L.preps[L.sys.a].slurIn[f0.s][f0.vi] || 0) : 0;
      for (let q = 0; q < din; q++) stack.push({ virtual: true, lvl: 1 });
      for (const q of list) {
        if (!q.end) { stack.push(q); continue; }
        const st = stack.pop();
        this.drawSlur(g, C, st && !st.virtual ? st.r : null, q.end, st ? st.lvl : q.lvl, !st || st.virtual, false);
      }
      for (const st of stack) if (st.virtual) { if (st === stack[stack.length - 1]) this.drawSlur(g, C, null, null, 1, true, true, f0.s); } else this.drawSlur(g, C, st.r, null, st.lvl, false, true);
      for (const q of list) void q;
    }
    // v1 hairpins ("<" ">" ... "e")
    const hps = C.slurs.filter(x => x.hp);
    for (let a = 0; a < hps.length; a++) {
      const h = hps[a]; if (h.hp === 'e') continue;
      const z = hps.find((q, k) => k > a && q.s === h.s && q.hp === 'e') || null;
      const x0 = h.r.x, x1 = z ? z.r.x + (z.r.hw || sp) : xEnd - sp, y = h.top + 4 * sp + 3.2 * sp - 0.6 * sp;
      this.hairpinShape(g, x0, x1, y, h.hp === '<', 0.8 * sp);
    }
    void xStart;
  },
  drawSlur(g, C, ra, rb, lvl, incoming, outgoing, staffIdx) {
    const sp = this.sp, xEnd = C.xEnd, ref = ra || rb;
    if (!ref) { // slur passing through the whole system
      const mp = C.mpos[0], xa = mp ? mp.cx + 0.2 * sp : C.lx, xb = xEnd - sp, rs = [...C.recs.values()].filter(r => r.s === staffIdx && r.ps);
      const dirU = rs.length ? rs[0].dir !== 'u' : true, ys = rs.flatMap(r => r.ys), y = ys.length ? (dirU ? Math.min(...ys, C.tops[staffIdx]) - 0.9 * sp : Math.max(...ys, C.tops[staffIdx] + 4 * sp) + 0.9 * sp) : C.tops[staffIdx] - 0.9 * sp;
      this.arc(g, xa, y, xb, y, (dirU ? -1 : 1) * Math.min(3.2 * sp, (xb - xa) * 0.05 + sp), 0.2 * sp); return;
    }
    if (!ref.ys.length) return;
    const e = (ra || rb).e, dirU = e.sld ? e.sld === 'u' : ((ra || rb).dir !== 'u');
    const off = (lvl === 2 ? 1.9 : 0.9) * sp;
    // a slur starts outside the articulations of its end note and outside a stem end on its side; the notes under it are cleared below
    const yAt = r => {
      if (dirU) { let y = Math.min(...r.ys) - off; if (r.artUp != null) y = Math.min(y, r.artUp - 0.3 * sp); if (r.up && r.tip != null) y = Math.min(y, r.tip - 0.4 * sp); return y; }
      let y = Math.max(...r.ys) + off; if (r.artDn != null) y = Math.max(y, r.artDn + 0.3 * sp); if (r.up === false && r.tip != null) y = Math.max(y, r.tip + 0.4 * sp); return y;
    };
    const mp0 = C.mpos[0];
    const xa = ra ? ra.x + (ra.hw || sp) / 2 : (mp0 ? mp0.cx + 0.2 * sp : C.lx);
    const xb = rb ? rb.x + (rb.hw || sp) / 2 : xEnd - sp;
    const ya = ra ? yAt(ra) : (rb ? yAt(rb) : 0), yb = rb ? yAt(rb) : ya;
    const span = Math.max(1, xb - xa), h = Math.min(3.2 * sp, Math.max(1 * sp, span * 0.12));
    const dashed = e.slp === 'd';
    // the curve (control point at the middle +2h) must also clear the heads, stems and marks of the notes under it: first by rising higher,
    // near the ends by starting / ending further out
    const sg = dirU ? -1 : 1, obs = [];   // obs: [t, y] the curve must stay beyond (above for a slur above)
    {
      for (const q of C.recs.values()) {
        if (!((q.ps || q.rest) && !q.grace && q.s === ref.s && q.x > (ra ? ra.x : -Infinity) && q.x < (rb ? rb.x : Infinity) && q.ys.length)) continue;
        const o = this.beyondNote(q, dirU);
        for (const qx of [q.x - 0.5 * sp, q.x, q.x + (q.hw || sp) / 2, q.x + (q.hw || sp), q.x + (q.hw || sp) + 0.5 * sp]) { const t = (qx - xa) / span; if (t > 0.02 && t < 0.98) obs.push([t, o]); }   // across the whole width of the head and of the marks above it
      }
    }
    const [ya2, yb2, hh] = this.clearArc(xa, ya, xb, yb, dirU ? -h : h, obs);
    if (dashed) this.dashedArc(g, xa, ya2, xb, yb2, hh); else this.arc(g, xa, ya2, xb, yb2, hh, 0.2 * sp);
    void incoming; void outgoing;
  },
  // The y a slur or tie on one side (above: up) must stay beyond to clear a note: its heads (0.25 sp clear), the articulations, a stem end on that side and, over a slur, the marks above it
  beyondNote(q, up, marks = true) {
    const sp = this.sp;
    if (up) { let o = Math.min(...q.ys) - 0.75 * sp; if (q.artUp != null) o = Math.min(o, q.artUp - 0.2 * sp); if (q.up && q.tip != null) o = Math.min(o, q.tip - 0.3 * sp); if (marks && q.markUp != null) o = Math.min(o, q.markUp - 0.15 * sp); return o; }
    let o = Math.max(...q.ys) + 0.75 * sp; if (q.artDn != null) o = Math.max(o, q.artDn + 0.2 * sp); if (q.up === false && q.tip != null) o = Math.max(o, q.tip + 0.3 * sp); if (marks && q.markDn != null) o = Math.max(o, q.markDn + 0.15 * sp); return o;
  },
  // The ends and height of an arc (xa,ya) - (xb,yb) with default height h (negative: above) that stays beyond every obstacle [t, y] (t: 0..1 along x; beyond: above for h < 0):
  // it rises higher where that is enough, otherwise starts / ends further out. Returns [ya, yb, h].
  clearArc(xa, ya, xb, yb, h, obs) {
    const sp = this.sp, sg = h < 0 ? -1 : 1;
    let cy = (ya + yb) / 2 + 2 * h;
    const yAtT = t => (1 - t) * (1 - t) * ya + 2 * t * (1 - t) * cy + t * t * yb;
    for (let it = 0; it < 12 && obs.length; it++) {
      let worst = 0, wt = 0; for (const [t, o] of obs) { const d = -sg * (yAtT(t) - o); if (d > worst) { worst = d; wt = t; } }   // d > 0: the curve is on the wrong side of o
      if (worst < 0.05) break;
      if (wt >= 0.2 && wt <= 0.8 && Math.abs(cy - (ya + yb) / 2) < 16 * sp) cy += sg * worst / (2 * wt * (1 - wt));
      else if (wt < 0.5) ya += sg * worst / ((1 - wt) * (1 - wt)); else yb += sg * worst / (wt * wt);
    }
    return [ya, yb, (cy - (ya + yb) / 2) / 2];
  },
  dashedArc(g, x0, y0, x1, y1, h) {
    const sp = this.sp, mx = (x0 + x1) / 2, my = (y0 + y1) / 2 + h * 2; g.lineWidth = Math.max(1, sp * 0.14);
    const n = Math.max(4, Math.round((x1 - x0) / (sp * 0.7)));
    for (let i = 0; i < n; i += 2) { const a = i / n, b = Math.min(1, (i + 1) / n); const pt = t => [(1 - t) * (1 - t) * x0 + 2 * (1 - t) * t * mx + t * t * x1, (1 - t) * (1 - t) * y0 + 2 * (1 - t) * t * my + t * t * y1]; const p = pt(a), q = pt(b); g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]); g.stroke(); }
  },
  hairpinShape(g, x0, x1, y, open, hh) {
    g.strokeStyle = this.ink; g.lineWidth = Math.max(1, this.sp * 0.13); g.beginPath();
    if (open) { g.moveTo(x1, y - hh); g.lineTo(x0, y); g.lineTo(x1, y + hh); } else { g.moveTo(x0, y - hh); g.lineTo(x1, y); g.lineTo(x0, y + hh); }
    g.stroke();
  },
  // ---- spanner kinds
  spanX(C, k, t, kind) { // kind: 'start' | 'end'
    const sys = C.L.sys, sp = this.sp;
    if (k < sys.a) return C.mpos[0].cx;
    const mp = C.mpos[k - sys.a]; if (!mp) { const last = C.mpos[C.mpos.length - 1]; return last ? last.xr - 1.2 * sp : C.xEnd; }
    const P = mp.P;
    if (kind === 'start') return mp.cx + this.posAt(P, t) * mp.f - 0.2 * sp;
    if (t >= P.len - 1) return mp.xr - 1.4 * sp;
    return mp.cx + this.posAt(P, t) * mp.f - 0.7 * sp;
  },
  drawSpans(g, C) {
    const L = C.L, spans = L.spans; if (!spans || !spans.length) return;
    const sys = L.sys, sp = this.sp, lanes = { a: C.staves.map(() => []), b: C.staves.map(() => []) };
    const byT = new Map(); for (const r of C.recs.values()) if (r.ps && !r.grace) { const key = r.k + ':' + r.s + ':' + r.t; if (!byT.has(key)) byT.set(key, r); }
    const lane = (arr, x0, x1) => { for (let i = 0; i < 6; i++) { const l = arr[i] || (arr[i] = []); if (l.every(([a, b]) => x1 < a || x0 > b)) { l.push([x0, x1]); return i; } } return 5; };
    for (const spn of spans) {
      const kA = spn.a.k, kZ = spn.z ? spn.z.k : L.preps.length - 1;
      if (kZ < sys.a || kA >= sys.b) continue;
      if (!C.vis[spn.st]) continue;
      const s = spn.st, e = spn.e, top0 = C.tops[s], bottom = top0 + 4 * sp, top = top0 - (/^(ottava|trill|bracket|volta)$/.test(spn.kind) ? this.liftAbove(C, s, kA, spn.z ? spn.z.k : sys.b - 1) : 0);   // above-staff spans ride over the high notes they cover
      const startsHere = kA >= sys.a, endsHere = !!spn.z && spn.z.k < sys.b;
      const x0 = this.spanX(C, Math.max(kA, sys.a), kA >= sys.a ? spn.a.t : 0, 'start');
      let x1 = endsHere ? this.spanX(C, spn.z.k, spn.z.t, 'end') : C.xEnd - 0.8 * sp;
      if (spn.len === 0 && !spn.z) x1 = x0 + 2 * sp; if (x1 < x0 + 0.5 * sp) x1 = x0 + 1.5 * sp;
      g.strokeStyle = this.ink; g.fillStyle = this.ink; g.lineWidth = Math.max(1, sp * 0.13);
      const ext = ((L.ext && L.ext.below[s]) || 0) + ((L.ext && L.ext.shiftB && L.ext.shiftB[s]) || 0);
      switch (spn.kind) {
        case 'ottava': {
          const n = +e.n || 8, below = n < 0, lbl = Math.abs(n) === 15 ? (below ? '15mb' : '15ma') : Math.abs(n) === 22 ? (below ? '22mb' : '22ma') : (below ? '8vb' : '8va');
          const ln = lane(below ? lanes.b[s] : lanes.a[s], x0, x1), y = below ? bottom + (3.4 + ext) * sp + ln * 1.8 * sp : top - 3.0 * sp - ln * 1.8 * sp;
          let xs = x0; if (startsHere) { this.text(g, lbl, x0, y + 0.4 * sp, sp * 1.4, { style: 'italic', family: 'Georgia, serif' }); xs = x0 + this.tw(g, lbl, sp * 1.4, { style: 'italic' }) + 0.4 * sp; }
          g.setLineDash && g.setLineDash([sp * 0.5, sp * 0.4]); g.beginPath(); g.moveTo(xs, y); g.lineTo(x1, y); g.stroke(); g.setLineDash && g.setLineDash([]);
          if (endsHere) { g.beginPath(); g.moveTo(x1, y); g.lineTo(x1, y + (below ? -1 : 1) * 1.0 * sp); g.stroke(); }
          break;
        }
        case 'hairpin': {
          const lane_ = lane(lanes.b[s], x0, x1), y = bottom + 3.0 * sp + ((L.ext && L.ext.shiftB && L.ext.shiftB[s]) || 0) * sp + lane_ * 2 * sp, open = e.dir === '<', hh = Math.min(0.9 * sp, (x1 - x0) * 0.12 + 0.3 * sp);
          let xa = x0, xb = x1;
          if (e.from && startsHere) { const w = this.drawDyn(g, x0, y + 0.8 * sp, e.from); xa = x0 + w + 0.5 * sp; }
          if (e.to && endsHere) { const w = this.tw(g, e.to, sp * 1.7, { style: 'italic bold' }); xb = Math.max(xa + sp, x1 - w - 0.4 * sp); this.drawDyn(g, xb + 0.4 * sp, y + 0.8 * sp, e.to); }
          if (e.niente && !open) { g.beginPath(); g.arc(xb + 0.5 * sp, y, 0.35 * sp, 0, 7); g.stroke(); }
          this.hairpinShape(g, xa, xb, y, open, hh);
          if (e.lv && e.v0 && startsHere) this.levelsLabel(g, xa, y + (open ? 2.4 : 2.6) * sp, e);
          break;
        }
        case 'trill': {
          const ln = lane(lanes.a[s], x0, x1), y = top - 2.0 * sp - ln * 1.8 * sp; let xs = x0;
          if (C.opts?.hits && spn.ref) (C.opts.hits.marks ||= []).push({ m: spn.ref[0], s, v: spn.ref[2], i: spn.ref[3], x: x0, w: Math.max(2 * sp, x1 - x0), y0: y - 1.2 * sp, y1: y + 1.2 * sp, key: spn.ref.join(':'), t: spn.a.t });
          if (startsHere && !e.vib) { if (this.font) this.glyph(g, GL.trill, x0, y + 0.6 * sp, 0.9); else this.text(g, 'tr', x0, y, sp * 1.6, { style: 'italic bold' }); xs = x0 + 2.2 * sp; if (e.acc && this.font) this.glyph(g, GL[e.acc] || GL['#'], xs - 0.4 * sp, y - 1.0 * sp, 0.5); }
          if (x1 > xs + sp) wave(g, xs, y, x1, y, 0.28 * sp, 0.9 * sp);
          break;
        }
        case 'pedal': {
          const ln = lane(lanes.b[s], x0, x1), y = bottom + (3.4 + ext) * sp + ln * 2.2 * sp, style = e.style || 'ped';
          if (style === 'bracket' || style === 'line') {
            g.beginPath(); g.moveTo(x0, y - (startsHere ? 0.9 : 0) * sp); g.lineTo(x0, y); g.lineTo(x1, y); if (endsHere) g.lineTo(x1, y - 0.9 * sp); g.stroke();
            if (style === 'line' && startsHere && this.font) this.glyph(g, GL.pedPed, x0, y - 0.6 * sp, 0.7);
          } else if (this.font) { if (startsHere) this.glyph(g, GL.pedPed, x0, y, 0.8); if (endsHere) this.glyph(g, GL.pedUp, x1 - 0.8 * sp, y, 0.7); }
          else this.text(g, 'Ped.', x0, y, sp * 1.6, { style: 'italic' });
          if (e.ch) for (const c of e.ch) { const xx = x0 + (x1 - x0) * (c / Math.max(1, e.len || 1)); g.beginPath(); g.moveTo(xx - 0.4 * sp, y - 0.7 * sp); g.lineTo(xx, y); g.lineTo(xx + 0.4 * sp, y - 0.7 * sp); g.stroke(); }
          break;
        }
        case 'gliss': {
          const ra = byT.get(spn.a.k + ':' + s + ':' + spn.a.t), rz = spn.z ? byT.get(spn.z.k + ':' + s + ':' + spn.z.t) : null;
          const ya = ra ? ra.ys[ra.ys.length - 1] : top + 2 * sp, yz = rz ? rz.ys[0] : ya - 1.5 * sp;
          const xa = ra ? ra.xR + 0.4 * sp : x0, xz = rz ? rz.x - 0.4 * sp : x1;
          if (e.wavy) wave(g, xa, ya, xz, yz, 0.2 * sp, 0.9 * sp); else { g.beginPath(); g.moveTo(xa, ya); g.lineTo(xz, yz); g.stroke(); }
          if (C.opts?.hits && spn.ref) (C.opts.hits.marks ||= []).push({ m: spn.ref[0], s, v: spn.ref[2], i: spn.ref[3], x: Math.min(xa, xz), w: Math.max(2 * sp, Math.abs(xz - xa)), y0: Math.min(ya, yz) - sp, y1: Math.max(ya, yz) + sp, key: spn.ref.join(':'), t: spn.a.t });
          if (e.txt && startsHere) this.text(g, String(e.txt), (xa + xz) / 2 - sp, (ya + yz) / 2 - 0.6 * sp, sp * 1.1, { style: 'italic' });
          break;
        }
        case 'tremolo': {
          const ra = byT.get(spn.a.k + ':' + s + ':' + spn.a.t), rz = spn.z ? byT.get(spn.z.k + ':' + s + ':' + spn.z.t) : null;
          if (!ra || !rz || !(spn.len > 0)) break;
          const xm = (ra.x + rz.x) / 2 + this.hwOf(4) / 2, ym = (ra.tip != null && rz.tip != null ? (ra.tip + rz.tip) / 2 : (ra.ys[0] + rz.ys[0]) / 2);
          for (let i = 0; i < (+e.n || 1); i++) { const yy = ym + (i - ((+e.n || 1) - 1) / 2) * 0.7 * sp; this.poly(g, [[xm - 1.0 * sp, yy + 0.35 * sp], [xm + 1.0 * sp, yy - 0.35 * sp], [xm + 1.0 * sp, yy + 0.05 * sp], [xm - 1.0 * sp, yy + 0.75 * sp]]); }
          break;
        }
        case 'bracket': case 'volta': {
          const ln = lane(lanes.a[s], x0, x1), y = top - (spn.kind === 'volta' ? 3.4 : 2.4) * sp - ln * 1.8 * sp, hook = e.hooks === 0 ? 0 : 1.1 * sp;
          g.beginPath(); g.moveTo(x0, y + (startsHere ? hook : 0)); g.lineTo(x0, y); g.lineTo(x1, y); if (endsHere && !e.endc) g.lineTo(x1, y + hook); g.stroke();
          if (startsHere && e.txt) this.text(g, String(e.txt), x0 + 0.5 * sp, y + 1.0 * sp, sp * 1.2, { style: spn.kind === 'volta' ? '' : 'italic', family: spn.kind === 'volta' ? 'sans-serif' : 'Georgia, serif' });
          break;
        }
        case 'slurx': {
          const ra = byT.get(spn.a.k + ':' + s + ':' + spn.a.t), rz = spn.z ? byT.get(spn.z.k + ':' + s + ':' + spn.z.t) : null;
          const up = e.up !== undefined ? !!e.up : true, off = 0.9 * sp, ys = r => up ? Math.min(...r.ys) - off : Math.max(...r.ys) + off;
          const xa = ra ? ra.x + this.hwOf(4) / 2 : x0, xz = rz ? rz.x + this.hwOf(4) / 2 : x1, ya = ra ? ys(ra) : top - off, yz = rz ? ys(rz) : ya;
          const span = Math.max(1, xz - xa), h = Math.min(3.2 * sp, Math.max(sp, span * 0.12));
          if (e.phrase) this.dashedArc(g, xa, ya, xz, yz, up ? -h : h); else this.arc(g, xa, ya, xz, yz, up ? -h : h, 0.13 * sp);
          break;
        }
        case 'lyricx': {
          const y = top + 4 * sp + (5.2 + ext) * sp + 0.1 * sp; g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke(); break;
        }
        default: break;
      }
    }
  },
};
const evT = e => { let t = WHOLE / (e.d || 4); t = t * (2 - 1 / (1 << (e.dt || 0))); if (e.tp) t = t * e.tp[1] / e.tp[0]; return Math.round(t); };
