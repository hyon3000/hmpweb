// Several pictures open at once (checklist 4): the list of open documents of one Paint window. Paint itself holds ONE open
// picture; this keeps the others as saved states (paint.documentState / switchDocument) and makes Open, New and "open as
// new document" add a tab instead of replacing the picture. The tab bar is in tabs.mjs; other features (autosave, batch,
// drag between documents) use the same list through docsFor(paint).
import { createDoc } from '../../paint-doc.mjs?v=0';
import { store, mp } from './store.mjs?v=0';

/* ---------- pure helpers (node tests) ---------- */
// Does a saved state have changes that are not saved?
export function isDirtyState(s) {
  const H = s.history, cur = H.index ? H.steps[H.index - 1] : null;
  return cur !== s.savedStep || (H.index === 0 && !!s.trimmed);
}
// Memory a document holds, in pixels (all its layers).
export const pixelsOf = doc => (doc?.layers || []).reduce((n, l) => n + (l.width || 0) * (l.height || 0), 0) || (doc ? doc.width * doc.height : 0);
// Picture size from the first bytes of a file (PNG, JPEG, GIF, BMP, WebP, PSD): { w, h } or null. No decoding.
export function sniffSize(b) {
  const u16 = i => b[i] << 8 | b[i + 1], u32 = i => (b[i] << 24 | b[i + 1] << 16 | b[i + 2] << 8 | b[i + 3]) >>> 0;
  const l16 = i => b[i] | b[i + 1] << 8, l32 = i => (b[i] | b[i + 1] << 8 | b[i + 2] << 16 | b[i + 3] << 24) >>> 0;
  const tag = (i, s) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (b.length < 24) return null;
  if (b[0] === 0x89 && tag(1, 'PNG')) return { w: u32(16), h: u32(20) };
  if (tag(0, 'GIF8')) return { w: l16(6), h: l16(8) };
  if (tag(0, 'BM')) { const w = l32(18), hh = l32(22); return { w, h: hh > 0x7fffffff ? 0x100000000 - hh : hh }; }
  if (tag(0, '8BPS')) return { w: u32(18), h: u32(14) };
  if (tag(0, 'RIFF') && tag(8, 'WEBP')) {
    if (tag(12, 'VP8X')) return { w: 1 + (b[24] | b[25] << 8 | b[26] << 16), h: 1 + (b[27] | b[28] << 8 | b[29] << 16) };
    if (tag(12, 'VP8L')) { const v = l32(21); return { w: 1 + (v & 0x3fff), h: 1 + (v >> 14 & 0x3fff) }; }
    if (tag(12, 'VP8 ')) return { w: l16(26) & 0x3fff, h: l16(28) & 0x3fff };
    return null;
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: u16(i + 7), h: u16(i + 5) };
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      i += 2 + u16(i + 2);
    }
  }
  return null;
}
export async function sniffFile(file) {
  try { return sniffSize(new Uint8Array(await file.slice(0, 262144).arrayBuffer())); } catch { return null; }
}

const registry = new WeakMap();
// The list of documents of a Paint window (made on first use; wraps the window's open/new/close commands once).
export function docsFor(paint) {
  const app = paint.app;
  let d = registry.get(app);
  if (!d) { d = new Docs(paint); registry.set(app, d); d.install(); }
  return d;
}

export class Docs {
  constructor(paint) {
    this.paint = paint; this.app = paint.app; this.tabs = [{ id: 1, state: null }]; this.active = 1; this.nextId = 2;
    this.listeners = new Set(); this.orig = {}; this.one = 32e6; // (one picture's pixel limit of this device, read once)
  }
  // Preferences > Open pictures in tabs (on by default); off: Open and New replace the picture, as in a single-picture Paint
  tabsOn() { return store.get('tabs', true) !== false; }
  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  changed() { for (const f of this.listeners) { try { f(); } catch (e) { console.warn('[paint] tabs', e); } } }
  cur() { return this.tabs.find(t => t.id === this.active); }
  tab(id) { return this.tabs.find(t => t.id === id) || null; }
  info(t) {
    const on = t.id === this.active, s = on ? null : t.state, doc = on ? this.app.doc : s.doc;
    return { id: t.id, active: on, name: on ? this.app.fileName : s.fileName, dirty: on ? !!this.app.dirty : isDirtyState(s), width: doc.width, height: doc.height, layers: doc.layers.length };
  }
  list() { return this.tabs.map(t => this.info(t)); }
  pixelsInUse() { return this.tabs.reduce((n, t) => n + pixelsOf(t.id === this.active ? this.app.doc : t.state?.doc), 0); }
  // Pixels all open pictures may hold together: Preferences > memory budget, else twice what one picture may have.
  budget() { const own = store.get('memoryMp', 0); return own > 0 ? own * 1e6 : this.one * 2; }

