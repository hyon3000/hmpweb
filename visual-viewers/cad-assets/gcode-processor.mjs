// G-code processor: turns the moves + metadata reported by parseGcodeBytes (extra-geometry.mjs, opts.meta) into per-vertex rows any renderer can draw
// (the layout PrusaSlicer's libvgcode is fed with), plus a per-layer index with times, filament use and per-role statistics. No renderer, no UI.
//
// ====================================================================================================================================
// MESSAGE CONTRACT (worker <-> future UI). The worker (paged-cad-worker.js) runs ONE parse; the old viewer messages ('ready', 'indexed', 'view',
// 'frame', 'gview') keep working. The new mode is opted into with {type:'open', format:'gcode', gmeta:true, ...}.
//
//   worker -> page   {type:'gmeta', final:bool, dialect, nc, spindle, layers:[{z, t, line, n, lodN, roleT:[], roleMm:[], roleG:[], roleN:[]}],
//                     roles:[names], libvgcodeRoleOf:[...], tools:[{id, colour}], colorChanges:[{line, layer, z, tool, kind, colour}],
//                     totals:{slicerTime?, computedTime, filamentMm, filamentG, slicerFilamentMm?, slicerFilamentG?, m73Total?},
//                     ranges:{feed:[min,max], fan, temp, width, height, flow}, vertexCount, lod, ... (see gmetaObject below)}
//        Posted once early while parsing (final:false, layers done so far) and once at the end (final:true).
//   page -> worker   {type:'gget', id, from, to, budget}                 first/last layer (0-based, inclusive) and the most rows (vertices) wanted
//   worker -> page   {type:'gwindow', id, from, to, rows:Float32Array (transferred), layerBase, rowCount, fullFrom, truncated}
//        rows hold rowCount*16 floats; their layer ids are REBASED: row layer id = original layer - layerBase (layerBase >= from; it is larger than
//        `from` only when even the overview of the range does not fit the budget: then the lowest layers are left out). Layer ids are contiguous
//        and 0-based, as libvgcode needs. Layers fullFrom..to are at full detail, layers layerBase..fullFrom-1 are the LOD1 overview.
//   page -> worker   {type:'gview',...} / 'view' keep the old behaviour (g.bin pages, 7 doubles per segment).
//
// ROW LAYOUT: 16 floats (64 bytes); `u` = the same memory seen as Uint32.
//   0 x  1 y  2 z                      end position of the move (mm). The segment is drawn from the previous row's position to this one.
//   3 height  4 width                  mm (from slicer comments when present, else computed from E, layer height and filament diameter)
//   5 feedrate  6 actual feedrate      mm/s (actual = feedrate for now; reserved for an acceleration model)
//   7 mm3_per_mm                       extrusion cross-section from E (0 for travel). NC: 0
//   8 fan                              part-cooling fan 0..100 %.   NC: spindle S value (see gmeta.spindle)
//   9 temperature                      nozzle temperature of the active tool (deg C)
//  10 u32 feature id                   index into gmeta.roles (the slicer's own feature name); not read by libvgcode (its "weight" slot)
//  11 u32 packed: role | type<<8 | tool<<16 | colorId<<24     role = libvgcode role 0..14 (libvgcodeRoleOf[feature]), type = move type, tool = T#, colorId = colour event index
//  12 u32 gcode line number (1-based)
//  13 u32 layer id                    0-based and contiguous
//  14 time[0]  15 time[1]             seconds this move takes (trapezoid model; stealth mode = same)
// libvgcode move types: 0 Noop 1 Retract 2 Unretract 3 Seam 4 ToolChange 5 ColorChange 6 PausePrint 7 CustomGCode 8 Travel 9 Wipe 10 Extrude.
// libvgcode roles: 0 None 1 Perimeter 2 ExternalPerimeter 3 OverhangPerimeter 4 InternalInfill 5 SolidInfill 6 TopSolidInfill 7 Ironing 8 BridgeInfill
//   9 GapFill 10 Skirt 11 SupportMaterial 12 SupportMaterialInterface 13 WipeTower 14 Custom.
// ====================================================================================================================================
//
// Pipeline: parseGcodeBytes(src, p.onMove, stop, {printer, meta: p.meta}) -> GcodeProcessor -> sink (rows to disk per layer) ; p.finish() -> gmeta.
// The processor itself keeps only: one write buffer, one pending move (for the time model's one-move look-ahead), the layer table and small tables.

export const VG_ROLES = ['None', 'Perimeter', 'ExternalPerimeter', 'OverhangPerimeter', 'InternalInfill', 'SolidInfill', 'TopSolidInfill', 'Ironing', 'BridgeInfill', 'GapFill', 'Skirt', 'SupportMaterial', 'SupportMaterialInterface', 'WipeTower', 'Custom'];
export const VG_TYPES = ['Noop', 'Retract', 'Unretract', 'Seam', 'ToolChange', 'ColorChange', 'PausePrint', 'CustomGCode', 'Travel', 'Wipe', 'Extrude'];
const T_NOOP = 0, T_RETRACT = 1, T_UNRETRACT = 2, T_TOOL = 4, T_COLOR = 5, T_PAUSE = 6, T_TRAVEL = 8, T_WIPE = 9, T_EXT = 10;
export const ROW = 16, ROW_BYTES = 64;

