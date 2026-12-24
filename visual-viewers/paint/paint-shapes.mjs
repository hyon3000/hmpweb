// paint-shapes.mjs - geometry of the drawing shapes of the Paint editor (MIT).
//
// Pure JavaScript, no DOM: shapes are returned as path command arrays that
// the editor turns into a canvas Path2D (see toPath2D). Coordinates are
// absolute, y grows downwards as on a canvas. Command format:
//   ['M', x, y]  ['L', x, y]  ['C', c1x, c1y, c2x, c2y, x, y]
//   ['Q', cx, cy, x, y]  ['Z']
// Ellipses and arcs are expressed with cubic Beziers (at most 90 degrees each).

export const SHAPES = [
  { id: 'line', name: 'Line', kind: 'line' },
  { id: 'curve', name: 'Curve', kind: 'curve' },
  { id: 'oval', name: 'Oval', kind: 'box' },
  { id: 'rect', name: 'Rectangle', kind: 'box' },
  { id: 'roundrect', name: 'Rounded rectangle', kind: 'box' },
  { id: 'polygon', name: 'Polygon', kind: 'points' },
  { id: 'triangle', name: 'Triangle', kind: 'box' },
  { id: 'righttriangle', name: 'Right triangle', kind: 'box' },
  { id: 'diamond', name: 'Diamond', kind: 'box' },
  { id: 'pentagon', name: 'Pentagon', kind: 'box' },
  { id: 'hexagon', name: 'Hexagon', kind: 'box' },
  { id: 'arrow-right', name: 'Right arrow', kind: 'box' },
  { id: 'arrow-left', name: 'Left arrow', kind: 'box' },
  { id: 'arrow-up', name: 'Up arrow', kind: 'box' },
  { id: 'arrow-down', name: 'Down arrow', kind: 'box' },
  { id: 'star4', name: 'Four-point star', kind: 'box' },
  { id: 'star5', name: 'Five-point star', kind: 'box' },
  { id: 'star6', name: 'Six-point star', kind: 'box' },
  { id: 'callout-rect', name: 'Rounded rectangle callout', kind: 'box' },
  { id: 'callout-oval', name: 'Oval callout', kind: 'box' },
  { id: 'callout-cloud', name: 'Cloud callout', kind: 'box' },
  { id: 'heart', name: 'Heart', kind: 'box' },
  { id: 'lightning', name: 'Lightning', kind: 'box' },
];

const RAD = Math.PI / 180;

// ---------------------------------------------------------------- basics

/** Polygon command list from [[x,y],...]. */
export function polygonPath(points, closed = true) {
  if (!points || points.length === 0) return [];
  const cmds = points.map((p, i) => [i === 0 ? 'M' : 'L', p[0], p[1]]);
  if (closed) cmds.push(['Z']);
  return cmds;
}

export function linePath(x0, y0, x1, y1) {
  return [['M', x0, y0], ['L', x1, y1]];
}

/** One cubic Bezier from p0 to p3 with control points c1, c2 (each [x,y]). */
export function curvePath(p0, c1, c2, p3) {
  return [['M', p0[0], p0[1]], ['C', c1[0], c1[1], c2[0], c2[1], p3[0], p3[1]]];
}

/** n vertices on an ellipse, clockwise on screen, first at startDeg. */
export function regularPolygon(cx, cy, rx, ry, n, startDeg = -90) {
  const pts = [];
  for (let k = 0; k < n; k++) {
    const a = (startDeg + (k * 360) / n) * RAD;
    pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return pts;
}

/** 2n vertices alternating outer (on the ellipse) and inner (scaled by innerRatio). */
export function starPoints(cx, cy, rx, ry, n, innerRatio, startDeg = -90) {
  const pts = [];
  for (let k = 0; k < 2 * n; k++) {
    const a = (startDeg + (k * 180) / n) * RAD;
    const s = k % 2 === 0 ? 1 : innerRatio;
    pts.push([cx + rx * s * Math.cos(a), cy + ry * s * Math.sin(a)]);
  }
  return pts;
}

/** Square box for the Shift key: keeps the start corner and the drag direction. */
export function constrainBox(x0, y0, x1, y1) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  return [x0, y0, x0 + (dx < 0 ? -side : side), y0 + (dy < 0 ? -side : side)];
}

// ---------------------------------------------------------------- arcs

