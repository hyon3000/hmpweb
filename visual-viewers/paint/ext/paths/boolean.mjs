// Paint: boolean operations on paths (unite, subtract, intersect, exclude). The curves are flattened finely, the areas are
// worked out with Clipper (integer coordinates, robust: visual-viewers/vendor/clipper, Boost licence), and the outlines that
// come out are fitted with Bézier curves again (trace.mjs), corners kept sharp. Pure: no DOM, no Paint state.
import ClipperLib from '../../../vendor/clipper/clipper.mjs?v=dcbe9c0b';
import { fitOutline } from './trace.mjs?v=47733ede';
import { subpathsOf, flattenSub } from './path-model.mjs?v=3b02e9c6';

const SCALE = 1000; // Clipper works on integers: thousandths of a pixel
const C = ClipperLib;
const toInt = poly => poly.map(([x, y]) => ({ X: Math.round(x * SCALE), Y: Math.round(y * SCALE) }));
function clip(subject, clipper, type) {
  const c = new C.Clipper(), out = [];
  if (subject.length) c.AddPaths(subject, C.PolyType.ptSubject, true);
  if (clipper.length) c.AddPaths(clipper, C.PolyType.ptClip, true);
  if (!subject.length && !clipper.length) return out;
  c.Execute(type, out, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
  return out;
}
const TYPES = { add: C.ClipType.ctUnion, unite: C.ClipType.ctUnion, subtract: C.ClipType.ctDifference, intersect: C.ClipType.ctIntersection, exclude: C.ClipType.ctXor };
// The area of a path as Clipper polygons: its sub-paths filled (non-zero) and mixed in order by their operations
export function pathArea(path, tol = 0.05) {
  let acc = [], first = true;
  for (const sp of subpathsOf(path)) {
    const poly = flattenSub(sp, tol);
    if (poly.length < 3) continue;
    const shape = clip([toInt(poly)], [], C.ClipType.ctUnion); // its own area (a path that crosses itself counts once)
    const op = sp.op || 'add';
    acc = first && op !== 'intersect' ? (op === 'subtract' ? [] : shape) : clip(acc, shape, TYPES[op] ?? C.ClipType.ctUnion);
    first = false;
  }
  return acc;
}
// Polygons -> sub-paths with Bézier curves: outlines add, holes subtract, each enclosing outline before what it encloses
export function areaToSubs(polys, { tolerance = 0.25 } = {}) {
  if (!polys.length) return [];
  const c = new C.Clipper(), tree = new C.PolyTree();
  c.AddPaths(polys, C.PolyType.ptSubject, true);
  c.Execute(C.ClipType.ctUnion, tree, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
  const out = [], walk = node => {
    for (const ch of node.Childs()) {
      const pts = ch.Contour().map(p => [p.X / SCALE, p.Y / SCALE]), hole = ch.IsHole();
      let area = 0; for (let k = 0, n = pts.length; k < n; k++) { const p = pts[k], q = pts[(k + 1) % n]; area += p[0] * q[1] - q[0] * p[1]; }
      if (Math.abs(area / 2) >= 0.05) {
        const points = fitOutline(pts, { tolerance });
        if (points.length >= 2) out.push({ points, closed: true, op: hole ? 'subtract' : 'add' });
      }
      walk(ch);
    }
  };
  walk(tree);
  return out;
}
// a op b for two paths (op: 'unite' | 'subtract' | 'intersect' | 'exclude'): the sub-paths of the result
export function combinePaths(a, b, op) {
  const A = pathArea(a), B = pathArea(b), type = TYPES[op];
  if (type === undefined) throw new Error('unknown operation ' + op);
  return areaToSubs(clip(A, B, type));
}
// A path's shapes worked out into plain outlines (Photoshop: Merge Shape Components)
export function mergePath(path) { return areaToSubs(pathArea(path)); }
