// Edit a web page right where it is drawn. The page (in its sandboxed frame) lets you click a piece of text and type;
// every change arrives here as { id, nth, orig, data } for one text node. This module finds that text node in the page's
// SOURCE (nth text with the same words), and asks the text editor (doc-edit.mjs, hidden) to change only the characters
// that changed, so tags, entities and all other bytes stay exactly as they were. Save As then streams the original file
// through those changes. Loaded only when somebody edits a page.
const SECTION = 400;
const dec = (() => { let t = null; return s => { if (s.indexOf('&') < 0) return s; t ||= document.createElement('textarea'); t.innerHTML = s.replace(/</g, '&lt;'); return t.value; }; })();
const encText = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unitLens = ch => (ch === '&' ? 5 : ch === '<' || ch === '>' ? 4 : 1);
// Source text segments that become text nodes: everything outside tags, comments, script and style.
function segments(text) {
  const out = [], re = /<!--[\s\S]*?-->|<(script|style|noscript)\b[\s\S]*?<\/\1\s*>|<!?\/?[A-Za-z][^>]*>|<![^>]*>|<\?[\s\S]*?\?>/gi;
  let at = 0, m;
  while ((m = re.exec(text))) { if (m.index > at) out.push([at, m.index]); at = re.lastIndex; }
  if (at < text.length) out.push([at, text.length]);
  return out;
}
// Per-character source lengths (in editor coordinates: a CR LF pair counts as one character).
function lensOf(src) {
  const lens = [], re = /&(?:#x[0-9a-fA-F]+|#\d+|[A-Za-z][A-Za-z0-9]*);|\r\n|[\s\S]/g; let m;
  while ((m = re.exec(src))) {
    const tok = m[0], ch = dec(tok === '\r\n' ? '\n' : tok);
    const n = tok === '\r\n' ? 1 : tok.length;
    for (let i = 0; i < ch.length; i++) lens.push(i === 0 ? n : 0);
  }
  return lens;
}
const nl = s => s.replace(/\r\n?/g, '\n');

// api: { getText(): string (page source), getDe(): Promise<doc editor>, post(msg): tell the page, toast(text) }
export function createHtmlEditor({ getText, getDe, post, toast }) {
  const nodes = new Map(); // id -> node record
  let segs = null, queue = Promise.resolve(), warned = false;
  const byLine = new Map(); // line -> [node]
  const say = t => { if (!warned) { warned = true; toast?.(t); setTimeout(() => { warned = false; }, 8000); } };
  const lineOf = (text, pos) => { let n = 0, i = -1; while ((i = text.indexOf('\n', i + 1)) >= 0 && i < pos) n++; return n; };

  function find(orig, nth) {
    const text = getText(); segs ||= segments(text);
    let c = 0;
    for (const [a, b] of segs) {
      const raw = text.slice(a, b), d = nl(dec(raw));
      if (d !== nl(orig)) continue;
      if (c++ < nth) continue;
      const ls = text.lastIndexOf('\n', a - 1) + 1;
      return { a, b, line: lineOf(text, a), col0: a - ls - 0, lens: lensOf(raw) };
    }
    return null;
  }
  const srcLen = n => n.lens.reduce((x, y) => x + y, 0);
  const curCol = n => { let c = n.col0; for (const o of byLine.get(n.line) || []) if (o !== n && o.col0 < n.col0) c += srcLen(o) - o.origLen; return c; };

  async function apply(m) {
    let n = nodes.get(m.id);
    if (!n) {
      const f = find(m.orig, m.nth);
      if (!f) { post({ hmpHtmlView: 'set', id: m.id, data: m.orig }); say('This text is not stored as plain text in the file, so it cannot be changed here.'); nodes.set(m.id, { dead: true }); return; }
      n = { ...f, cur: nl(m.orig), origLen: f.lens.reduce((x, y) => x + y, 0), id: m.id };
      nodes.set(m.id, n); (byLine.get(n.line) || byLine.set(n.line, []).get(n.line)).push(n);
    }
    if (n.dead) { post({ hmpHtmlView: 'set', id: m.id, data: m.orig }); return; }
    const next = nl(m.data);
    if (next === n.cur) return;
    let p = 0; const lim = Math.min(n.cur.length, next.length);
    while (p < lim && n.cur[p] === next[p]) p++;
    let s = 0; while (s < lim - p && n.cur[n.cur.length - 1 - s] === next[next.length - 1 - s]) s++;
    const q = n.cur.length - s, mid = next.slice(p, next.length - s);
    let a = 0; for (let i = 0; i < p; i++) a += n.lens[i]; let b = a; for (let i = p; i < q; i++) b += n.lens[i];
    const de = await getDe(); if (!de?.splice) { say('Editing is not available for this page right now.'); return; }
    const ok = await de.splice(n.line, curCol(n) + a, b - a, encText(mid));
    if (!ok) { post({ hmpHtmlView: 'set', id: m.id, data: n.cur }); say('This part of the file cannot be edited here.'); return; }
    n.lens.splice(p, q - p, ...[...mid].flatMap(ch => { const u = unitLens(ch); return ch.length === 2 ? [u, 0] : [u]; }));
    n.cur = next;
  }

  return {
    // message from the page
    onNode(m) { queue = queue.then(() => apply(m)).catch(e => console.debug('html edit', e)); },
    // After undo / redo / revert the text editor tells us what changed in one section; bring the page's text back in line.
    refreshed(k, before, after) {
      if (typeof before !== 'string' || typeof after !== 'string' || before === after) return;
      let p = 0; const lim = Math.min(before.length, after.length);
      while (p < lim && before[p] === after[p]) p++;
      let s = 0; while (s < lim - p && before[before.length - 1 - s] === after[after.length - 1 - s]) s++;
      const oldLen = before.length - p - s, newLen = after.length - p - s, d = newLen - oldLen;
      const lineStart = (txt, ln) => { let i = 0; for (let k2 = 0; k2 < ln; k2++) { const j = txt.indexOf('\n', i); if (j < 0) return txt.length; i = j + 1; } return i; };
      const hit = [];
      for (const n of nodes.values()) {
        if (n.dead || n.line < k * SECTION || n.line >= (k + 1) * SECTION) continue;
        const st = lineStart(before, n.line - k * SECTION) + curCol(n), en = st + srcLen(n);
        if (oldLen === 0 ? (en >= p && st <= p) : (en > p && st < p + oldLen)) hit.push([n, st, en]);
      }
      for (const [n, st, en] of hit) {
        const len = Math.max(0, en - st + d), nowRaw = after.slice(st, st + len), data = nl(dec(nowRaw));
        n.lens = lensOf(nowRaw); n.cur = data; post({ hmpHtmlView: 'set', id: n.id, data });
      }
    },
  };
}
