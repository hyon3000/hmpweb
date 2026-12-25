// Paint: path operations. Paths panel: Unite / Subtract / Intersect / Exclude the current path with another one (the result
// replaces the current path and the other one is used up, like Inkscape's Path menu; undo brings both back), and Merge
// shapes (the sub-paths of one path worked out with their own operations, Photoshop's Merge Shape Components).
import { combinePaths, mergePath } from './boolean.mjs?v=6a93196c';
import { setSubs, countAnchors } from './path-model.mjs?v=3b02e9c6';

const NAMES = { unite: 'Unite paths', subtract: 'Subtract path', intersect: 'Intersect paths', exclude: 'Exclude paths' };
const EMPTY = { unite: 'There is nothing to unite.', subtract: 'Nothing is left: the other path covers this one.', intersect: 'These paths do not overlap, so nothing is left.', exclude: 'Nothing is left: the paths cover each other exactly.' };

export function combine(paint, op, other) {
  const app = paint.app, path = app.currentPath;
  if (!path) throw paint.friendly('Pick a path in the Paths panel first.');
  if (!other || other === path || !app.paths.includes(other)) throw paint.friendly('Pick another path to combine with.');
  if (!NAMES[op]) throw paint.friendly('This path operation is not available.');
  const subs = combinePaths(path, other, op);
  if (!subs.length) { paint.toast(EMPTY[op]); return null; }
  paint.pathStep(NAMES[op], () => { setSubs(path, subs); paint.paths.splice(paint.paths.indexOf(other), 1); paint.selectPath(path); });
  paint.toast(`${NAMES[op]}: "${path.name}" now has ${countAnchors(path)} anchor points.`);
  return path;
}
export function merge(paint) {
  const app = paint.app, path = app.currentPath;
  if (!path) throw paint.friendly('Pick a path in the Paths panel first.');
  const subs = mergePath(path);
  if (!subs.length) { paint.toast('This path does not enclose any area, so there is nothing to merge.'); return null; }
  paint.pathStep('Merge shapes', () => setSubs(path, subs));
  return path;
}

export default {
  id: 'paths.combine',
  name: 'Path operations',
  setup(paint) {
    paint.addCommand({ id: 'paths.combine', name: 'Combine paths', run: (p, args = {}) => combine(p, args.op, args.with) });
    paint.addCommand({ id: 'paths.merge', name: 'Merge shapes', run: p => merge(p) });
  },
};
