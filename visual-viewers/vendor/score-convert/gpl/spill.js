// SPDX-License-Identifier: GPL-3.0-or-later
// Per-staff spill store. Most score formats are written staff after staff (all of staff 1, then all of staff 2), while the .hmpscore
// output is measure after measure. To keep memory flat, measures are written to one temporary file per staff (OPFS in a browser worker,
// the system temp folder under Node for tests) and read back in step. Small scores never touch the disk (8 MB in memory first).
import { ConvertError, BAD_FILE } from './common.js';

const memLimit = () => globalThis.HMP_SCORE_SPILL_LIMIT || 8 * 1024 * 1024; // characters kept in memory before moving to disk
const BUF_FLUSH = 64 * 1024;           // per-staff write buffer
const MEM_ONLY_CAP = 192 * 1024 * 1024; // when there is no disk, refuse beyond this (friendly message)

class MemStore {
  constructor() { this.lines = new Map(); this.size = 0; }
  append(i, s) { let a = this.lines.get(i); if (!a) this.lines.set(i, a = []); a.push(s); this.size += s.length; }
  async *read(i) { const a = this.lines.get(i) || []; for (let k = 0; k < a.length; k++) { yield a[k]; a[k] = null; } }
  async close() { this.lines.clear(); }
}

class OpfsStore {
  constructor(dir, name) { this.dir = dir; this.name = name; this.files = new Map(); this.bufs = new Map(); this.enc = new TextEncoder(); }
  static async tryCreate() {
    try {
      const root = await navigator.storage.getDirectory();
      const name = 'hmp-score-spill-' + Math.random().toString(36).slice(2);
      const dir = await root.getDirectoryHandle(name, { create: true });
      const probe = await (await dir.getFileHandle('probe', { create: true })).createSyncAccessHandle(); probe.close();
      return new OpfsStore(root, name);
    } catch { return null; }
  }
  async file(i) {
    let f = this.files.get(i);
    if (!f) {
      const d = await this.dir.getDirectoryHandle(this.name);
      const h = await (await d.getFileHandle('s' + i, { create: true })).createSyncAccessHandle();
      f = { h, len: 0 }; this.files.set(i, f);
    }
    return f;
  }
  async append(i, s) {
    let b = (this.bufs.get(i) || '') + s + '\n';
    if (b.length >= BUF_FLUSH) { await this.flush(i, b); b = ''; }
    this.bufs.set(i, b);
  }
  async flush(i, b) {
    if (!b) return;
    const f = await this.file(i); const bytes = this.enc.encode(b);
    f.h.write(bytes, { at: f.len }); f.len += bytes.length;
  }
  async *read(i) {
    await this.flush(i, this.bufs.get(i)); this.bufs.set(i, '');
    const f = this.files.get(i); if (!f) return;
    f.h.flush();
    const dec = new TextDecoder(); const buf = new Uint8Array(1 << 20);
    let pos = 0, carry = '';
    while (pos < f.len) {
      const n = f.h.read(buf.subarray(0, Math.min(buf.length, f.len - pos)), { at: pos }); if (!n) break; pos += n;
      const s = carry + dec.decode(buf.subarray(0, n), { stream: true });
      let a = 0, k;
      while ((k = s.indexOf('\n', a)) >= 0) { yield s.slice(a, k); a = k + 1; }
      carry = s.slice(a);
    }
  }
  async close() {
    for (const f of this.files.values()) { try { f.h.close(); } catch {} }
    try { await this.dir.removeEntry(this.name, { recursive: true }); } catch {}
  }
}

class NodeStore {
  constructor(fs, path, dir) { this.fs = fs; this.path = path; this.dir = dir; this.fds = new Map(); this.bufs = new Map(); }
  static async tryCreate() {
    if (typeof process === 'undefined' || !process.versions?.node) return null;
    const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
    return new NodeStore(fs, path, fs.mkdtempSync(path.join(os.tmpdir(), 'hmp-score-spill-')));
  }
  fd(i) { let f = this.fds.get(i); if (!f) { f = this.fs.openSync(this.path.join(this.dir, 's' + i), 'w+'); this.fds.set(i, f); } return f; }
  async append(i, s) { let b = (this.bufs.get(i) || '') + s + '\n'; if (b.length >= BUF_FLUSH) { this.fs.writeSync(this.fd(i), b); b = ''; } this.bufs.set(i, b); }
  async *read(i) {
    const b = this.bufs.get(i); if (b) { this.fs.writeSync(this.fd(i), b); this.bufs.set(i, ''); }
    const f = this.fds.get(i); if (f === undefined) return;
    const size = this.fs.fstatSync(f).size; const buf = Buffer.alloc(1 << 20); let pos = 0, carry = '';
    const dec = new TextDecoder();
    while (pos < size) {
      const n = this.fs.readSync(f, buf, 0, Math.min(buf.length, size - pos), pos); if (!n) break; pos += n;
      const s = carry + dec.decode(buf.subarray(0, n), { stream: true });
      let a = 0, k; while ((k = s.indexOf('\n', a)) >= 0) { yield s.slice(a, k); a = k + 1; }
      carry = s.slice(a);
    }
  }
  async close() { for (const f of this.fds.values()) { try { this.fs.closeSync(f); } catch {} } try { this.fs.rmSync(this.dir, { recursive: true, force: true }); } catch {} }
}

export class Spill {
  constructor() { this.store = new MemStore(); this.disk = false; this.peak = 0; }
  async append(staff, line) {
    if (!this.disk && !this.noDisk && this.store.size + line.length > memLimit()) await this.toDisk();
    if (!this.disk) {
      if (this.store.size > MEM_ONLY_CAP) throw new ConvertError('This score is too large to convert in this browser');
      this.store.append(staff, line);
    } else await this.store.append(staff, line);
  }
  async toDisk() {
    const d = (await OpfsStore.tryCreate()) || (await NodeStore.tryCreate());
    if (!d) { this.noDisk = true; return; }
    const old = this.store; this.store = d; this.disk = true;
    for (const [i, arr] of old.lines) for (const s of arr) await d.append(i, s);
    old.lines.clear();
  }
  read(staff) { return this.store.read(staff); }
  close() { return this.store.close(); }
}
