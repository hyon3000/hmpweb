// Node test for visual-viewers/paint/paint-shapes.mjs: `node test-paint-shapes.mjs`
import * as S from './visual-viewers/paint/paint-shapes.mjs?v=967ea750';

let pass = 0, fail = 0;
function check(name, ok, details = '') {
  if (ok) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.log(`FAIL ${name} ${details}`); }
}
const near = (a, b, e) => Math.abs(a - b) <= e;
const finite = (cmds) => cmds.every((c) => c.slice(1).every((v) => Number.isFinite(v)));
const L = 10, T = 20, R = 210, B = 100, W = R - L, H = B - T, cx = L + W / 2, cy = T + H / 2;
const sp = (id, o) => S.shapePath(id, L, T, R, B, o);
const bounds = (id) => S.pathBounds(sp(id));
const verts = (id) => S.flatten(sp(id))[0].slice(0, -1);
const distSeg = (p, a, b) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  let t = l2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};
const distPoly = (p, pl) => Math.min(...pl.slice(1).map((q, i) => distSeg(p, pl[i], q)));

// every box shape: valid, closed, reverse corners give same bounds, inside the box
for (const s of S.SHAPES.filter((s) => s.kind === 'box')) {
  const a = sp(s.id), b = S.shapePath(s.id, R, B, L, T);
  check(`${s.id} non-empty finite`, a.length > 0 && finite(a));
  const ends = a.every((c, i) => c[0] !== 'M' || i === 0 || a[i - 1][0] === 'Z');
  check(`${s.id} closed subpaths`, a[a.length - 1][0] === 'Z' && ends);
  const ba = S.pathBounds(a), bb = S.pathBounds(b);
  check(`${s.id} reversed corners same bounds`,
    ['x0', 'y0', 'x1', 'y1'].every((k) => near(ba[k], bb[k], 1e-9)), JSON.stringify([ba, bb]));
  check(`${s.id} within box`, ba.x0 >= L - 0.5 && ba.y0 >= T - 0.5 && ba.x1 <= R + 0.5 && ba.y1 <= B + 0.5, JSON.stringify(ba));
}
check('degenerate box does not throw', S.shapePath('oval', 5, 5, 5, 50).length === 0);

// bounds touch edges
const t1 = (id, l, t, r, b) => {
  const k = bounds(id), e = 0.01 * Math.max(W, H);
  check(`${id} touches edges`, near(k.x0, l, e) && near(k.y0, t, e) && near(k.x1, r, e) && near(k.y1, b, e), JSON.stringify(k));
};
for (const id of ['rect', 'oval', 'diamond', 'triangle', 'righttriangle', 'arrow-right', 'arrow-left',
  'arrow-up', 'arrow-down', 'star4', 'heart', 'lightning']) t1(id, L, T, R, B);
check('star6 spans top and bottom', near(bounds('star6').y0, T, 0.5) && near(bounds('star6').y1, B, 0.5));
check('star5 top touches', near(bounds('star5').y0, T, 0.5) && near(bounds('star5').x0, L + W / 2 * (1 - Math.cos(18 * Math.PI / 180)), 0.5));
check('pentagon top vertex', near(bounds('pentagon').y0, T, 0.5));

// vertex checks
const pent = verts('pentagon');
check('pentagon on ellipse at 72 degree steps', pent.length === 5 && pent.every((p, k) => {
  const a = (-90 + 72 * k) * Math.PI / 180;
  return near(p[0], cx + W / 2 * Math.cos(a), 1e-9) && near(p[1], cy + H / 2 * Math.sin(a), 1e-9);
}));
const hex = verts('hexagon');
check('hexagon has (L,cy) and (R,cy)', hex.length === 6 &&
  hex.some((p) => near(p[0], L, 1e-9) && near(p[1], cy, 1e-9)) && hex.some((p) => near(p[0], R, 1e-9) && near(p[1], cy, 1e-9)));
check('hexagon vertices at k*60 degrees', hex.every((p) => {
  const a = Math.atan2((p[1] - cy) / (H / 2), (p[0] - cx) / (W / 2)) * 180 / Math.PI;
  return near(((a % 60) + 60) % 60 < 59.9999 ? ((a % 60) + 60) % 60 : 0, 0, 1e-6);
}));
const st = verts('star5');
check('star5 alternates outer 1 / inner 0.382', st.length === 10 && st.every((p, i) =>
  near(Math.hypot((p[0] - cx) / (W / 2), (p[1] - cy) / (H / 2)), i % 2 ? 0.382 : 1, 1e-9)));
const has = (id, x, y) => verts(id).some((p) => near(p[0], x, 1e-9) && near(p[1], y, 1e-9));
check('arrow-right tip', has('arrow-right', R, cy));
check('arrow-left tip', has('arrow-left', L, cy));
check('arrow-up tip', has('arrow-up', cx, T));
check('arrow-down tip', has('arrow-down', cx, B));
check('arrows have 7 vertices', ['arrow-right', 'arrow-left', 'arrow-up', 'arrow-down'].every((i) => verts(i).length === 7));
check('righttriangle vertices', has('righttriangle', L, T) && has('righttriangle', R, B) && has('righttriangle', L, B));
check('lightning has 11 vertices', verts('lightning').length === 11);

// heart
{
  const k = bounds('heart'), pl = S.flatten(sp('heart'), 0.05)[0];
  check('heart lowest point is (cx,B)', near(k.y1, B, 1e-6) && pl.some((p) => near(p[1], B, 1e-6) && near(p[0], cx, 1e-6)));
  check('heart bounds symmetric', near(k.x0 - L, R - k.x1, 0.5));
  const worst = Math.max(...pl.map((p) => distPoly([2 * cx - p[0], p[1]], pl)));
  check('heart mirror symmetric', worst < 0.6, `worst ${worst}`);
  check('heart notch is outline (centre column top is empty)', !S.pointInPath(sp('heart'), cx, T + 0.15 * H));
}

