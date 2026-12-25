// Group C, checklist 215: open and save Paint project files (.hmpaint, see hmpaint-io.mjs). Saving keeps everything; opening
// brings back the layers, the paths, the guides, the snapshots and the active layer.
import { MIME, writeProject, readProject } from './hmpaint-io.mjs?v=5096d1f6';
import { snapshotsOf, setSnapshots } from './snapshots.mjs?v=30a4bfda';

const pending = new WeakMap(); // document just read -> what goes back after it is open
const extras = new WeakMap(); // document -> { extra, kept }: values and files of a newer Paint (written back as they were)

function preview(paint) {
  try {
    const d = paint.doc, k = Math.min(1, 256 / Math.max(d.width, d.height));
    const c = paint.renderCanvas({ x: 0, y: 0, w: d.width, h: d.height }, { scale: k });
    const img = c.getContext('2d').getImageData(0, 0, c.width, c.height); c.width = 0;
    return { width: img.width, height: img.height, data: img.data };
  } catch { return null; }
}
export async function saveProject(paint) {
  await paint.app.commitPending?.();
  const doc = paint.doc, guides = paint.guides;
  const blob = await paint.job('Saving the project…', () => writeProject({
    doc, active: paint.layers.indexOf(paint.layer), paths: paint.paths, guides: Array.isArray(guides) ? guides : [],
    snapshots: snapshotsOf(doc), extra: extras.get(doc)?.extra, kept: extras.get(doc)?.kept, preview: preview(paint),
  }), { cancel: false });
  return { blob, notes: [] };
}
function restore(paint) {
  const r = pending.get(paint.doc); if (!r) return;
  pending.delete(paint.doc);
  if ((r.extra && Object.keys(r.extra).length) || r.kept?.length) extras.set(paint.doc, { extra: r.extra, kept: r.kept });
  if (Array.isArray(r.paths) && r.paths.length) { paint.paths.push(...r.paths); paint.pathsChanged(); }
  if (Array.isArray(r.guides) && r.guides.length) paint.setGuides(r.guides);
  if (Array.isArray(r.snapshots)) setSnapshots(paint.doc, r.snapshots);
  if (Number.isInteger(r.active) && r.active >= 0 && r.active < paint.layers.length) paint.setActive(r.active);
  paint.app.refreshPanels?.();
}

export default {
  id: 'live.hmpaint',
  name: 'Paint project files',
  setup(paint) {
    paint.addFormat({
      id: 'live.hmpaint', name: 'Paint project (keeps everything)', ext: 'hmpaint', mime: MIME, layered: true,
      open: async file => { const r = await readProject(file); pending.set(r.doc, r); return { doc: r.doc, notes: r.notes }; },
      save: p => saveProject(p),
    });
    paint.on('doc', () => restore(paint));
  },
};
