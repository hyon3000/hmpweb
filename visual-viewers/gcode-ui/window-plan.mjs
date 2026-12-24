// Which layers to ask the worker for (gget), and when the loaded window must be replaced. Pure functions: no DOM, no worker.
// A "window" is what the worker last returned: {from, to, base, fullFrom, truncated}; the layer range on screen is {lo, hi} (absolute, 0-based).

// Vertices the renderer may hold at once. 1.5 M by default; more on machines that report >= 8 GB; fewer on phones / low-memory devices.
export function pickBudget(env = {}) {
  if (Number.isFinite(env.override) && env.override > 0) return env.override;
  const mem = env.deviceMemory, mobile = !!env.mobile;
  if (mobile || (mem && mem <= 2)) return 500000;
  if (mem && mem >= 8) return 3000000;
  if (mem && mem <= 4) return 1000000;
  return 1500000;
}
export function isMobile(nav = globalThis.navigator, win = globalThis) {
  if (!nav) return false;
  return /Android|iPhone|iPad|iPod|Mobi/i.test(nav.userAgent || '') || ((nav.maxTouchPoints || 0) > 1 && Math.min(win.screen?.width || 9999, win.screen?.height || 9999) < 700);
}
// Rows of layers a..b (inclusive) at full detail, from the gmeta layer table.
export function rowsOf(layers, a, b) { let s = 0; for (let i = Math.max(0, a); i <= Math.min(layers.length - 1, b); i++) s += layers[i].n || 0; return s; }

// The layers to request for a selection. Everything when the whole file fits the budget; otherwise the selection, padded to ~60 % of the
// budget (alternately upwards and downwards) so small slider moves do not need a reload.
export function planRequest(meta, budget, sel) {
  const L = meta.layers, last = L.length - 1;
  if (last < 0) return { from: 0, to: 0 };
  if ((meta.vertexCount || 0) <= budget) return { from: 0, to: last };
  let from = Math.max(0, Math.min(last, sel.lo)), to = Math.max(from, Math.min(last, sel.hi)), rows = rowsOf(L, from, to);
  const cap = budget * 0.6; let up = true;
  while (rows < cap && (from > 0 || to < last)) {
    if (up && to < last) { const n = L[to + 1].n || 0; if (rows + n > cap) break; to++; rows += n; }
    else if (!up && from > 0) { const n = L[from - 1].n || 0; if (rows + n > cap) break; from--; rows += n; }
    up = !up;
    if (to >= last && from <= 0) break;
  }
  return { from, to };
}
// Does the current window still serve the selection? (false = ask the worker again, debounced)
export function needsReload(win, sel, meta, budget) {
  if (!win) return true;
  if (sel.hi > win.to || sel.lo < win.base) return true;
  if (sel.lo < win.fullFrom) {                                  // part of the selection is shown simplified: a tighter window may give it full detail
    const want = planRequest(meta, budget, sel);
    return (want.from !== win.from || want.to !== win.to) && rowsOf(meta.layers, sel.lo, sel.hi) <= budget;
  }
  return false;
}
// Is a window "simplified" (LOD1) for the user's selection?
export function simplifiedNote(win, sel) {
  if (!win) return '';
  if (win.truncated && sel.lo < win.base) return 'The lowest layers are left out to keep the preview smooth. Raise the bottom handle to see them.';
  if (sel.lo < win.fullFrom) return 'Lower layers are shown simplified to keep the preview smooth. Narrow the layer range to see every move.';
  return '';
}