// Cubic Bezier segments for an elliptic arc from angle a0 to a1 (radians,
// y down, so increasing angle = clockwise on screen). Starts at the arc's
// first point (the caller is already there).
function arcCmds(cx, cy, rx, ry, a0, a1) {
  const n = Math.max(1, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 2) - 1e-9));
  const da = (a1 - a0) / n;
  // Tangent length factor for a circular arc of angle da: 4/3 * tan(da/4).
  const k = (4 / 3) * Math.tan(da / 4);
  const out = [];
  for (let i = 0; i < n; i++) {
    const s = a0 + i * da;
    const e = s + da;
    const cs = Math.cos(s), sn = Math.sin(s), ce = Math.cos(e), se = Math.sin(e);
    out.push(['C',
      cx + rx * (cs - k * sn), cy + ry * (sn + k * cs),
      cx + rx * (ce + k * se), cy + ry * (se - k * ce),
      cx + rx * ce, cy + ry * se]);
  }
  return out;
}

const onEllipse = (cx, cy, rx, ry, a) => [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];

function ellipseCmds(cx, cy, rx, ry) {
  return [['M', cx + rx, cy], ...arcCmds(cx, cy, rx, ry, 0, 2 * Math.PI), ['Z']];
}

// Rounded rectangle; optional tail {x0, x1, tipX, tipY} (x0 < x1) is merged
// into the bottom edge as one outline.
function roundRectCmds(L, T, R, B, r, tail) {
  const h = Math.PI / 2;
  const c = [['M', L + r, T], ['L', R - r, T]];
  if (r > 1e-9) c.push(...arcCmds(R - r, T + r, r, r, -h, 0));
  c.push(['L', R, B - r]);
  if (r > 1e-9) c.push(...arcCmds(R - r, B - r, r, r, 0, h));
  c.push(['L', R - r, B]);
  if (tail) c.push(['L', tail.x1, B], ['L', tail.tipX, tail.tipY], ['L', tail.x0, B]);
  c.push(['L', L + r, B]);
  if (r > 1e-9) c.push(...arcCmds(L + r, B - r, r, r, h, 2 * h));
  c.push(['L', L, T + r]);
  if (r > 1e-9) c.push(...arcCmds(L + r, T + r, r, r, 2 * h, 3 * h));
  c.push(['Z']);
  return c;
}

// ---------------------------------------------------------------- shapes

function arrowPoints(id, L, T, R, B) {
  const W = R - L, H = B - T, cx = L + W / 2, cy = T + H / 2;
  if (id === 'arrow-right' || id === 'arrow-left') {
    const xs = id === 'arrow-right' ? [L, L + 0.6 * W, R] : [R, R - 0.6 * W, L];
    const [x0, xh, tip] = xs;
    const y0 = T + 0.25 * H, y1 = T + 0.75 * H;
    return [[x0, y0], [xh, y0], [xh, T], [tip, cy], [xh, B], [xh, y1], [x0, y1]];
  }
  const ys = id === 'arrow-down' ? [T, T + 0.6 * H, B] : [B, B - 0.6 * H, T];
  const [y0, yh, tip] = ys;
  const x0 = cx - 0.25 * W, x1 = cx + 0.25 * W;
  return [[x0, y0], [x0, yh], [L, yh], [cx, tip], [R, yh], [x1, yh], [x1, y0]];
}

function heartCmds(L, T, W, H) {
  const P = (u, v) => [L + u * W, T + v * H];
  const seg = (a, b, c) => ['C', ...P(...a), ...P(...b), ...P(...c)];
  // Right half from the bottom tip, then the mirrored left half back.
  return [
    ['M', ...P(0.5, 1)],
    seg([0.62, 0.85], [1, 0.55], [1, 0.32]),
    seg([1, 0.12], [0.88, 0], [0.75, 0]),
    seg([0.62, 0], [0.52, 0.12], [0.5, 0.3]),
    seg([0.48, 0.12], [0.38, 0], [0.25, 0]),
    seg([0.12, 0], [0, 0.12], [0, 0.32]),
    seg([0, 0.55], [0.38, 0.85], [0.5, 1]),
    ['Z'],
  ];
}

const BOLT = [[0.55, 0], [0.28, 0.24], [0.1, 0.52], [0, 0.56], [0.36, 0.56], [0.25, 1],
  [0.9, 0.4], [1, 0.36], [0.64, 0.36], [0.88, 0.1], [0.8, 0]];

