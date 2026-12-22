// Shared paragraph edit applier (same contract as the rtf / hwp modules).
//   {id, text}                      replace the whole text of the paragraph (keeps the formatting of the first text run)
//   {id, offset, remove?, insert?}  replace `remove` UTF-16 units at `offset` by `insert`
// `index` maps id -> paragraph ({id, runs:[{text}|{picture}...]}) or run ({id, text}); run ids edit just that run.
// Edits are applied in order against the current text. Unknown id / bad range throws RebuildError('id'|'range').
import { RebuildError } from './bytes.mjs?v=2922f7f6';
import { formatRuns, cleanSpans } from './charfmt.mjs?v=a7f94eec';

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

// Character formatting for a run-list paragraph (shared by every rebuild model; charfmt.formatRuns does the splitting).
//   spans: SPANS over the paragraph's current text; opts.apply(run, delta) sets the model's own formatting fields on a copy of a run.
//   runKey: the paragraph's run list ('runs' | 'rs'); key: the run's text field ('text' | 's'). Runs that no span touches stay the very
//   same objects. Pieces of a split run get fresh ids (`<paragraph id>.r<index>`) when the runs carry ids.
export function applyRunFormat(p, spans, { apply, runKey = 'runs', key = 'text', same } = {}) {
  const sig = (r) => JSON.stringify({ ...r, [key]: 0, id: 0 });
  const before = p[runKey] || [];
  const out = formatRuns(before, spans, { key, apply, same: same || ((a, b) => sig(a) === sig(b)) });
  if (out === before) return false;
  if (before.some((r) => r.id !== undefined)) out.forEach((r, k) => { if (r.id !== undefined || r[key] !== undefined) r.id = `${p.id}.r${k}`; });
  p[runKey] = out;
  return true;
}
// Existing formatting of a run list as SPANS over the paragraph's original text: deltaOf(run) -> DELTA (or null) per text run.
export function baseSpansOf(runs, deltaOf, key = 's') {
  const spans = []; let pos = 0;
  for (const r of runs || []) {
    if (r[key] === undefined) continue;
    const n = r[key].length, d = n ? deltaOf(r) : null;
    if (d) spans.push({ s: pos, e: pos + n, d });
    pos += n;
  }
  return cleanSpans(spans);
}
// Distinct font names (first-seen order) from a list of names.
export const uniqueNames = (names) => [...new Set([...names].filter((n) => typeof n === 'string' && n.trim()))];
const hasSpans = (e) => Array.isArray(e.fmt) && e.fmt.length > 0;

export function applyParagraphEdits(index, edits, opts = {}) {
  let changed = 0;
  for (const e of edits) {
    const t = index.get(e.id);
    if (!t) throw new RebuildError('id', 'Unknown paragraph ' + e.id);
    const isRun = !Array.isArray(t.runs);
    const cur = isRun ? t.text : textOf(t);
    let off, rem, ins;
    const noText = typeof e.text !== 'string' && e.offset === undefined && e.start === undefined;
    if (noText) { if (hasSpans(e) && !isRun && opts.apply && applyRunFormat(t, e.fmt, { apply: opts.apply })) changed++; continue; }
    if (typeof e.text === 'string' && e.offset === undefined && e.start === undefined) { if (e.text === cur) { if (hasSpans(e) && !isRun && opts.apply && applyRunFormat(t, e.fmt, { apply: opts.apply })) changed++; continue; } off = 0; rem = cur.length; ins = e.text; }
    else if (e.start !== undefined) { off = e.start | 0; rem = (e.end ?? e.start) - off; ins = e.text || ''; } // run-level form {id,start,end,text}
    else { off = e.offset | 0; rem = e.remove | 0; ins = e.insert || ''; }
    if (off < 0 || rem < 0 || off + rem > cur.length) throw new RebuildError('range', 'Edit outside the paragraph.');
    if (!rem && !ins) continue;
    if (isRun) t.text = cur.slice(0, off) + ins + cur.slice(off + rem); else replaceRange(t, off, rem, ins);
    if (hasSpans(e) && !isRun && opts.apply) applyRunFormat(t, e.fmt, { apply: opts.apply });
    changed++;
  }
  return changed;
}

// ---- run-list models of the RTF and HWP rebuild modules: paragraph {id, [runKey]: [{s} | object run ...]} ----
// ONE implementation for rtf-rebuild.mjs (runKey 'rs', RebuildError) and hwp-rebuild.mjs (runKey 'runs', HwpError).
export const runTextOf = (p, runKey = 'rs') => (p[runKey] || []).map(r => r.s || '').join('');
// Replace `rem` units at `off` by `ins`. The inserted text goes to the text run that ends at/after the offset (typing continues
// its formatting); object runs (no .s) stay; emptied text runs are dropped.
export function replaceRunRange(p, off, rem, ins, runKey = 'rs') {
  const rs = p[runKey] || (p[runKey] = []), end = off + rem;
  let pos = 0, target = -1;
  rs.forEach((r, k) => {
    if (r.s === undefined) return;
    const a = pos, b = pos + r.s.length; pos = b;
    if (target < 0 && ((a < off && off <= b) || (off === 0 && a === 0))) target = k;
  });
  if (target < 0) { for (let k = rs.length - 1; k >= 0; k--) if (rs[k].s !== undefined) { target = k; break; } }
  const out = []; pos = 0;
  rs.forEach((r, k) => {
    if (r.s === undefined) { out.push(r); return; }
    const a = pos, b = pos + r.s.length; pos = b;
    let s = r.s;
    if (b > off && a < end) s = r.s.slice(0, Math.max(0, off - a)) + r.s.slice(Math.max(0, Math.min(r.s.length, end - a)));
    if (k === target) { const at = Math.min(s.length, Math.max(0, off - a)); s = s.slice(0, at) + ins + s.slice(at); }
    out.push(s === r.s ? r : {...r, s});
  });
  if (target < 0 && ins) out.push({s: ins});
  p[runKey] = out.filter(r => r.s === undefined || r.s !== '');
}
// edit: {id, text} (whole paragraph) | {id, offset, remove?, insert?}. Unknown id / bad range throw new Err('id'|'range', message).
// edit.fmt (SPANS over the edited text) is applied after the text change when opts.apply(run, delta, paragraph) is given.
export function applyRunEdits(model, edits, {Err = RebuildError, runKey = 'rs', apply} = {}) {
  const byId = new Map(model.paras.map(p => [p.id, p]));
  let changed = 0;
  for (const e of edits) {
    const p = byId.get(e.id);
    if (!p) throw new Err('id', 'Unknown paragraph ' + e.id);
    const cur = runTextOf(p, runKey);
    let did = false;
    if (typeof e.text === 'string') {
      if (e.text !== cur) { replaceRunRange(p, 0, cur.length, e.text, runKey); did = true; }
    } else if (e.offset !== undefined) {
      const off = e.offset | 0, rem = e.remove | 0, ins = e.insert || '';
      if (off < 0 || rem < 0 || off + rem > cur.length) throw new Err('range', 'Edit outside the paragraph.');
      if (rem || ins) { replaceRunRange(p, off, rem, ins, runKey); did = true; }
    }
    if (hasSpans(e) && apply && applyRunFormat(p, e.fmt, { apply: (r, d) => apply(r, d, p), runKey, key: 's' })) did = true;
    if (did) changed++;
  }
  return changed;
}
