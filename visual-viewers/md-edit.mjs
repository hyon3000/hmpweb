// In-place editing of the rendered Markdown view. The text you see is the text you type in: every change is mapped back to the
// Markdown source of the block it belongs to (markup such as **bold**, links and list markers is kept), and the block is drawn
// again so the view always shows the real result. The file is never written while editing: edits live in a small in-memory
// overlay (one entry per changed block); Save As streams the original through them, so unchanged bytes stay identical.
// Memory grows only with the edits, never with the file (blocks outside the window are not touched).
const SEP = '\u0001', ATOM = '\u0002', EMPTY = '\u0003';
const BLOCK_TAGS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'TD', 'TH', 'PRE', 'BLOCKQUOTE', 'TR', 'UL', 'OL', 'HR', 'TABLE', 'DETAILS', 'DIV']);
const UNIT = 'p,li,h1,h2,h3,h4,h5,h6,td,th,pre';
const ESCP = /[!-\/:-@\[-`{-~]/;
const ENT = /&(?:#x[0-9a-fA-F]{1,6}|#\d{1,7}|[a-zA-Z][a-zA-Z0-9]{1,31});/y;
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', hellip: '…', mdash: '—', ndash: '–', laquo: '«', raquo: '»', trade: '™' };
function decodeEnt(m) { const e = m.slice(1, -1); if (e[0] === '#') { try { return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)); } catch { return null; } } return NAMED[e] ?? null; }
const LINK_TAIL = /\]\((?:<[^>\n]*>|(?:[^()\s\\]|\\.|\((?:[^()\s]|\\.)*\))*)(?:\s+(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\((?:[^)\\]|\\.)*\)))?\s*\)|\]\[[^\]\n]*\]/y;
const HTML_TAG = /<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^<>]*)?\/?>/y, AUTOLINK = /<(?=[a-zA-Z][a-zA-Z0-9+.-]{1,31}:[^\s<>]*>)/y, IMG = /!\[[^\]\n]*\](?:\((?:[^()\s]|\([^()\s]*\))*(?:\s+"[^"]*")?\)|\[[^\]\n]*\])|<img\b[^>]*>/y;
const MARKER = /^([ \t]*(?:>[ \t]?)*)([-*+]|\d{1,9}[.)])([ \t]+)(\[[ xX]\][ \t]+)?/;

// ---- rendered text of a block: what the user sees, as one string ------------------------------------------------------
// Text nodes give their text; <br> gives "\n"; the border between paragraphs / list items / cells is SEP; a picture is ATOM;
// an empty list item or placeholder paragraph is EMPTY. The Markdown source is then aligned to this string.
function walkR(w, target) {
  let R = '', hit = -1; const segs = [], atoms = [], empties = [];
  const sep = () => { if (R.length && R[R.length - 1] !== SEP) R += SEP; };
  (function walk(n) {
    const kids = n.childNodes;
    for (let k = 0; k <= kids.length; k++) {
      if (target && target.node === n && target.off === k) hit = R.length;
      const c = kids[k]; if (!c) break;
      if (c.nodeType === 3) { if (target && target.node === c) hit = R.length + target.off; if (c.length) { segs.push({ n: c, start: R.length }); R += c.data; } continue; }
      if (c.nodeType !== 1) continue;
      if (c.hasAttribute('data-ph') && c.tagName === 'BR') continue;
      const t = c.tagName;
      if (t === 'BR') { // a <br> at the very end of a paragraph is only the browser's caret padding
        let x = c; while (!x.nextSibling && x.parentElement && !BLOCK_TAGS.has(x.parentElement.tagName)) x = x.parentElement;
        if (!x.nextSibling) continue; R += '\n'; continue;
      }
      if (c.getAttribute('contenteditable') === 'false') {
        if (t === 'IMG' || c.classList.contains('md-imgph')) { atoms.push({ el: c, at: R.length }); R += ATOM; }
        continue;
      }
      if (t === 'INPUT' || t === 'STYLE') continue;
      if (BLOCK_TAGS.has(t)) {
        sep(); const before = R.length; walk(c);
        if (R.length === before && (t === 'LI' || c.classList.contains('md-ph'))) { empties.push({ el: c, at: R.length }); R += EMPTY; }
        sep();
      } else walk(c);
    }
  })(w);
  if (R.endsWith(SEP)) R = R.slice(0, -1);
  return { R, segs, atoms, empties, hit };
}
// R offset -> DOM position (text node + offset, or element + index for empty units)
function domAt(info, off) {
  const { R, segs, empties } = info; if (off > R.length) off = R.length;
  if (R[off] === EMPTY) { const e = empties.find(x => x.at === off); if (e) return { node: e.el, off: 0 }; }
  const atStart = off === 0 || R[off - 1] === SEP;
  let best = null;
  for (const s of segs) {
    const end = s.start + s.n.length;
    if (off < s.start) break;
    if (off === s.start && (atStart || !best)) { best = { node: s.n, off: 0 }; if (atStart) return best; }
    if (off > s.start && off <= end) best = { node: s.n, off: off - s.start };
    if (off === end && !atStart) { /* keep scanning: prefer the node that ends here */ }
  }
  if (best) return best;
  const last = segs[segs.length - 1]; return last ? { node: last.n, off: last.n.length } : null;
}

// ---- align the Markdown source with the rendered text ---------------------------------------------------------------------
// Every rendered character is found in the source in order; markup (#, *, [, ](...), list markers, html tags) is skipped.
// Returns Int32Arrays s/e (source span per rendered char) or null. The caller always re-renders and compares, so a wrong
// alignment can never reach the file.
function align(S, R) {
  const n = R.length, s = new Int32Array(n), e = new Int32Array(n), L = S.length; let i = 0;
  for (let k = 0; k < n; k++) {
    const ch = R[k];
    if (ch === SEP) { s[k] = e[k] = i; continue; }
    if (ch === EMPTY) { // an empty list item: just after its marker, on the next line that has one
      let j = S.indexOf('\n', Math.max(0, i - 1)); let pos = -1;
      if (i === 0 && MARKER.test(S)) pos = MARKER.exec(S)[0].length;
      while (pos < 0 && j >= 0) { const m = MARKER.exec(S.slice(j + 1, j + 200)); if (m) { pos = j + 1 + m[0].length; break; } j = S.indexOf('\n', j + 1); }
      if (pos < 0) pos = L; s[k] = e[k] = pos; i = Math.max(i, pos); continue;
    }
    if (ch === ATOM) { IMG.lastIndex = i; let m; const g = new RegExp(IMG.source, 'g'); g.lastIndex = i; m = g.exec(S); if (!m) return null; s[k] = m.index; e[k] = i = m.index + m[0].length; continue; }
    let found = false;
    for (let j = i; j < L; j++) {
      const c = S[j];
      if (c === '&') { ENT.lastIndex = j; const m = ENT.exec(S); if (m) { const d = decodeEnt(m[0]); if (d && R.startsWith(d, k)) { for (let q = 0; q < d.length; q++) { s[k + q] = j; e[k + q] = j + m[0].length; } k += d.length - 1; i = j + m[0].length; found = true; break; } } }
      if (c === '\\' && j + 1 < L) { if (S[j + 1] === ch && ESCP.test(ch)) { s[k] = j; e[k] = j + 2; i = j + 2; found = true; break; } if (S[j + 1] === '\n' && ch === '\n') { s[k] = j; e[k] = j + 2; i = j + 2; found = true; break; } }
      if (c === ']') { LINK_TAIL.lastIndex = j; const m = LINK_TAIL.exec(S); if (m && ch !== ']') { j += m[0].length - 1; continue; } }
      if (c === '<' && ch !== '<') { AUTOLINK.lastIndex = j; if (AUTOLINK.test(S)) continue; HTML_TAG.lastIndex = j; const m = HTML_TAG.exec(S); if (m) { j += m[0].length - 1; continue; } }
      if (c === ch) { s[k] = j; e[k] = j + 1; i = j + 1; found = true; break; }
    }
    if (!found) return null;
  }
  return { s, e };
}

// ---- turning typed text into source -----------------------------------------------------------------------------------
const escapeText = (t, plainCode, inTable) => plainCode ? t : t.replace(/[\\`*_\[\]<~&]/g, '\\$&').replace(inTable ? /\|/g : /$^/g, '\\|');
const esc1 = t => (t && /^[!-\/:-@\[-`{-~]/.test(t) ? '\\' + t : t);
const diffR = (a, b) => {
  let p = 0; const lim = Math.min(a.length, b.length);
  while (p < lim && a.charCodeAt(p) === b.charCodeAt(p)) p++;
  let s = 0; while (s < lim - p && a.charCodeAt(a.length - 1 - s) === b.charCodeAt(b.length - 1 - s)) s++;
  // never cut a surrogate pair in half
  if (p > 0 && /[\ud800-\udbff]/.test(a[p - 1]) ) p--;
  return { p, q: a.length - s, mid: b.slice(p, b.length - s) };
};
const norm = r => r.replace(/[\u0003]/g, '').replace(/[ \t]+$/, '').replace(/[ \t]*\u0001[ \t\u0001]*/g, SEP).replace(/^\u0001|\u0001$/g, '');
function tidy(S, pos) { // remove markup that the edit left empty: **|**, *|*, `|`, [|](url)
  for (let again = true; again;) {
    again = false;
    for (const d of ['**', '__', '~~', '*', '_', '`']) if (pos >= d.length && S.startsWith(d, pos - d.length) && S.startsWith(d, pos)) { S = S.slice(0, pos - d.length) + S.slice(pos + d.length); pos -= d.length; again = true; break; }
    if (again) continue;
    const m = /^\]\([^)]*\)/.exec(S.slice(pos, pos + 400)); if (m && S[pos - 1] === '[') { const bang = S[pos - 2] === '!' ? 1 : 0; S = S.slice(0, pos - 1 - bang) + S.slice(pos + m[0].length); pos -= 1 + bang; again = true; }
  }
  return S;
}
function openDelims(S, a, b) { // delimiters opened but not yet closed between a and b (for splitting a paragraph inside bold / italic)
  const st = []; const re = /\*\*|__|~~|\*|_/g; re.lastIndex = a; let m; const seg = S.slice(0, b);
  while ((m = re.exec(seg)) && m.index < b) { const d = m[0], at = st.lastIndexOf(d); if (at >= 0) st.length = at; else st.push(d); }
  return st;
}