function calloutOval(L, T, W, H) {
  const cx = L + W / 2, cy = T + 0.375 * H, rx = W / 2, ry = 0.375 * H;
  const a1 = 135 * RAD, a2 = 105 * RAD + 2 * Math.PI; // gap between 105 and 135 degrees
  return [['M', ...onEllipse(cx, cy, rx, ry, a1)],
    ...arcCmds(cx, cy, rx, ry, a1, a2),
    ['L', L + 0.2 * W, T + H], ['Z']];
}

function calloutCloud(L, T, W, H) {
  const cx = L + W / 2, cy = T + 0.375 * H, rx = W / 2, ry = 0.375 * H;
  const n = 10;
  // Body points on a 0.88 ellipse; each pair is joined by a quadratic bulge
  // whose control sits on a 1.12 ellipse (apex lands near 0.98, inside the box).
  const base = regularPolygon(cx, cy, rx * 0.88, ry * 0.88, n);
  const ctrl = regularPolygon(cx, cy, rx * 1.12, ry * 1.12, n, -90 + 180 / n);
  const cmds = [['M', ...base[0]]];
  for (let i = 0; i < n; i++) {
    cmds.push(['Q', ...ctrl[i], ...base[(i + 1) % n]]);
  }
  cmds.push(['Z']);
  const bubble = (u, v, ru, rv) => ellipseCmds(L + u * W, T + v * H, ru * W, rv * H);
  return [...cmds, ...bubble(0.3, 0.83, 0.06, 0.045), ...bubble(0.2, 0.95, 0.05, 0.05)];
}

/** Path commands of a 'box' shape filling the box spanned by two corners. */
export function shapePath(id, x0, y0, x1, y1, opts = {}) {
  const L = Math.min(x0, x1), R = Math.max(x0, x1);
  const T = Math.min(y0, y1), B = Math.max(y0, y1);
  const W = R - L, H = B - T;
  if (!(W > 1e-9) || !(H > 1e-9)) return [];
  const cx = L + W / 2, cy = T + H / 2;
  const poly = (pts) => polygonPath(pts);
  switch (id) {
    case 'oval': return ellipseCmds(cx, cy, W / 2, H / 2);
    case 'rect': return poly([[L, T], [R, T], [R, B], [L, B]]);
    case 'roundrect': {
      const r = Math.max(0, Math.min(opts.radius ?? Math.min(W, H) * 0.15, Math.min(W, H) / 2));
      return roundRectCmds(L, T, R, B, r);
    }
    case 'triangle': return poly([[cx, T], [R, B], [L, B]]);
    case 'righttriangle': return poly([[L, T], [R, B], [L, B]]);
    case 'diamond': return poly([[cx, T], [R, cy], [cx, B], [L, cy]]);
    case 'pentagon': return poly(regularPolygon(cx, cy, W / 2, H / 2, 5, -90));
    case 'hexagon': return poly(regularPolygon(cx, cy, W / 2, H / 2, 6, 180));
    case 'arrow-right': case 'arrow-left': case 'arrow-up': case 'arrow-down':
      return poly(arrowPoints(id, L, T, R, B));
    case 'star4': return poly(starPoints(cx, cy, W / 2, H / 2, 4, 0.38));
    case 'star5': return poly(starPoints(cx, cy, W / 2, H / 2, 5, 0.382));
    case 'star6': return poly(starPoints(cx, cy, W / 2, H / 2, 6, 0.5));
    case 'callout-rect': {
      const bodyB = T + 0.75 * H;
      const r = Math.min(W, bodyB - T) * 0.15;
      // Tail tip at (L+0.2W, B); base on the body's bottom edge.
      return roundRectCmds(L, T, R, bodyB, r,
        { x0: L + 0.15 * W, x1: L + 0.35 * W, tipX: L + 0.2 * W, tipY: B });
    }
    case 'callout-oval': return calloutOval(L, T, W, H);
    case 'callout-cloud': return calloutCloud(L, T, W, H);
    case 'heart': return heartCmds(L, T, W, H);
    case 'lightning': return poly(BOLT.map(([u, v]) => [L + u * W, T + v * H]));
    default: return [];
  }
}

// ---------------------------------------------------------------- analysis

const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;

/**
 * Polylines (one per subpath) approximating the path; Beziers are cut into
 * a fixed number of steps chosen from the second-difference error bound so
 * the deviation stays below tolerance. Closed subpaths repeat the first point.
 */
