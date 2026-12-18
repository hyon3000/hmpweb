/* hmp-equation.js - equation parser, compiler and audio runner.
 * SPDX-License-Identifier: MIT OR Beerware
 * Ported from github.com/hyon3000/equationparser (Beerware), written by the HMP owner; port by the HMP project.
 * Part 1: the faithful port (complex numbers, tokenizer, RPN, validation, interpreter "Program").
 * Part 2: an AST builder + JavaScript code generator (real fast path / complex path) + audio runner for the audio editor.
 * Extra things the original does not have (they never change the original semantics): '#' comments, audio variables
 * (t n sr ch nch x v L R dur len p x1 x2 y1 y2) and audio functions (sgn tri saw sqr noise pink brown lerp mix clamp fract
 * sinc db2lin lin2db mod hist yh mtof). Works in pages, workers (importScripts) and node (module.exports). */
(function () {
'use strict';
class EqError extends Error { constructor(m, pos) { super(m); this.name = 'EqError'; this.pos = pos == null ? -1 : pos; this.hmpFriendly = true; } }
const jd = x => { // Java Double.toString
  if (x !== x) return 'NaN'; if (x === Infinity) return 'Infinity'; if (x === -Infinity) return '-Infinity';
  if (x === 0) return (1 / x < 0) ? '-0.0' : '0.0'; const a = Math.abs(x);
  if (a >= 1e-3 && a < 1e7) { const s = String(x); return /[.e]/.test(s) ? s : s + '.0'; }
  let s = x.toExponential(); let [m, e] = s.split('e'); if (!m.includes('.')) m += '.0'; return m + 'E' + (e[0] === '+' ? e.slice(1) : e);
};
const rint = x => { const f = Math.floor(x), d = x - f; return d < 0.5 ? f : d > 0.5 ? f + 1 : (f % 2 === 0 ? f : f + 1); };
const gcdI = (a, b) => { a |= 0; b |= 0; while (b !== 0) { const t = a % b; a = b; b = t; } return a; };
// ------------------------------------------------------------------ complex
class Cx {
  constructor(r, i, b) { this.r = r === undefined ? 0 : r; this.i = i === undefined ? 0 : i; this.b = !!b; }
  static bool(p) { return new Cx(p ? 1 : 0, 0, true); }
  static parse(s) { if (s === 'i') return new Cx(0, 1); const t = s.indexOf('i'); const v = Number(t !== -1 ? s.substring(0, t) : s); if (s === '' || v !== v) throw new EqError('Bad number "' + s + '"'); return t !== -1 ? new Cx(0, v) : new Cx(v, 0); }
  copy() { return new Cx(this.r, this.i, this.b); }
  tostr(res) {
    if (!isFinite(this.r)) return 'NaN';
    if (this.b) return this.r !== 0 ? 'true' : 'false';
    const c = new Cx(this.r, this.i), rr = Math.abs(this.r), ii = Math.abs(this.i), res2 = res * 1e-2 * Math.max(rr, ii);
    if (-res2 < this.r && this.r < res2) c.r = 0; if (-res2 < this.i && this.i < res2) c.i = 0;
    let ret = ''; if (c.r !== 0) ret += jd(c.r);
    if (c.i === 1) { if (c.r !== 0) ret += '+i'; else ret = 'i'; } else if (c.i === -1) ret += '-i'; else if (c.i < 0) ret += jd(c.i) + 'i';
    else if (c.i > 0) { if (c.r !== 0) ret += '+' + jd(c.i) + 'i'; else ret += jd(c.i) + 'i'; }
    return ret === '' ? jd(0) : ret;
  }
  istrue() { return this.r > 1e-6 || this.r < -1e-6 || this.i > 1e-6 || this.i < -1e-6; }
  isequal(res, a) { const tr = Math.abs(this.r), ti = Math.abs(this.i), ar = Math.abs(a.r), ai = Math.abs(a.i), d = (Math.max(ar, ai) + Math.max(tr, ti)) * 1e-12 + res; return Math.abs(this.r - a.r) < d && Math.abs(this.i - a.i) < d; }
  islarge(a) { const tr = Math.abs(this.r) * 1e-12, ti = Math.max(1e-8, tr), ar = Math.abs(a.r) * 1e-12, ai = Math.max(1e-8, tr); if (this.i < -ti || ti < this.i || a.i < -ai || ai < a.i) return false; return this.r > a.r + tr + ar; }
  islargeorequal(res, a) {
    let tr = Math.abs(this.r), ti = Math.abs(this.i); let ar = Math.abs(a.r), ai = Math.abs(a.i); const d = (Math.max(ar, ai) + Math.max(tr, ti)) * 1e-12 + res;
    if (Math.abs(this.r - a.r) < d && Math.abs(this.i - a.i) < d) return true;
    tr *= 1e-12; ti = Math.max(1e-8, tr); ar *= 1e-12; ai = Math.max(1e-8, tr);
    if (this.i < -ti || ti < this.i || a.i < -ai || ai < a.i) return false; return this.r > a.r + tr + ar;
  }
  isreal() { return this.i < 1e-6 && this.i > -1e-6; }
  setAdd(a, b) { this.r = a.r + b.r; this.i = a.i + b.i; return this; }
  setSub(a, b) { this.r = a.r - b.r; this.i = a.i - b.i; return this; }
  setMul(a, b) { const r = a.r * b.r - a.i * b.i, i = a.i * b.r + a.r * b.i; this.r = r; this.i = i; return this; }
  setDiv(a, b) { const t = b.r * b.r + b.i * b.i, r = (a.r * b.r + a.i * b.i) / t, i = (a.i * b.r - a.r * b.i) / t; this.r = r; this.i = i; return this; }
  setMod(a, b) {
    if (a.isreal() && b.isreal()) { this.r = a.r - Math.floor(a.r / b.r) * b.r; this.i = 0; return this; }
    const t = b.r * b.r + b.i * b.i, rt = Math.round((a.r * b.r + a.i * b.i) / t), it = Math.round((a.i * b.r - a.r * b.i) / t);
    const r = a.r - rt * b.r + it * b.i, i = a.i - it * b.r - rt * b.i; this.r = r; this.i = i; return this;
  }
  setPow(a, b) {
    const arg = (a.i === 0 && a.r < 0) ? Math.PI : Math.atan2(a.i, a.r), m = Math.pow(a.r * a.r + a.i * a.i, b.r / 2), ed = Math.pow(Math.E, -b.i * arg), h = 0.5 * b.i * Math.log(a.r * a.r + a.i * a.i) + b.r * arg;
    this.r = m * ed * Math.cos(h); this.i = m * ed * Math.sin(h); return this;
  }
  cbrt() { const arg = (this.i === 0 && this.r < 0) ? Math.PI : Math.atan2(this.i, this.r), m = Math.pow(this.r * this.r + this.i * this.i, 0.3333333333333333 / 2), c = 0.3333333333333333 * arg; return new Cx(m * Math.cos(c), m * Math.sin(c)); }
  sqrt() { const arg = (this.i === 0 && this.r < 0) ? Math.PI : Math.atan2(this.i, this.r), m = Math.pow(this.r * this.r + this.i * this.i, 0.25), c = 0.5 * arg; return new Cx(m * Math.cos(c), m * Math.sin(c)); }
  ln() { const arg = (this.i === 0 && this.r < 0) ? Math.PI : Math.atan2(this.i, this.r); return new Cx(0.5 * Math.log(this.r * this.r + this.i * this.i), arg); }
  round() { return new Cx(rint(this.r), rint(this.i)); }
  sin() { return new Cx(Math.sin(this.r) * Math.cosh(this.i), Math.cos(this.r) * Math.sinh(this.i)); }
  cos() { return new Cx(Math.cos(this.r) * Math.cosh(this.i), -Math.sin(this.r) * Math.sinh(this.i)); }
  tan() { return new Cx().setDiv(this.sin(), this.cos()); }
  sec() { return new Cx().setDiv(new Cx(1), this.cos()); }
  csc() { return new Cx().setDiv(new Cx(1), this.sin()); }
  cot() { return new Cx().setDiv(this.cos(), this.sin()); }
  asin() { const x2 = new Cx().setMul(this, this), t2 = new Cx().setSub(new Cx(1), x2), t3 = new Cx().setMul(new Cx(0, 1), this), t4 = new Cx().setAdd(t2.sqrt(), t3); return new Cx().setMul(new Cx(0, -1), t4.ln()); }
  acos() { const x2 = new Cx().setMul(this, this), t2 = new Cx().setSub(new Cx(1), x2), t3 = new Cx().setMul(new Cx(0, 1), t2.sqrt()), t4 = new Cx().setAdd(t3, this); return new Cx().setMul(new Cx(0, -1), t4.ln()); }
  atan() { const I = new Cx(0, 1), a = new Cx().setSub(I, this), b = new Cx().setAdd(I, this), q = new Cx().setDiv(a, b); return new Cx().setMul(new Cx(0, -0.5), q.ln()); }
  sinh() { return new Cx(Math.sinh(this.r) * Math.cos(this.i), Math.cosh(this.r) * Math.sin(this.i)); }
  cosh() { return new Cx(Math.cosh(this.r) * Math.cos(this.i), Math.sinh(this.r) * Math.sin(this.i)); }
  tanh() { return new Cx().setDiv(this.sinh(), this.cosh()); }
  sech() { return new Cx().setDiv(new Cx(1), this.cosh()); }
  csch() { return new Cx().setDiv(new Cx(1), this.sinh()); }
  coth() { return new Cx().setDiv(this.cosh(), this.sinh()); }
  asinh() { const x2 = new Cx().setMul(this, this), t = new Cx(x2.r + 1, x2.i); return new Cx().setAdd(t.sqrt(), this).ln(); }
  acosh() { const x2 = new Cx().setMul(this, this), t = new Cx(x2.r - 1, x2.i); return new Cx().setAdd(t.sqrt(), this).ln(); }
  atanh() { const a = new Cx(this.r + 1, this.i), b = new Cx(1 - this.r, -this.i), q = new Cx().setDiv(a, b), l = q.ln(); return new Cx(l.r * .5, l.i * .5); }
  exp() { const ep = Math.exp(this.r); return new Cx(ep * Math.cos(this.i), ep * Math.sin(this.i)); }
  gamma() {
    const pi = Math.PI, r = this.r, i = this.i;
    if (r < 1) { const sp = new Cx(this.r * pi, this.i * pi), t1 = new Cx().setMul(sp.sin(), new Cx(1 - r, -i).gamma()); return new Cx().setDiv(new Cx(pi), t1); }
    if (r >= 13) {
      const t = new Cx(), u = new Cx(r - 1, i), w = new Cx(r - 12, i); t.setMul(u, new Cx(r - 2, i)); u.setMul(t, new Cx(r - 3, i)); t.setMul(u, new Cx(r - 4, i)); u.setMul(t, new Cx(r - 5, i));
      t.setMul(u, new Cx(r - 6, i)); u.setMul(t, new Cx(r - 7, i)); t.setMul(u, new Cx(r - 8, i)); u.setMul(t, new Cx(r - 9, i)); t.setMul(u, new Cx(r - 10, i)); u.setMul(t, new Cx(r - 11, i));
      t.setMul(u, w); u.setMul(t, w.gamma()); return u;
    }
    if (r >= 5) { const t = new Cx(), u = new Cx(r - 1, i), w = new Cx(r - 4, i); t.setMul(u, new Cx(r - 2, i)); u.setMul(t, new Cx(r - 3, i)); t.setMul(u, w); u.setMul(t, w.gamma()); return u; }
    if (r >= 2) { const u = new Cx(r - 1, i); return new Cx().setMul(u, u.gamma()); }
    const x = new Cx(), x2 = new Cx(); x2.setDiv(new Cx(4951.5280766184523147263916810986), new Cx(r, i)); x.setAdd(x2, new Cx(2.5066282746310003264504604057148));
    const co = [-11022.603040137560339627548142594, 8679.5333964151991293273081810147, -2900.1316731806645263485970828959, 387.36969755881701873307862545538, -15.675630083821163344370742742881, 0.08683652788036852727411312260578, -1.8743606693980897457853174363129e-6, 1.5802098929804450748205087768261e-7, -6.8695945208181695458460348343656e-8, 1.0148573065965312192431285724194e-8];
    co.forEach((c, k) => { x2.setDiv(new Cx(c), new Cx(r + k + 1, i)); x.setAdd(x, x2); });
    const y = new Cx().setPow(new Cx(r + 7.5, i), new Cx(r - 0.5, i)), y2 = new Cx().setMul(y, new Cx(-r - 7.5, -i).exp()); return new Cx().setMul(y2, x);
  }
  fact() { return new Cx(this.r + 1, this.i).gamma(); }
}
// ------------------------------------------------------------------ tokenizer
const FUNCS = ['pow', 'exp', 'sqrt', 'cbrt', 'ln', 'log', 'abs', 'arg', 'conj', 'real', 'imag', 'min', 'max', 'gcd', 'lcm', 'floor', 'ceil', 'round', 'fact', 'rand', 'isnan', 'isreal', 'sin', 'cos', 'tan', 'sec', 'csc', 'cot', 'asin', 'acos', 'atan', 'atan2', 'asec', 'acsc', 'acot', 'sinh', 'cosh', 'tanh', 'sech', 'csch', 'coth', 'asinh', 'acosh', 'atanh', 'asech', 'acsch', 'acoth', 'reset'];
const AUDIO_FUNCS = ['sgn', 'sign', 'tri', 'saw', 'sqr', 'pulse', 'noise', 'pink', 'brown', 'lerp', 'mix', 'clamp', 'fract', 'sinc', 'db2lin', 'lin2db', 'mod', 'hist', 'yh', 'mtof'];
const FSET = new Set(FUNCS), ASET = new Set(AUDIO_FUNCS);
const isfunction = (d, audio) => FSET.has(d) || (audio && ASET.has(d));
const isAl = c => (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '.';
const U = (c, t, o, p) => ({ c, t, o, p: p || 0 });
function lex(src, audio) {
  const temp = [], n = src.length; let ip = 0; const at = k => k < n ? src[k] : '';
  const push = (o, len, p) => { temp.push(U(null, null, o, p)); ip += len; };
  while (ip < n) {
    const c = src[ip], p = ip;
    if (c === ' ' || c === '\n' || c === '\t' || c === '\r') { ip++; continue; }
    if (c === '#') { while (ip < n && src[ip] !== '\n') ip++; continue; }
    if (isAl(c)) {
      let it = 0, number = -1, dot = false, imag = false;
      for (;;) {
        if (ip + it >= n) break; const c2 = src[ip + it];
        if (c2 >= '0' && c2 <= '9') { it++; if (number === -1) number = 0; else if (number === 1) number = 3; }
        else if (c2 === '.') { it++; if (number === -1) number = 0; else if (number === 1) number = 3; if (dot) throw new EqError('Bad number "' + src.substr(ip, it) + '" at ' + (p + 1), p); dot = true; }
        else if (c2 === 'i') { it++; if (imag) number = 2; else imag = true; if (number === -1) number = 0; }
        else if (c2 === 'e' || c2 === 'E') { if (number === 3) throw new EqError('Bad number "' + src.substr(ip, it + 1) + '" at ' + (p + 1), p); else if (number === 0) number = 1; else number = 2; it++; }
        else if ((c2 >= 'a' && c2 <= 'z') || (c2 >= 'A' && c2 <= 'Z')) { if (number === 3 || (number === 0 && !imag)) throw new EqError('Bad name "' + src.substr(ip, it + 1) + '" at ' + (p + 1) + ' (write 3*x, not 3x)', p); number = 2; it++; }
        else if (c2 === '+' || c2 === '-') { if (number === 1 && it > 1 && (src[ip + it - 1] === 'e' || src[ip + it - 1] === 'E')) { number = 3; it++; } else break; }
        else break;
      }
      const tk = src.substr(ip, it);
      if (isfunction(tk, audio)) temp.push(U(null, '$' + tk, 1, p));
      else if (number === 1) throw new EqError('Bad number "' + tk + '" at ' + (p + 1), p);
      else if (number === 0 || number === 3) { let cc; try { cc = Cx.parse(tk); } catch (e) { throw new EqError('Bad number "' + tk + '" at ' + (p + 1), p); } temp.push(U(cc, null, null, p)); }
      else { if (tk[0] >= '0' && tk[0] <= '9') throw new EqError('Bad name "' + tk + '" at ' + (p + 1), p); temp.push(U(null, tk, null, p)); }
      ip += it; continue;
    }
    const c1 = at(ip + 1), c2 = at(ip + 2), last = temp.length ? temp[temp.length - 1] : null;
    switch (c) {
      case '+': if (c1 === '+') { temp.push(U(null, null, last && last.c == null && last.o == null ? 11 : 21, p)); ip += 2; } else if (c1 === '=') push(158, 2, p); else if (!last) push(26, 1, p); else push(last.o == null || last.o === 11 || last.o === 12 || last.o === -1 ? 51 : 26, 1, p); break;
      case '-': if (c1 === '-') { temp.push(U(null, null, last && last.c == null && last.o == null ? 12 : 22, p)); ip += 2; } else if (c1 === '=') push(159, 2, p); else if (!last) push(25, 1, p); else push(last.o == null || last.o === 11 || last.o === 12 || last.o === -1 ? 52 : 25, 1, p); break;
      case '!': if (c1 === '=') push(82, 2, p); else push(24, 1, p); break;
      case '~': push(23, 1, p); break;
      case '&': if (c1 === '&') push(121, 2, p); else if (c1 === '=') push(162, 2, p); else push(91, 1, p); break;
      case '|': if (c1 === '|') push(141, 2, p); else if (c1 === '=') push(163, 2, p); else push(111, 1, p); break;
      case '^': if (c1 === '^') push(131, 2, p); else if (c1 === '=') push(164, 2, p); else push(101, 1, p); break;
      case '*': if (c1 === '*') { if (c2 === '=') push(165, 3, p); else push(31, 2, p); } else if (c1 === '=') push(155, 2, p); else push(41, 1, p); break;
      case '/': if (c1 === '=') push(156, 2, p); else push(42, 1, p); break;
      case '%': if (c1 === '=') push(157, 2, p); else push(43, 1, p); break;
      case '>': if (c1 === '>') { if (c2 === '=') push(161, 3, p); else push(62, 2, p); } else if (c1 === '=') push(74, 2, p); else push(72, 1, p); break;
      case '=': if (c1 === '=') push(81, 2, p); else push(154, 1, p); break;
      case '<': if (c1 === '<') { if (c2 === '=') push(160, 3, p); else push(61, 2, p); } else if (c1 === '=') push(73, 2, p); else push(71, 1, p); break;
      case '(': { temp.push(U(null, null, -2, p)); const sz = temp.length - 2; if (sz > -1) { const t1 = temp[sz]; if (audio && t1.o == null && t1.c == null && t1.t != null) throw new EqError('Unknown function "' + t1.t + '" at ' + (t1.p + 1) + ' (to multiply, write ' + t1.t + '*(...))', t1.p); if (t1.o == null || t1.o === -1 || t1.o === 1 || t1.o === 11 || t1.o === 12) { const ph = U(new Cx(NaN, NaN), null, null, p); ph.ph = true; temp.push(ph); temp.push(U(null, null, 171, p)); } } ip++; break; }
      case ')': { const sz = temp.length; const to = sz ? temp[sz - 1].o : null; if (to != null && to === 171) temp[sz - 1] = U(null, null, -1, p); else temp.push(U(null, null, -1, p)); ip++; break; }
      case '?': push(151, 1, p); break; case ':': push(152, 1, p); break; case ',': push(171, 1, p); break; case ';': push(181, 1, p); break;
      default: throw new EqError('Unexpected "' + c + '" at ' + (p + 1), p);
    }
  }
  return temp;
}
function priority(d) {
  const o = d.o;
  if (o === 1) return 0; if (o > 10 && o < 20) return -1; if (o > 20 && o < 30) return -2; if (o === 31) return -3; if (o > 40 && o < 50) return -4; if (o > 50 && o < 60) return -5;
  if (o > 60 && o < 70) return -6; if (o > 70 && o < 80) return -7; if (o > 80 && o < 90) return -8; if (o === 91) return -9; if (o === 101) return -10; if (o === 111) return -11;
  if (o === 121) return -12; if (o === 131) return -13; if (o === 141) return -14; if (o > 150 && o < 170) return -15; if (o === 171) return -17; if (o === 181) return -18; if (o === -2) return -1000;
  throw new EqError('The formula could not be understood at ' + (d.p + 1), d.p);
}
function toRpn(temp) {
  const out = [], stack = [], top = () => stack[stack.length - 1];
  for (const tmp of temp) {
    if (tmp.o == null) out.push(tmp);
    else if (tmp.o === 181) { while (stack.length) out.push(stack.pop()); out.push(tmp); }
    else if (stack.length === 0 || tmp.o === -2) stack.push(tmp);
    else if (tmp.o === -1) {
      let t3; while ((t3 = top()).o !== -2) { out.push(t3); if (stack.length <= 1) throw new EqError('Unmatched ")" at ' + (tmp.p + 1), tmp.p); stack.pop(); }
      stack.pop();
    } else if (priority(top()) < priority(tmp)) stack.push(tmp);
    else {
      if ((tmp.o > 20 && tmp.o < 30) || (tmp.o > 150 && tmp.o < 170)) while (stack.length && priority(top()) > priority(tmp)) out.push(stack.pop());
      else while (stack.length && priority(top()) >= priority(tmp)) out.push(stack.pop());
      if (tmp.o === 152) {
        if (!stack.length) throw new EqError('":" without "?" at ' + (tmp.p + 1), tmp.p);
        let t0 = top();
        if (t0.o > 150 && t0.o < 170) {
          while (stack.length && 151 < t0.o) { out.push(t0); stack.pop(); if (!stack.length) throw new EqError('":" without "?" at ' + (tmp.p + 1), tmp.p); t0 = top(); }
          if (t0.o === 151) stack[stack.length - 1] = U(null, null, 153, t0.p); else throw new EqError('":" without "?" at ' + (tmp.p + 1), tmp.p);
        }
      } else stack.push(tmp);
    }
  }
  while (stack.length) out.push(stack.pop());
  return out;
}
const INC = 'The formula is incomplete near ';
function valid(rpn) { // structural validation, port of valid()
  const st = [];
  for (const u of rpn) {
    const o = u.o, n = st.length, near = () => (u.p + 1);
    if (o == null) { st.push(u); continue; }
    if (o === 1) { if (n < 1) throw new EqError(INC + near(), u.p); st[n - 1] = { c: new Cx(), t: null, o: null }; }
    else if (o === 11 || o === 12) { if (n < 1) throw new EqError(INC + near(), u.p); if (st[n - 1].t == null) throw new EqError('Cannot change this part (only variables can be changed) at ' + near(), u.p); st[n - 1] = { c: new Cx(), t: null, o: null }; }
    else if (o === 21 || o === 22) { if (n < 1) throw new EqError(INC + near(), u.p); if (st[n - 1].t == null) throw new EqError('Cannot change this part (only variables can be changed) at ' + near(), u.p); }
    else if (o >= 23 && o <= 26) { if (n < 1) throw new EqError(INC + near(), u.p); st[n - 1] = { c: new Cx(), t: null, o: null }; }
    else if (o > 30 && o < 150) { if (n < 2) throw new EqError(INC + near(), u.p); st[n - 2] = { c: new Cx(), t: null, o: null }; st.pop(); }
    else if (o === 151 || o === 152) throw new EqError('Wrong use of ? and : at ' + near(), u.p);
    else if (o === 153) { if (n < 3) throw new EqError(INC + near(), u.p); if (st[n - 2].t != null) st.splice(n - 1, 1); else st.splice(n - 2, 1); st.splice(st.length - 2, 1); }
    else if (o >= 154 && o <= 165) { if (n < 2) throw new EqError(INC + near(), u.p); if (st[n - 2].t == null) throw new EqError('Cannot assign to this part (only variables can be changed) at ' + near(), u.p); st.pop(); }
    else if (o === 171) { if (n < 2) throw new EqError(INC + near(), u.p); st.pop(); }
    else if (o === 181) st.length = 0;
    else if (o === -1) throw new EqError('Unmatched ")" at ' + near(), u.p);
    else if (o === -2) throw new EqError('Missing ")" for the "(" at ' + near(), u.p);
    else throw new EqError('The formula could not be understood at ' + near(), u.p);
  }
}
function compileRpn(src, audio) { const rpn = toRpn(lex(String(src), audio)); valid(rpn); return rpn; }
// ------------------------------------------------------------------ interpreter (faithful port of program.solve)
const OPNAME = { 23: '~', 24: '!', 25: '-a', 26: '+a', 31: '**', 41: '*', 42: '/', 43: '%', 51: '+', 52: '-', 61: '<<', 62: '>>', 71: '<', 72: '>', 73: '<=', 74: '>=', 81: '==', 82: '!=', 91: '&', 101: '^', 111: '|', 121: '&&', 131: '^^', 141: '||', 151: '?', 152: ':', 153: '?:', 154: '=', 155: '*=', 156: '/=', 157: '%=', 158: '+=', 159: '-=', 160: '<<=', 161: '>>=', 162: '&=', 163: '|=', 164: '^=', 165: '**=', 171: ',', 181: ';', 11: 'a++', 12: 'a--', 21: '++a', 22: '--a' };
const lng = v => { v = Math.trunc(v); return v !== v ? 0 : v; };
const big = v => BigInt.asIntN(64, BigInt(Math.max(-9.2e18, Math.min(9.2e18, lng(v)))));
const bitop = (f, g) => (a, b) => { a = lng(a); b = lng(b); if (Math.abs(a) < 2147483648 && Math.abs(b) < 2147483648) return f(a, b); return Number(BigInt.asIntN(64, g(big(a), big(b)))); };
const Bits = {
  and: bitop((a, b) => a & b, (a, b) => a & b), or: bitop((a, b) => a | b, (a, b) => a | b), xor: bitop((a, b) => a ^ b, (a, b) => a ^ b),
  shl(a, b) { a = lng(a); const s = ((lng(b) % 64) + 64) % 64, r = a * Math.pow(2, s); if (Math.abs(r) < 9007199254740992) return r; return Number(BigInt.asIntN(64, big(a) << BigInt(s))); },
  shr(a, b) { a = lng(a); const s = ((lng(b) % 64) + 64) % 64; return Math.floor(a / Math.pow(2, s)); },
  not(a) { return -lng(a) - 1; },
};
class Equation { constructor(rpn) { this.eq = rpn; } toString() { return this.eq.map(u => u.c ? u.c.tostr(1e-9) + ' ' : u.o != null ? (u.o === -2 ? '( ' : u.o === -1 ? ') ' : u.o === 1 ? u.t + ' ' : (OPNAME[u.o] || '?') + ' ') : '#' + u.t + ' ').join(''); } }
class Program {
  constructor(pr) { this.vark = []; this.varc = []; this.resol = 1e-12; if (pr) { this.vark = pr.vark.slice(); this.varc = pr.varc.map(c => c.copy()); this.resol = pr.resol; } }
  setresolution(v) { this.resol = v; }
  static compile(s) { return new Equation(compileRpn(s, false)); }
  get(name) {
    if (name == null) throw new EqError('wrong equation');
    switch (name) { case 'pi': return new Cx(Math.PI, 0); case 'e': return new Cx(Math.E, 0); case 'NaN': return new Cx(NaN, NaN); case 'true': return Cx.bool(true); case 'false': return Cx.bool(false); }
    const k = this.vark.indexOf(name); if (k >= 0) return this.varc[k]; const c = new Cx(0, 0); this.vark.push(name); this.varc.push(c); return c;
  }
  resetprog() { this.vark.length = 0; this.varc.length = 0; }
  solve(eqn) {
    const st = [], resol = this.resol, val = u => u.c ? u.c : this.get(u.t), nu = (c, t, o) => ({ c, t: t == null ? null : t, o: o == null ? null : o, commalog: null });
    for (const tmp of eqn.eq) {
      const o = tmp.o;
      if (o == null) { st.push({ c: tmp.c ? tmp.c.copy() : null, t: tmp.t, o: null, commalog: null }); continue; }
      const n = st.length;
      if (o === 1) {
        const v = st[n - 1]; const x = val(v), cl = v.commalog, f = tmp.t; let res = null; const a1 = cl && cl.length > 1 ? cl[1] : null;
        const mm = sign => { let t = null; if (x.isreal()) t = x; if (cl) for (let j = 1; j < cl.length; j++) { const m = cl[j]; if (m.isreal() && (t == null || (sign > 0 ? t.r < m.r : t.r > m.r))) t = m; } return t == null ? new Cx(NaN, NaN) : t; };
        const gl = fn => { const r = new Cx(NaN, NaN); if (a1 && x.isreal() && a1.isreal()) { const v1 = x.round(), v2 = a1.round(); if (v1.isequal(resol, x) && v2.isequal(resol, a1)) { r.r = fn(v1.r | 0, v2.r | 0); r.i = 0; } } return r; };
        switch (f) {
          case '$max': res = mm(1); break; case '$min': res = mm(-1); break; case '$rand': res = new Cx(Math.random(), 0); break; case '$reset': this.resetprog(); res = new Cx(0, 0); break;
          case '$isnan': res = Cx.bool(x.r !== x.r); break; case '$isreal': res = Cx.bool(x.isreal()); break;
          case '$round': res = new Cx(Math.floor(x.r + 0.5), Math.floor(x.i + 0.5)); break; case '$floor': res = new Cx(Math.floor(x.r), Math.floor(x.i)); break; case '$ceil': res = new Cx(Math.ceil(x.r), Math.ceil(x.i)); break;
          case '$gcd': res = gl(gcdI); break; case '$lcm': res = gl((a, b) => { const g = gcdI(a, b); return g === 0 ? 0 : (Math.imul(a, b) / g) | 0; }); break;
          case '$real': res = new Cx(x.r, 0); break; case '$imag': res = new Cx(x.i, 0); break; case '$conj': res = new Cx(x.r, -x.i); break;
          case '$arg': res = new Cx((x.i === 0 && x.r < 0) ? Math.PI : Math.atan2(x.i, x.r), 0); break; case '$abs': res = new Cx(Math.sqrt(x.r * x.r + x.i * x.i), 0); break;
          case '$pow': res = a1 ? new Cx().setPow(a1, x) : x.exp(); break;
          case '$log': { const b = a1 || new Cx(10, 0); res = new Cx().setDiv(x.ln(), b.ln()); break; }
          case '$atan': case '$atan2': if (a1) { const valy = a1.copy(), sq = new Cx().setAdd(new Cx().setMul(x, x), new Cx().setMul(valy, valy)).sqrt(); let at;
              if (sq.isequal(1e-9, new Cx(-x.r, -x.i))) { if (valy.r === 0 && valy.i === 0) valy.r = 1e-20; at = new Cx().setDiv(new Cx(sq.r - x.r, sq.i - x.i), valy).atan(); } else at = new Cx().setDiv(valy, new Cx(sq.r + x.r, sq.i + x.i)).atan();
              res = new Cx(2 * at.r, 2 * at.i); } else res = x.atan(); break;
          case '$acsc': res = new Cx().setDiv(new Cx(1), x).asin(); break; case '$asec': res = new Cx().setDiv(new Cx(1), x).acos(); break; case '$acot': res = new Cx().setDiv(new Cx(1), x).atan(); break;
          case '$acsch': res = new Cx().setDiv(new Cx(1), x).asinh(); break; case '$asech': res = new Cx().setDiv(new Cx(1), x).acosh(); break; case '$acoth': res = new Cx().setDiv(new Cx(1), x).atanh(); break;
          default: { const m = f.slice(1); if (typeof Cx.prototype[m] !== 'function') throw new EqError('wrong equation'); res = x[m](); }
        }
        st[n - 1] = nu(res); continue;
      }
      if (o === 11 || o === 12) { const c = this.get(st[n - 1].t); st[n - 1] = nu(c.copy()); c.b = false; c.r += o === 11 ? 1 : -1; continue; }
      if (o === 21 || o === 22) { const c = this.get(st[n - 1].t); c.b = false; c.r += o === 21 ? 1 : -1; continue; }
      if (o >= 23 && o <= 26) { const x = val(st[n - 1]); st[n - 1] = nu(o === 23 ? new Cx(Bits.not(x.r), 0) : o === 24 ? Cx.bool(!x.istrue()) : o === 25 ? new Cx(-x.r, -x.i) : new Cx(x.r, x.i)); continue; }
      if (o === 153) { const c = val(st[n - 3]); if (c.istrue()) st.splice(n - 1, 1); else st.splice(n - 2, 1); st.splice(st.length - 2, 1); continue; }
      if (o === 171) { const v1 = st[n - 1], v2 = st[n - 2], x2 = val(v2); if (!v2.commalog) v2.commalog = []; v2.commalog.push(x2.copy()); v2.c = v1.c; v2.o = v1.o; v2.t = v1.t; st.pop(); continue; }
      if (o === 181) { st.length = 0; continue; }
      const v1 = st[n - 1], v2 = st[n - 2];
      if (o >= 154 && o <= 165) {
        const b = val(v1), a = this.get(v2.t), t = a.copy();
        switch (o) { case 154: a.r = b.r; a.i = b.i; a.b = b.b; break; case 155: a.setMul(t, b); break; case 156: a.setDiv(t, b); break; case 157: a.setMod(t, b); break; case 158: a.setAdd(t, b); break; case 159: a.setSub(t, b); break;
          case 160: a.r = Bits.shl(t.r, b.r); a.i = 0; break; case 161: a.r = Bits.shr(t.r, b.r); a.i = 0; break; case 162: a.r = Bits.and(t.r, b.r); a.i = 0; break; case 163: a.r = Bits.or(t.r, b.r); a.i = 0; break; case 164: a.r = Bits.xor(t.r, b.r); a.i = 0; break; case 165: a.setPow(t, b); break; }
        st.pop(); continue;
      }
      const b = val(v1), a = val(v2); let r;
      switch (o) {
        case 31: r = new Cx().setPow(a, b); break; case 41: r = new Cx().setMul(a, b); break; case 42: r = new Cx().setDiv(a, b); break; case 43: r = new Cx().setMod(a, b); break;
        case 51: r = new Cx().setAdd(a, b); break; case 52: r = new Cx().setSub(a, b); break; case 61: r = new Cx(Bits.shl(a.r, b.r), 0); break; case 62: r = new Cx(Bits.shr(a.r, b.r), 0); break;
        case 71: r = Cx.bool(b.islarge(a)); break; case 72: r = Cx.bool(a.islarge(b)); break; case 73: r = Cx.bool(b.islargeorequal(resol, a)); break; case 74: r = Cx.bool(a.islargeorequal(resol, b)); break;
        case 81: r = Cx.bool(b.isequal(resol, a)); break; case 82: r = Cx.bool(!b.isequal(resol, a)); break;
        case 91: r = new Cx(Bits.and(a.r, b.r), 0); break; case 101: r = new Cx(Bits.xor(a.r, b.r), 0); break; case 111: r = new Cx(Bits.or(a.r, b.r), 0); break;
        case 121: r = Cx.bool(b.istrue() && a.istrue()); break; case 131: r = Cx.bool(a.istrue() !== b.istrue()); break; case 141: r = Cx.bool(b.istrue() || a.istrue()); break;
        default: throw new EqError('wrong equation');
      }
      st[n - 2] = nu(r); st.pop();
    }
    if (!st.length) return ''; const res = st[0]; return (res.c ? res.c : this.get(res.t)).tostr(resol);
  }
  compileandsolve(s) { return this.solve(Program.compile(s)); }
  toString() { let r = ''; for (let i = 0; i < this.vark.length; i++) r += this.vark[i] + '|' + jd(this.varc[i].r) + '|' + jd(this.varc[i].i) + '|' + this.varc[i].b + '|'; return r; }
  fromString(s) { this.vark.length = 0; this.varc.length = 0; if (!s) return; const t = s.split('|'); if (t[t.length - 1] === '') t.pop(); for (let k = 0; k + 3 < t.length + 0; k += 4) { this.vark.push(t[k]); this.varc.push(new Cx(Number(t[k + 1].replace('E', 'e')), Number(t[k + 2].replace('E', 'e')), t[k + 3] === 'true')); } }
}
// ------------------------------------------------------------------ AST builder (used by the compiler)
const SPECIAL = new Set(['t', 'n', 'sr', 'ch', 'nch', 'x', 'v', 'L', 'R', 'dur', 'len', 'p', 'x1', 'x2', 'y1', 'y2']);
const NUMC = { pi: Math.PI, e: Math.E, true: 1, false: 0 };
const AR = { pow: [1, 2], exp: [1, 1], log: [1, 2], sqrt: [1, 1], ln: [1, 1], cbrt: [1, 1], abs: [1, 1], arg: [1, 1], conj: [1, 1], real: [1, 1], imag: [1, 1], min: [1, 99], max: [1, 99], gcd: [2, 2], lcm: [2, 2], floor: [1, 1], ceil: [1, 1], round: [1, 1], fact: [1, 1], rand: [0, 1], isnan: [1, 1], isreal: [1, 1], atan: [1, 2], atan2: [1, 2], reset: [0, 1],
  sqr: [1, 2], pulse: [1, 2], noise: [0, 0], pink: [0, 0], brown: [0, 0], lerp: [3, 3], mix: [3, 3], clamp: [3, 3], mod: [2, 2] };
const arity = nm => AR[nm] || [1, 1];
const CPLX_FN = new Set(['arg', 'conj', 'real', 'imag', 'isreal']);
function isLv(n) { return n.k === 'v' ? true : n.k === 'inc' ? (!n.post && isLv(n.a)) : n.k === 'asg' ? true : n.k === 'tern' ? isLv(n.a) && isLv(n.b) : n.k === 'comma' ? isLv(n.list[n.list.length - 1]) : false; }
function buildAst(rpn) {
  const st = [], segs = []; const pop = u => { if (!st.length) throw new EqError(INC + (u.p + 1), u.p); return st.pop(); };
  const flush = u => { if (st.length > 1) throw new EqError('A "+", "*" or another operator is missing near ' + (st[1].p + 1), st[1].p); for (const s of st) segs.push(s); st.length = 0; };
  for (const u of rpn) {
    const o = u.o;
    if (o == null) {
      if (u.c) st.push({ k: 'c', r: u.c.r, i: u.c.i, ph: !!u.ph, p: u.p });
      else if (u.t in NUMC) st.push({ k: 'c', r: NUMC[u.t], i: 0, p: u.p, named: u.t });
      else if (u.t === 'NaN') st.push({ k: 'c', r: NaN, i: 0, p: u.p, named: 'NaN' });
      else st.push({ k: 'v', name: u.t, p: u.p });
    } else if (o === 1) {
      const v = pop(u), args = (v.k === 'comma' ? v.list : [v]).slice(); if (args.length && args[0].ph) args.shift(); const name = u.t.slice(1), [lo, hi] = arity(name);
      if (args.length < lo || args.length > hi) throw new EqError(name + '() needs ' + (lo === hi ? lo : lo + ' to ' + (hi > 9 ? 'more' : hi)) + ' value' + (hi === 1 ? '' : 's') + ' at ' + (u.p + 1), u.p);
      st.push({ k: 'fn', name, args, p: u.p });
    } else if (o === 11 || o === 12 || o === 21 || o === 22) {
      const a = pop(u); if (!isLv(a)) throw new EqError('Only a variable can be changed with ++ or -- at ' + (u.p + 1), u.p); st.push({ k: 'inc', post: o < 20, d: (o === 11 || o === 21) ? 1 : -1, a, p: u.p });
    } else if (o >= 23 && o <= 26) st.push({ k: 'un', o, a: pop(u), p: u.p });
    else if (o === 153) { const b = pop(u), a = pop(u), c = pop(u); st.push({ k: 'tern', c, a, b, p: u.p }); }
    else if (o >= 154 && o <= 165) { const b = pop(u), a = pop(u); if (!isLv(a)) throw new EqError('Cannot assign to this part (only variables can be changed) at ' + (u.p + 1), u.p); if (a.k === 'v' && SPECIAL.has(a.name) === false && a.name in NUMC) throw new EqError('"' + a.name + '" is a constant at ' + (u.p + 1), u.p); st.push({ k: 'asg', o, t: a, a: b, p: u.p }); }
    else if (o === 171) { const b = pop(u), a = pop(u); st.push({ k: 'comma', list: (a.k === 'comma' ? a.list : [a]).concat(b.k === 'comma' ? b.list : [b]), p: u.p }); }
    else if (o === 181) flush(u);
    else if (o > 30 && o < 150) { const b = pop(u), a = pop(u); st.push({ k: 'bin', o, a, b, p: u.p }); }
    else throw new EqError('The formula could not be understood at ' + (u.p + 1), u.p);
  }
  if (st.length > 1) throw new EqError('A "+", "*" or another operator is missing near ' + (st[1].p + 1), st[1].p);
  return { stmts: segs, final: st.length ? st[0] : null };
}
function walk(n, f) { if (!n) return; f(n); for (const k of ['a', 'b', 'c', 't']) if (n[k] && typeof n[k] === 'object' && n[k].k) walk(n[k], f); if (n.list) n.list.forEach(m => walk(m, f)); if (n.args) n.args.forEach(m => walk(m, f)); }
// ------------------------------------------------------------------ runtime helpers
const cfr = (m, a) => new Cx(a, 0)[m]().r;
const dbl = v => { v = Math.abs(v); return v; };
function makeH(seed) {
  let s = seed >>> 0, b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, br = 0;
  const rand = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const eq = (a, b) => Math.abs(a - b) < (Math.abs(a) + Math.abs(b)) * 1e-12 + 1e-12, lt = (a, b) => b > a + (Math.abs(a) + Math.abs(b)) * 1e-12;
  return {
    rand, noise: () => 2 * rand() - 1,
    pink() { const w = 2 * rand() - 1; b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.96900 * b2 + w * 0.1538520; b3 = 0.86650 * b3 + w * 0.3104856; b4 = 0.55000 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.0168980; const o = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.22; b6 = w * 0.115926; return o; },
    brown() { const w = 2 * rand() - 1; br = (br + 0.02 * w) / 1.02; return br * 3.5; },
    eq, lt, le: (a, b) => eq(a, b) || lt(a, b), tr: a => Math.abs(a) > 1e-6,
    pw: (a, b) => a >= 0 || b === Math.floor(b) ? Math.pow(a, b) : Math.pow(-a, b) * Math.cos(b * Math.PI),
    and: Bits.and, or: Bits.or, xor: Bits.xor, shl: Bits.shl, shr: Bits.shr, not: Bits.not,
    sqrt: a => a >= 0 ? Math.sqrt(a) : 0, cbrt: a => a >= 0 ? Math.cbrt(a) : 0.5 * Math.cbrt(-a), ln: a => Math.log(Math.abs(a)),
    lg: a => Math.log(Math.abs(a)) / Math.LN10, lgb: (b, v) => (b > 0 && v !== 0) ? Math.log(Math.abs(v)) / Math.log(b) : cfr2(b, v),
    sec: a => 1 / Math.cos(a), csc: a => 1 / Math.sin(a), cot: a => 1 / Math.tan(a), sech: a => 1 / Math.cosh(a), csch: a => 1 / Math.sinh(a), coth: a => 1 / Math.tanh(a),
    asin: a => (a >= -1 && a <= 1) ? Math.asin(a) : cfr('asin', a), acos: a => (a >= -1 && a <= 1) ? Math.acos(a) : cfr('acos', a),
    acosh: a => a >= 1 ? Math.acosh(a) : cfr('acosh', a), atanh: a => (a > -1 && a < 1) ? Math.atanh(a) : cfr('atanh', a),
    asec: a => { const q = 1 / a; return (q >= -1 && q <= 1) ? Math.acos(q) : cfr('acos', q); }, acsc: a => { const q = 1 / a; return (q >= -1 && q <= 1) ? Math.asin(q) : cfr('asin', q); },
    acot: a => Math.atan(1 / a), asech: a => { const q = 1 / a; return q >= 1 ? Math.acosh(q) : cfr('acosh', q); }, acsch: a => Math.asinh(1 / a), acoth: a => { const q = 1 / a; return (q > -1 && q < 1) ? Math.atanh(q) : cfr('atanh', q); },
    fact: a => cfr('fact', a), gcd: (a, b) => { const x = rint(a), y = rint(b); return (Math.abs(x - a) < 1e-9 && Math.abs(y - b) < 1e-9) ? gcdI(x, y) : NaN; },
    lcm: (a, b) => { const x = rint(a), y = rint(b); if (!(Math.abs(x - a) < 1e-9 && Math.abs(y - b) < 1e-9)) return NaN; const g = gcdI(x, y); return g === 0 ? 0 : (Math.imul(x | 0, y | 0) / g) | 0; },
    mx: (a, b) => a !== a ? b : b !== b ? a : a < b ? b : a, mn: (a, b) => a !== a ? b : b !== b ? a : a > b ? b : a,
    sgn: a => a > 0 ? 1 : a < 0 ? -1 : 0, tri: a => { const f = a - Math.floor(a); return f < 0.25 ? 4 * f : f < 0.75 ? 2 - 4 * f : 4 * f - 4; }, saw: a => 2 * (a - Math.floor(a)) - 1,
    sqr: (a, d) => (a - Math.floor(a)) < (d === undefined ? 0.5 : d) ? 1 : -1, lerp: (a, b, t) => a + (b - a) * t, clamp: (x, lo, hi) => x < lo ? lo : x > hi ? hi : x,
    fract: a => a - Math.floor(a), sinc: a => a === 0 ? 1 : Math.sin(Math.PI * a) / (Math.PI * a), db2lin: a => Math.pow(10, a / 20), lin2db: a => 20 * Math.log10(Math.abs(a)),
    mod: (a, b) => a - Math.floor(a / b) * b, mtof: a => 440 * Math.pow(2, (a - 69) / 12),
  };
}
function cfr2(b, v) { const r = new Cx().setDiv(new Cx(v, 0).ln(), new Cx(b, 0).ln()); return r.r; }
// complex helpers: results go to the register Z so the generated code allocates nothing
const Z = { r: 0, i: 0 };
const C = { fn: {}, Z };
const setZ = c => { Z.r = c.r; Z.i = c.i; };
for (const m of ['ln', 'sqrt', 'cbrt', 'exp', 'sin', 'cos', 'tan', 'sec', 'csc', 'cot', 'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh', 'sech', 'csch', 'coth', 'asinh', 'acosh', 'atanh', 'fact']) C.fn[m] = (r, i) => setZ(new Cx(r, i)[m]());
for (const [m, b] of [['asec', 'acos'], ['acsc', 'asin'], ['acot', 'atan'], ['asech', 'acosh'], ['acsch', 'asinh'], ['acoth', 'atanh']]) C.fn[m] = (r, i) => setZ(new Cx().setDiv(new Cx(1), new Cx(r, i))[b]());
Object.assign(C, {
  mod: (ar, ai, br, bi) => setZ(new Cx().setMod(new Cx(ar, ai), new Cx(br, bi))), pow: (ar, ai, br, bi) => setZ(new Cx().setPow(new Cx(ar, ai), new Cx(br, bi))), div: (ar, ai, br, bi) => setZ(new Cx().setDiv(new Cx(ar, ai), new Cx(br, bi))),
  log: (br, bi, vr, vi) => setZ(new Cx().setDiv(new Cx(vr, vi).ln(), new Cx(br, bi).ln())),
  atan2: (yr, yi, xr, xi) => { const x = new Cx(xr, xi), y = new Cx(yr, yi), sq = new Cx().setAdd(new Cx().setMul(x, x), new Cx().setMul(y, y)).sqrt(); let at; if (sq.isequal(1e-9, new Cx(-xr, -xi))) { if (y.r === 0 && y.i === 0) y.r = 1e-20; at = new Cx().setDiv(new Cx(sq.r - xr, sq.i - xi), y).atan(); } else at = new Cx().setDiv(y, new Cx(sq.r + xr, sq.i + xi)).atan(); Z.r = 2 * at.r; Z.i = 2 * at.i; },
  lt: (ar, ai, br, bi) => new Cx(br, bi).islarge(new Cx(ar, ai)) ? 1 : 0, le: (ar, ai, br, bi) => new Cx(br, bi).islargeorequal(1e-12, new Cx(ar, ai)) ? 1 : 0, eq: (ar, ai, br, bi) => new Cx(br, bi).isequal(1e-12, new Cx(ar, ai)) ? 1 : 0,
  tr: (r, i) => (r > 1e-6 || r < -1e-6 || i > 1e-6 || i < -1e-6) ? 1 : 0,
  max2: (ar, ai, br, bi) => { const ra = ai < 1e-6 && ai > -1e-6, rb = bi < 1e-6 && bi > -1e-6; if (!ra && !rb) { Z.r = NaN; Z.i = NaN; } else if (!ra || (rb && ar < br)) { Z.r = br; Z.i = bi; } else { Z.r = ar; Z.i = ai; } },
  min2: (ar, ai, br, bi) => { const ra = ai < 1e-6 && ai > -1e-6, rb = bi < 1e-6 && bi > -1e-6; if (!ra && !rb) { Z.r = NaN; Z.i = NaN; } else if (!ra || (rb && ar > br)) { Z.r = br; Z.i = bi; } else { Z.r = ar; Z.i = ai; } },
});
// ------------------------------------------------------------------ code generator
const lit = x => x !== x ? 'NaN' : x === Infinity ? 'Infinity' : x === -Infinity ? '(-Infinity)' : x < 0 || (x === 0 && 1 / x < 0) ? '(' + x + ')' : String(x);
const REAL1 = { sin: 'Math.sin', cos: 'Math.cos', tan: 'Math.tan', sinh: 'Math.sinh', cosh: 'Math.cosh', tanh: 'Math.tanh', exp: 'Math.exp', abs: 'Math.abs', floor: 'Math.floor', ceil: 'Math.ceil', atan: 'Math.atan', asinh: 'Math.asinh' };
const H1 = new Set(['sqrt', 'cbrt', 'ln', 'sec', 'csc', 'cot', 'sech', 'csch', 'coth', 'asin', 'acos', 'acosh', 'atanh', 'asec', 'acsc', 'acot', 'asech', 'acsch', 'acoth', 'fact', 'sgn', 'tri', 'saw', 'fract', 'sinc', 'db2lin', 'lin2db', 'mtof']);
class Gen {
  constructor(cx) { this.cx = cx; this.L = []; this.tc = 0; this.uv = new Map(); this.sp = new Set(); this.uses = new Set(); this.ring = false; this.reset = false; }
  T(e) { const n = 't' + (this.tc++); this.L.push('const ' + n + '=' + e + ';'); return n; }
  T2(r, i) { const n = this.tc++; this.L.push('const t' + n + 'r=' + r + ',t' + n + 'i=' + i + ';'); return { r: 't' + n + 'r', i: 't' + n + 'i' }; }
  h(n) { this.uses.add(n); return 'h_' + n; }
  R(r) { return { r, i: '0' }; }
  vref(name) {
    if (SPECIAL.has(name)) { this.sp.add(name); return { r: 'S_' + name, i: '0' }; }
    let k = this.uv.get(name); if (k == null) { k = this.uv.size; this.uv.set(name, k); }
    return { r: 'a' + k, i: this.cx ? 'b' + k : '0' };
  }
  call(stmt) { this.L.push(stmt + ';'); }
  zread() { return this.T2('Z.r', 'Z.i'); }
  assignTo(n, v) { // store pair v into lvalue node n
    if (n.k === 'v') { const r = this.vref(n.name); this.L.push(r.r + '=' + v.r + ';'); if (this.cx && r.i !== '0') this.L.push(r.i + '=' + v.i + ';'); }
    else if (n.k === 'tern') { this.L.push('if(' + n.cref + '){'); this.assignTo(n.a, v); this.L.push('}else{'); this.assignTo(n.b, v); this.L.push('}'); }
    else if (n.k === 'inc') this.assignTo(n.a, v); else if (n.k === 'asg') this.assignTo(n.t, v); else if (n.k === 'comma') this.assignTo(n.list[n.list.length - 1], v);
    else throw new EqError('Cannot assign to this part at ' + (n.p + 1), n.p);
  }
  readLv(n) { // current value of an lvalue node (after changes)
    if (n.k === 'v') return this.vref(n.name);
    if (n.k === 'tern') { const a = this.readLv(n.a), b = this.readLv(n.b); return this.cx ? this.T2(n.cref + '?' + a.r + ':' + b.r, n.cref + '?' + a.i + ':' + b.i) : this.R(this.T(n.cref + '?' + a.r + ':' + b.r)); }
    if (n.k === 'inc') return this.readLv(n.a); if (n.k === 'asg') return this.readLv(n.t); if (n.k === 'comma') return this.readLv(n.list[n.list.length - 1]); return this.R('0');
  }
  emit(n) {
    switch (n.k) {
      case 'c': return { r: lit(n.r), i: this.cx ? lit(n.i) : '0' };
      case 'v': return this.vref(n.name);
      case 'un': return this.un(n);
      case 'bin': return this.bin(n.o, this.emit(n.a), this.emit(n.b), n);
      case 'comma': { let v; for (const m of n.list) v = this.emit(m); return v; }
      case 'tern': { const c = this.emit(n.c), a = this.emit(n.a), b = this.emit(n.b); n.cref = this.T(this.cx ? 'C.tr(' + c.r + ',' + c.i + ')' : '(Math.abs(' + c.r + ')>1e-6)'); const q = n.cref; return this.cx ? this.T2(q + '?' + a.r + ':' + b.r, q + '?' + a.i + ':' + b.i) : this.R(this.T(q + '?' + a.r + ':' + b.r)); }
      case 'inc': { this.emit(n.a); const cur = this.readLv(n.a); let old; if (n.post) old = this.cx ? this.T2(cur.r, cur.i) : this.R(this.T(cur.r)); this.assignTo(n.a, { r: '(' + cur.r + '+' + n.d + ')', i: cur.i }); return n.post ? old : this.readLv(n.a); }
      case 'asg': {
        this.emit(n.t); const b = this.emit(n.a); let v;
        if (n.o === 154) v = this.cx ? this.T2(b.r, b.i) : this.R(this.T(b.r));
        else { const cur = this.readLv(n.t), op = { 155: 41, 156: 42, 157: 43, 158: 51, 159: 52, 160: 61, 161: 62, 162: 91, 163: 111, 164: 101, 165: 31 }[n.o]; v = this.bin(op, cur, b, n); }
        this.assignTo(n.t, v); return this.readLv(n.t);
      }
      case 'fn': return this.fn(n);
    }
    throw new EqError('The formula could not be understood at ' + (n.p + 1), n.p);
  }
  un(n) {
    const a = this.emit(n.a);
    if (!this.cx) { const r = a.r; return this.R(this.T(n.o === 23 ? this.h('not') + '(' + r + ')' : n.o === 24 ? '(Math.abs(' + r + ')>1e-6?0:1)' : n.o === 25 ? '(-' + r + ')' : r)); }
    if (n.o === 25) return this.T2('-' + a.r, '-' + a.i); if (n.o === 26) return this.T2(a.r, a.i);
    if (n.o === 23) return this.T2(this.h('not') + '(' + a.r + ')', '0'); return this.T2('(C.tr(' + a.r + ',' + a.i + ')?0:1)', '0');
  }
  bin(o, a, b, n) {
    const A = a.r, B = b.r;
    if (!this.cx) {
      const t = e => this.R(this.T(e));
      switch (o) {
        case 51: return t(A + '+' + B); case 52: return t(A + '-' + B); case 41: return t(A + '*' + B); case 42: return t(A + '/' + B); case 43: return t(A + '-Math.floor(' + A + '/' + B + ')*' + B);
        case 31: if (/^[234]$/.test(B)) return t(Array(+B).fill(A).join('*')); return t(this.h('pw') + '(' + A + ',' + B + ')');
        case 71: return t(this.h('lt') + '(' + A + ',' + B + ')?1:0'); case 72: return t(this.h('lt') + '(' + B + ',' + A + ')?1:0');
        case 73: return t(this.h('le') + '(' + A + ',' + B + ')?1:0'); case 74: return t(this.h('le') + '(' + B + ',' + A + ')?1:0');
        case 81: return t(this.h('eq') + '(' + A + ',' + B + ')?1:0'); case 82: return t(this.h('eq') + '(' + A + ',' + B + ')?0:1');
        case 91: return t(this.h('and') + '(' + A + ',' + B + ')'); case 101: return t(this.h('xor') + '(' + A + ',' + B + ')'); case 111: return t(this.h('or') + '(' + A + ',' + B + ')');
        case 61: return t(this.h('shl') + '(' + A + ',' + B + ')'); case 62: return t(this.h('shr') + '(' + A + ',' + B + ')');
        case 121: return t('(Math.abs(' + A + ')>1e-6&&Math.abs(' + B + ')>1e-6)?1:0'); case 141: return t('(Math.abs(' + A + ')>1e-6||Math.abs(' + B + ')>1e-6)?1:0'); case 131: return t('((Math.abs(' + A + ')>1e-6)!==(Math.abs(' + B + ')>1e-6))?1:0');
      }
    } else {
      const c4 = nm => { this.call('C.' + nm + '(' + a.r + ',' + a.i + ',' + b.r + ',' + b.i + ')'); return this.zread(); }, num = e => this.T2(e, '0');
      switch (o) {
        case 51: return this.T2(A + '+' + B, a.i + '+' + b.i); case 52: return this.T2(A + '-' + B, a.i + '-' + b.i);
        case 41: return this.T2(A + '*' + B + '-' + a.i + '*' + b.i, a.i + '*' + B + '+' + A + '*' + b.i);
        case 42: return c4('div'); case 43: return c4('mod'); case 31: return c4('pow');
        case 71: return num('C.lt(' + A + ',' + a.i + ',' + B + ',' + b.i + ')'); case 72: return num('C.lt(' + B + ',' + b.i + ',' + A + ',' + a.i + ')');
        case 73: return num('C.le(' + A + ',' + a.i + ',' + B + ',' + b.i + ')'); case 74: return num('C.le(' + B + ',' + b.i + ',' + A + ',' + a.i + ')');
        case 81: return num('C.eq(' + A + ',' + a.i + ',' + B + ',' + b.i + ')'); case 82: return num('(1-C.eq(' + A + ',' + a.i + ',' + B + ',' + b.i + '))');
        case 91: return num(this.h('and') + '(' + A + ',' + B + ')'); case 101: return num(this.h('xor') + '(' + A + ',' + B + ')'); case 111: return num(this.h('or') + '(' + A + ',' + B + ')');
        case 61: return num(this.h('shl') + '(' + A + ',' + B + ')'); case 62: return num(this.h('shr') + '(' + A + ',' + B + ')');
        case 121: return num('(C.tr(' + A + ',' + a.i + ')&&C.tr(' + B + ',' + b.i + '))?1:0'); case 141: return num('(C.tr(' + A + ',' + a.i + ')||C.tr(' + B + ',' + b.i + '))?1:0'); case 131: return num('(C.tr(' + A + ',' + a.i + ')!==C.tr(' + B + ',' + b.i + '))?1:0');
      }
    }
    throw new EqError('The formula could not be understood at ' + (n.p + 1), n.p);
  }
  fn(n) {
    const nm = n.name, args = n.args.map(a => this.emit(a)), a = args[0], A = args.map(x => x.r);
    const cx = this.cx, t = e => this.R(this.T(e)), hh = f => this.h(f);
    if (nm === 'reset') { this.reset = true; this.L.push('/*RESET*/'); return this.R('0'); }
    if (nm === 'hist' || nm === 'yh') { this.ring = true; return t((nm === 'hist' ? 'hx(' : 'yx(') + A[0] + ')'); }
    if (nm === 'rand') return t(hh('rand') + '()');
    if (nm === 'noise' || nm === 'pink' || nm === 'brown') return t(hh(nm) + '()');
    if (nm === 'sign') return t(hh('sgn') + '(' + A[0] + ')');
    if (nm === 'sqr' || nm === 'pulse') return t(hh('sqr') + '(' + A.join(',') + ')');
    if (nm === 'lerp' || nm === 'mix') return t(hh('lerp') + '(' + A.join(',') + ')');
    if (nm === 'clamp' || nm === 'mod') return t(hh(nm) + '(' + A.join(',') + ')');
    if (H1.has(nm) && (!cx || ['sgn', 'tri', 'saw', 'fract', 'sinc', 'db2lin', 'lin2db', 'mtof'].includes(nm))) return t(hh(nm) + '(' + A[0] + ')');
    if (!cx) {
      switch (nm) {
        case 'pow': return t(A.length === 2 ? hh('pw') + '(' + A[0] + ',' + A[1] + ')' : 'Math.exp(' + A[0] + ')');
        case 'log': return t(A.length === 2 ? hh('lgb') + '(' + A[0] + ',' + A[1] + ')' : hh('lg') + '(' + A[0] + ')');
        case 'min': case 'max': { let r = A[0]; for (let k = 1; k < A.length; k++) r = this.T(hh(nm === 'max' ? 'mx' : 'mn') + '(' + r + ',' + A[k] + ')'); return this.R(r); }
        case 'atan': case 'atan2': return t(A.length === 2 ? 'Math.atan2(' + A[0] + ',' + A[1] + ')' : 'Math.atan(' + A[0] + ')');
        case 'isnan': return t('(' + A[0] + '!==' + A[0] + '?1:0)'); case 'isreal': return this.R('1'); case 'real': case 'conj': return this.R(A[0]); case 'imag': return this.R('0');
        case 'arg': return t('(' + A[0] + '<0?Math.PI:0)'); case 'round': return t('Math.floor(' + A[0] + '+0.5)'); case 'gcd': case 'lcm': return t(hh(nm) + '(' + A[0] + ',' + A[1] + ')');
        default: if (REAL1[nm]) return t(REAL1[nm] + '(' + A[0] + ')');
      }
    } else {
      const z = () => this.zread(), num = e => this.T2(e, '0');
      if (['sgn', 'tri', 'saw', 'fract', 'sinc', 'db2lin', 'lin2db', 'mtof'].includes(nm)) return num(hh(nm) + '(' + A[0] + ')');
      switch (nm) {
        case 'pow': if (args.length === 2) { this.call('C.pow(' + a.r + ',' + a.i + ',' + args[1].r + ',' + args[1].i + ')'); return z(); } this.call('C.fn.exp(' + a.r + ',' + a.i + ')'); return z();
        case 'log': if (args.length === 2) this.call('C.log(' + a.r + ',' + a.i + ',' + args[1].r + ',' + args[1].i + ')'); else this.call('C.log(10,0,' + a.r + ',' + a.i + ')'); return z();
        case 'min': case 'max': { let r = a; for (let k = 1; k < args.length; k++) { this.call('C.' + nm + '2(' + r.r + ',' + r.i + ',' + args[k].r + ',' + args[k].i + ')'); r = z(); } return r; }
        case 'atan': case 'atan2': if (args.length === 2) { this.call('C.atan2(' + a.r + ',' + a.i + ',' + args[1].r + ',' + args[1].i + ')'); return z(); } this.call('C.fn.atan(' + a.r + ',' + a.i + ')'); return z();
        case 'isnan': return num('(' + a.r + '!==' + a.r + '?1:0)'); case 'isreal': return num('((' + a.i + '<1e-6&&' + a.i + '>-1e-6)?1:0)'); case 'real': return this.T2(a.r, '0'); case 'imag': return this.T2(a.i, '0'); case 'conj': return this.T2(a.r, '-' + a.i);
        case 'arg': return num('((' + a.i + '===0&&' + a.r + '<0)?Math.PI:Math.atan2(' + a.i + ',' + a.r + '))'); case 'abs': return num('Math.sqrt(' + a.r + '*' + a.r + '+' + a.i + '*' + a.i + ')');
        case 'floor': case 'ceil': return this.T2('Math.' + nm + '(' + a.r + ')', 'Math.' + nm + '(' + a.i + ')'); case 'round': return this.T2('Math.floor(' + a.r + '+0.5)', 'Math.floor(' + a.i + '+0.5)');
        case 'gcd': case 'lcm': return num(hh(nm) + '(' + A[0] + ',' + A[1] + ')');
        default: if (C.fn[nm]) { this.call('C.fn.' + nm + '(' + a.r + ',' + a.i + ')'); return z(); }
      }
    }
    throw new EqError('Unknown function ' + nm + ' at ' + (n.p + 1), n.p);
  }
}
function genSource(ast, cx) {
  const g = new Gen(cx);
  for (const s of ast.stmts) g.emit(s);
  const fin = ast.final ? g.emit(ast.final) : g.vref('y');
  let uvDecl = ''; const names = [...g.uv.values()]; if (names.length) uvDecl = 'let ' + names.map(k => 'a' + k + '=0' + (cx ? ',b' + k + '=0' : '')).join(',') + ';';
  const rz = names.map(k => 'a' + k + '=0;' + (cx ? 'b' + k + '=0;' : '')).join('');
  let body = g.L.join('\n').replace(/\/\*RESET\*\//g, rz);
  const sp = g.sp, per = [], pers = [];
  if (sp.has('x1') || sp.has('x2')) { sp.add('x1'); sp.add('x2'); } if (sp.has('y1') || sp.has('y2')) { sp.add('y1'); sp.add('y2'); }
  if (sp.has('x') || sp.has('v')) per.push('let S_x=xin;'); if (sp.has('v')) per.push('let S_v=xin;'); if (sp.has('L')) per.push('let S_L=XL?XL[k]:0;'); if (sp.has('R')) per.push('let S_R=XR?XR[k]:0;');
  if (sp.has('n')) per.push('let S_n=n;'); if (sp.has('t')) per.push('let S_t=n/sr;'); if (sp.has('p')) per.push('let S_p=len>0?n/len:0;');
  const inits = { sr: 'sr', ch: 'ch', nch: 'nch', len: 'len', dur: 'len/sr', x1: '0', x2: '0', y1: '0', y2: '0' };
  for (const k of Object.keys(inits)) if (sp.has(k)) pers.push('S_' + k + '=' + inits[k]);
  const ring = g.ring, usesX12 = sp.has('x1') || sp.has('x2'), usesY12 = sp.has('y1') || sp.has('y2');
  const uses = [...g.uses].map(n => 'const h_' + n + '=H.' + n + ';').join('');
  const out = fin.r;
  const code = '"use strict";return function make(sr,ch,nch,len,H,C,Z){' + uses + (ring ? 'let M=1;while(M<sr+2)M<<=1;const mask=M-1,xr=new Float32Array(M),yr=new Float32Array(M);function rd(b,k){if(!(k>0))return b[wp&mask];if(k>=mask)return 0;const k0=Math.floor(k),f=k-k0,a=b[(wp-k0)&mask];return f===0?a:a+(b[(wp-k0-1)&mask]-a)*f}function hx(k){return rd(xr,k)}function yx(k){return rd(yr,k<1?1:k)}' : '') +
    'let wp=0;' + uvDecl + (pers.length ? 'let ' + pers.join(',') + ';' : '') +
    'return function run(X,XL,XR,O,cnt,n0,clampOn){let bad=0;for(let k=0;k<cnt;k++){const n=n0+k,xin=X?X[k]:0;' + per.join('') + (ring ? 'xr[wp&mask]=xin;' : '') + '\n' + body + '\nlet o=' + out + ';if(!(o-o===0)){bad++;o=0}if(clampOn){o=o>1?1:o<-1?-1:o}O[k]=o;' + (ring ? 'yr[wp&mask]=o;' : '') + (usesX12 ? 'S_x2=S_x1;S_x1=xin;' : '') + (usesY12 ? 'S_y2=S_y1;S_y1=o;' : '') + 'wp++}return bad}}';
  return code;
}
const cache = new Map();
function compileAudio(src, force) {
  const key = (force ? 'C:' : 'R:') + src; let c = cache.get(key); if (c) return c;
  const rpn = compileRpn(src, true), ast = buildAst(rpn); let cx = !!force;
  walk(ast.final, n => { if ((n.k === 'c' && n.i !== 0) || (n.k === 'fn' && CPLX_FN.has(n.name))) cx = true; }); for (const s of ast.stmts) walk(s, n => { if ((n.k === 'c' && n.i !== 0) || (n.k === 'fn' && CPLX_FN.has(n.name))) cx = true; });
  const code = genSource(ast, cx); let make; try { make = new Function(code)(); } catch (e) { throw new EqError('This formula could not be compiled.'); }
  let hist = false; const chk = n => { if (n.k === 'fn' && (n.name === 'hist' || n.name === 'yh')) hist = true; }; ast.stmts.forEach(s => walk(s, chk)); walk(ast.final, chk);
  c = { make, complex: cx, hist, code }; if (cache.size > 16) cache.clear(); cache.set(key, c); return c;
}
function check(src) { try { const c = compileAudio(String(src)); return { ok: true, complex: c.complex, hist: c.hist }; } catch (e) { return { ok: false, message: e.hmpFriendly ? e.message : 'The formula could not be understood.', pos: e.pos != null ? e.pos : -1 }; } }
// Runner: one compiled instance per channel; state (variables, filters, history, noise) lives in the runner so it can stream chunk by chunk.
function createRunner(src, o) {
  o = o || {}; let c; try { c = compileAudio(String(src), o.complex); } catch (e) { return { error: e.hmpFriendly ? e.message : 'The formula could not be understood.', pos: e.pos != null ? e.pos : -1 }; }
  const sr = o.sr || 48000, nch = o.nch || 1, len = o.len || 0, seed = o.seed == null || o.seed === '' ? Math.floor(Math.random() * 4294967296) : (+o.seed >>> 0), clamp = !!o.clamp, inst = []; let bad = 0;
  return {
    error: null, complex: c.complex, hist: c.hist,
    process(inChs, outChs, cnt, n0) {
      for (let k = 0; k < outChs.length; k++) {
        if (!inst[k]) inst[k] = c.make(sr, k, nch, len, makeH((seed + Math.imul(k, 0x9E3779B1)) >>> 0), C, Z);
        bad += inst[k](inChs ? inChs[k] || inChs[0] : null, inChs ? inChs[0] : null, inChs ? inChs[Math.min(1, inChs.length - 1)] : null, outChs[k], cnt, n0 || 0, clamp);
      }
    },
    bad() { return bad; },
  };
}
const api = { EqError, Cx, Program, Equation, compile: Program.compile, compileRpn, buildAst, createRunner, check, FUNCS, AUDIO_FUNCS, version: 1 };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
(typeof self !== 'undefined' ? self : globalThis).HmpEquation = api;
})();
