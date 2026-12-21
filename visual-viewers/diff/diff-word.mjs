// MIT License. Copyright (c) HMP Web contributors.
// Word-level (intra-line) diff for a pair of changed lines. Pure, bounded: lines over MAX_CHARS are skipped,
// the token LCS table is limited to MAX_CELLS cells (beyond that the middle part is marked as one changed block).
export const MAX_CHARS = 2000, MAX_CELLS = 40000;
const TOK = /[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu;
function tokens(s) { const t = [], o = []; TOK.lastIndex = 0; let m; while ((m = TOK.exec(s))) { t.push(m[0]); o.push(m.index); } o.push(s.length); return { t, o }; }
// Returns { a: [s,e,s,e,...], b: [...] } changed character ranges, or null when nothing useful can be marked.
export function wordDiff(a, b) {
  if (a === b || a.length > MAX_CHARS || b.length > MAX_CHARS) return null;
  const A = tokens(a), B = tokens(b); const ta = A.t, tb = B.t;
  let p = 0; while (p < ta.length && p < tb.length && ta[p] === tb[p]) p++;
  let sa = ta.length, sb = tb.length; while (sa > p && sb > p && ta[sa - 1] === tb[sb - 1]) { sa--; sb--; }
  const n = sa - p, m = sb - p; const ca = new Uint8Array(ta.length), cb = new Uint8Array(tb.length); // 1 = changed
  if (n * m > MAX_CELLS || !n || !m) { for (let i = p; i < sa; i++) ca[i] = 1; for (let j = p; j < sb; j++) cb[j] = 1; }
  else {
    const w = m + 1, L = new Uint16Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i * w + j] = ta[p + i] === tb[p + j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
    let i = 0, j = 0;
    while (i < n && j < m) { if (ta[p + i] === tb[p + j]) { i++; j++; } else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) ca[p + i++] = 1; else cb[p + j++] = 1; }
    while (i < n) ca[p + i++] = 1; while (j < m) cb[p + j++] = 1;
  }
  const ranges = (tk, off, flags) => { const r = []; for (let i = 0; i < tk.length; i++) { if (!flags[i]) continue; let j = i; while (j + 1 < tk.length && (flags[j + 1] || (/^\s+$/.test(tk[j + 1]) && j + 2 < tk.length && flags[j + 2]))) j++; r.push(off[i], off[j + 1]); i = j; } return r; };
  const ra = ranges(ta, A.o, ca), rb = ranges(tb, B.o, cb);
  if (!ra.length && !rb.length) return null;
  const cov = r => { let c = 0; for (let i = 0; i < r.length; i += 2) c += r[i + 1] - r[i]; return c; };
  if (cov(ra) >= a.length && cov(rb) >= b.length) return null; // nothing in common: whole-line colour is enough
  return { a: ra, b: rb };
}
