// Actions (checklist 236): the pure parts (what gets recorded, step lists, JSON export / import) and playing an action.
// A step is { kind: 'command', path: ['Image', 'Flip horizontal'] }, { kind: 'effect', id, name, params, dialog },
// or { kind: 'run', id, args } (a registered command); every step also has on (true/false).
export const FORMAT = 'hmp-paint-actions';
const SKIP_TOP = new Set(['File', 'Help', 'Window']);
const SKIP_PATH = [['Edit', 'Actions'], ['Edit', 'Keyboard shortcuts'], ['Edit', 'Preferences'], ['Edit', 'Undo'], ['Edit', 'Redo']];
// Is a menu command worth recording? Effects and adjustments are recorded from the 'effect' event instead, with their settings.
export function recordableCommand(path) {
  if (!Array.isArray(path) || !path.length) return false;
  if (SKIP_TOP.has(path[0]) || path[0] === 'Effects' || path[0] === 'Adjustments') return false;
  return !SKIP_PATH.some(p => p.every((s, i) => path[i] === s || (path[i] || '').replace(/[….]+$/, '') === s));
}
export function stepFromCommand(ev) {
  if (ev?.id) return /^app\.(actions|script|batch|autosave|share|wallpaper)/.test(ev.id) ? null : { kind: 'run', id: String(ev.id), args: ev.args === undefined ? undefined : JSON.parse(JSON.stringify(ev.args)), on: true };
  return recordableCommand(ev?.path) ? { kind: 'command', path: ev.path.map(String), on: true } : null;
}
export const stepFromEffect = ev => ev?.id ? { kind: 'effect', id: String(ev.id), name: String(ev.name || ev.id), params: JSON.parse(JSON.stringify(ev.params || {})), dialog: false, on: true } : null;
export function describeStep(s) {
  if (s.kind === 'effect') return s.name + (s.dialog ? ' (asks for the settings)' : '');
  if (s.kind === 'command') return s.path.join(' › ');
  return 'Command ' + s.id;
}
// The step list edits (each returns a new list)
export const removeStep = (steps, i) => steps.filter((_, k) => k !== i);
export function moveStep(steps, i, d) { const j = i + d; if (j < 0 || j >= steps.length) return steps; const out = steps.slice(); [out[i], out[j]] = [out[j], out[i]]; return out; }
export const patchStep = (steps, i, patch) => steps.map((s, k) => k === i ? { ...s, ...patch } : s);

/* ---------- JSON ---------- */
export function cleanStep(s) {
  if (!s || typeof s !== 'object') return null;
  const on = s.on !== false;
  if (s.kind === 'command' && Array.isArray(s.path) && s.path.length && s.path.every(p => typeof p === 'string')) return { kind: 'command', path: s.path.slice(0, 6), on };
  if (s.kind === 'effect' && typeof s.id === 'string' && s.id) return { kind: 'effect', id: s.id, name: String(s.name || s.id).slice(0, 120), params: s.params && typeof s.params === 'object' ? JSON.parse(JSON.stringify(s.params)) : {}, dialog: !!s.dialog, on };
  if (s.kind === 'run' && typeof s.id === 'string' && s.id) return { kind: 'run', id: s.id, args: s.args, on };
  return null;
}
export const cleanAction = a => a && typeof a.name === 'string' && Array.isArray(a.steps) ? { name: a.name.trim().slice(0, 80) || 'Action', steps: a.steps.map(cleanStep).filter(Boolean) } : null;
export function exportActions(list) { return JSON.stringify({ format: FORMAT, version: 1, actions: list.map(cleanAction).filter(Boolean) }, null, 1); }
// Reads exported text; { actions, skipped } or throws a friendly Error (the caller shows its message).
export function importActions(text) {
  let j; try { j = JSON.parse(text); } catch { throw Object.assign(new Error('This file is not a Paint actions file.'), { friendly: true }); }
  if (!j || j.format !== FORMAT || !Array.isArray(j.actions)) throw Object.assign(new Error('This file is not a Paint actions file.'), { friendly: true });
  const actions = j.actions.map(cleanAction).filter(Boolean);
  return { actions, skipped: j.actions.length - actions.length };
}
// A name that is not taken yet: "Name", "Name 2", ...
export function freeName(list, name) { let n = name, k = 2; while (list.some(a => a.name === n)) n = name + ' ' + k++; return n; }

/* ---------- playing ---------- */
// Plays the enabled steps on the open picture. { signal, onStep(i, n), dialogs: true|false } (dialogs: false runs effects without
// their windows, for batches). Returns { done, skipped: [text] } and never throws for a step that is not available.
export async function playSteps(paint, steps, { signal, onStep, dialogs = true } = {}) {
  const app = paint.app, skipped = [];
  const list = steps.filter(s => s.on !== false);
  const effects = list.some(s => s.kind === 'effect') ? await app.effectList() : [];
  const items = list.some(s => s.kind === 'command') ? await paint.menuItems() : [];
  const { applyEffect } = await import('../../paint-effects.mjs?v=0');
  let done = 0;
  for (let i = 0; i < list.length; i++) {
    if (signal?.aborted) throw paint.abortError();
    const s = list[i];
    onStep?.(i, list.length);
    await app.commitPending();
    try {
      if (s.kind === 'effect') {
        const e = effects.find(x => x.id === s.id);
        if (!e) { skipped.push(`${s.name} is not available`); continue; }
        if (s.dialog && dialogs) await paint.openFilter(s.id, s.params); else await applyEffect(app, e, s.params);
      } else if (s.kind === 'command') {
        const key = s.path.join('\u0001'), it = items.find(x => x.path.join('\u0001') === key) || items.find(x => x.path.map(p => p.replace(/[….]+$/, '')).join('\u0001') === s.path.map(p => p.replace(/[….]+$/, '')).join('\u0001'));
        if (!it) { skipped.push(`${s.path[s.path.length - 1]} is not available`); continue; }
        if (!it.enabled()) { skipped.push(`${s.path[s.path.length - 1]} cannot be used right now`); continue; }
        await it.run();
      } else if (s.kind === 'run') await paint.runCommand(s.id, s.args);
      done++;
    } catch (e) { if (e?.name === 'AbortError') throw e; skipped.push(describeStep(s) + ' did not work'); }
  }
  return { done, skipped };
}
