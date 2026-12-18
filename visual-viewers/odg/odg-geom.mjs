// HMP drawing renderer: path geometry. SVG path data (svg:d), polygon points, and the draw:enhanced-geometry interpreter
// (enhanced-path commands, formulas, modifiers, preset shapes). Own MIT code written from the OASIS OpenDocument 1.3 text.
// Paths are flat number arrays: 0 x y = move, 1 x y = line, 2 x1 y1 x2 y2 x y = cubic, 3 = close.
const K = 0.5522847498;
export function arcToCubics(out, x0, y0, rx, ry, phiDeg, fa, fs, x, y) {
  if (x0 === x && y0 === y) return;
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (!rx || !ry) { out.push(1, x, y); return; }
  const phi = phiDeg * Math.PI / 180, cp = Math.cos(phi), sp = Math.sin(phi);
  const dx = (x0 - x) / 2, dy = (y0 - y) / 2;
  const x1 = cp * dx + sp * dy, y1 = -sp * dx + cp * dy;
  const lam = x1 * x1 / (rx * rx) + y1 * y1 / (ry * ry);
  if (lam > 1) { const s = Math.sqrt(lam); rx *= s; ry *= s; }
  const sign = fa === fs ? -1 : 1;
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  const co = sign * Math.sqrt(Math.max(0, num / den));
  const cx1 = co * rx * y1 / ry, cy1 = -co * ry * x1 / rx;
  const cx = cp * cx1 - sp * cy1 + (x0 + x) / 2, cy = sp * cx1 + cp * cy1 + (y0 + y) / 2;
  const ang = (ux, uy, vx, vy) => { const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy); return a; };
  let th1 = ang(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let dth = ang((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
  if (!fs && dth > 0) dth -= 2 * Math.PI; else if (fs && dth < 0) dth += 2 * Math.PI;
  ellipseSegs(out, cx, cy, rx, ry, phi, th1, th1 + dth);
}
// Elliptical arc from angle a0 to a1 (param angles, y-down), as cubic Beziers; assumes the pen is already at the start point.
export function ellipseSegs(out, cx, cy, rx, ry, phi, a0, a1) {
  const n = Math.max(1, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 2) - 1e-9));
  const d = (a1 - a0) / n, t = 4 / 3 * Math.tan(d / 4), cp = Math.cos(phi), sp = Math.sin(phi);
  const P = (x, y) => [cx + cp * x * rx - sp * y * ry, cy + sp * x * rx + cp * y * ry];
  let a = a0;
  for (let i = 0; i < n; i++) {
    const c0 = Math.cos(a), s0 = Math.sin(a), c1 = Math.cos(a + d), s1 = Math.sin(a + d);
    const p1 = P(c0 - t * s0, s0 + t * c0), p2 = P(c1 + t * s1, s1 - t * c1), p3 = P(c1, s1);
    out.push(2, p1[0], p1[1], p2[0], p2[1], p3[0], p3[1]);
    a += d;
  }
}
export function ellipsePoint(cx, cy, rx, ry, a) { return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)]; }
// ---- SVG path data
export function parseSvgPath(d, out = []) {
  const n = d.length; let i = 0, cmd = '', cx = 0, cy = 0, sx = 0, sy = 0, lcx = 0, lcy = 0, lastC = '';
  const ws = () => { while (i < n) { const c = d.charCodeAt(i); if (c === 32 || c === 44 || c === 9 || c === 10 || c === 13) i++; else break; } };
  const num = () => {
    ws(); const s = i;
    if (d[i] === '-' || d[i] === '+') i++;
    let dot = false, any = false;
    while (i < n) { const c = d.charCodeAt(i); if (c >= 48 && c <= 57) { i++; any = true; } else if (c === 46 && !dot) { dot = true; i++; } else break; }
    if (any && (d[i] === 'e' || d[i] === 'E')) { const j = i; i++; if (d[i] === '-' || d[i] === '+') i++; let e = false; while (i < n && d.charCodeAt(i) >= 48 && d.charCodeAt(i) <= 57) { i++; e = true; } if (!e) i = j; }
    if (!any) { i = s; return NaN; }
    return parseFloat(d.slice(s, i));
  };
  const flag = () => { ws(); const c = d[i]; if (c === '0' || c === '1') { i++; return +c; } return NaN; };
  const hasNum = () => { ws(); const c = d.charCodeAt(i); return i < n && (c >= 48 && c <= 57 || c === 45 || c === 43 || c === 46); };
  let guard = 0;
  while (i < n && guard++ < 4e6) {
    ws(); if (i >= n) break;
    const ch = d[i];
    if (/[A-Za-z]/.test(ch)) { cmd = ch; i++; if (cmd === 'Z' || cmd === 'z') { out.push(3); cx = sx; cy = sy; lastC = 'Z'; continue; } }
    else if (!cmd || cmd === 'Z' || cmd === 'z') { i++; continue; }
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
    let a, b, c2, d2, e, f;
    if (C === 'M') { a = num(); b = num(); if (a !== a || b !== b) break; if (rel) { a += cx; b += cy; } out.push(0, a, b); cx = sx = a; cy = sy = b; cmd = rel ? 'l' : 'L'; lastC = 'M'; }
    else if (C === 'L') { a = num(); b = num(); if (a !== a || b !== b) break; if (rel) { a += cx; b += cy; } out.push(1, a, b); cx = a; cy = b; lastC = 'L'; }
    else if (C === 'H') { a = num(); if (a !== a) break; if (rel) a += cx; out.push(1, a, cy); cx = a; lastC = 'L'; }
    else if (C === 'V') { a = num(); if (a !== a) break; if (rel) a += cy; out.push(1, cx, a); cy = a; lastC = 'L'; }
    else if (C === 'C' || C === 'S') {
      let x1, y1;
      if (C === 'C') { x1 = num(); y1 = num(); } else if (lastC === 'C') { x1 = 2 * cx - lcx; y1 = 2 * cy - lcy; } else { x1 = cx; y1 = cy; }
      c2 = num(); d2 = num(); e = num(); f = num();
      if ([x1, y1, c2, d2, e, f].some(v => v !== v)) break;
      if (rel) { if (C === 'C') { x1 += cx; y1 += cy; } c2 += cx; d2 += cy; e += cx; f += cy; }
      out.push(2, x1, y1, c2, d2, e, f); lcx = c2; lcy = d2; cx = e; cy = f; lastC = 'C';
    } else if (C === 'Q' || C === 'T') {
      let x1, y1;
      if (C === 'Q') { x1 = num(); y1 = num(); } else if (lastC === 'Q') { x1 = 2 * cx - lcx; y1 = 2 * cy - lcy; } else { x1 = cx; y1 = cy; }
      e = num(); f = num(); if ([x1, y1, e, f].some(v => v !== v)) break;
      if (rel) { if (C === 'Q') { x1 += cx; y1 += cy; } e += cx; f += cy; }
      out.push(2, cx + 2 / 3 * (x1 - cx), cy + 2 / 3 * (y1 - cy), e + 2 / 3 * (x1 - e), f + 2 / 3 * (y1 - f), e, f);
      lcx = x1; lcy = y1; cx = e; cy = f; lastC = 'Q';
    } else if (C === 'A') {
      const rx = num(), ry = num(), rot = num(), fa = flag(), fs = flag(); e = num(); f = num();
      if ([rx, ry, rot, fa, fs, e, f].some(v => v !== v)) break;
      if (rel) { e += cx; f += cy; }
      arcToCubics(out, cx, cy, rx, ry, rot, fa, fs, e, f); cx = e; cy = f; lastC = 'A';
    } else { i++; continue; }
    if (!hasNum() && !/[A-Za-z]/.test(d[i] || '')) { /* trailing junk */ }
  }
  return out;
}
export function parsePoints(s, out = []) {
  const m = s.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi); if (!m) return out;
  for (let i = 0; i + 1 < m.length; i += 2) out.push(i ? 1 : 0, +m[i], +m[i + 1]);
  return out;
}
export function bounds(ops) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < ops.length;) {
    const o = ops[i++]; const k = o === 2 ? 3 : o === 3 ? 0 : 1;
    for (let j = 0; j < k; j++) { const x = ops[i++], y = ops[i++]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  return x0 === Infinity ? null : [x0, y0, x1, y1];
}
// Map ops through x' = x*sx+ox, y' = y*sy+oy into a Path2D (or any object with moveTo/lineTo/bezierCurveTo/closePath).
export function toPath(ops, p, sx = 1, sy = 1, ox = 0, oy = 0) {
  for (let i = 0; i < ops.length;) {
    switch (ops[i++]) {
      case 0: p.moveTo(ops[i] * sx + ox, ops[i + 1] * sy + oy); i += 2; break;
      case 1: p.lineTo(ops[i] * sx + ox, ops[i + 1] * sy + oy); i += 2; break;
      case 2: p.bezierCurveTo(ops[i] * sx + ox, ops[i + 1] * sy + oy, ops[i + 2] * sx + ox, ops[i + 3] * sy + oy, ops[i + 4] * sx + ox, ops[i + 5] * sy + oy); i += 6; break;
      default: p.closePath();
    }
  }
  return p;
}
export function mapOps(ops, sx, sy, ox, oy) {
  const r = new Array(ops.length);
  for (let i = 0; i < ops.length;) {
    const o = ops[i]; r[i++] = o; const k = o === 2 ? 3 : o === 3 ? 0 : 1;
    for (let j = 0; j < k; j++) { r[i] = ops[i] * sx + ox; r[i + 1] = ops[i + 1] * sy + oy; i += 2; }
  }
  return r;
}
// tangent info at both ends of an open path: [x, y, dx, dy] outward directions
export function endTangents(ops) {
  let first = null, last = null, cx = 0, cy = 0, sx = 0, sy = 0;
  const pts = [];
  for (let i = 0; i < ops.length;) {
    const o = ops[i++];
    if (o === 0) { cx = ops[i]; cy = ops[i + 1]; i += 2; if (!first) first = { x: cx, y: cy, to: null }; sx = cx; sy = cy; }
    else if (o === 1) { const x = ops[i], y = ops[i + 1]; i += 2; if (first && !first.to) first.to = [x, y]; last = { x, y, from: [cx, cy] }; cx = x; cy = y; }
    else if (o === 2) { const x = ops[i + 4], y = ops[i + 5]; if (first && !first.to) first.to = [ops[i], ops[i + 1]]; let f = [ops[i + 2], ops[i + 3]]; if (f[0] === x && f[1] === y) f = [ops[i], ops[i + 1]]; if (f[0] === x && f[1] === y) f = [cx, cy]; last = { x, y, from: f }; i += 6; cx = x; cy = y; }
    else { last = null; }
  }
  if (!first || !last) return null;
  let a = first.to || [last.x, last.y];
  return { s: [first.x, first.y, first.x - a[0], first.y - a[1]], e: [last.x, last.y, last.x - last.from[0], last.y - last.from[1]] };
}
// ---------------------------------------------------------------- formulas
const fcache = new Map();
function compile(src) {
  let f = fcache.get(src);
  if (f) return f;
  const re = /\s*(?:(\d+\.?\d*(?:[eE][-+]?\d+)?|\.\d+)|(\$\d+)|(\?[A-Za-z0-9_.\-]+)|([A-Za-z_][A-Za-z0-9_]*)|([-+*\/();,]))/y;
  const toks = []; let m; re.lastIndex = 0;
  while (re.lastIndex < src.length && (m = re.exec(src))) toks.push(m[1] !== undefined ? { n: parseFloat(m[1]) } : m[2] ? { mod: +m[2].slice(1) } : m[3] ? { eq: m[3].slice(1) } : m[4] ? { id: m[4] } : { op: m[5] });
  let p = 0;
  const peek = () => toks[p], next = () => toks[p++];
  function expr() { let l = term(); while (peek() && (peek().op === '+' || peek().op === '-')) { const o = next().op, r = term(), a = l; l = o === '+' ? e => a(e) + r(e) : e => a(e) - r(e); } return l; }
  function term() { let l = unary(); while (peek() && (peek().op === '*' || peek().op === '/')) { const o = next().op, r = unary(), a = l; l = o === '*' ? e => a(e) * r(e) : e => { const d = r(e); return d ? a(e) / d : 0; }; } return l; }
  function unary() { const t = peek(); if (t && t.op === '-') { next(); const u = unary(); return e => -u(e); } if (t && t.op === '+') { next(); return unary(); } return prim(); }
  function prim() {
    const t = next();
    if (!t) return () => 0;
    if (t.n !== undefined) return () => t.n;
    if (t.mod !== undefined) return e => e.mod(t.mod);
    if (t.eq !== undefined) return e => e.eq(t.eq);
    if (t.op === '(') { const v = expr(); if (peek() && peek().op === ')') next(); return v; }
    if (t.id !== undefined) {
      if (peek() && peek().op === '(') {
        next(); const args = [];
        if (!(peek() && peek().op === ')')) for (;;) { args.push(expr()); if (peek() && (peek().op === ';' || peek().op === ',')) { next(); continue; } break; }
        if (peek() && peek().op === ')') next();
        const A = args, id = t.id.toLowerCase();
        switch (id) {
          case 'abs': return e => Math.abs(A[0](e)); case 'sqrt': return e => Math.sqrt(Math.max(0, A[0](e)));
          case 'sin': return e => Math.sin(A[0](e)); case 'cos': return e => Math.cos(A[0](e)); case 'tan': return e => Math.tan(A[0](e));
          case 'atan': return e => Math.atan(A[0](e)); case 'atan2': return e => Math.atan2(A[0](e), A[1] ? A[1](e) : 1);
          case 'min': return e => Math.min(...A.map(a => a(e))); case 'max': return e => Math.max(...A.map(a => a(e)));
          case 'if': return e => (A[0](e) > 0 ? A[1](e) : A[2] ? A[2](e) : 0);
          default: return () => 0;
        }
      }
      const id = t.id.toLowerCase();
      return e => e.id(id);
    }
    return () => 0;
  }
  try { f = expr(); } catch { f = () => 0; }
  if (fcache.size > 4000) fcache.clear();
  fcache.set(src, f);
  return f;
}
const NUM = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/;
// Evaluator for one enhanced geometry. eqs: Map name->formula; mods: numbers; env: viewBox + size.
export function makeEnv(eqs, mods, view, w, h) {
  const memo = new Map(), busy = new Set();
  const env = {
    mod: i => (Number.isFinite(mods[i]) ? mods[i] : 0),
    eq(name) {
      if (memo.has(name)) return memo.get(name);
      if (busy.has(name)) return 0;
      const src = eqs.get(name); if (src === undefined) return 0;
      busy.add(name);
      let v = 0; try { v = compile(src)(env); } catch { v = 0; }
      busy.delete(name); if (!Number.isFinite(v)) v = 0; memo.set(name, v); return v;
    },
    id(n) {
      switch (n) {
        case 'pi': return Math.PI; case 'left': return view[0]; case 'top': return view[1]; case 'right': return view[0] + view[2]; case 'bottom': return view[1] + view[3];
        case 'xstretch': case 'ystretch': return 0; case 'hasstroke': case 'hasfill': return 1;
        case 'width': return w * 2540 / 96; case 'height': return h * 2540 / 96; case 'logwidth': return view[2]; case 'logheight': return view[3];
        default: return 0;
      }
    },
    value(tok) {
      if (NUM.test(tok)) return parseFloat(tok);
      if (tok[0] === '$') return env.mod(+tok.slice(1));
      if (tok[0] === '?') return env.eq(tok.slice(1));
      if (/^[A-Za-z]/.test(tok)) return env.id(tok.toLowerCase());
      try { return compile(tok)(env); } catch { return 0; }
    },
    formula(s) { try { return compile(s)(env); } catch { return 0; } }
  };
  return env;
}
const NARGS = { M: 2, L: 2, C: 6, T: 6, U: 6, A: 8, B: 8, W: 8, V: 8, X: 2, Y: 2, Q: 4, Z: 0, N: 0, F: 0, S: 0 };
const ang = a => (Math.abs(a) > 720 ? a / 65536 : a) * Math.PI / 180;
// Interprets an enhanced path. Returns groups [{ops, fill, stroke}] in viewBox coordinates.
export function runEnhancedPath(pathStr, env) {
  const toks = pathStr.trim().split(/\s+/).filter(Boolean);
  const groups = []; let cur = null, cx = 0, cy = 0, open = false, guard = 0;
  const grp = () => (cur ??= { ops: [], fill: true, stroke: true });
  const lineTo = (x, y) => { const g = grp(); g.ops.push(open ? 1 : 0, x, y); open = true; cx = x; cy = y; };
  const moveTo = (x, y) => { grp().ops.push(0, x, y); open = true; cx = x; cy = y; };
  let i = 0, cmd = '', qk = 'X';
  while (i < toks.length && guard++ < 200000) {
    const t = toks[i];
    if (/^[A-Za-z]$/.test(t) && t in NARGS) { cmd = t; i++; if (cmd === 'X' || cmd === 'Y') qk = cmd; if (!NARGS[cmd]) apply(cmd, []); if (!NARGS[cmd]) continue; }
    else if (!cmd || !NARGS[cmd]) { i++; continue; }
    const n = NARGS[cmd];
    if (i + n > toks.length) break;
    const a = []; for (let k = 0; k < n; k++) { const tk = toks[i + k]; if (/^[A-Za-z]$/.test(tk) && tk in NARGS) { a.length = 0; break; } a.push(env.value(tk)); }
    if (a.length !== n) { if (!(toks[i] && toks[i] in NARGS)) i++; continue; }
    i += n; apply(cmd, a);
  }
  if (cur && cur.ops.length) groups.push(cur);
  return groups;
  function apply(c, a) {
    switch (c) {
      case 'M': moveTo(a[0], a[1]); if (NARGS.M) cmd = 'L'; break;
      case 'L': lineTo(a[0], a[1]); break;
      case 'C': { const g = grp(); if (!open) { g.ops.push(0, cx, cy); open = true; } g.ops.push(2, a[0], a[1], a[2], a[3], a[4], a[5]); cx = a[4]; cy = a[5]; break; }
      case 'Q': { const g = grp(); if (!open) { g.ops.push(0, cx, cy); open = true; } g.ops.push(2, cx + 2 / 3 * (a[0] - cx), cy + 2 / 3 * (a[1] - cy), a[2] + 2 / 3 * (a[0] - a[2]), a[3] + 2 / 3 * (a[1] - a[3]), a[2], a[3]); cx = a[2]; cy = a[3]; break; }
      case 'Z': if (cur && open) { cur.ops.push(3); open = false; } break;
      case 'N': if (cur && cur.ops.length) groups.push(cur); cur = null; open = false; break;
      case 'F': grp().fill = false; break;
      case 'S': grp().stroke = false; break;
      case 'X': case 'Y': {
        const g = grp(); if (!open) { g.ops.push(0, cx, cy); open = true; }
        const x0 = cx, y0 = cy, x1 = a[0], y1 = a[1];
        // X starts along the x axis, Y along the y axis; within one run of pairs the two alternate
        if (qk === 'X') g.ops.push(2, x0 + K * (x1 - x0), y0, x1, y1 - K * (y1 - y0), x1, y1);
        else g.ops.push(2, x0, y0 + K * (y1 - y0), x1 - K * (x1 - x0), y1, x1, y1);
        qk = qk === 'X' ? 'Y' : 'X';
        cx = x1; cy = y1; break;
      }
      case 'T': case 'U': {
        const [ex, ey, rx, ry] = a, a0 = ang(a[4]), a1 = ang(a[5]);
        let dd = a1 - a0; if (Math.abs(dd) >= 2 * Math.PI - 1e-9) dd = 2 * Math.PI; else { dd %= 2 * Math.PI; if (dd <= 0) dd += 2 * Math.PI; }
        const t0 = -a0, t1 = t0 - dd; // counter-clockwise on screen
        const sx = ex + rx * Math.cos(t0), sy = ey + ry * Math.sin(t0);
        const g = grp();
        if (c === 'T' && open) g.ops.push(1, sx, sy); else { g.ops.push(0, sx, sy); open = true; }
        const tmp = []; ellipseSegs(tmp, ex, ey, rx, ry, 0, t0, t1); g.ops.push(...tmp);
        const ee = ellipsePoint(ex, ey, rx, ry, t1); cx = ee[0]; cy = ee[1]; break;
      }
      case 'A': case 'B': case 'W': case 'V': {
        const [x1, y1, x2, y2, x3, y3, x4, y4] = a;
        const ecx = (x1 + x2) / 2, ecy = (y1 + y2) / 2, rx = Math.abs(x2 - x1) / 2, ry = Math.abs(y2 - y1) / 2;
        if (!rx || !ry) break;
        const t0 = Math.atan2((y3 - ecy) * rx, (x3 - ecx) * ry), t1raw = Math.atan2((y4 - ecy) * rx, (x4 - ecx) * ry);
        const cw = c === 'W' || c === 'V';
        let t1 = t1raw;
        if (cw) { while (t1 < t0) t1 += 2 * Math.PI; if (t1 - t0 < 1e-9) t1 = t0 + 2 * Math.PI; }
        else { while (t1 > t0) t1 -= 2 * Math.PI; if (t0 - t1 < 1e-9) t1 = t0 - 2 * Math.PI; }
        const sx = ecx + rx * Math.cos(t0), sy = ecy + ry * Math.sin(t0);
        const g = grp();
        if ((c === 'A' || c === 'W') && open) g.ops.push(1, sx, sy); else { g.ops.push(0, sx, sy); open = true; }
        const tmp = []; ellipseSegs(tmp, ecx, ecy, rx, ry, 0, t0, t1); g.ops.push(...tmp);
        const ee = ellipsePoint(ecx, ecy, rx, ry, t1); cx = ee[0]; cy = ee[1]; break;
      }
    }
  }
}
// ---------------------------------------------------------------- presets (used when a custom shape names a type but carries no path)
const star = (n, inner) => { let s = ''; for (let i = 0; i < n * 2; i++) { const r = i % 2 ? inner : 1, a = -Math.PI / 2 + i * Math.PI / n; s += `${i ? 'L' : 'M'} ${Math.round(10800 + 10800 * r * Math.cos(a))} ${Math.round(10800 + 10800 * r * Math.sin(a))} `; } return s + 'Z N'; };
const poly = pts => 'M ' + pts.map(p => p.join(' ')).join(' L ') + ' Z N';
const ELL = 'U 10800 10800 10800 10800 0 360 Z N';
export const PRESETS = {
  rectangle: 'M 0 0 L 21600 0 21600 21600 0 21600 Z N', 'round-rectangle': 'M 3600 0 L 18000 0 C 20000 0 21600 1600 21600 3600 L 21600 18000 C 21600 20000 20000 21600 18000 21600 L 3600 21600 C 1600 21600 0 20000 0 18000 L 0 3600 C 0 1600 1600 0 3600 0 Z N',
  ellipse: ELL, circle: ELL, diamond: poly([[10800, 0], [21600, 10800], [10800, 21600], [0, 10800]]),
  'isosceles-triangle': poly([[10800, 0], [21600, 21600], [0, 21600]]), 'right-triangle': poly([[0, 0], [21600, 21600], [0, 21600]]),
  parallelogram: poly([[5400, 0], [21600, 0], [16200, 21600], [0, 21600]]), trapezoid: poly([[0, 0], [21600, 0], [16200, 21600], [5400, 21600]]),
  hexagon: poly([[5400, 0], [16200, 0], [21600, 10800], [16200, 21600], [5400, 21600], [0, 10800]]),
  octagon: poly([[6300, 0], [15300, 0], [21600, 6300], [21600, 15300], [15300, 21600], [6300, 21600], [0, 15300], [0, 6300]]),
  pentagon: poly([[10800, 0], [21600, 8250], [17500, 21600], [4100, 21600], [0, 8250]]), 'regular-pentagon': poly([[10800, 0], [21600, 8250], [17500, 21600], [4100, 21600], [0, 8250]]),
  star4: star(4, .38), star5: star(5, .382), star6: star(6, .55), star8: star(8, .7), star12: star(12, .85), star24: star(24, .9),
  'right-arrow': poly([[0, 5400], [13500, 5400], [13500, 0], [21600, 10800], [13500, 21600], [13500, 16200], [0, 16200]]),
  'left-arrow': poly([[21600, 5400], [8100, 5400], [8100, 0], [0, 10800], [8100, 21600], [8100, 16200], [21600, 16200]]),
  'up-arrow': poly([[5400, 21600], [5400, 8100], [0, 8100], [10800, 0], [21600, 8100], [16200, 8100], [16200, 21600]]),
  'down-arrow': poly([[5400, 0], [5400, 13500], [0, 13500], [10800, 21600], [21600, 13500], [16200, 13500], [16200, 0]]),
  'left-right-arrow': poly([[0, 10800], [5400, 0], [5400, 5400], [16200, 5400], [16200, 0], [21600, 10800], [16200, 21600], [16200, 16200], [5400, 16200], [5400, 21600]]),
  cross: poly([[7200, 0], [14400, 0], [14400, 7200], [21600, 7200], [21600, 14400], [14400, 14400], [14400, 21600], [7200, 21600], [7200, 14400], [0, 14400], [0, 7200], [7200, 7200]]),
  ring: 'U 10800 10800 10800 10800 0 360 Z U 10800 10800 5400 5400 0 360 N',
  heart: 'M 10800 21600 C 4000 15000 0 11000 0 6500 C 0 2500 3000 0 6000 0 C 8200 0 10000 1400 10800 3600 C 11600 1400 13400 0 15600 0 C 18600 0 21600 2500 21600 6500 C 21600 11000 17600 15000 10800 21600 Z N',
  smiley: 'U 10800 10800 10800 10800 0 360 Z N U 7305 7515 1000 1865 0 360 Z N U 14295 7515 1000 1865 0 360 Z N M 4870 16000 C 8680 18520 12920 18520 16730 16000 F N',
  sun: 'U 10800 10800 5300 5300 0 360 Z N ' + (() => { let s = ''; for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, c = Math.cos(a), n = Math.sin(a), p = (r, w) => `${Math.round(10800 + r * c - w * n)} ${Math.round(10800 + r * n + w * c)}`; s += `M ${p(7300, -1300)} L ${p(10800, 0)} ${p(7300, 1300)} Z N `; } return s; })(),
  moon: 'M 21600 0 X 0 10800 Y 21600 21600 X 10800 10800 Y 21600 0 Z N',
  cloud: 'M 3500 14500 C 0 14500 0 9000 3500 9000 C 3000 4500 9000 3000 11000 6000 C 12500 2000 19000 3000 18700 8000 C 22000 9000 21500 15500 18000 14800 C 18500 19500 12000 19800 10800 16500 C 9000 19800 3500 19000 3500 14500 Z N',
  'flowchart-process': 'M 0 0 L 21600 0 21600 21600 0 21600 Z N', 'flowchart-alternate-process': 'M 3600 0 L 18000 0 C 20000 0 21600 1600 21600 3600 L 21600 18000 C 21600 20000 20000 21600 18000 21600 L 3600 21600 C 1600 21600 0 20000 0 18000 L 0 3600 C 0 1600 1600 0 3600 0 Z N',
  'flowchart-decision': poly([[10800, 0], [21600, 10800], [10800, 21600], [0, 10800]]), 'flowchart-data': poly([[4300, 0], [21600, 0], [17300, 21600], [0, 21600]]),
  'flowchart-terminator': 'M 3470 21600 X 0 10800 3470 0 L 18130 0 X 21600 10800 18130 21600 Z N',
  'flowchart-document': 'M 0 0 L 21600 0 L 21600 17360 C 10800 17360 10800 23720 0 20172 Z N',
  'flowchart-predefined-process': 'M 0 0 L 21600 0 21600 21600 0 21600 Z N M 2540 0 L 2540 21600 N M 19060 0 L 19060 21600 N',
  'flowchart-connector': ELL, 'flowchart-off-page-connector': poly([[0, 0], [21600, 0], [21600, 17180], [10800, 21600], [0, 17180]]),
  'rectangular-callout': 'M 0 0 L 21600 0 21600 14400 L 13000 14400 L 7000 21600 L 8000 14400 L 0 14400 Z N',
  'round-rectangular-callout': 'M 3600 0 L 18000 0 C 20000 0 21600 1600 21600 3600 L 21600 10800 C 21600 12800 20000 14400 18000 14400 L 13000 14400 L 7000 21600 L 8000 14400 L 3600 14400 C 1600 14400 0 12800 0 10800 L 0 3600 C 0 1600 1600 0 3600 0 Z N',
  'round-callout': 'U 10800 8000 10800 8000 0 360 Z N M 5000 14000 L 3000 21600 L 9000 15200 Z N', 'cloud-callout': 'M 3500 12000 C 0 12000 0 6500 3500 6500 C 3000 2000 9000 500 11000 3500 C 12500 0 19000 500 18700 5500 C 22000 6500 21500 13000 18000 12300 C 18500 17000 12000 17300 10800 14000 C 9000 17300 3500 16500 3500 12000 Z N M 4000 17500 L 4600 18600 L 3600 18800 Z N M 2000 20300 L 2600 21000 L 1800 21400 Z N',
  'quad-bevel': 'M 0 0 L 21600 0 21600 21600 0 21600 Z N', 'block-arc': 'M 0 10800 A 0 0 21600 21600 0 10800 21600 10800 L 16200 10800 W 5400 5400 16200 16200 16200 10800 5400 10800 Z N',
  forbidden: 'U 10800 10800 10800 10800 0 360 Z U 10800 10800 8200 8200 0 360 N M 4700 4700 L 16900 16900 L 18000 15800 L 5800 3600 Z N'
};
const ALIAS = { 'mso-spt1': 'rectangle', 'mso-spt2': 'round-rectangle', 'mso-spt3': 'ellipse', 'mso-spt4': 'diamond', 'mso-spt5': 'isosceles-triangle', 'mso-spt6': 'right-triangle', 'mso-spt7': 'parallelogram', 'mso-spt8': 'trapezoid', 'mso-spt9': 'hexagon', 'mso-spt10': 'octagon', 'mso-spt11': 'cross', 'mso-spt12': 'star5', 'mso-spt13': 'right-arrow', 'mso-spt56': 'pentagon',
  'ooxml-rect': 'rectangle', 'ooxml-roundRect': 'round-rectangle', 'ooxml-ellipse': 'ellipse', 'ooxml-diamond': 'diamond', 'ooxml-triangle': 'isosceles-triangle', 'ooxml-rtTriangle': 'right-triangle', 'ooxml-parallelogram': 'parallelogram', 'ooxml-trapezoid': 'trapezoid', 'ooxml-hexagon': 'hexagon', 'ooxml-octagon': 'octagon', 'ooxml-pentagon': 'pentagon', 'ooxml-star4': 'star4', 'ooxml-star5': 'star5', 'ooxml-star6': 'star6', 'ooxml-star8': 'star8', 'ooxml-star12': 'star12', 'ooxml-star24': 'star24', 'ooxml-rightArrow': 'right-arrow', 'ooxml-leftArrow': 'left-arrow', 'ooxml-upArrow': 'up-arrow', 'ooxml-downArrow': 'down-arrow', 'ooxml-leftRightArrow': 'left-right-arrow', 'ooxml-plus': 'cross', 'ooxml-donut': 'ring', 'ooxml-heart': 'heart', 'ooxml-smileyFace': 'smiley', 'ooxml-sun': 'sun', 'ooxml-moon': 'moon', 'ooxml-cloud': 'cloud', 'ooxml-wedgeRectCallout': 'rectangular-callout', 'ooxml-wedgeRoundRectCallout': 'round-rectangular-callout', 'ooxml-wedgeEllipseCallout': 'round-callout', 'ooxml-cloudCallout': 'cloud-callout', 'ooxml-flowChartProcess': 'flowchart-process', 'ooxml-flowChartDecision': 'flowchart-decision', 'ooxml-flowChartTerminator': 'flowchart-terminator', 'ooxml-flowChartDocument': 'flowchart-document', 'ooxml-flowChartInputOutput': 'flowchart-data', 'ooxml-flowChartPredefinedProcess': 'flowchart-predefined-process', 'ooxml-flowChartConnector': 'flowchart-connector', 'ooxml-flowChartOffpageConnector': 'flowchart-off-page-connector',
  'round-callout': 'round-callout', 'ellipse-callout': 'round-callout', 'star': 'star5', 'bang': 'star8', 'octagon': 'octagon', 'quad-bevel': 'rectangle', 'flowchart-card': 'rectangle', 'flowchart-summing-junction': 'flowchart-connector', 'flowchart-or': 'flowchart-connector', 'flowchart-manual-input': 'flowchart-process', 'flowchart-delay': 'flowchart-terminator', 'down-arrow-callout': 'down-arrow', 'up-arrow-callout': 'up-arrow', 'right-arrow-callout': 'right-arrow', 'left-arrow-callout': 'left-arrow' };