// Slicer feature name (lower case) -> libvgcode role. Easy to change: this table is the only place that decides it. Unknown names go through guessVgRole().
export const FEATURE_VG = {
  // PrusaSlicer / SuperSlicer / Slic3r
  'perimeter': 1, 'external perimeter': 2, 'overhang perimeter': 3, 'internal infill': 4, 'solid infill': 5, 'top solid infill': 6, 'ironing': 7, 'bridge infill': 8,
  'gap fill': 9, 'skirt/brim': 10, 'skirt': 10, 'brim': 10, 'support material': 11, 'support material interface': 12, 'wipe tower': 13, 'custom': 14,
  // OrcaSlicer / Bambu Studio
  'inner wall': 1, 'outer wall': 2, 'overhang wall': 3, 'sparse infill': 4, 'internal solid infill': 5, 'bottom surface': 5, 'top surface': 6, 'bridge': 8, 'internal bridge': 8,
  'gap infill': 9, 'support': 11, 'support interface': 12, 'support transition': 11, 'prime tower': 13, 'floating vertical shell': 1,
  // Cura / ideaMaker
  'wall-inner': 1, 'wall-outer': 2, 'skin': 5, 'fill': 4, 'support-interface': 12, 'prime-tower': 13, 'shell-inner': 1, 'shell-outer': 2, 'raft': 10, 'infill': 4, 'top-bottom': 5,
  'wall': 1, 'inner-wall': 1, 'outer-wall': 2, 'solid-infill': 5, 'top-skin': 6, 'bottom-skin': 5,
  // Simplify3D
  'outer perimeter': 2, 'inner perimeter': 1, 'solid layer': 5, 'dense infill': 5, 'dense support': 12, 'prime pillar': 13, 'ooze shield': 13, 'gap': 9,
};
// NC roles (their own string table) and the libvgcode role each one borrows so every NC role gets its own colour / visibility slot.
export const NC_ROLES = ['None', 'Cut', 'Plunge', 'Arc', 'Drill'];
export const NC_VG = [0, 1, 6, 2, 4];
export function guessVgRole(name) {
  const n = name.toLowerCase();
  if (/overhang/.test(n)) return 3;
  if (/ironing/.test(n)) return 7;
  if (/interface|dense support/.test(n)) return 12;
  if (/support/.test(n)) return 11;
  if (/tower|pillar|prime|wipe tower|ooze/.test(n)) return 13;
  if (/skirt|brim|raft/.test(n)) return 10;
  if (/bridge/.test(n)) return 8;
  if (/gap|thin/.test(n)) return 9;
  if (/top/.test(n)) return 6;
  if (/outer|external/.test(n)) return 2;
  if (/solid|bottom|skin/.test(n)) return 5;
  if (/infill|fill/.test(n)) return 4;
  if (/wall|perimeter|shell/.test(n)) return 1;
  return 14;
}
const GENERIC_SLOTS = [13, 7, 3, 9, 12, 8, 10, 11, 1, 2, 4, 5, 6];   // rarely-used natural slots first, so later features still find their own
const RMAX = 32;                       // most feature names kept (the last slot collects the rest)
const DEFAULT_FEED = 25, NC_RAPID = 10000 / 60;