// pointInPath
for (const id of ['rect', 'oval', 'diamond', 'pentagon', 'hexagon', 'star5', 'heart'])
  check(`${id} contains centre`, S.pointInPath(sp(id), cx, cy));
for (const id of ['oval', 'diamond', 'star5', 'heart'])
  check(`${id} excludes corner`, !S.pointInPath(sp(id), L + 1, T + 1));
check('rect includes corner', S.pointInPath(sp('rect'), L + 1, T + 1));
check('evenodd rule works', S.pointInPath(sp('rect'), cx, cy, 'evenodd'));
for (const id of ['callout-rect', 'callout-oval', 'callout-cloud'])
  check(`${id} contains tail point`, S.pointInPath(sp(id), L + 0.2 * W, B - 0.03 * H));
check('cloud lowest point near B', bounds('callout-cloud').y1 >= B - 0.05 * H);
check('callout-rect/oval tail tip reaches B', near(bounds('callout-rect').y1, B, 1e-9) && near(bounds('callout-oval').y1, B, 1e-9));
check('callout-rect body centre inside', S.pointInPath(sp('callout-rect'), cx, T + 0.3 * H));
check('callout-rect single subpath', sp('callout-rect').filter((c) => c[0] === 'M').length === 1);
check('callout-oval single subpath', sp('callout-oval').filter((c) => c[0] === 'M').length === 1);

// roundrect
check('roundrect corner outside', !S.pointInPath(sp('roundrect'), L + 0.5, T + 0.5));
check('roundrect centre inside', S.pointInPath(sp('roundrect'), cx, cy));
check('roundrect radius option', !S.pointInPath(sp('roundrect', { radius: 30 }), L + 5, T + 5) &&
  S.pointInPath(sp('roundrect', { radius: 2 }), L + 5, T + 5));
check('roundrect radius clamped', S.pathBounds(sp('roundrect', { radius: 999 })).x1 <= R + 0.5);

// helpers
{
  const c = S.constrainBox(0, 0, 30, -50);
  check('constrainBox square, signs kept', c[0] === 0 && c[1] === 0 && c[2] === 50 && c[3] === -50);
  const d = S.constrainBox(10, 10, 4, 7);
  check('constrainBox negative x', d[2] === 4 && d[3] === 4);
  const m = S.transformPath([['M', 1, 0], ['L', 2, 3], ['C', 1, 1, 2, 2, 3, 3], ['Z']], [0, 1, -1, 0, 0, 0]);
  check('transformPath 90deg maps (1,0)->(0,1)', near(m[0][1], 0, 1e-12) && near(m[0][2], 1, 1e-12) && m[3][0] === 'Z' && near(m[2][5], -3, 1e-12) && near(m[2][6], 3, 1e-12));
  const p = S.regularPolygon(0, 0, 1, 1, 4);
  const exp = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  check('regularPolygon square order', p.every((q, i) => near(q[0], exp[i][0], 1e-12) && near(q[1], exp[i][1], 1e-12)));
  check('starPoints count', S.starPoints(0, 0, 1, 1, 5, 0.4).length === 10);
  check('polygonPath open/closed', S.polygonPath([[0, 0], [1, 1]], false).length === 2 && S.polygonPath([[0, 0], [1, 1]]).at(-1)[0] === 'Z');
  check('linePath', JSON.stringify(S.linePath(1, 2, 3, 4)) === '[["M",1,2],["L",3,4]]');
  check('curvePath', S.curvePath([0, 0], [1, 1], [2, 2], [3, 3])[1].join() === 'C,1,1,2,2,3,3');
  const calls = [];
  class Fake { moveTo() { calls.push('M'); } lineTo() { calls.push('L'); } bezierCurveTo() { calls.push('C'); }
    quadraticCurveTo() { calls.push('Q'); } closePath() { calls.push('Z'); } }
  S.toPath2D([['M', 0, 0], ['L', 1, 1], ['C', 0, 0, 0, 0, 0, 0], ['Q', 0, 0, 0, 0], ['Z']], Fake);
  check('toPath2D maps commands', calls.join('') === 'MLCQZ');
  const q = S.flatten([['M', 0, 0], ['Q', 5, 10, 10, 0]], 0.1)[0];
  check('flatten quadratic accurate', q.length > 3 && q.every((pt) => near(pt[1], 20 * (pt[0] / 10) * (1 - pt[0] / 10), 0.1)));
}

// oval flatten accuracy
{
  const rx = 100, ry = 60, tol = 0.25;
  const pl = S.flatten(S.shapePath('oval', -rx, -ry, rx, ry), tol)[0];
  const dev = (x, y) => Math.abs(Math.sqrt((x / rx) ** 2 + (y / ry) ** 2) - 1);
  const bound = tol / ry * 1.2 + 1e-3;
  const worstV = Math.max(...pl.map((p) => dev(p[0], p[1])));
  const worstM = Math.max(...pl.slice(1).map((p, i) => dev((p[0] + pl[i][0]) / 2, (p[1] + pl[i][1]) / 2)));
  check('oval flatten vertices on ellipse', worstV <= bound, `${worstV} > ${bound}`);
  check('oval flatten midpoints within tolerance', worstM <= bound, `${worstM} > ${bound}`);
  check('oval flatten closed', pl[0][0] === pl.at(-1)[0] && pl[0][1] === pl.at(-1)[1]);
}

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