export const PRESET_TEXT = { ellipse: [3163, 3163, 18437, 18437], circle: [3163, 3163, 18437, 18437], diamond: [5400, 5400, 16200, 16200], star5: [6722, 8256, 14878, 15460], 'isosceles-triangle': [5400, 10800, 16200, 21600], 'right-triangle': [1800, 10800, 10800, 21600], hexagon: [3600, 3600, 18000, 18000], octagon: [3000, 3000, 18600, 18600], heart: [5080, 2540, 16520, 13550], cloud: [4600, 4600, 17400, 16000], 'rectangular-callout': [0, 0, 21600, 14400], 'round-rectangular-callout': [1100, 1100, 20500, 13300], 'round-callout': [3200, 2400, 18400, 12000], 'flowchart-decision': [5400, 5400, 16200, 16200], 'flowchart-terminator': [1060, 3180, 20540, 18420], 'flowchart-document': [0, 0, 21600, 17360], smiley: [3163, 3163, 18437, 18437], sun: [5300, 5300, 16300, 16300], ring: [3163, 3163, 18437, 18437], 'flowchart-connector': [3163, 3163, 18437, 18437], parallelogram: [3600, 0, 18000, 21600] };
export function presetPath(type) { if (!type) return null; const t = ALIAS[type] || type; return PRESETS[t] || PRESETS[t.replace(/^(ooxml-|mso-)/, '')] || null; }
