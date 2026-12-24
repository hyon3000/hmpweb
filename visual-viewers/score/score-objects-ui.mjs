// Right-click menu, object chooser and settings popups of the score editor (DOM part; the logic is in score-objects.mjs). MIT.
// Mouse right-click, long press on touch, Menu key / Shift+F10, Enter (or the Properties button) on the selected object.
import { openForm, CLEF_IDS, clefName } from './score-dialogs.mjs?v=5a0a45b9';
import { BARS } from './score-model.mjs?v=ea6c3712';
import { keyQ } from './score-controls.mjs?v=132fbd1f';
import { pickObjects, objSpec, CTL_KINDS, visLevel, setVisible, canHide, eventLabel } from './score-objects.mjs?v=5ab1e471';
import { parseText } from './score-accidentals.mjs?v=d8381332';

const CSS = 'position:absolute;z-index:20;min-width:210px;max-width:min(320px,92vw);background:#262a31;color:#eee;border:1px solid #778;border-radius:6px;padding:4px;box-shadow:0 4px 18px rgba(0,0,0,.5);font:13px system-ui,sans-serif';
const ITEM = 'display:block;width:100%;text-align:left;padding:5px 10px;margin:1px 0;background:transparent;color:inherit;border:0;border-radius:3px;cursor:pointer;font:inherit';

