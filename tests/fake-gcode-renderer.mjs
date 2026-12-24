// Test double for the libvgcode renderer (visual-viewers/gcode-vg/vg-api.mjs): same interface, draws rows with Canvas 2D. Never shipped.
// Every call is recorded in globalThis.__gcSpy (array of [name, ...args]) so the UI tests can check what the controls did.
const ROLE_COL = ['#888888', '#ffa500', '#ff6600', '#0066ff', '#cc3333', '#9933cc', '#ff3366', '#ffd0d0', '#3399ff', '#999900', '#00aa66', '#00cc99', '#33ccff', '#aaaaaa', '#ff00ff'];
const FIELD = { height: 3, width: 4, speed: 5, actualSpeed: 6, flow: 7, actualFlow: 7, fan: 8, temperature: 9 };
export function createFakeRenderer(canvas) {
  const spy = globalThis.__gcSpy ??= []; const rec = (...a) => spy.push(a);
  const ctx = canvas.getContext('2d');
  let f = null, u = null, n = 0, vt = 'feature', lo = 0, hi = 0, mr = null, topOnly = false, W = 300, H = 200, nLayers = 0;
  const rc = ROLE_COL.slice(), rv = Array(15).fill(true), opt = { travels: false, wipes: false, retractions: false, unretractions: false, seams: false, toolChanges: false, colorChanges: false, pausePrints: false, customGCodes: false };
  let toolColors = [], ccColors = [];
  const layerRange = id => { let a = -1, b = -1; for (let i = 0; i < n; i++) if (u[i * 16 + 13] === id) { if (a < 0) a = i; b = i; } return [a, b]; };
  const rowRole = i => u[i * 16 + 11] & 255, rowType = i => (u[i * 16 + 11] >>> 8) & 255, rowTool = i => (u[i * 16 + 11] >>> 16) & 255;
  const hex = c => c;
  const R = {
    fake: true,
    load(rows, o) { rec('load', rows.length / 16, o); f = rows; u = new Uint32Array(rows.buffer, rows.byteOffset, rows.length); n = rows.length / 16; toolColors = o?.toolColors || []; ccColors = o?.colorPrintColors || [];
      nLayers = 0; for (let i = 0; i < n; i++) nLayers = Math.max(nLayers, u[i * 16 + 13] + 1); lo = 0; hi = Math.max(0, nLayers - 1); mr = null; },
    get vertexCount() { return n; }, get layerCount() { return nLayers; },
    setViewType(t) { rec('setViewType', t); vt = t; }, getViewType() { return vt; },
    setLayers(a, b) { rec('setLayers', a, b); lo = a; hi = b; mr = null; }, getLayers() { return [lo, hi]; },
    setMoveRange(a, b) { rec('setMoveRange', a, b); mr = [a, b]; },
    setTopLayerOnly(on) { rec('setTopLayerOnly', on); topOnly = !!on; mr = null; }, // like libvgcode: toggling resets the visible range
    // full = all moves of the selected layers; enabled = the same, or only the top layer while "top layer only" is on; visible = what the slider shows
    getMoveRange() { const a = layerRange(lo)[0], b = layerRange(hi)[1], full = [a, b], en = topOnly ? [layerRange(hi)[0], b] : full; return { full, enabled: en, visible: mr || en }; },
    setRoleVisible(r, on) { rec('setRoleVisible', r, on); rv[r] = !!on; }, isRoleVisible(r) { return rv[r]; },
    setRoleColor(r, c) { rec('setRoleColor', r, c); rc[r] = c; }, roleColor(r) { return rc[r]; },
    setOption(k, on) { rec('setOption', k, on); opt[k] = !!on; }, option(k) { return opt[k]; },
    colorRange(t) { let mn = Infinity, mx = -Infinity; const k = FIELD[t]; if (k) for (let i = 0; i < n; i++) { const v = f[i * 16 + k]; if (v < mn) mn = v; if (v > mx) mx = v; } if (!(mn <= mx)) { mn = 0; mx = 1; } return { min: mn, max: mx, colors: ['#0b3c5d', '#1d9bf0', '#2ecc71', '#f1c40f', '#e74c3c'], log: t === 'layerTimeLog' }; },
    roleTime(r) { let t = 0; for (let i = 0; i < n; i++) if (rowRole(i) === r) t += f[i * 16 + 14]; return t; },
    layerTimes() { const a = Array(nLayers).fill(0); for (let i = 0; i < n; i++) a[u[i * 16 + 13]] += f[i * 16 + 14]; return a; },
    totalTime() { let t = 0; for (let i = 0; i < n; i++) t += f[i * 16 + 14]; return t; },
    vertexAt(i) { const o = i * 16; if (i < 0 || i >= n) return null; return { x: f[o], y: f[o + 1], z: f[o + 2], height: f[o + 3], width: f[o + 4], feed: f[o + 5], fan: f[o + 8], temp: f[o + 9], role: rowRole(i), type: rowType(i), tool: rowTool(i), line: u[o + 12], layer: u[o + 13], time: f[o + 14] }; },
    render(V, P) {
      rec('render');
      ctx.fillStyle = '#10141a'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (!n) return;
      const pr = (x, y, z) => { const vx = V[0] * x + V[4] * y + V[8] * z + V[12], vy = V[1] * x + V[5] * y + V[9] * z + V[13], vz = V[2] * x + V[6] * y + V[10] * z + V[14];
        const cx = P[0] * vx, cy = P[5] * vy, cw = -vz; if (cw <= 1e-6) return null; return [(cx / cw * .5 + .5) * canvas.width, (.5 - cy / cw * .5) * canvas.height]; };
      const m = mr || [0, n - 1];
      for (let i = 1; i < n; i++) {
        const L = u[i * 16 + 13]; if (L < lo || L > hi) continue; if (i < m[0] || i > m[1]) continue;
        const t = rowType(i), r = rowRole(i); if (t === 10 ? !rv[r] : (t === 8 ? !opt.travels : true)) continue;
        const a = pr(f[(i - 1) * 16], f[(i - 1) * 16 + 1], f[(i - 1) * 16 + 2]), b = pr(f[i * 16], f[i * 16 + 1], f[i * 16 + 2]); if (!a || !b) continue;
        let col = rc[r];
        if (vt === 'tool') col = toolColors[rowTool(i)] || '#fff'; else if (vt !== 'feature') { const k = FIELD[vt]; const g = R.colorRange(vt), v = k ? f[i * 16 + k] : f[i * 16 + 14]; const q = Math.max(0, Math.min(1, (v - g.min) / ((g.max - g.min) || 1))); col = g.colors[Math.min(g.colors.length - 1, Math.floor(q * g.colors.length))]; }
        ctx.strokeStyle = t === 8 ? '#556' : hex(col); ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      }
    },
    resize(w, h) { rec('resize', w, h); W = w; H = h; if (canvas.width !== w) canvas.width = w; if (canvas.height !== h) canvas.height = h; },
    stats() { return { vertices: n }; }, dispose() { rec('dispose'); },
  };
  return R;
}
export async function fakeFactory(canvas) { return createFakeRenderer(canvas); }
