// Shared paragraph edit applier (same contract as the rtf / hwp modules).
//   {id, text}                      replace the whole text of the paragraph (keeps the formatting of the first text run)
//   {id, offset, remove?, insert?}  replace `remove` UTF-16 units at `offset` by `insert`
// `index` maps id -> paragraph ({id, runs:[{text}|{picture}...]}) or run ({id, text}); run ids edit just that run.
// Edits are applied in order against the current text. Unknown id / bad range throws RebuildError('id'|'range').
import { RebuildError } from './bytes.mjs';

export const textOf = (p) => (p.runs ?? []).reduce((s, r) => s + (r.text ?? ''), '');

export function replaceRange(p, off, rem, ins) {
  const runs = p.runs, end = off + rem;
  let pos = 0, target = -1;
  runs.forEach((r, k) => {
    if (r.text === undefined) return;
    const a = pos, b = pos + r.text.length; pos = b;
    if (target < 0 && ((a < off && off <= b) || (off === 0 && a === 0))) target = k;
  });
  if (target < 0) for (let k = runs.length - 1; k >= 0; k--) if (runs[k].text !== undefined) { target = k; break; }
  if (target < 0) { if (ins) runs.push({ id: `${p.id}.r${runs.length}`, text: ins }); return; }
  const out = []; pos = 0;
  runs.forEach((r, k) => {
    if (r.text === undefined) { out.push(r); return; }
    const a = pos, b = pos + r.text.length; pos = b;
    let t = r.text;
    const from = Math.max(off, a) - a, to = Math.min(end, b) - a;
    if (to > from) t = t.slice(0, from) + t.slice(to);
    if (k === target) { const at = Math.min(Math.max(off - a, 0), t.length); t = t.slice(0, at) + ins + t.slice(at); }
    if (t || k === target) r.text = t;
    if (t) out.push(r);
  });
  runs.length = 0; runs.push(...out);
}

export function applyParagraphEdits(index, edits) {
  let changed = 0;
  for (const e of edits) {
    const t = index.get(e.id);
    if (!t) throw new RebuildError('id', 'Unknown paragraph ' + e.id);
    const isRun = !Array.isArray(t.runs);
    const cur = isRun ? t.text : textOf(t);
    let off, rem, ins;
    if (typeof e.text === 'string' && e.offset === undefined && e.start === undefined) { if (e.text === cur) continue; off = 0; rem = cur.length; ins = e.text; }
    else if (e.start !== undefined) { off = e.start | 0; rem = (e.end ?? e.start) - off; ins = e.text || ''; } // run-level form {id,start,end,text}
    else { off = e.offset | 0; rem = e.remove | 0; ins = e.insert || ''; }
    if (off < 0 || rem < 0 || off + rem > cur.length) throw new RebuildError('range', 'Edit outside the paragraph.');
    if (!rem && !ins) continue;
    if (isRun) t.text = cur.slice(0, off) + ins + cur.slice(off + rem); else replaceRange(t, off, rem, ins);
    changed++;
  }
  return changed;
}