export function mountObjectsUi(X) {
  const ed = () => X.ed(), wrap = X.wrap; let menu = null, bound = false, lp = null;
  const closeMenu = (focus = true) => { if (menu) { menu.remove(); menu = null; if (focus) X.canvas()?.focus(); } };
  // ------------------------------------------------------------------ settings popup
  async function runSpec(spec, o = {}) {
    let values = spec.values;
    for (;;) {
      const hint = document.createElement('p'); hint.className = 'se-dim'; hint.style.cssText = 'margin:4px 12px;font-weight:600';
      const p = openForm(X.dlg, { title: spec.title, note: spec.note, fields: spec.fields, values, ok: 'OK', live: patch => { if (patch && spec.hint) hint.textContent = spec.hint({ ...values, ...patch }); } });
      if (spec.hint) { hint.textContent = spec.hint(values); X.dlg.querySelector('dialog.se-dlg:last-of-type .se-dlg-body')?.before(hint); }
      const r = await p; if (!r || !Object.keys(r).length) return false;
      const err = spec.check && spec.check(r); if (err) { X.say(err); values = { ...values, ...r }; continue; }
      await X.run(() => spec.apply(r)); X.say((o.done || 'Changed.') + ' You can undo it with Ctrl+Z.'); return true;
    }
  }
  const select = obj => { if (obj.kind === 'barline') { ed().selectBarLine(obj.m); return; } if (obj.key) { const e = ed(); if (!e.sel.has(obj.key)) e.select([obj.key]); } };
  // ------------------------------------------------------------------ one properties entry point per kind
  async function openProps(obj) {
    const e = ed(); if (!e) return; select(obj);
    if (obj.kind === 'event') { const ev = e.eventAt(obj.ref); if (ev && CTL_KINDS.has(ev.t)) { await X.ctl.editMark({ ev, ref: obj.ref, key: obj.key }); return; } }
    const spec = objSpec(e, obj); if (spec) { await runSpec(spec); return; }
    if (obj.kind === 'staff') { e.setCursor(e.cur.m, obj.s, 0, 0); await X.openStaff(); return; }
    if (obj.kind === 'measure') { e.setCursor(obj.m, obj.s, e.cur.v, 0); await X.openMeasure(); return; }
    if (obj.kind === 'clef') { const cur = e.state(obj.m).clefs[obj.s]; const r = await openForm(X.dlg, { title: 'Clef from measure ' + (obj.m + 1), fields: [{ k: 'clef', l: 'Clef', t: 'select', opts: CLEF_IDS.map(c => [c, clefName(c)]) }], values: { clef: cur } }); if (r && r.clef) { e.setCursor(obj.m, obj.s, 0, 0); await X.run(() => e.setAttr('clef', r.clef, obj.m)); X.say('Clef changed. You can undo it with Ctrl+Z.'); } return; }
    if (obj.kind === 'barline') {
      const M = e.M(obj.m), values = { bar: M.bar || '', rs: M.rs, rep: M.rep, end: M.end, endt: M.endt, endc: M.endc };
      const r = await openForm(X.dlg, { title: 'Bar line at the end of measure ' + (obj.m + 1), note: 'Kind of bar line, repeats and endings (voltas) of this measure.', fields: [{ k: 'bar', l: 'Bar line', t: 'select', opts: [['', 'Single'], ...BARS.map(b => [b, b])] }, { k: 'rs', l: 'Repeat starts at the beginning of this measure', t: 'check' }, { k: 'rep', l: 'A repeat plays this many times', t: 'number', min: 2, max: 20 }, { k: 'end', l: 'Ending (volta) numbers, e.g. 1 or 1 2', t: 'list', num: true }, { k: 'endt', l: 'Ending text (e.g. 1.-3.)' }, { k: 'endc', l: 'Ending without a closing hook', t: 'check' }], values });
      if (r && Object.keys(r).length) { const p = { ...r }; if ('bar' in p && !p.bar) p.bar = null; await X.run(() => e.setMeasure(obj.m, p)); X.say('Bar line changed. You can undo it with Ctrl+Z.'); } return;
    }
    if (obj.kind === 'key' || obj.kind === 'time' || obj.kind === 'tempo') return attrDialog(obj);
  }
  async function attrDialog(obj) {
    const e = ed(), M = e.M(obj.m), st = e.state(obj.m), c = { key: 'k', time: 't', tempo: 'p' }[obj.kind], hv = new Set(M.hv || []);
    const ev = obj.kind === 'key' ? { t: 'key', ks: st.ks, ...(M.ka ? { ka: M.ka } : {}) } : obj.kind === 'time' ? { t: 'time', ts: st.ts, ...(M.tsd ? { tsd: M.tsd } : {}), ...(M.tsa ? { tsa: M.tsa } : {}) } : { t: 'tempo', bpm: st.tmp, ...(M.tmpb ? { base: M.tmpb } : {}), ...(M.tmpd ? { bd: M.tmpd } : {}), ...(M.tmpt ? { txt: M.tmpt } : {}) };
    const nv = await X.ctl.askEvent(obj.kind, { ...X.ctl.SPECS[obj.kind].toValues(ev), vis: hv.has(c) ? undefined : 1 }, { ok: 'Change', title: X.ctl.SPECS[obj.kind].title + ' from measure ' + (obj.m + 1), visible: true }); if (!nv) return;
    if (nv.hid) hv.add(c); else hv.delete(c);
    const p = obj.kind === 'key' ? { ks: nv.ks, ka: nv.ka } : obj.kind === 'time' ? { ts: nv.ts, tsd: nv.tsd, tsa: nv.tsa } : { tmp: nv.bpm, tmpt: nv.txt, tmpb: nv.base, tmpd: nv.bd };
    p.hv = [...hv]; await X.run(() => e.setMeasureAttrs(obj.m, p)); X.say('Changed from measure ' + (obj.m + 1) + ' on. You can undo it with Ctrl+Z.');
  }
  // ------------------------------------------------------------------ the menu
  function item(label, fn, o = {}) { const b = document.createElement('button'); b.type = 'button'; b.setAttribute('role', 'menuitem'); b.style.cssText = ITEM; b.textContent = label; if (o.disabled) { b.disabled = true; b.style.opacity = '.45'; } b.onclick = () => { closeMenu(false); fn(); }; b.onmouseenter = () => b.focus(); b.onfocus = () => { b.style.background = '#3a4a66'; }; b.onblur = () => { b.style.background = 'transparent'; }; return b; }
  const head = t => { const d = document.createElement('div'); d.textContent = t; d.style.cssText = 'padding:4px 10px;color:#9bd;font-weight:600'; return d; };
  function similar(obj) {
    const e = ed(), H = X.hits(), me = e.eventAt(obj.ref); if (!me) return; const same = ev => ev && ev.k === me.k && (me.k !== 'o' || ev.t === me.t) && (me.k !== 'n' && me.k !== 'c' && me.k !== 'r' || ev.d === me.d);
    const keys = [...H.events, ...(H.marks || [])].filter(h => same(e.eventAt([h.m, h.s, h.v, h.i]))).map(h => h.key); e.select(keys); X.say(keys.length + ' similar object(s) selected (the ones on screen).');
  }
  function actions(obj) {
    const e = ed(); menu.textContent = ''; menu.append(head(obj.label));
    menu.append(item('Properties…', () => openProps(obj)));
    if (obj.kind === 'barline') menu.append(item('Delete bar line', () => { e.selectBarLine(obj.m); X.run(() => e.deleteBarLine(obj.m)); }));
    if (obj.ref) {
      const sep = document.createElement('hr'); sep.style.cssText = 'border:0;border-top:1px solid #556;margin:3px 0'; menu.append(sep);
      menu.append(item('Cut', () => { select(obj); X.cut(); }), item('Copy', () => { select(obj); X.copy(); }), item('Paste', () => X.paste()), item('Delete', () => { select(obj); X.run(() => e.deleteSelection()); }));
    }
    if (canHide(obj)) {
      const lv = visLevel(e, obj), sep = document.createElement('hr'); sep.style.cssText = 'border:0;border-top:1px solid #556;margin:3px 0'; menu.append(sep);
      if (lv) menu.append(item('Show (make visible)', () => X.run(() => setVisible(e, obj, 0)).then(() => X.say('Visible again.'))));
      else { menu.append(item('Hide', () => X.run(() => setVisible(e, obj, 1)).then(() => X.say('Hidden in the reading view. Use Show hidden to see it in grey.')))); if (obj.kind === 'head' || obj.kind === 'stem') menu.append(item('Hide and mute', () => X.run(() => setVisible(e, obj, 2)).then(() => X.say('Hidden and silent.')))); }
    }
    if (obj.ref) menu.append(item('Select similar', () => similar(obj)));
    menu.querySelector('button')?.focus();
  }
  function chooser(cands) {
    menu.textContent = ''; menu.append(head('Which object?'));
    for (const o of cands) { const b = item(o.label, () => { openMenuFor([o], null); }, {}); b.onclick = () => { select(o); X.schedule(); actions(o); }; menu.append(b); }
    menu.querySelector('button')?.focus();
  }
  function openMenuFor(cands, pos) {
    closeMenu(false); if (!cands.length) return false;
    menu = document.createElement('div'); menu.setAttribute('role', 'menu'); menu.setAttribute('aria-label', 'Object settings'); menu.style.cssText = CSS; wrap.append(menu);
    if (cands.length === 1) { select(cands[0]); actions(cands[0]); } else chooser(cands);
    if (pos) { const w = wrap.getBoundingClientRect(); menu.style.left = Math.max(2, Math.min(pos.x, w.width - menu.offsetWidth - 4)) + 'px'; menu.style.top = Math.max(2, Math.min(pos.y, w.height - menu.offsetHeight - 4)) + 'px'; }
    return true;
  }
  const env = () => ({ hits: X.hits(), ed: ed(), sp: X.sp() });
  function openAt(x, y) { const e = ed(); if (!e) return false; const c = pickObjects(env(), x, y); X.schedule(); return openMenuFor(c, { x, y }); }
  // the selected object (keyboard): note -> its heads and stem as a list, anything else directly
  function openForSelection() {
    const e = ed(); if (!e || e.sel.size !== 1) return false; const key = [...e.sel][0], H = X.hits(), h = [...H.events, ...(H.marks || [])].find(q => q.key === key); if (!h) return false;
    const ref = key.split(':').map(Number), ev = e.eventAt(ref); if (!ev) return false; const cands = [];
    if (ev.k === 'n' || ev.k === 'c') { const n = ev.k === 'n' ? 1 : ev.p.length; for (let k = 0; k < n; k++) cands.push({ kind: 'head', label: 'Notehead ' + parsePitchLabel(ev, k), ref, head: k, m: ref[0], s: ref[1], key }); cands.push({ kind: 'stem', label: 'Note', ref, m: ref[0], s: ref[1], key }); }
    else if (ev.k === 'r') cands.push({ kind: 'stem', label: 'Rest', ref, m: ref[0], s: ref[1], key });
    else cands.push({ kind: 'event', label: eventLabel(ev), ref, m: ref[0], s: ref[1], key });
    return openMenuFor(cands, { x: Math.max(4, h.x), y: Math.max(4, (h.y1 ?? 20) + 4) });
  }
  const parsePitchLabel = (ev, k) => { const p = ev.k === 'n' ? ev.p : ev.p[k]; return parseText(p) ? p : p; };
  // ------------------------------------------------------------------ events
  function bind() {
    if (bound) return; bound = true; const w = wrap, cap = { capture: true };
    const local = e => { const c = X.canvas(), r = c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    w.addEventListener('contextmenu', e => {
      const c = X.canvas(); if (!c || e.target !== c || !ed() || X.busy()) return; e.preventDefault(); e.stopPropagation(); const p = local(e); openAt(p.x, p.y);
    }, cap);
    w.addEventListener('pointerdown', e => {
      if (menu && !menu.contains(e.target)) closeMenu(false);
      const c = X.canvas(); if (!c || e.target !== c || e.pointerType !== 'touch' || !ed() || X.busy()) return; const p = local(e); lp = { id: e.pointerId, x: e.clientX, y: e.clientY, t: setTimeout(() => { lp = null; openAt(p.x, p.y); }, 600) };
    }, cap);
    const cancel = e => { if (lp && (e.type !== 'pointermove' || Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 8)) { clearTimeout(lp.t); lp = null; } };
    w.addEventListener('pointermove', cancel, cap); w.addEventListener('pointerup', cancel, cap); w.addEventListener('pointercancel', cancel, cap);
    w.addEventListener('keydown', e => {
      if (menu) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(); return; }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); const bs = [...menu.querySelectorAll('button:not(:disabled)')], i = bs.indexOf(document.activeElement); bs[(i + (e.key === 'ArrowDown' ? 1 : bs.length - 1)) % bs.length]?.focus(); return; }
        if (e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); }
        return;
      }
      if (e.target !== X.canvas() || !ed()) return;
      if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) { e.preventDefault(); e.stopPropagation(); if (!openForSelection()) { const H = X.hits(), c = H.caret; if (c && !openAt(c.x, c.y + 8)) X.say('Select an object first (click it), then press the Menu key.'); else if (!c) X.say('Select an object first (click it), then press the Menu key.'); } return; }
      // Enter keeps its normal job (next bar); the menu keys are ContextMenu and Shift+F10 above, right-click and long-press
    }, cap);
    attach();
  }
  // the one document-level listener: closes the menu on a click elsewhere; removable (dispose on panel close, attach again on open)
  const outside = e => { if (menu && !menu.contains(e.target)) closeMenu(false); };
  let attached = false;
  function attach() { if (!attached) { document.addEventListener('pointerdown', outside, true); attached = true; } }
  function dispose() { if (attached) { document.removeEventListener('pointerdown', outside, true); attached = false; } closeMenu(false); if (lp) { clearTimeout(lp.t); lp = null; } }
  bind();
  return { attach, dispose, isAttached: () => attached, openAt, openForSelection, openProps, closeMenu, props: () => { if (!openForSelection()) X.say('Select an object first: click a note, rest or mark, then press Properties.'); } };
}
export { keyQ };