  install() {
    const app = this.app, o = this.orig;
    for (const k of ['openDoc', 'confirmDiscard', 'confirmClose', 'openFile', 'newImage']) o[k] = app[k].bind(app);
    Promise.resolve(this.paint.files.maxPixels()).then(n => { if (n > 0) this.one = n; }, () => {});
    app.openDoc = (doc, name, notes) => this.addDoc(doc, name, notes);
    app.confirmDiscard = async () => this.tabsOn() ? true : o.confirmDiscard(); // the open picture goes into a tab, nothing is lost (with tabs switched off Paint asks like before)
    app.openFile = async file => { if (file && !(await this.memoryOk(file.name, await sniffFile(file)))) return; return o.openFile(file); };
    app.newImage = (w, h, bg) => { const ok = this.memoryOk('the new picture', { w, h }); return ok === true ? o.newImage(w, h, bg) : ok.then(v => v && o.newImage(w, h, bg)); };
    // closing Paint asks about every picture with changes, one after the other
    app.confirmClose = async () => {
      await app.commitPending();
      for (const t of [...this.tabs]) {
        if (!this.tab(t.id) || !this.info(t).dirty) continue;
        await this.switchTo(t.id);
        if (!await o.confirmClose()) { app.closing = false; return false; }
      }
      app.closing = true;
      return true;
    };
  }

  // Open / New / drop: the picture goes into a new tab (a blank untouched picture is replaced instead).
  addDoc(doc, name, notes) {
    const app = this.app, t = this.cur();
    if (app.isBlank?.() || !this.tabsOn()) { this.orig.openDoc(doc, name, notes); this.changed(); return; }
    t.state = app.docState();
    const nt = { id: this.nextId++, state: null };
    this.tabs.push(nt); this.active = nt.id;
    this.orig.openDoc(doc, name, notes);
    this.changed();
    { const b = this.budget(), n = this.pixelsInUse(); if (n > b) app.status(`Several pictures are open (${mp(n)} in all). Close the ones you do not need so Paint stays quick.`); }
  }
  // A picture opened only for a batch: always its own tab (never replaces a blank one); dropTemp() takes it away again.
  addTemp(doc, name) {
    const app = this.app;
    this.cur().state = app.docState();
    const nt = { id: this.nextId++, state: null };
    this.tabs.push(nt); this.active = nt.id;
    this.orig.openDoc(doc, name);
    this.changed();
    return nt.id;
  }
  async dropTemp(id) { return this.drop(id); }
  async switchTo(id) {
    if (id === this.active) return true;
    const t = this.tab(id); if (!t?.state) return false;
    const app = this.app;
    await app.commitPending();
    this.cur().state = app.docState();
    const st = t.state; t.state = null; this.active = id;
    await app.setDocState(st);
    this.changed();
    return true;
  }
  // A new blank picture in its own tab (the "+" button).
  async addBlank(w = 800, h = 600, background = [255, 255, 255, 255]) {
    if ((await this.memoryOk('the new picture', { w, h })) !== true) return false;
    await this.app.commitPending();
    this.app.openDoc(createDoc(w, h, { background }), 'Untitled.png');
    this.app.openedAs = 'New picture';
    return true;
  }
  // Closes a picture. With changes it asks Save / Don't save / Cancel; returns false when the person cancelled.
  async close(id) {
    const t = this.tab(id); if (!t) return false;
    const app = this.app;
    if (this.info(t).dirty) {
      await this.switchTo(id);
      const r = await this.paint.dialog('Paint', { body: this.paint.ui.h('p', { class: 'pt-msg', textContent: `Save changes to ${app.fileName}?` }), buttons: [['Save', 'save', { primary: true }], ["Don't save", 'discard'], ['Cancel', 'cancel']] }).result;
      if (r === 'cancel') return false;
      if (r === 'save' && !await app.save()) return false;
    }
    return this.drop(id);
  }
  async drop(id) {
    const app = this.app, k = this.tabs.findIndex(t => t.id === id); if (k < 0) return false;
    const t = this.tabs[k];
    if (this.tabs.length === 1) { // the last picture: a new blank one takes its place
      this.orig.openDoc(createDoc(800, 600, { background: [255, 255, 255, 255] }), 'Untitled.png'); app.openedAs = 'New picture';
      this.changed(); return true;
    }
    this.tabs.splice(k, 1);
    if (id === this.active) {
      const nt = this.tabs[Math.min(k, this.tabs.length - 1)], st = nt.state; nt.state = null; this.active = nt.id;
      await app.commitPending();
      await app.setDocState(st);
    }
    this.changed();
    return true;
  }
  // true at once when there is room (no waiting, so New and Open act as before); else a promise of the person's answer
  memoryOk(name, size) {
    if (!size?.w || !size?.h) return true;
    const incoming = size.w * size.h, total = this.pixelsInUse() + incoming, budget = this.budget();
    if (total <= budget || incoming > this.one) return true; // (one picture that is too big for the device is handled by Paint's own "smaller copy" question)
    const h = this.paint.ui.h;
    return this.paint.dialog('Memory', { body: h('div', { class: 'pt-msg' }, h('p', { textContent: `Opening ${name} (${mp(incoming)}) as well would use a lot of this device's memory: ${mp(total)} in all, and about ${mp(budget)} is comfortable.` }), h('p', { class: 'pt-hint', textContent: 'Paint may become slow, or the browser may run out of memory. You can close a picture you do not need first (the × on its tab) and open this one again.' })), buttons: [['Open anyway', 'ok'], ['Cancel', 'cancel', { primary: true }]] }).result.then(r => r === 'ok');
  }
}