export async function startMdEditing(ctx, makeStore) {
  const body = ctx.container.querySelector('.hmpmd-body'), api = body?.hmpMdEdit;
  if (!api || !api.utf8) throw Object.assign(new Error('md editor not available'), { fallback: true });
  const { scroller, file } = api;
  const store = makeStore(() => ctx.onChange?.());
  const edits = store.edits, origs = new Map(); // block number -> new source text; block number -> original source text
  let open = false, composing = false, dead = false, snap = null, ph = null, toastEl = null, toastTimer = 0;
  // line ending for text we insert: the one used in the file
  let fileEol = '\n';
  { const head = new Uint8Array(await file.slice(0, 65536).arrayBuffer()), k = head.indexOf(10); if (k > 0 && head[k - 1] === 13) fileEol = '\r\n'; }
  const eolOf = S => /\r\n/.test(S) ? '\r\n' : /\n/.test(S) ? '\n' : fileEol;
  const blkOf = n => { const e = n?.nodeType === 1 ? n : n?.parentElement; return e?.closest?.('[data-blk]') && body.contains(e) ? e.closest('[data-blk]') : null; };
  const textOf = w => w._src;
  const note = t => {
    if (!toastEl) { toastEl = Object.assign(document.createElement('div'), { className: 'hde-toast' }); toastEl.setAttribute('role', 'status'); toastEl.style.cssText = 'position:absolute;left:50%;bottom:14px;transform:translateX(-50%);z-index:9;max-width:min(560px,92%);font:13px system-ui,sans-serif;padding:7px 12px;border-radius:4px;background:#222;color:#fff'; ctx.container.append(toastEl); }
    toastEl.textContent = t; toastEl.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastEl.hidden = true; }, 6000);
  };

  // selection <-> R offsets
  const selR = w => {
    const s = getSelection(); if (!s || !s.rangeCount) return null;
    const a = walkR(w, { node: s.anchorNode, off: s.anchorOffset }).hit, f = walkR(w, { node: s.focusNode, off: s.focusOffset }).hit;
    if (a < 0 || f < 0) return null; return { p: Math.min(a, f), q: Math.max(a, f), collapsed: s.isCollapsed };
  };
  const setCaret = (w, off, off2) => {
    const info = walkR(w), d = domAt(info, off); if (!d) return;
    const r = document.createRange(); r.setStart(d.node, d.off); r.collapse(true);
    if (off2 != null && off2 !== off) { const d2 = domAt(info, off2); if (d2) r.setEnd(d2.node, d2.off); }
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    const el = d.node.nodeType === 3 ? d.node.parentElement : d.node; el?.scrollIntoView?.({ block: 'nearest' });
  };

  // ---- source-level edit of one block ---------------------------------------------------------------------------------
  // Replace rendered chars [p,q) of block w by `mid` (text as typed). Returns the new source or null.
  function spliceSource(S, R, p, q, mid, inCode, inTable) {
    const m = align(S, R); if (!m) return null;
    const real = k => R[k] !== SEP && R[k] !== EMPTY;
    let a = -1, b = -1;
    for (let k = p; k < q; k++) if (real(k)) { if (a < 0) a = m.s[k]; b = m.e[k]; }
    let at, out;
    if (a >= 0) { at = a; out = S.slice(0, a) + S.slice(b); }
    else {
      // pure insertion: right after the character before the caret (so the typed text keeps its style); at a unit start, before the next one
      if (p > 0 && real(p - 1) && R[p - 1] !== SEP) at = m.e[p - 1]; else if (p < R.length && R[p] !== SEP) at = m.s[p]; else at = p > 0 ? m.e[p - 1] : 0;
      if (p > 0 && R[p - 1] === EMPTY) at = m.s[p - 1];
      if (R[p] === EMPTY && q > p) at = m.s[p];
      out = S;
    }
    if (a >= 0 && q === p) return null;
    const ins = mid ? escapeText(mid, inCode, inTable) : '';
    const res = [];
    res.push(out.slice(0, at) + ins + out.slice(at));
    if (ins && !inCode) { const f = esc1(ins); if (f !== ins) res.push(out.slice(0, at) + f + out.slice(at)); }
    if (!ins) res.push(tidy(out, at));
    return res;
  }
  // Render source into a scratch wrapper and read its text (used to check a proposed edit before it is accepted)
  const scratch = document.createElement('div'); scratch.style.cssText = 'position:absolute;left:-9999px;top:0;width:700px;visibility:hidden'; scratch.setAttribute('aria-hidden', 'true');
  const probe = (i, S) => { api.render(i, scratch, S); const R = walkR(scratch).R; scratch.replaceChildren(); return R; };

  // Accept a new source for block i: store it, draw the block, put the caret back.
  function commit(w, i, S, caretR, keepDom) {
    const old = edits.has(i) ? edits.get(i) : undefined;
    if (!origs.has(i)) origs.set(i, w._src);
    const orig = origs.get(i), val = S === orig ? undefined : S;
    store.typing(i, val);
    if (keepDom) { w._src = S; return old; } // only invisible spaces differ: leave what was typed on screen
    api.render(i, w, S); api.relayout?.(i, w);
    if (caretR != null) setCaret(w, caretR);
    return old;
  }
  const inCodeAt = (node) => !!(node?.nodeType === 1 ? node : node?.parentElement)?.closest?.('code,pre');
  const inTableAt = (node) => !!(node?.nodeType === 1 ? node : node?.parentElement)?.closest?.('td,th');

  // typed / deleted text: the browser already changed the view; find what changed and apply it to the source
  function applyNative(w, before) {
    const i = +w.dataset.blk, S = textOf(w), now0 = walkR(w).R, keepNbsp = before.includes('\u00a0'), now = keepNbsp ? now0 : now0.replace(/\u00a0/g, ' '), d = diffR(before, now);
    if (d.p === d.q && !d.mid) return;
    const sel = getSelection(), codeCtx = inCodeAt(sel?.anchorNode), tableCtx = inTableAt(sel?.anchorNode);
    const cands = spliceSource(S, before, d.p, d.q, d.mid, codeCtx, tableCtx);
    const want = norm(before.slice(0, d.p) + d.mid + before.slice(d.q));
    if (cands) for (const S2 of cands) { if (S2 === S) continue; { const g = probe(i, S2); if (norm(g) === want) { const keep = g !== now && norm(now) === norm(g); commit(w, i, S2, d.p + d.mid.length, keep); if (keep && !keepNbsp) { for (const sg of walkR(w).segs) if (sg.n.data.includes('\u00a0')) sg.n.data = sg.n.data.replace(/\u00a0/g, ' '); setCaret(w, d.p + d.mid.length); } return; } } }
    // could not map this change: undo it in the view and say so
    api.render(i, w, S); setCaret(w, Math.min(before.length, d.p));
    note('That change could not be made in this view. Try a smaller change, or use Edit text for the source.');
  }

  // ---- Enter: split ---------------------------------------------------------------------------------------------------
  function splitAt(w, sel) {
    const i = +w.dataset.blk; let S = textOf(w), { p, q } = sel; let R = walkR(w).R;
    const node = getSelection().focusNode, unit = (node?.nodeType === 1 ? node : node?.parentElement)?.closest?.(UNIT);
    if (!unit || !w.contains(unit)) return false;
    const tag = unit.tagName;
    if (tag === 'PRE' || tag === 'TD' || tag === 'TH') { if (tag === 'PRE') return typeText(w, sel, '\n', true); return true; }
    if (q > p) { // replace the selection first
      const c = spliceSource(S, R, p, q, '', inCodeAt(node), false); if (!c) return false;
      const S1 = c[c.length - 1], R1 = R.slice(0, p) + R.slice(q); S = S1; R = R1; q = p;
    }
    const m = align(S, R); if (!m) return false;
    if (p === 0 || R[p - 1] === SEP || R[p - 1] === EMPTY) return true; // Enter at the very start of a paragraph: nothing to split
    let at = m.e[p - 1];
    const atEnd = p >= R.length || R[p] === SEP || R[p] === EMPTY;
    const eol = eolOf(S);
    if (atEnd) { const lead = /^(?:[*_~`]+|\]\((?:[^()\s]|\([^()\s]*\))*(?:\s+"[^"]*")?\)|\]\[[^\]]*\])*/.exec(S.slice(at))[0]; at += lead.length; }
    const caretAfter = p + 1;
    if (tag === 'LI') {
      let ms = null, line = S.lastIndexOf('\n', at - 1) + 1;
      for (;;) { const mm = MARKER.exec(S.slice(line, line + 200)); if (mm) { ms = { line, m: mm }; break; } if (line === 0) break; line = S.lastIndexOf('\n', line - 2) + 1; }
      if (!ms) return false;
      const mm = ms.m, num = /^\d/.test(mm[2]) ? (parseInt(mm[2], 10) + 1) + mm[2].replace(/^\d+/, '') : mm[2];
      const dl = atEnd ? [] : openDelims(S, ms.line + mm[0].length, at);
      S = S.slice(0, at) + dl.slice().reverse().join('') + eol + mm[1] + num + mm[3] + (mm[4] ? '[ ] ' : '') + dl.join('') + S.slice(at).replace(/^[ \t]+/, '');
    } else {
      const ls = S.lastIndexOf('\n', at - 1) + 1, bq = /^((?:[ \t]*>)+[ \t]?)/.exec(S.slice(ls, ls + 80));
      const dl = tag === 'P' && !atEnd ? openDelims(S, S.lastIndexOf('\n\n', at) + 1, at) : [];
      const gap = bq ? eol + bq[1].trimEnd() + eol + bq[1] : eol + eol;
      S = S.slice(0, at) + dl.slice().reverse().join('') + gap + dl.join('') + S.slice(at);
      if (atEnd) ph = { blk: i, at: S.length };
    }
    const want = R.slice(0, p) + SEP + R.slice(p), got = probe(i, S);
    if (norm(got) !== norm(want) && !(atEnd && norm(got) === norm(R.slice(0, p)))) return false;
    if (!atEnd) ph = null;
    commit(w, i, S, caretAfter);
    return true;
  }
  function typeText(w, sel, text, code) {
    const i = +w.dataset.blk, S = textOf(w), R = walkR(w).R;
    const node = getSelection().focusNode;
    const cands = spliceSource(S, R, sel.p, sel.q, text, code || inCodeAt(node), inTableAt(node)); if (!cands) return false;
    const want = norm(R.slice(0, sel.p) + text + R.slice(sel.q));
    for (const S2 of cands) if (norm(probe(i, S2)) === want) { commit(w, i, S2, sel.p + text.length); return true; }
    return false;
  }

  // ---- Backspace / Delete at the start / end of a paragraph: join ----------------------------------------------------
  function joinBack(w, p) {
    const i = +w.dataset.blk, S = textOf(w), R = walkR(w).R, m = align(S, R); if (!m) return false;
    const unit = (getSelection().focusNode?.nodeType === 1 ? getSelection().focusNode : getSelection().focusNode?.parentElement)?.closest?.(UNIT);
    if (p > 1 && R[p - 1] === SEP && R[p - 2] !== SEP && R[p - 2] !== EMPTY && R[p - 2] !== ATOM) {
      let a = m.e[p - 2], b = m.s[p];
      if (b < a) return false;
      const gap = S.slice(a, b), lead = /^(?:[*_~`]+|\]\((?:[^()\s]|\([^()\s]*\))*(?:\s+"[^"]*")?\)|\]\[[^\]]*\])*/.exec(gap)[0], trail = /(?:[*_~`\[]|!\[)*$/.exec(gap.slice(lead.length))[0];
      const midGap = S.slice(a + lead.length, b - trail.length), keep = /^\s*$/.test(midGap) && /\n/.test(midGap) ? /[ \t]*$/.exec(midGap)[0] : '';
      const tries = [S.slice(0, a + lead.length) + keep + S.slice(b - trail.length), S.slice(0, a + lead.length) + S.slice(b - trail.length), S.slice(0, a) + S.slice(b)];
      const want = norm(R.slice(0, p - 1) + R.slice(p));
      const wantSp = norm(R.slice(0, p - 1) + ' ' + R.slice(p));
      for (const S2 of tries) { const g = norm(probe(i, S2)); if (g === want || (keep && g === wantSp)) { commit(w, i, S2, p - 1); return true; } }
      return false;
    }
    if (p > 0 && (R[p - 1] === SEP) && (R[p - 2] === EMPTY || R[p - 2] === undefined)) { /* previous unit is empty: remove its marker line */ }
    // first unit of the block: take off the block's own markup (heading #, list marker, quote >)
    if (p === 0 || R[p - 1] === SEP || R[p - 1] === EMPTY) {
      const tag = unit?.tagName || '';
      if (p === 0 || R[p - 1] === EMPTY) {
        const mk = /^(#{1,6}[ \t]+|[ \t]*(?:>[ \t]?)+|[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)/.exec(S);
        if (mk && p === 0) { const S2 = S.slice(mk[0].length); if (norm(probe(i, S2)) === norm(R)) { commit(w, i, S2, 0); return true; } }
        // join with the previous block
        const prev = w.previousElementSibling; if (prev?.dataset?.blk == null || tag === 'LI') return true;
        const Sp = textOf(prev), Rp = walkR(prev).R;
        if (!Rp.length || /\n```|^```|^~~~|\n~~~/.test(Sp) || prev.querySelector('table,pre,hr,details')) return true;
        const j = Sp.replace(/\s+$/, '') + S.replace(/^[ \t]+/, ''), want = norm(Rp + R);
        const hasBlk = x => x.dataset.blk != null;
        if (norm(probe(+prev.dataset.blk, j)) !== want) return true;
        const pi = +prev.dataset.blk;
        store.flush();
        const bi = i;
        const op = origs.has(pi) ? origs.get(pi) : prev._src, oc = origs.has(bi) ? origs.get(bi) : w._src;
        origs.set(pi, op); origs.set(bi, oc);
        store.group([{ key: pi, before: edits.get(pi), after: j === op ? undefined : j }, { key: bi, before: edits.get(bi), after: '' === oc ? undefined : '' }]);
        api.render(pi, prev, j); api.render(bi, w, ''); api.relayout?.(pi, prev); api.relayout?.(bi, w);
        setCaret(prev, Rp.length); return true;
      }
    }
    return true;
  }

  // Ctrl+B / Ctrl+I: wrap the selected words in ** or *
  function wrap(w, sel, d) {
    if (sel.collapsed) return;
    const i = +w.dataset.blk, S = textOf(w), R = walkR(w).R, m = align(S, R); if (!m) return;
    let a = -1, b = -1; for (let k = sel.p; k < sel.q; k++) if (R[k] !== SEP && R[k] !== EMPTY) { if (a < 0) a = m.s[k]; b = m.e[k]; }
    if (a < 0) return;
    const S2 = S.slice(0, a) + d + S.slice(a, b) + d + S.slice(b);
    if (norm(probe(i, S2)) === norm(R)) commit(w, i, S2, sel.q);
  }

  // ---- events -----------------------------------------------------------------------------------------------------------
  const targetWrapper = () => { const s = getSelection(); if (!s?.rangeCount) return null; const a = blkOf(s.anchorNode), f = blkOf(s.focusNode); return a && a === f ? a : null; };
  const onBefore = e => {
    if (!open || dead) return;
    const t = e.inputType;
    if (composing || e.isComposing) { if (!snap) { const w = targetWrapper(); if (w) snap = { w, R: walkR(w).R }; } return; }
    const w = targetWrapper();
    if (!w) { e.preventDefault(); const s = getSelection(); if (s && !s.isCollapsed) note('Select text inside one paragraph to change it.'); return; }
    const sel = selR(w);
    const handle = f => { e.preventDefault(); try { if (!f()) note('That change could not be made in this view. Try a smaller change.'); } catch (x) { console.warn('[HMP] md edit', x); } };
    if (t === 'historyUndo') { e.preventDefault(); api2.undo(); return; }
    if (t === 'historyRedo') { e.preventDefault(); api2.redo(); return; }
    if (t === 'insertParagraph') { handle(() => sel && splitAt(w, sel)); return; }
    if (t === 'insertLineBreak') { handle(() => sel && typeText(w, sel, '\n', false) ); return; }
    if (t === 'deleteContentBackward' && sel?.collapsed) {
      const R = walkR(w).R; if (sel.p === 0 || R[sel.p - 1] === SEP || R[sel.p - 1] === EMPTY) { handle(() => joinBack(w, sel.p)); return; }
    }
    if (t === 'deleteContentForward' && sel?.collapsed) {
      const R = walkR(w).R; if (R[sel.p] === SEP && sel.p + 1 < R.length) { handle(() => joinBack(w, sel.p + 1)); return; }
      if (sel.p >= R.length) { const nx = w.nextElementSibling; if (nx?.dataset?.blk != null) { e.preventDefault(); const r = document.createRange(); r.selectNodeContents(nx); r.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(r); joinBack(nx, 0); } else e.preventDefault(); return; }
    }
    if (t === 'formatBold') { handle(() => (sel && wrap(w, sel, '**'), true)); return; }
    if (t === 'formatItalic') { handle(() => (sel && wrap(w, sel, '*'), true)); return; }
    if (t === 'insertFromPaste' || t === 'insertFromDrop' || t === 'insertFromYank' || t === 'insertReplacementText') {
      const txt = e.dataTransfer?.getData?.('text/plain') ?? (t === 'insertReplacementText' ? e.data : '');
      if (txt != null && sel) { handle(() => { const parts = String(txt).replace(/\r\n?/g, '\n').split('\n'); return typeText(w, sel, parts.join(' '), false); }); return; }
      e.preventDefault(); return;
    }
    if (/^format/.test(t)) { e.preventDefault(); return; }
    snap = { w, R: walkR(w).R };
  };
  const onInput = e => {
    if (!open || dead || composing || e.isComposing) return;
    if (!snap) return; const s0 = snap; snap = null;
    if (!s0.w.isConnected) return;
    applyNative(s0.w, s0.R);
  };
  const onCompStart = () => { composing = true; const w = targetWrapper(); if (w) snap = { w, R: walkR(w).R }; };
  const onCompEnd = () => { composing = false; setTimeout(() => { if (!snap) return; const s0 = snap; snap = null; if (s0.w.isConnected) applyNative(s0.w, s0.R); }, 0); };
  const onKey = e => {
    if (!open || e.isComposing) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (mod && !e.altKey && k === 'z' && !e.shiftKey) { e.preventDefault(); api2.undo(); }
    else if (mod && !e.altKey && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); api2.redo(); }
    else if (mod && !e.altKey && !e.shiftKey && (k === 'b' || k === 'i')) { e.preventDefault(); const w = targetWrapper(), sel = w && selR(w); if (w && sel) wrap(w, sel, k === 'b' ? '**' : '*'); }
  };
  // leaving an untouched new paragraph: drop the blank line that was added for it
  const onSel = () => {
    if (!ph || !open) return; const s = getSelection(), w = body.querySelector('[data-blk="' + ph.blk + '"]'); if (!w) { ph = null; return; }
    const inPh = !!(s?.anchorNode && (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement)?.closest?.('.md-ph'));
    if (inPh) return;
    const S = textOf(w), m = /(\r?\n){2}$/.exec(S); if (m && S.length === ph.at) { const q = ph; ph = null; commit(w, q.blk, S.slice(0, -m[0].length), null); } else ph = null;
  };
  const onClick = e => { if (!open) return; const a = e.target.closest?.('a[href]'); if (a && !(e.ctrlKey || e.metaKey)) e.preventDefault(); };
  const L = [['beforeinput', onBefore], ['input', onInput], ['compositionstart', onCompStart], ['compositionend', onCompEnd], ['keydown', onKey], ['click', onClick]];
  const post = (w, i) => {
    for (const el of w.querySelectorAll('img,.md-imgph,input[type=checkbox],.md-fm')) el.setAttribute('contenteditable', 'false');
    for (const li of w.querySelectorAll('li')) if (!li.querySelector(':scope > *:not(ul):not(ol),:scope > ul,:scope > ol') && !li.textContent.replace(/\s+/g, '')) { if (!li.querySelector('br[data-ph]')) li.append(Object.assign(document.createElement('br'), { })); li.lastChild.setAttribute?.('data-ph', ''); }
    if (ph && ph.blk === i && /(\r?\n){2}$/.test(w._src)) { const p = document.createElement('p'); p.className = 'md-ph'; const br = document.createElement('br'); br.setAttribute('data-ph', ''); p.append(br); w.append(p); }
  };
  for (const [n, f] of L) body.addEventListener(n, f);
  document.addEventListener('selectionchange', onSel);
  const postAll = () => { for (const w of body.querySelectorAll('[data-blk]')) post(w, +w.dataset.blk); };
  api.attach({ text: i => edits.get(i), post: (w, i, text) => { if (open) post(w, i, text); } });
  // empty-paragraph typing: text typed into the placeholder goes to the end of the block
  const phInput = e => {
    const el = e.target?.closest?.('.md-ph') || (getSelection()?.anchorNode && (getSelection().anchorNode.nodeType === 1 ? getSelection().anchorNode : getSelection().anchorNode.parentElement)?.closest?.('.md-ph'));
    return el;
  };
  body.addEventListener('beforeinput', e => {
    if (!open || composing) return; const el = phInput(e); if (!el || !ph) return;
    if (e.inputType === 'insertText' || e.inputType === 'insertCompositionText') {
      const w = blkOf(el); if (!w) return; e.preventDefault();
      const S = textOf(w), i = +w.dataset.blk, txt = escapeText(e.data || '', false, false), S2 = S + (esc1(txt)), want = norm(walkR(w).R.replace(/\u0003$/, '')) ;
      ph = null; commit(w, i, S2, null);
      const info = walkR(w); setCaret(w, info.R.length);
    } else if (e.inputType === 'insertParagraph' || e.inputType.startsWith('delete')) e.preventDefault();
  }, true);
  const setOpen = v => {
    open = v;
    if (v) { body.contentEditable = 'true'; body.spellcheck = false; body.setAttribute('role', 'textbox'); body.setAttribute('aria-multiline', 'true'); body.setAttribute('aria-label', 'Document text (editable)'); postAll(); }
    else { body.removeAttribute('contenteditable'); body.removeAttribute('role'); body.removeAttribute('aria-multiline'); body.removeAttribute('aria-label'); }
  };
  // Re-draw blocks after undo / redo / revert
  function refresh(u) {
    const keys = !u || u.all ? [...new Set([...(u?.before?.keys?.() || []), ...(u?.after?.keys?.() || []), ...origs.keys()])] : u.multi ? u.multi.map(x => x.key) : [u.key];
    let first = null;
    for (const i of keys) {
      const w = body.querySelector('[data-blk="' + i + '"]'); if (!w) continue;
      const S = edits.has(i) ? edits.get(i) : (origs.get(i) ?? w._src);
      const oldR = walkR(w).R;
      api.render(i, w, S);
      api.relayout?.(i, w);
      if (!first) { const nr = walkR(w).R, d = diffR(oldR, nr); first = { w, at: d.p + d.mid.length }; }
    }
    if (first) { try { body.focus({ preventScroll: true }); } catch {} setCaret(first.w, first.at); }
  }
  const eolFix = S => S;
  const enc = new TextEncoder();
  const api2 = {
    mode: 'md', ext: ctx.ext,
    get open() { return open; },
    show() { setOpen(true); }, hide() { api2.flush(); setOpen(false); },
    // The first click already put the caret in the text; give the editable view the focus without moving it.
    locate() { const s = getSelection(); let r = null; if (s?.rangeCount && body.contains(s.anchorNode)) r = s.getRangeAt(0).cloneRange(); try { body.focus({ preventScroll: true }); } catch {} if (r) { s.removeAllRanges(); s.addRange(r); } },
    flush() { store.flush(); },
    dirty: () => store.dirty() && store.size > 0, count: () => store.size, canUndo: () => store.canUndo(), canRedo: () => store.canRedo(),
    undo() { const u = store.undo(); if (u) refresh(u); }, redo() { const u = store.redo(); if (u) refresh(u); },
    revert() { store.revertAll(); refresh({ all: true }); },
    formats: () => [{ value: '__same__', label: 'Save as ' + (ctx.ext || 'md').toUpperCase() }],
    async exportTo({ onChunk, signal, onProgress }) {
      api2.flush();
      const starts = api.starts.a, lens = api.lens.a; let run = 0;
      const ks = [...edits.keys()].sort((a, b) => a - b);
      for (let n = 0; n < ks.length; n++) {
        signal?.throwIfAborted(); const k = ks[n], a = starts[k], b = a + lens[k];
        if (a > run) await onChunk(file.slice(run, a));
        await onChunk(enc.encode(eolFix(edits.get(k)))); run = b;
        onProgress?.(Math.round((n + 1) / ks.length * 90));
      }
      if (run < file.size) await onChunk(file.slice(run, file.size));
      onProgress?.(100);
    },
    markSaved: () => store.markSaved(),
    destroy() { dead = true; for (const [n, f] of L) body.removeEventListener(n, f); document.removeEventListener('selectionchange', onSel); setOpen(false); api.attach(null); toastEl?.remove(); clearTimeout(toastTimer); },
  };
  api.edits = () => Object.fromEntries(edits); // for tests
  setOpen(true);
  return api2;
}