// 'filament used [mm] = 1.2, 3.4' etc. Durations: '1d 2h 3m 4s', '3h 2m', '02:03:04', '12345'.
export function parseDuration(s) {
  s = String(s).trim(); let m;
  if ((m = /^(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(s))) return +m[1] * 3600 + +m[2] * 60 + +m[3];
  let t = 0, any = false; const re = /(\d+(?:\.\d+)?)\s*(d|h|m|s)\b/gi;
  while ((m = re.exec(s))) { any = true; t += +m[1] * { d: 86400, h: 3600, m: 60, s: 1 }[m[2].toLowerCase()]; }
  if (any) return t;
  const n = parseFloat(s); return Number.isFinite(n) && /^[\d.]+\s*$/.test(s) ? n : NaN;
}
const nums = s => String(s).split(/[;,]/).map(x => parseFloat(x)).filter(Number.isFinite);
const cols = s => String(s).split(/[;,]/).map(x => x.trim().replace(/^"|"$/g, '')).filter(x => /^#?[0-9a-f]{6}([0-9a-f]{2})?$/i.test(x)).map(x => (x[0] === '#' ? x : '#' + x).slice(0, 7).toUpperCase());

// Detects the slicer from the header text (first KB of comments).
export function detectDialect(head) {
  if (/BambuStudio|Bambu Studio|OrcaSlicer|Orca Slicer|HEADER_BLOCK_START|Creality Print|ElegooSlicer|Anycubic Slicer/i.test(head)) return 'orca';
  if (/PrusaSlicer|SuperSlicer|Slic3r|bgcode/i.test(head)) return 'prusa';
  if (/Cura_SteamEngine|;FLAVOR:|Ultimaker Cura|UltiMaker Cura/i.test(head)) return 'cura';
  if (/Simplify3D/i.test(head)) return 's3d';
  if (/ideaMaker|ideamaker/i.test(head)) return 'ideamaker';
  return null;
}

export class GcodeProcessor {
  // opts: {nc, printer, head (first 8 KB of text), markers (slicer layer markers exist in the file), sink:{full(f32,rows,absStart)->bool, lod(f32,rows,absStart)->bool}, lod:true,
  //        lodTol (mm), bufRows}
  constructor(opts = {}) {
    this.sink = opts.sink || { full: () => true, lod: () => true };
    const dialect = opts.head ? detectDialect(opts.head) : null;
    this.nc = opts.nc ?? (!opts.printer && !dialect);
    this.dialect = this.nc ? 'nc' : dialect || (opts.printer ? 'marlin' : 'marlin');
    this.zInfer = !this.nc && !opts.markers && !dialect;     // plain Marlin / RepRap without layer comments: layers from Z rises that come with extrusion
    this.CAP = opts.bufRows || 32768;
    this.buf = new Float32Array(this.CAP * ROW); this.u = new Uint32Array(this.buf.buffer);
    this.n = 0; this.base = 0; this.tail = 0; this.storeFull = true;
    // feature / role tables
    this.roles = this.nc ? NC_ROLES.slice() : ['Custom']; this.roleVg = this.nc ? NC_VG.slice() : [14]; this.roleNat = this.roleVg.slice(); this.slotUsed = new Set(this.roleVg); this.roleIdx = new Map(this.roles.map((r, i) => [r.toLowerCase(), i]));
    this.curRole = this.nc ? 0 : 0;
    // layer table
    this.cap = 256; this.nL = 0; this._grow(true); this.cur = -1; this.rowsInLayer = 0; this.markerSeen = false; this.pendingZ = NaN; this.layerExtZ = NaN; this.layerZExplicit = false;
    this.layerH = 0.2; this.prevLayerZ = NaN;
    // machine state
    this.fan = 0; this.tool = 0; this.colorId = 0; this.spindle = 0; this.pendingTool = -1; this.bambuTool = -1; this.tempBy = new Map(); this.temp = 0;
    this.curH = NaN; this.curW = NaN; this.wipe = false; this.first = true; this.lastX = 0; this.lastY = 0; this.lastZ = 0; this.lastF = DEFAULT_FEED; this.line = 1;
    // cfg
    this.filDia = 1.75; this.filDensity = 1.24; this.filArea = Math.PI * 0.875 * 0.875; this.cfgLayerH = NaN; this.filCol = []; this.extCol = []; this.nozzle = NaN; this.filTypes = [];
    this.totalLayers = NaN; this.slicerTime = NaN; this.slicerTimeNormal = NaN; this.slicerMm = NaN; this.slicerG = NaN; this.m73Total = NaN; this.m73 = []; this.m73Stride = 1; this.m73Count = 0;
    this.info = {}; this.mcodes = {}; this.colorChanges = []; this.toolsUsed = new Set([0]); this.lineIndex = [];
    // totals / ranges
    this.computedTime = 0; this.filMm = 0; this.rg = { feed: [Infinity, -Infinity], fan: [Infinity, -Infinity], temp: [Infinity, -Infinity], width: [Infinity, -Infinity], height: [Infinity, -Infinity], flow: [Infinity, -Infinity] };
    this.vertexCount = 0; this.fullStored = 0;
    // time model (mm, s)
    this.accP = this.nc ? 500 : 2000; this.accT = this.nc ? 500 : 2500; this.jerk = this.nc ? 5 : 8; this.maxV = [500, 500, this.nc ? 100 : 30]; this.maxA = [Infinity, Infinity, Infinity];
    this.pend = null; this.pIdx = -1;
    this.lod = opts.lod === false ? null : new LodBuilder(this, opts.lodTol ?? 0.05);
    this.ncWork = false; this.ncZ = NaN;
    // hooks handed to parseGcodeBytes
    this.meta = { comment: (t, l) => this.comment(t, l), code: st => this.code(st), eonly: st => this.eonly(st), line: (l, o) => { if (this.lineIndex.length < 200000) this.lineIndex.push(l, o); } };
    this.onMove = (ax, ay, az, bx, by, bz, kind, st) => this.move(ax, ay, az, bx, by, bz, kind, st);
  }
  _grow(init) {
    const c = this.cap;
    const re = (name, A, k = 1) => { const a = new A(c * k); if (this[name]) a.set(this[name]); this[name] = a; };
    re('lz', Float32Array); re('lt', Float64Array); re('lOff', Float64Array); re('lCnt', Float64Array); re('lLod', Float64Array); re('lLodN', Float64Array); re('lLine', Uint32Array); re('lFlags', Uint8Array);
    re('rT', Float32Array, RMAX); re('rMm', Float32Array, RMAX); re('rN', Uint32Array, RMAX);
  }
  // ---- features
  // Every feature name gets its own libvgcode role slot (own colour + own visibility in the viewer), allocated in order of first appearance:
  // the natural slot (FEATURE_VG / guessVgRole) when still free, else a free generic slot; only when all are taken does a name share its natural slot.
  // Slots 0 (None) and 14 (Custom: libvgcode ignores it for layer heights) are not handed out as generic slots.
  allocSlot(nat) {
    const used = this.slotUsed;
    if (!used.has(nat) && nat !== 0) { used.add(nat); return nat; }
    for (const s of GENERIC_SLOTS) if (!used.has(s)) { used.add(s); return s; }
    return nat || 14;
  }
  featureId(name) {
    name = name.trim(); const k = name.toLowerCase(); let id = this.roleIdx.get(k);
    if (id !== undefined) return id;
    if (this.roles.length >= RMAX) return RMAX - 1;
    id = this.roles.length; this.roles.push(name); this.roleIdx.set(k, id);
    const nat = FEATURE_VG[k] ?? guessVgRole(k); this.roleNat.push(nat); this.roleVg.push(this.allocSlot(nat)); return id;
  }
  // ---- comments
  comment(text, line) {
    let i = 0; const L = text.length; while (i < L && (text.charCodeAt(i) === 32 || text.charCodeAt(i) === 9)) i++;
    if (i >= L) return; const s = i ? text.slice(i) : text; this.line = line;
    const c0 = s.charCodeAt(0) | 32;
    // exact keywords first (cheap char tests keep this fast on huge files)
    if (c0 === 102 /*f*/ && s.startsWith('FEATURE:')) { if (!this.nc) { this.dialect = this.dialect === 'marlin' ? 'orca' : this.dialect; this.curRole = this.featureId(s.slice(8)); } return; }
    if (c0 === 116 /*t*/ && s.startsWith('TYPE:')) { if (!this.nc) { if (this.dialect === 'marlin') this.dialect = 'prusa'; this.curRole = this.featureId(s.slice(5)); } return; }
    if (c0 === 108 /*l*/) {
      if (s === 'LAYER_CHANGE') { if (this.dialect === 'marlin') this.dialect = 'prusa'; this.marker(); return; }
      if (s.startsWith('LAYER:')) { if (this.dialect === 'marlin') this.dialect = 'cura'; this.marker(); return; }
      if (s.startsWith('LAYER_COUNT:')) { this.totalLayers = parseFloat(s.slice(12)); return; }
      if (s.startsWith('LAYER_HEIGHT:')) { const v = parseFloat(s.slice(13)); if (v > 0) this.curH = v; return; }
      if (s.startsWith('LINE_WIDTH:')) { const v = parseFloat(s.slice(11)); if (v > 0) this.curW = v; return; }
      const m = /^layer (\d+), Z\s*=\s*([\d.]+)/.exec(s);
      if (m) { this.dialect = 's3d'; this.marker(parseFloat(m[2])); return; }
    }
    if (c0 === 99 /*c*/ && s === 'CHANGE_LAYER') { if (this.dialect === 'marlin') this.dialect = 'orca'; this.marker(); return; }
    if (c0 === 122 /*z*/) {
      if (s.startsWith('Z:')) { this.setZ(parseFloat(s.slice(2))); return; }
      if (s.startsWith('Z_HEIGHT:')) { this.setZ(parseFloat(s.slice(9))); return; }
    }
    if (c0 === 104 /*h*/ && s.startsWith('HEIGHT:')) { const v = parseFloat(s.slice(7)); if (v > 0) this.curH = v; return; }
    if (c0 === 119 /*w*/) {
      if (s.startsWith('WIDTH:')) { const v = parseFloat(s.slice(6)); if (v > 0) this.curW = v; return; }
      if (s === 'WIPE_START') { this.wipe = true; return; }
      if (s === 'WIPE_END') { this.wipe = false; return; }
    }
    if (c0 === 116 && s.startsWith('TIME:')) { const v = parseFloat(s.slice(5)); if (v > 0 && !(this.slicerTime > 0)) this.slicerTime = v; return; }
    if (this.dialect === 's3d' || (this.dialect === 'marlin' && s.length < 40)) {
      const k = s.toLowerCase().replace(/^feature /, '');
      if (this.dialect === 's3d' && FEATURE_VG[k] !== undefined) { this.curRole = this.featureId(k); return; }
    }
    // key = value / key: value
    let e = -1, sep = '';
    for (let j = 0; j < L - i && j < 64; j++) { const c = s.charCodeAt(j); if (c === 61) { e = j; sep = '='; break; } if (c === 58) { e = j; sep = ':'; break; } }
    if (e > 0) this.kv(s.slice(0, e).trim().toLowerCase(), s.slice(e + 1).trim(), sep);
  }
  // Header / config / footer values; also fed by the .bgcode metadata blocks.
  kv(key, v, sep = '=') {
    switch (key) {
      case 'filament_colour': case 'filament_color': { const c = cols(v); if (c.length) this.filCol = c; break; }
      case 'extruder_colour': case 'extruder_color': { const c = cols(v); if (c.length) this.extCol = c; break; }
      case 'filament_diameter': { const a = nums(v); if (a[0] > 0) { this.filDia = a[0]; if (!this.volumetric) this.filArea = Math.PI * a[0] * a[0] / 4; } break; }
      case 'filament_density': { const a = nums(v); if (a[0] > 0) this.filDensity = a[0]; break; }
      case 'filament_type': this.filTypes = String(v).split(/[;,]/).map(x => x.trim()); break;
      case 'nozzle_diameter': { const a = nums(v); if (a[0] > 0) this.nozzle = a[0]; break; }
      case 'layer_height': { const a = parseFloat(v); if (a > 0) { if (sep === '=') this.cfgLayerH = a; else this.curH = a; } break; }
      case 'total layer number': case 'total layers count': case 'total_layer_count': case 'layer_count': case 'max_layer_z': if (key !== 'max_layer_z') this.totalLayers = parseFloat(v); break;
      case 'model printing time': { const t = parseDuration(String(v).split(';')[0]); if (t > 0) this.slicerTime = t; const m = /total estimated time:\s*(.+)$/.exec(v); if (m && !(this.slicerTimeTotal > 0)) this.slicerTimeTotal = parseDuration(m[1]); break; }
      case 'total estimated time': { const t = parseDuration(v); if (t > 0) this.slicerTimeTotal = t; break; }
      case 'estimated printing time (normal mode)': { const t = parseDuration(v); if (t > 0) this.slicerTimeNormal = t; break; }
      case 'estimated printing time': { const t = parseDuration(v); if (t > 0 && !(this.slicerTimeNormal > 0)) this.slicerTimeNormal = t; break; }
      case 'filament used [mm]': { const a = nums(v); if (a.length) this.slicerMm = a.reduce((x, y) => x + y, 0); break; }
      case 'filament used [g]': case 'total filament used [g]': { const a = nums(v); if (a.length) this.slicerG = key.startsWith('total') ? a[0] : a.reduce((x, y) => x + y, 0); break; }
      case 'filament used': { const m = /([\d.]+)\s*m\b/.exec(v); if (m) this.slicerMm = parseFloat(m[1]) * 1000; break; }
      case 'printer_model': case 'printer_settings_id': case 'filament_settings_id': case 'generated by': case 'producer': this.info[key] = v.slice(0, 200); break;
      case 'minx': case 'miny': case 'minz': case 'maxx': case 'maxy': case 'maxz': (this.info.bbox ??= {})[key] = parseFloat(v); break;
    }
  }
  // ---- layers
  marker(z) {
    if (this.nc) return;
    if (!this.markerSeen) { this.markerSeen = true; if (z !== undefined) this.setZ(z); return; }
    if (this.cur >= 0 && this.rowsInLayer > 0) { this._closeLayer(this.base + this.n); this._openLayer(this.base + this.n); }
    if (z !== undefined) this.setZ(z);
  }
  setZ(z) {
    if (!(z >= 0) || this.nc) return;
    if (this.cur < 0) { this.pendingZ = z; return; }
    this.lz[this.cur] = z; this.lFlags[this.cur] |= 1;
  }
  _openLayer(abs) {
    if (this.nL === this.cap) { this.cap *= 2; this._grow(); }
    const id = this.nL++; this.cur = id; this.lOff[id] = abs; this.lCnt[id] = 0; this.lLine[id] = this.line; this.lFlags[id] = 0; this.rowsInLayer = 0; this.layerExtZ = NaN;
    if (this.pendingZ === this.pendingZ) { this.lz[id] = this.pendingZ; this.lFlags[id] |= 1; this.pendingZ = NaN; }
    return id;
  }
  _closeLayer(abs) {
    const id = this.cur; if (id < 0) return;
    this.lCnt[id] = abs - this.lOff[id];
    if (!(this.lFlags[id] & 1)) this.lz[id] = this.layerExtZ === this.layerExtZ ? this.layerExtZ : this.lastZ;
    const z = this.lz[id]; if (this.prevLayerZ === this.prevLayerZ && z - this.prevLayerZ > 1e-4 && !this.nc) this.layerH = Math.min(z - this.prevLayerZ, 2); this.prevLayerZ = z;
  }
  // ---- non-move G/M codes
  code(st) {
    const m = st.m, line = st.line; this.line = line;
    if (m >= 0) { const k = 'M' + m; this.mcodes[k] = (this.mcodes[k] || 0) + 1; }
    if (st.g === 100 || st.g === 110) { this._event(st.g === 100 ? T_RETRACT : T_UNRETRACT, 0.1, line); return; }
    if (st.g === 40) { const sec = st.p === st.p ? st.p / 1000 : st.s === st.s ? st.s : 0; if (sec > 0) this._event(T_NOOP, sec, line); return; }
    switch (m) {
      case 82: case 83: break;
      case 104: case 109: case 104.1: if (st.s === st.s && (!this.nc)) { const tl = st.t === st.t ? st.t : this.tool; this.tempBy.set(tl, st.s); if (tl === this.tool) this.temp = st.s; } break;
      case 106: { if (st.p === st.p && st.p !== 0 && st.p !== 1) break; this.fan = st.s === st.s ? Math.round(st.s / 2.55) : 100; break; }
      case 107: this.fan = 0; break;
      case 204: { const s = st.s, p = st.p, t = st.t; if (s > 0) { this.accP = s; this.accT = s; } if (p > 0) this.accP = p; if (t > 0) this.accT = t; break; }
      case 600: this._colorChange(line, 'M600'); break;
      case 0: case 1: case 601: case 25: this._event(T_PAUSE, 0, line); break;
      case 73: { if (st.p === st.p) { if (st.r === st.r && !(this.m73Total > 0)) this.m73Total = st.r * 60; if (this.m73Count++ % this.m73Stride === 0) { this.m73.push(line, this.cur, st.p, st.r === st.r ? st.r : -1); if (this.m73.length > 4 * 2048) { this.m73 = this.m73.filter((_, i) => (i >> 2) % 2 === 0); this.m73Stride *= 2; } } } break; }
      case 620: if (st.s === st.s && st.s < 254) this.bambuTool = st.s; break;
      case 621: if (st.s === st.s && st.s < 254) { this._setTool(st.s, line, true); } break;
      case 6: if (this.nc) { const t = st.t === st.t ? st.t : this.pendingTool; if (t >= 0) { this._setTool(t, line, false); } this.pendingTool = -1; } else if (st.t === st.t) this._setTool(st.t, line, false); break;
      case 3: case 4: if (st.s === st.s) this.spindle = st.s; else if (this.nc && this.spindle === 0) this.spindle = 1; break;
      case 5: this.spindle = 0; break;
      case -1: break;
    }
    if (m < 0 || m === 3 || m === 4) {
      if (this.nc && st.s === st.s && m < 0) this.spindle = st.s;
      if (st.t === st.t && m < 0) {
        const t = st.t;
        if (this.nc) this.pendingTool = t; else if (this.dialect === 'orca' && t >= 254) { /* Bambu prime / unload macros */ } else this._setTool(t, line, false);
      }
    }
  }
  _setTool(t, line, ams) {
    t = t | 0; if (t === this.tool && !ams) return;
    const changed = t !== this.tool; this.tool = t; this.toolsUsed.add(t); if (this.tempBy.has(t)) this.temp = this.tempBy.get(t);
    if (!changed) return;
    this._event(T_TOOL, 0, line);
    if (ams || this.dialect === 'orca') this._colorChange(line, ams ? 'M620' : 'T', true);
  }
  _colorChange(line, kind, noRow) {
    this.colorId = Math.min(255, this.colorId + 1);
    this.colorChanges.push({ line, layer: Math.max(0, this.cur), z: this.cur >= 0 ? this.lz[this.cur] : 0, tool: this.tool, kind, id: this.colorId });
    if (!noRow) this._event(T_COLOR, 0, line);
  }
  // A row without motion (retract, tool change, pause, dwell).
  _event(type, dt, line) {
    this._finalize(0);
    this._ensureLayer();
    const idx = this._row(type, this.lastX, this.lastY, this.lastZ, 0, 0, this.lastF, 0, 0, line);
    this.buf[idx * ROW + 14] = this.buf[idx * ROW + 15] = dt; this._commit(idx);
  }
  eonly(st) {
    if (this.nc) return; this.line = st.line;
    const de = st.de, v = (st.f > 0 ? st.f / 60 : DEFAULT_FEED); if (st.f > 0) this.lastF = v;
    this._finalize(0); this._ensureLayer();
    const idx = this._row(de < 0 ? T_RETRACT : T_UNRETRACT, this.lastX, this.lastY, this.lastZ, 0, 0, v, 0, 0, st.line);
    this.buf[idx * ROW + 14] = this.buf[idx * ROW + 15] = Math.abs(de) / Math.max(v, 1); this._commit(idx);
  }
  // ---- rows
  _ensureLayer() { if (this.cur < 0) this._openLayer(this.base + this.n); }
  _row(type, x, y, z, h, w, feed, mm3, feat, line) {
    if (this.n === this.CAP) this._flush(false);
    const idx = this.n++, o = idx * ROW, b = this.buf, u = this.u;
    b[o] = x; b[o + 1] = y; b[o + 2] = z; b[o + 3] = h; b[o + 4] = w; b[o + 5] = feed; b[o + 6] = feed; b[o + 7] = mm3; b[o + 8] = this.nc ? this.spindle : this.fan; b[o + 9] = this.temp;
    u[o + 10] = feat; u[o + 11] = ((type === T_EXT ? this.roleVg[feat] : 0) | type << 8 | this.tool << 16 | this.colorId << 24) >>> 0; u[o + 12] = line; u[o + 13] = this.cur; b[o + 14] = 0; b[o + 15] = 0;
    this.rowsInLayer++; if (type === T_EXT) this.tail = 0; else this.tail++;
    this.lastX = x; this.lastY = y; this.lastZ = z; return idx;
  }
  _flush(all) {
    const keep = all ? 0 : Math.min(this.n, 1 + (this.zInfer ? Math.min(this.tail, this.CAP >> 2) : 0)), w = this.n - keep;
    if (w <= 0) return;
    if (this.storeFull) { if (this.sink.full(this.buf, w, this.base)) this.fullStored = this.base + w; else this.storeFull = false; }
    this.base += w; this.buf.copyWithin(0, w * ROW, this.n * ROW); this.n = keep; this.pIdx -= w;
  }
  // Statistics for a finished row (its time is known now) and hand-over to the overview builder.
  _commit(idx) {
    const o = idx * ROW, b = this.buf, u = this.u, type = (u[o + 11] >> 8) & 255, layer = u[o + 13], t = b[o + 14];
    this.vertexCount++; this.computedTime += t; this.lt[layer] += t;
    if (type === T_EXT) {
      const f = u[o + 10], k = layer * RMAX + f, mm3 = b[o + 7];
      this.rT[k] += t; this.rN[k]++;
      const R = this.rg, v = b[o + 5]; if (v < R.feed[0]) R.feed[0] = v; if (v > R.feed[1]) R.feed[1] = v;
      const w = b[o + 4], h = b[o + 3]; if (w < R.width[0]) R.width[0] = w; if (w > R.width[1]) R.width[1] = w; if (h < R.height[0]) R.height[0] = h; if (h > R.height[1]) R.height[1] = h;
      const fl = v * mm3; if (fl < R.flow[0]) R.flow[0] = fl; if (fl > R.flow[1]) R.flow[1] = fl;
      const fa = b[o + 8]; if (fa < R.fan[0]) R.fan[0] = fa; if (fa > R.fan[1]) R.fan[1] = fa;
      const tp = b[o + 9]; if (tp < R.temp[0]) R.temp[0] = tp; if (tp > R.temp[1]) R.temp[1] = tp;
    }
    if (this.lod) this.lod.push(b.subarray(o, o + ROW), u.subarray(o, o + ROW));
  }
  // ---- moves
  move(ax, ay, az, bx, by, bz, kind, st) {
    this.line = st.line;
    const dx = bx - ax, dy = by - ay, dz = bz - az, L = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (this.first) { this.first = false; this._ensureLayer(); const i = this._row(T_NOOP, ax, ay, az, 0, 0, DEFAULT_FEED, 0, 0, st.line); this._commit(i); }
    const f = st.f > 0 ? st.f / 60 : 0; if (f > 0) this.lastF = f;
    if (this.nc) return this._moveNc(ax, ay, az, bx, by, bz, dx, dy, dz, L, st);
    const de = st.de === st.de ? st.de / st.n : 0;
    let type = T_TRAVEL, feat = 0, mm3 = 0;
    if (kind) {
      type = T_EXT; feat = this.curRole; mm3 = L > 1e-9 ? de * this.filArea / L : 0;
      if (this.zInfer) this._zInfer(bz);
      if (de > 0) this.filMm += de;
    } else if (this.wipe) type = T_WIPE;
    this._ensureLayer();
    if (kind && this.layerExtZ !== this.layerExtZ) this.layerExtZ = bz;
    const h = this.curH > 0 ? this.curH : (this.cfgLayerH > 0 && !(this.prevLayerZ === this.prevLayerZ) ? this.cfgLayerH : this.layerH);
    let w = this.curW > 0 ? this.curW : 0.4;
    if (!(this.curW > 0) && mm3 > 0) w = Math.min(3, Math.max(0.1, mm3 / h + h * (1 - Math.PI / 4)));
    const v = this.lastF, idx = this._row(type, bx, by, bz, h, w, v, mm3, feat, st.line);
    this._plan(idx, L, dx, dy, dz, v, type === T_EXT ? this.accP : this.accT, type, kind ? de : 0, feat);
  }
  _zInfer(bz) {
    if (this.cur < 0) this._ensureLayer();
    if (!this.zHas) { this.zHas = true; this.zLayerZ = bz; return; }
    if (bz - this.zLayerZ < 0.03) return;
    // new layer starting at the first move after the last extrusion: relabel that tail of travel / retract rows
    this.zLayerZ = bz;
    let first = this.n - 1; const b = this.u, old = this.cur, nw = this.nL;
    while (first >= 0 && ((b[first * ROW + 11] >> 8) & 255) !== T_EXT) first--;
    first++;
    this._closeLayer(this.base + first);
    this.nL = nw; if (this.nL === this.cap) { this.cap *= 2; this._grow(); }
    const id = this.nL++; this.cur = id; this.lOff[id] = this.base + first; this.lCnt[id] = 0; this.lLine[id] = b[first * ROW + 12] || this.line; this.lFlags[id] = 0; this.layerExtZ = NaN;
    let cnt = 0;
    for (let i = first; i < this.n; i++) {
      b[i * ROW + 13] = id; cnt++;
      if (i !== this.pIdx) { const t = this.buf[i * ROW + 14]; this.lt[old] -= t; this.lt[id] += t; }
    }
    this.rowsInLayer = cnt;
  }
  // Trapezoid time with one move of look-ahead: the previous move is finished when its exit (junction) speed is known.
  _plan(idx, L, dx, dy, dz, v, acc, type, de, feat) {
    let ux = 0, uy = 0, uz = 0;
    if (L > 1e-9) { ux = dx / L; uy = dy / L; uz = dz / L; }
    let vn = Math.max(v, 0.1);
    const ax_ = Math.abs(ux), ay_ = Math.abs(uy), az_ = Math.abs(uz), mv = this.maxV;
    if (ax_ > 1e-6) vn = Math.min(vn, mv[0] / ax_); if (ay_ > 1e-6) vn = Math.min(vn, mv[1] / ay_); if (az_ > 1e-6) vn = Math.min(vn, mv[2] / az_);
    let vj = 0; const p = this.pend;
    if (p) {
      const vm = Math.min(p.v, vn), ex = p.ux - ux, ey = p.uy - uy, ez = p.uz - uz, d = vm * Math.sqrt(ex * ex + ey * ey + ez * ez);
      vj = d <= this.jerk ? vm : vm * this.jerk / d;
      this._finalize(vj);
    }
    this.pend = { L, ux, uy, uz, v: vn, acc, vin: vj, de, type, feat };
    this.pIdx = idx;
  }
  _finalize(vout) {
    const p = this.pend; if (!p) return; this.pend = null;
    const idx = this.pIdx; let vin = Math.min(p.vin, p.v); vout = Math.min(vout, p.v); const a = p.acc, L = p.L;
    let t;
    if (L < 1e-9) t = 0;
    else {
      vin = Math.min(vin, Math.sqrt(vout * vout + 2 * a * L)); vout = Math.min(vout, Math.sqrt(vin * vin + 2 * a * L));
      const pk = Math.min(p.v, Math.sqrt((2 * a * L + vin * vin + vout * vout) / 2));
      const da = (pk * pk - vin * vin) / (2 * a), dd = (pk * pk - vout * vout) / (2 * a);
      t = (pk - vin) / a + (pk - vout) / a + Math.max(0, L - da - dd) / pk;
    }
    const o = idx * ROW; this.buf[o + 14] = this.buf[o + 15] = t;
    if (p.type === T_EXT && p.de > 0) { const k = this.u[o + 13] * RMAX + p.feat; this.rMm[k] += p.de; }
    this._commit(idx);
  }
  // ---- NC (CNC / laser / GRBL): no E words, no slicer header
  _moveNc(ax, ay, az, bx, by, bz, dx, dy, dz, L, st) {
    const m = st.motion, dxy = Math.hypot(dx, dy);
    let type = T_TRAVEL, role = 0, v = this.lastF;
    if (m === 0) v = NC_RAPID;
    else if (m >= 81 && m <= 89) { if (st.k === 0) { type = T_TRAVEL; v = NC_RAPID; } else { type = T_EXT; role = 4; } }
    else if (m === 2 || m === 3) { type = T_EXT; role = 3; }
    else if (dxy < 1e-6 && dz > 0) type = T_TRAVEL;
    else if (dxy < 1e-6 && dz < 0) { type = T_EXT; role = 2; }
    else type = T_EXT;
    if (type === T_EXT && role === 0) role = 1;
    if (m === 0) type = T_TRAVEL;
    if (!(v > 0)) v = DEFAULT_FEED;
    if (type === T_EXT) {   // a new Z level starts with a plunge (or a drill) to a new depth; the first work only fixes the level
      if (!this.ncWork) { this.ncWork = true; this.ncZ = bz; this.lz[this.cur] = bz; this.lFlags[this.cur] |= 1; }
      else if ((role === 2 || role === 4) && Math.abs(bz - this.ncZ) > 1e-4) {
        this._closeLayer(this.base + this.n); this._openLayer(this.base + this.n); this.ncZ = bz; this.lz[this.cur] = bz; this.lFlags[this.cur] |= 1;
      }
    }
    const depth = Math.max(0.01, -bz), idx = this._row(type, bx, by, bz, depth, 1, v, 0, type === T_EXT ? role : 0, st.line);
    this._plan(idx, L, dx, dy, dz, v, this.accP, type, 0, role);
  }
  // ---- end of input
  finish() {
    this._finalize(0);
    if (this.cur >= 0) this._closeLayer(this.base + this.n);
    this._flush(true);
    if (this.lod) this.lod.finish();
    this.finished = true;
    return this.gmetaObject(true);
  }
  // Layers closed so far (the open one is not included until finish()).
  gmetaObject(final) {
    const nl = final ? this.nL : Math.max(0, this.nL - 1), layers = [], R = this.roles.length, G = this.filDensity * this.filArea / 1000;
    for (let i = 0; i < nl; i++) {
      const roleT = [], roleMm = [], roleG = [], roleN = [];
      for (let r = 0; r < R; r++) { const k = i * RMAX + r; roleT.push(this.rT[k]); roleMm.push(this.rMm[k]); roleG.push(this.rMm[k] * G); roleN.push(this.rN[k]); }
      layers.push({ z: this.lz[i], t: this.lt[i], line: this.lLine[i], n: this.lCnt[i], lodN: this.lLodN[i], roleT, roleMm, roleG, roleN });
    }
    const tools = [], ids = [...this.toolsUsed].sort((a, b) => a - b), cl = this.filCol.length ? this.filCol : this.extCol;
    const count = Math.max(ids.length ? ids[ids.length - 1] + 1 : 1, this.toolsUsed.size > 1 || !final ? 0 : 0, cl.length && !this.nc ? Math.min(cl.length, 32) : 0);
    for (let i = 0; i < count; i++) tools.push({ id: i, colour: cl[i] || null, used: this.toolsUsed.has(i) });
    const cc = this.colorChanges.map(c => ({ ...c, colour: cl[c.tool] || null }));
    const fin = x => (Number.isFinite(x[0]) ? x : [0, 0]);
    const slicerTime = this.slicerTimeNormal > 0 ? this.slicerTimeNormal : this.slicerTime > 0 ? this.slicerTime : this.slicerTimeTotal > 0 ? this.slicerTimeTotal : undefined;
    const totals = { computedTime: this.computedTime, filamentMm: this.filMm, filamentG: this.filMm * G };
    if (slicerTime) totals.slicerTime = slicerTime;
    if (this.slicerMm > 0) totals.slicerFilamentMm = this.slicerMm;
    if (this.slicerG > 0) totals.slicerFilamentG = this.slicerG;
    if (this.m73Total > 0) totals.m73Total = this.m73Total;
    return {
      type: 'gmeta', final: !!final, dialect: this.dialect, nc: this.nc, spindle: this.nc, layers, roles: this.roles.slice(), libvgcodeRoleOf: this.roleVg.slice(), naturalRoleOf: this.roleNat.slice(), tools, colorChanges: cc, totals,
      ranges: { feed: fin(this.rg.feed), fan: fin(this.rg.fan), temp: fin(this.rg.temp), width: fin(this.rg.width), height: fin(this.rg.height), flow: fin(this.rg.flow) },
      vertexCount: this.vertexCount, lod: !!this.lod, totalLayers: this.totalLayers > 0 ? this.totalLayers : undefined,
      cfg: { filamentDiameter: this.filDia, filamentDensity: this.filDensity, layerHeight: this.cfgLayerH > 0 ? this.cfgLayerH : undefined, nozzle: this.nozzle > 0 ? this.nozzle : undefined, filamentTypes: this.filTypes },
      m73: this.m73.slice(), mcodes: { ...this.mcodes }, info: { ...this.info }, lineIndex: this.lineIndex.length, rowsStored: this.fullStored,
    };
  }
}

// Overview (LOD1) builder: merges collinear / sub-tolerance extrusion runs, keeps outer walls, top surfaces and skirt whole, thins inner infill and support.
// Rows are written as polylines: a Travel row to the start of every kept piece that does not continue the previous one, then an Extrude row at its end.
const KEEP_EVERY = { 1: 1, 2: 1, 3: 1, 4: 6, 5: 4, 6: 1, 7: 0, 8: 1, 9: 4, 10: 1, 11: 6, 12: 4, 13: 1, 14: 1, 0: 1 };   // libvgcode role -> keep 1 piece of N (0 = drop)
class LodBuilder {
  constructor(p, tol) {
    this.p = p; this.tol = tol; this.CAP = 16384; this.buf = new Float32Array(this.CAP * ROW); this.u = new Uint32Array(this.buf.buffer); this.n = 0; this.base = 0; this.store = true;
    this.layer = -1; this.layerStart = 0; this.px = 0; this.py = 0; this.pz = 0; this.open = false; this.sRow = new Float32Array(ROW); this.sU = new Uint32Array(this.sRow.buffer);
    this.sx = 0; this.sy = 0; this.sz = 0; this.mx = NaN; this.my = NaN; this.t = 0; this.cnt = new Uint32Array(64); this.lx = NaN; this.ly = NaN; this.lz = NaN; this.keepEvery = KEEP_EVERY;
  }
  _out() {
    if (this.n === this.CAP) this._flush();
    return this.n++ * ROW;
  }
  _flush() {
    if (this.n && this.store) { if (!this.p.sink.lod(this.buf, this.n, this.base)) this.store = false; }
    this.base += this.n; this.n = 0;
  }
  _endLayer() {
    if (this.layer < 0) return;
    if (this.base + this.n === this.layerStart) { const o = this._out(), b = this.buf, u = this.u; b[o] = this.px; b[o + 1] = this.py; b[o + 2] = this.pz; u[o + 11] = 0; u[o + 12] = 0; u[o + 13] = this.layer; }
    const id = this.layer; this.p.lLod[id] = this.layerStart; this.p.lLodN[id] = this.base + this.n - this.layerStart;
  }
  _close() {
    if (!this.open) return; this.open = false;
    const r = this.sRow, u = this.sU, feat = u[10], vg = this.p.roleNat[feat] ?? (u[11] & 255), every = this.keepEvery[vg] ?? 1;
    if (every === 0) return;
    if (every > 1 && (this.cnt[feat & 63]++ % every) !== 0) return;
    const b = this.buf, ou = this.u;
    if (!(Math.abs(this.lx - this.sx) < 1e-3 && Math.abs(this.ly - this.sy) < 1e-3 && Math.abs(this.lz - this.sz) < 1e-3)) {
      const o = this._out(); b.set(r, o); b[o] = this.sx; b[o + 1] = this.sy; b[o + 2] = this.sz; ou[o + 11] = (T_TRAVEL << 8 | (u[11] & 0xffff0000)) >>> 0; ou[o + 10] = 0; b[o + 7] = 0; b[o + 14] = b[o + 15] = 0;
    }
    const o = this._out(); b.set(r, o); b[o] = this.mx2; b[o + 1] = this.my2; b[o + 2] = this.mz2; b[o + 14] = b[o + 15] = this.t;
    this.lx = this.mx2; this.ly = this.my2; this.lz = this.mz2;
  }
  push(r, u) {
    const type = (u[11] >> 8) & 255, layer = u[13];
    if (layer !== this.layer) {
      this._close(); this._endLayer(); this.layer = layer; this.layerStart = this.base + this.n; this.lx = NaN; this.cnt.fill(0);
    }
    if (type === T_EXT) {
      const ex = r[0], ey = r[1], ez = r[2];
      if (this.open) {
        // can this row extend the open piece? same feature / tool / colour, same Z, similar width, and the previous end point lies on the new chord
        const s = this.sRow, su = this.sU;
        if (su[10] === u[10] && (su[11] >>> 16) === (u[11] >>> 16) && Math.abs(s[4] - r[4]) < 0.02 && Math.abs(ez - this.sz) < 1e-4 && Math.abs(this.mz2 - this.sz) < 1e-4) {
          const vx = ex - this.sx, vy = ey - this.sy, l2 = vx * vx + vy * vy, wx = this.mx2 - this.sx, wy = this.my2 - this.sy;
          let ok = false;
          if (l2 > 1e-12) { const tt = (wx * vx + wy * vy) / l2; if (tt >= 0 && tt <= 1) { const cx = wx - tt * vx, cy = wy - tt * vy; ok = cx * cx + cy * cy <= this.tol * this.tol; } }
          if (ok) { this.mx2 = ex; this.my2 = ey; this.mz2 = ez; this.t += r[14]; this.px = ex; this.py = ey; this.pz = ez; return; }
        }
        this._close();
      }
      this.open = true; this.sRow.set(r); this.sx = this.px; this.sy = this.py; this.sz = this.pz; this.mx2 = ex; this.my2 = ey; this.mz2 = ez; this.t = r[14];
      this.sRow[3] = r[3]; this.px = ex; this.py = ey; this.pz = ez; return;
    }
    this._close();
    if (type === T_TOOL || type === T_COLOR || type === T_PAUSE) { const o = this._out(); this.buf.set(r, o); this.lx = r[0]; this.ly = r[1]; this.lz = r[2]; }
    this.px = r[0]; this.py = r[1]; this.pz = r[2];
  }
  finish() { this._close(); this._endLayer(); this._flush(); }
}
