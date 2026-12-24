// vg-api.mjs: the ONLY module the G-code UI imports. Wraps the libvgcode WebAssembly build (AGPL-3.0-or-later, see README.md) behind a small JS API.
// HMP's own code (MIT OR Beerware). Rows are the 16-float vertices of visual-viewers/cad-assets/gcode-processor.mjs.
const TYPES = ['feature', 'height', 'width', 'speed', 'actualSpeed', 'fan', 'temperature', 'flow', 'actualFlow', 'layerTimeLinear', 'layerTimeLog', 'tool', 'colorPrint'];
const OPTIONS = ['travels', 'wipes', 'retractions', 'unretractions', 'seams', 'toolChanges', 'colorChanges', 'pausePrints', 'customGCodes'];
const hex = (r, g, b) => '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
const rgb = s => { const m = /^#?([0-9a-f]{6})$/i.exec(String(s)); const n = m ? parseInt(m[1], 16) : 0x808080; return [n >> 16 & 255, n >> 8 & 255, n & 255]; };

let modulePromise = null, glueP = null;
function compiled(wasmUrl) {   // compile once, instantiate once per renderer (a renderer's heap is dropped with it)
  if (!modulePromise || modulePromise.url !== wasmUrl) {
    const pr = (async () => {
      const r = await fetch(wasmUrl);
      if (!r.ok) throw new Error('vg.wasm ' + r.status);
      return WebAssembly.compileStreaming ? WebAssembly.compileStreaming(r.clone()).catch(async () => WebAssembly.compile(await r.arrayBuffer())) : WebAssembly.compile(await r.arrayBuffer());
    })();
    pr.url = wasmUrl; pr.catch(() => { if (modulePromise === pr) modulePromise = null; });
    modulePromise = pr;
  }
  return modulePromise;
}

export async function createGcodeRenderer(canvas, { wasmUrl } = {}) {
  try {
    if (typeof WebAssembly !== 'object') return null;
    const attrs = { alpha: false, depth: true, stencil: false, antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' };
    const gl = canvas.getContext('webgl2', attrs);
    if (!gl) return null;
    const url = String(wasmUrl || new URL('./vg.wasm?v=62d3c95a', import.meta.url));
    const [wmod, glue] = await Promise.all([compiled(url), glueP || (glueP = import('./vg.mjs?v=794d40ce'))]);
    const M = await glue.default({ instantiateWasm(imports, done) { WebAssembly.instantiate(wmod, imports).then(inst => done(inst, wmod)); return {}; } });
    const ctx = M.GL.registerContext(gl, { majorVersion: 2, minorVersion: 0, ...attrs });
    const C = n => M['_' + n];
    if (!C('vg_init')(ctx)) { try { M.GL.deleteContext(ctx); } catch {} return null; }
    return makeRenderer(M, C, ctx, canvas);
  } catch (e) { console.warn('G-code renderer unavailable:', e); return null; }
}

function makeRenderer(M, C, ctx, canvas) {
  let w = canvas.width, h = canvas.height, dead = false, vcount = 0, lcount = 0;
  const live = () => { if (dead) throw new Error('renderer disposed'); };
  const scratch = M._malloc(4096), sf = () => scratch >> 2;           // scratch area for small out-params
  const F = () => M.HEAPF32, U8 = () => M.HEAPU8;
  const typeId = t => { const i = typeof t === 'number' ? t : TYPES.indexOf(t); if (i < 0 || i >= TYPES.length) throw new Error('view type ' + t); return i; };
  const optId = n => { const i = OPTIONS.indexOf(n); if (i < 0) throw new Error('option ' + n); return i; };
  const putRgb = (which, list) => { const a = (list || []).map(rgb); const p = C('vg_rgb')(which, a.length); const u = U8(); a.forEach((c, i) => { u[p + i * 3] = c[0]; u[p + i * 3 + 1] = c[1]; u[p + i * 3 + 2] = c[2]; }); };
  const R = {
    load(rows, { toolColors = [], colorPrintColors = [], spiralVase = false } = {}) {
      live();
      if (Object.prototype.toString.call(rows) !== '[object Float32Array]' || rows.length % 16) throw new Error('rows must be a Float32Array of 16 floats per vertex');
      const n = rows.length / 16;
      putRgb(0, toolColors); putRgb(1, colorPrintColors);
      const p = C('vg_stage')(n);                       // the rows go straight into the wasm heap
      F().set(rows, p >> 2);
      if (!C('vg_load')(n, spiralVase ? 1 : 0)) { C('vg_stage_free')(); throw new Error('load failed: ' + M.UTF8ToString(C('vg_error')())); }
      vcount = C('vg_vertices_count')(); lcount = C('vg_layers_count')();
    },
    get vertexCount() { return vcount; },
    get layerCount() { return lcount; },
    setViewType(t) { live(); C('vg_view_type')(typeId(t)); },
    setLayers(a, b) { live(); C('vg_layers')(a, b); },
    getLayers() { live(); return [C('vg_layers_get')(0), C('vg_layers_get')(1)]; },
    setMoveRange(a, b) { live(); C('vg_visible')(a, b); },
    getMoveRange() { live(); const g = k => [C('vg_view_range')(k, 0), C('vg_view_range')(k, 1)]; return { full: g(0), enabled: g(1), visible: g(2) }; },
    setRoleVisible(role, on) { live(); C('vg_role_visible')(role, on ? 1 : 0); },
    isRoleVisible(role) { live(); return !!C('vg_role_is_visible')(role); },
    setRoleColor(role, c) { live(); const q = rgb(c); C('vg_role_color')(role, q[0], q[1], q[2]); },
    roleColor(role) { live(); C('vg_role_color_get')(role, scratch); const u = U8(); return hex(u[scratch], u[scratch + 1], u[scratch + 2]); },
    setOption(name, on) { live(); C('vg_option_visible')(optId(name), on ? 1 : 0); },
    option(name) { live(); return !!C('vg_option_is_visible')(optId(name)); },
    // Extras beyond the agreed interface (libvgcode supports them): colours of the option markers (travel lines, retractions, seams ...).
    setOptionColor(name, c) { live(); const q = rgb(c); C('vg_option_color')(optId(name), q[0], q[1], q[2]); },
    setTravelColor(c) { R.setOptionColor('travels', c); },
    optionColor(name) { live(); C('vg_option_color_get')(optId(name), scratch); const u = U8(); return hex(u[scratch], u[scratch + 1], u[scratch + 2]); },
    resetColors() { live(); C('vg_reset_colors')(); },
    setTravelRadius(r, wipeR) { live(); C('vg_radii')(r, wipeR == null ? r : wipeR); },
    setTopLayerOnly(on) { live(); C('vg_top_layer_only')(on ? 1 : 0); },
    setStealthTime(on) { live(); C('vg_time_mode')(on ? 1 : 0); },
    setBackground(c, alpha = 1) { live(); const q = rgb(c); C('vg_background')(q[0] / 255, q[1] / 255, q[2] / 255, alpha); },
    colorRange(t) {
      live(); const n = C('vg_color_range')(typeId(t), scratch), f = F(), o = sf(), colors = [];
      for (let i = 0; i < n; i++) colors.push(hex(f[o + 4 + i * 3], f[o + 5 + i * 3], f[o + 6 + i * 3]));
      return { min: f[o], max: f[o + 1], colors, log: f[o + 2] === 1 };
    },
    roleTime(role) { live(); return C('vg_role_time')(role); },
    travelTime() { live(); return C('vg_travels_time')(); },
    layerTimes() { live(); const n = lcount, p = M._malloc(Math.max(4, n * 4)); C('vg_layer_times')(p, n); const out = F().slice(p >> 2, (p >> 2) + n); M._free(p); return out; },
    layerZ(i) { live(); return C('vg_layer_z')(i); },
    totalTime() { live(); return C('vg_est_time')(); },
    timeAt(id) { live(); return C('vg_est_time_at')(id); },   // cumulative seconds up to vertex id
    vertexAt(id) {
      live(); if (!(id >= 0 && id < vcount)) return null;
      C('vg_vertex_at')(id, scratch); const f = F(), o = sf();
      return { x: f[o], y: f[o + 1], z: f[o + 2], height: f[o + 3], width: f[o + 4], feed: f[o + 5], fan: f[o + 6], temp: f[o + 7], role: f[o + 8], type: f[o + 9], tool: f[o + 10], line: f[o + 11], layer: f[o + 12], time: f[o + 13], colorId: f[o + 14] };
    },
    render(view, proj) {
      live(); const p = scratch + 256; F().set(view, p >> 2); F().set(proj, (p + 64) >> 2);
      C('vg_render')(p, p + 64, w, h);
    },
    resize(widthPx, heightPx) { live(); w = Math.max(1, widthPx | 0); h = Math.max(1, heightPx | 0); if (canvas.width !== w) canvas.width = w; if (canvas.height !== h) canvas.height = h; },
    stats() { live(); return { cpuBytes: C('vg_cpu_mem')(), gpuBytes: C('vg_gpu_mem')(), heapBytes: M.HEAPU8.length }; },
    dispose() {
      if (dead) return; dead = true;
      try { C('vg_destroy')(); M._free(scratch); M.GL.deleteContext(ctx); } catch {}
      M = null; C = null;
    },
  };
  return R;
}