export function flatten(cmds, tolerance = 0.25) {
  const out = [];
  let cur = null, start = null;
  const begin = (p) => { cur = [p]; out.push(cur); start = p; };
  const last = () => cur[cur.length - 1];
  for (const c of cmds) {
    const op = c[0];
    if (op === 'M') {
      begin([c[1], c[2]]);
    } else if (op === 'Z') {
      if (cur && dist2(last(), start) > 0) cur.push([start[0], start[1]]);
      if (cur) cur = null; // the next drawing command starts at `start`
    } else {
      if (!cur) { if (!start) continue; begin([start[0], start[1]]); }
      const p0 = last();
      if (op === 'L') {
        cur.push([c[1], c[2]]);
      } else if (op === 'C') {
        const [, x1, y1, x2, y2, x3, y3] = c;
        const m = Math.max(Math.hypot(p0[0] - 2 * x1 + x2, p0[1] - 2 * y1 + y2),
          Math.hypot(x1 - 2 * x2 + x3, y1 - 2 * y2 + y3));
        const n = stepCount(0.75 * m, tolerance);
        for (let i = 1; i <= n; i++) {
          const t = i / n, u = 1 - t;
          const a = u * u * u, b = 3 * u * u * t, d = 3 * u * t * t, e = t * t * t;
          cur.push([a * p0[0] + b * x1 + d * x2 + e * x3, a * p0[1] + b * y1 + d * y2 + e * y3]);
        }
      } else if (op === 'Q') {
        const [, x1, y1, x2, y2] = c;
        const m = Math.hypot(p0[0] - 2 * x1 + x2, p0[1] - 2 * y1 + y2);
        const n = stepCount(0.25 * m, tolerance);
        for (let i = 1; i <= n; i++) {
          const t = i / n, u = 1 - t;
          cur.push([u * u * p0[0] + 2 * u * t * x1 + t * t * x2, u * u * p0[1] + 2 * u * t * y1 + t * t * y2]);
        }
      }
    }
  }
  return out.filter((pl) => pl.length > 1);
}

function stepCount(m, tol) {
  return Math.min(500, Math.max(1, Math.ceil(Math.sqrt(m / Math.max(tol, 1e-6)))));
}

/** Tight bounds of the flattened path. */
export function pathBounds(cmds) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const pl of flatten(cmds, 0.05)) {
    for (const [x, y] of pl) {
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x0 > x1 ? { x0: 0, y0: 0, x1: 0, y1: 0 } : { x0, y0, x1, y1 };
}

/** Fill test on the flattened subpaths (each implicitly closed). */
export function pointInPath(cmds, x, y, rule = 'nonzero') {
  let winding = 0, crossings = 0;
  for (const pl of flatten(cmds)) {
    for (let i = 0; i < pl.length; i++) {
      const a = pl[i], b = pl[(i + 1) % pl.length];
      const up = a[1] <= y && b[1] > y, down = b[1] <= y && a[1] > y;
      if (!up && !down) continue;
      const xi = a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]);
      if (xi > x) crossings++;
      const left = (b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1]);
      if (up && left > 0) winding++;
      else if (down && left < 0) winding--;
    }
  }
  return rule === 'evenodd' ? crossings % 2 === 1 : winding !== 0;
}

/** Map every point by m = [a, b, c, d, e, f] (canvas setTransform order). */
export function transformPath(cmds, m) {
  const [a, b, c, d, e, f] = m;
  return cmds.map((cmd) => {
    const out = [cmd[0]];
    for (let i = 1; i < cmd.length; i += 2) {
      const x = cmd[i], y = cmd[i + 1];
      out.push(a * x + c * y + e, b * x + d * y + f);
    }
    return out;
  });
}

/** Build a Path2D (browser only; P can be injected for tests). */
export function toPath2D(cmds, P = globalThis.Path2D) {
  const p = new P();
  for (const c of cmds) {
    switch (c[0]) {
      case 'M': p.moveTo(c[1], c[2]); break;
      case 'L': p.lineTo(c[1], c[2]); break;
      case 'C': p.bezierCurveTo(c[1], c[2], c[3], c[4], c[5], c[6]); break;
      case 'Q': p.quadraticCurveTo(c[1], c[2], c[3], c[4]); break;
      case 'Z': p.closePath(); break;
    }
  }
  return p;
}
