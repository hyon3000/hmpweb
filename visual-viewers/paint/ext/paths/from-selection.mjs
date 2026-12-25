// Paint: selection to path (Select > Selection to path…, Paths panel > From selection…). The outline of the selection
// becomes a new path; holes become sub-paths that subtract (Photoshop: Make Work Path, tolerance 0.5 to 10 pixels, 2 by
// default; GIMP: Selection to Path). The tracing runs in a worker (trace-worker.mjs) with a progress bar and Cancel.
import { traceMask } from './trace.mjs?v=47733ede';
import { pathFromSubs, countAnchors } from './path-model.mjs?v=3b02e9c6';
import { newPathName } from '../../paint-tools.mjs?v=6ff4752f';

const WORKER = new URL('./trace-worker.mjs?v=e2309014', import.meta.url);
const NO_SEL = 'Select an area first: its outline becomes the path.';

// Traces the selection into a new path (one undo step) and returns it; null when cancelled
export async function selectionToPath(paint, tolerance = 2) {
  const app = paint.app, sel = paint.selection;
  if (!sel) throw paint.friendly(NO_SEL);
  const tol = Math.max(0.5, Math.min(10, +tolerance || 2)), { width, height } = sel, data = new Uint8Array(sel.data);
  let res;
  try {
    res = await paint.job('Making a path from the selection…', ({ signal, progress }) => paint.runInWorker(WORKER, { width, height, data, tolerance: tol },
      { transfer: [data.buffer], signal, progress, fallback: () => ({ subs: traceMask({ width, height, data: sel.data }, { tolerance: tol }) }) }));
  } catch (e) { if (e?.name === 'AbortError') { paint.toast('Stopped.'); return null; } throw e; }
  if (res?.error) throw paint.friendly(res.error);
  if (!res?.subs?.length) throw paint.friendly('The selection is too small to make a path. Try a lower tolerance.');
  let path = null;
  paint.pathStep('Make work path', () => { path = pathFromSubs(newPathName(app, 'Work path', true), res.subs); paint.paths.push(path); paint.selectPath(path); });
  const n = countAnchors(path), k = res.subs.length;
  paint.toast(`Made "${path.name}": ${n} anchor point${n === 1 ? '' : 's'}${k > 1 ? ` in ${k} shapes` : ''}. Edit it with the Direct selection tool (A).`);
  return path;
}
async function makeWorkPath(paint) {
  if (!paint.selection) { paint.toast(NO_SEL); return null; }
  const ui = paint.ui, h = ui.h;
  const tol = ui.number({ key: 'tolerance', label: 'Tolerance', min: 0.5, max: 10, step: 0.5, unit: 'px', default: 2 });
  const body = h('div', { class: 'pt-params' }, tol, h('p', { class: 'pt-hint', textContent: 'Lower follows the selection more closely with more anchor points; higher makes a smoother path with fewer.' }));
  const r = await paint.dialog('Make work path', { body }).result;
  if (r !== 'ok') return null;
  return selectionToPath(paint, tol.get());
}

export default {
  id: 'paths.from-selection',
  name: 'Selection to path',
  setup(paint) {
    paint.addMenuItem({ menu: 'Select', label: 'Selection to path…', after: 'Similar colours', run: makeWorkPath, enabled: p => !!p.selection });
    paint.addCommand({ id: 'paths.from-selection', name: 'Selection to path', run: (p, args) => args?.tolerance ? selectionToPath(p, args.tolerance) : makeWorkPath(p) });
  },
};
