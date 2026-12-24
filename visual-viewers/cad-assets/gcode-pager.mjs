// Per-layer paging for the G-code processor (gcode-processor.mjs): rows are written to one sync-access handle (OPFS in the worker) in layer order, the
// LOD1 overview to a second one; the layer index (offset, count, z, time, per-role time / filament / vertex counts) lives in the processor's small tables.
// Without a handle (no OPFS) rows are kept in memory chunks up to a cap. getWindow() reads one range of layers back with REBASED layer ids.
import { GcodeProcessor, ROW, ROW_BYTES } from './gcode-processor.mjs?v=6d8b5151';
import { parseGcodeBytes, gcodeSniff } from './extra-geometry.mjs?v=039d8c39';

// handle: {read(u8,{at}), write(u8,{at}), truncate(n), close()} (FileSystemSyncAccessHandle shape) or null for memory.
export class RowFile {
  constructor(handle, capRows) { this.h = handle; this.cap = capRows; this.rows = 0; this.chunks = []; }
  append(f32, rows, start) {
    if (start !== this.rows) return false;
    if (this.rows + rows > this.cap) return false;
    if (this.h) this.h.write(new Uint8Array(f32.buffer, f32.byteOffset, rows * ROW_BYTES), { at: start * ROW_BYTES });
    else this.chunks.push(f32.slice(0, rows * ROW));
    this.rows += rows; return true;
  }
  // copy rows [start, start+n) into out (Float32Array) at row offset oo
  read(start, n, out, oo) {
    if (this.h) { this.h.read(new Uint8Array(out.buffer, out.byteOffset + oo * ROW_BYTES, n * ROW_BYTES), { at: start * ROW_BYTES }); return; }
    let pos = 0;
    for (const c of this.chunks) {
      const cn = c.length / ROW, a = Math.max(start, pos), b = Math.min(start + n, pos + cn);
      if (b > a) out.set(c.subarray((a - pos) * ROW, (b - pos) * ROW), (oo + a - start) * ROW);
      pos += cn; if (pos >= start + n) break;
    }
  }
  close() { try { this.h?.close(); } catch {} this.h = null; this.chunks = []; }
}

export class GcodeSession {
  // opts: {fullHandle, lodHandle, fullCap, lodCap, memCapRows}
  constructor(opts = {}) {
    const mem = !opts.fullHandle;
    this.full = new RowFile(opts.fullHandle || null, opts.fullCap ?? (mem ? 1048576 : 60e6));
    this.lodf = new RowFile(opts.lodHandle || null, opts.lodCap ?? (mem ? 524288 : 30e6));
    this.opts = opts; this.proc = null; this.meta = null; this.truncated = false;
  }
  // One parse can feed several consumers: begin(sniff) returns the processor whose onMove / meta go to parseGcodeBytes (opts.meta); end() finishes and returns the gmeta.
  begin(sn) {
    const proc = this.proc = new GcodeProcessor({ printer: sn.printer, head: sn.head, markers: sn.markers, lod: this.opts.lod !== false, lodTol: this.opts.lodTol, bufRows: this.opts.bufRows,
      sink: { full: (f, r, s) => this.full.append(f, r, s), lod: (f, r, s) => this.lodf.append(f, r, s) } });
    if (this.opts.kv) for (const [k, v] of this.opts.kv) proc.kv(String(k).toLowerCase(), String(v));
    return proc;
  }
  end() {
    this.meta = this.proc.finish(); this.truncated = this.proc.fullStored < this.proc.base; this.meta.truncated = this.truncated; return this.meta;
  }
  // Stand-alone run over a gcodeSource() result. onPartial(gmetaPartial) is called about once a second.
  async run(src, stop = () => false, onPartial = null) {
    const sn = await gcodeSniff(src), proc = this.begin({ ...sn });
    if (src.kv) for (const [k, v] of src.kv) proc.kv(String(k).toLowerCase(), String(v));
    let last = performance.now();
    const stp = () => { if (stop()) return true; if (onPartial) { const t = performance.now(); if (t - last > 1000) { last = t; onPartial(proc.gmetaObject(false)); } } return false; };
    await parseGcodeBytes(src, proc.onMove, stp, { printer: sn.printer, meta: proc.meta });
    return this.end();
  }
  layersDone() { return this.proc ? (this.proc.finished ? this.proc.nL : Math.max(0, this.proc.nL - 1)) : 0; }
  // Rows of layers from..to (inclusive, clamped to the finished layers), at most `budget` rows. Full detail for the layers nearest `to`, LOD1 below.
  getWindow(from, to, budget) {
    const p = this.proc, nl = this.layersDone();
    from = Math.max(0, from | 0); to = Math.min(nl - 1, to | 0);
    if (!p || to < from) return { rows: new Float32Array(0), layerBase: from, from, to, rowCount: 0, fullFrom: from, truncated: false };
    const fullOk = i => p.lCnt[i] > 0 && p.lOff[i] + p.lCnt[i] <= this.full.rows;
    const lodN = i => p.lLodN[i] || 1, fullN = i => fullOk(i) ? p.lCnt[i] : lodN(i);
    // prefix sums of the overview size
    let lodSum = 0; for (let i = from; i <= to; i++) lodSum += lodN(i);
    let fullFrom = to + 1, base = from, cost = lodSum, trunc = false;
    if (!p.lod) { fullFrom = from; cost = 0; for (let i = from; i <= to; i++) cost += p.lCnt[i]; }
    else {
      // grow the full-detail part downwards from `to` while the total still fits
      let c = lodSum;
      if (c > budget) { // even the overview is too big: drop the lowest layers
        trunc = true; c = 0; base = to + 1;
        for (let i = to; i >= from; i--) { if (c + lodN(i) > budget) break; c += lodN(i); base = i; }
        if (base > to) base = to;
        fullFrom = to + 1; cost = c;
      } else {
        for (let i = to; i >= from; i--) { const d = fullN(i) - lodN(i); if (!fullOk(i)) { if (c > budget) break; continue; } if (c + d > budget) break; c += d; fullFrom = i; }
        cost = c;
      }
    }
    let total = 0;
    for (let i = base; i <= to; i++) total += (i >= fullFrom && fullOk(i)) ? p.lCnt[i] : lodN(i);
    const rows = new Float32Array(total * ROW), u = new Uint32Array(rows.buffer); let o = 0;
    for (let i = base; i <= to; i++) {
      const useFull = i >= fullFrom && fullOk(i), n = useFull ? p.lCnt[i] : lodN(i);
      if (useFull) this.full.read(p.lOff[i], n, rows, o); else this.lodf.read(p.lLod[i], n, rows, o);
      for (let k = o; k < o + n; k++) u[k * ROW + 13] = i - base;
      o += n;
    }
    return { rows, layerBase: base, from, to, rowCount: total, fullFrom, truncated: trunc };
  }
  close() { this.full.close(); this.lodf.close(); this.proc = null; }
}
