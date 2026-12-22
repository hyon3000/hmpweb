/* HMP audio editors: "Applied effects" side panel (a non-destructive-feeling step list).
 * Every effect or edit is recorded as a step (name, settings, range, how it changed the timeline). Removing or bypassing a step rolls the
 * sound back to just before it (using the editor's own undo history, disk-backed in the long editor) and re-applies the later steps with their
 * ranges moved so they still point at the same audio. Used by hmp-audio-edit.js and hmp-audio-long.js.
 *   const log = HmpAudioOpLog.attach(host)   host = { dlg, mainSel, sr(), say(t), depth(), undoStep(), replay(op,a,b), frames(),
 *      getMarks(), setMarks(m), lock(b), refresh(), draw(), name(id) }
 *   log.record({ kind, recipe, a, b, whole, map, fixed }) after an applied step; log.snapshot()/log.restore(ops) for undo/redo history. */
(() => {
  'use strict';
  const D = globalThis.HmpAudioDsp;
  const css = document.createElement('style');
  css.textContent = `.ol-wrap{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-rows:minmax(0,1fr) auto;flex:1;min-height:0;min-width:0}
.ol-wrap>*:first-child{grid-area:1/1;min-width:0;min-height:0}
.ol-panel{grid-area:1/2/3/3;width:240px;display:flex;flex-direction:column;background:#20242b;border-left:1px solid #3a4150;min-height:0;font-size:13px;color:#e6e6e6}
.ol-head{display:flex;align-items:center;gap:6px;padding:6px 8px;background:#262a31;border-bottom:1px solid #3a4150}
.ol-head b{flex:1;font-size:13px}.ol-count{color:#9aa;font-size:12px}
.ol-chev{padding:1px 7px!important;line-height:1.2}
.ol-list{list-style:none;margin:0;padding:4px;overflow:auto;flex:1;min-height:0}
.ol-row{display:grid;grid-template-columns:22px 1fr auto auto;gap:2px 4px;align-items:center;padding:4px;border:1px solid transparent;border-radius:4px;cursor:pointer}
.ol-row:hover{background:#2a2f38}.ol-row.sel{background:#27385c;border-color:#58f}.ol-row.off .ol-txt{opacity:.5;text-decoration:line-through}
.ol-idx{color:#9aa;text-align:right;font-variant-numeric:tabular-nums}
.ol-txt{min-width:0}.ol-txt b{display:block;font-weight:600;overflow-wrap:anywhere}.ol-txt small{display:block;color:#9ab;font-size:11px}
.ol-txt .ol-note{color:#fc6}
.ol-row button{padding:2px 5px!important;background:transparent!important;border-color:transparent!important;cursor:pointer;line-height:0}
.ol-row button:hover,.ol-row button:focus-visible{background:#3a4150!important;border-color:#556!important}
.ol-row svg{width:16px;height:16px;fill:none;stroke:#cde;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.ol-empty{margin:8px;color:#9aa;font-size:12px}
.ol-panel.collapsed{width:34px}.ol-panel.collapsed .ol-head b,.ol-panel.collapsed .ol-count,.ol-panel.collapsed .ol-list,.ol-panel.collapsed .ol-empty{display:none}
.ol-panel.collapsed .ol-head{padding:6px 4px;justify-content:center}
.ol-wrap.ol-has-side>.ol-side{grid-area:1/2/3/3;width:340px;max-width:44vw;overflow:hidden;border-left:1px solid #3a4150;background:#20242b;display:flex;flex-direction:column;gap:8px;padding:6px;box-sizing:border-box;max-height:none!important;min-height:0}
.ol-side>details,.ol-side>.al-pop{flex:1 1 auto;min-height:140px;overflow:auto;min-width:0}.ol-side .ol-panel.ol-docked{grid-area:auto;width:auto;flex:none;border:1px solid #3a4150;border-radius:6px;max-height:none}.ol-side .ol-panel.ol-docked .ol-list{flex:none;max-height:20vh}
.ol-side .ol-panel.ol-docked.collapsed{width:auto;max-height:none}.ol-side .ol-panel.ol-docked.collapsed .ol-head b,.ol-side .ol-panel.ol-docked.collapsed .ol-count{display:inline}.ol-side .ol-panel.ol-docked.collapsed .ol-head{justify-content:flex-start;padding:6px 8px}
@media (max-width:700px){.ol-wrap.ol-has-side>.ol-side{grid-area:3/1;width:auto;max-width:none;border-left:0;border-top:1px solid #3a4150;overflow:visible}.ol-side>details,.ol-side>.al-pop{overflow:visible;flex:none}.ol-side .ol-panel.ol-docked{max-height:none}}
.ol-toast{position:absolute;right:12px;bottom:56px;z-index:5;background:#101216;border:1px solid #58f;border-radius:6px;padding:6px 10px;display:flex;gap:10px;align-items:center;max-width:min(420px,90vw);box-shadow:0 4px 14px #0008}
.ol-toast[hidden]{display:none}.ol-toast button{padding:2px 9px;background:#3a4150;color:#fff;border:1px solid #556;border-radius:3px;cursor:pointer}
@media (max-width:700px){#dlg-audio-long[open],#dlg-audio-editor[open]{overflow-y:auto!important}.ol-wrap{flex:none;min-height:460px}.ol-wrap{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr) auto auto}.ol-wrap>*:first-child{grid-area:1/1}.ol-panel{grid-area:3/1;width:auto;max-height:40vh;border-left:0;border-top:1px solid #3a4150}.ol-panel.collapsed{width:auto;max-height:none}
.ol-panel.collapsed .ol-head b,.ol-panel.collapsed .ol-count{display:inline}.ol-panel.collapsed .ol-head{justify-content:flex-start;padding:6px 8px}}`;
  document.head.appendChild(css);

  const ICON = {
    eye: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M1.5 12S5.5 5 12 5s10.5 7 10.5 7-4 7-10.5 7S1.5 12 1.5 12z"/><circle cx="12" cy="12" r="3"/></svg>',
    eyeOff: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.1A10.7 10.7 0 0 1 12 5c6.5 0 10.5 7 10.5 7a17 17 0 0 1-3.2 3.9M6.6 6.7A17 17 0 0 0 1.5 12S5.5 19 12 19a10 10 0 0 0 4.1-.9"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>',
    trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  };
  const fmtT = s => globalThis.HmpAudioDsp.formatClock(s, 1, { padMinutes: true });   // hmp-audio-dsp.js: the one time label
  const clone = o => ({ ...o, recipe: o.recipe, map: o.map ? JSON.parse(JSON.stringify(o.map)) : null });
  let idSeq = 0;

  // ------------------------------------------------ timeline maps (how a step moved the sound in time)
  // map = { at, removed, added }: samples [at, at+removed) were replaced by `added` samples.   map = { crop: [a, b] }: only [a, b) was kept.
  const fwd = (m, p, isEnd) => { // position before the step -> after it
    if (!m) return p; if (m.crop) return Math.max(0, Math.min(m.crop[1] - m.crop[0], p - m.crop[0]));
    if (p <= m.at) return p; if (p >= m.at + m.removed) return p - m.removed + m.added;
    return m.removed ? Math.round(m.at + (p - m.at) * m.added / m.removed) : m.at;
  };
  const inv = (m, q, isEnd) => { // position after the step -> before it
    if (!m) return q; if (m.crop) return q + m.crop[0];
    const edge = m.at + m.added; if (isEnd ? q > edge : q >= edge) return q - m.added + m.removed;
    if (q <= m.at) return q; return m.added ? Math.round(m.at + (q - m.at) * m.removed / m.added) : m.at;
  };
  const movePoints = (op, f) => { // move every position stored in a step through f(position, isEnd)
    if (!op.whole) { op.a = f(op.a, false); op.b = Math.max(op.a, f(op.b, true)); }
    if (op.map) { if (op.map.crop) op.map.crop = [f(op.map.crop[0], false), Math.max(f(op.map.crop[0], false), f(op.map.crop[1], true))]; else if (op.map.at != null) { const s = f(op.map.at, false), e = f(op.map.at + op.map.removed, true); op.map.at = s; op.map.removed = Math.max(0, e - s); } }
    if (op.recipe && op.recipe.at != null) op.recipe = { ...op.recipe, at: f(op.recipe.at, false) };
  };

  // ------------------------------------------------ friendly names
  function describe(op, sr) {
    const r = op.recipe || {}, p = r.params || {}, dur = (op.b - op.a) / sr, num = v => Math.abs(v) >= 10 ? String(Math.round(v * 10) / 10) : String(Math.round(v * 100) / 100), E = r.effect && D?.EFFECTS?.[r.effect];
    if (r.t === 'effect' && E) {
      const cvs = E.params.filter(q => q.type === 'curve' && !q.always && Array.isArray(p[q.id]) && p[q.id].length); // curves drawn in "Change over time"
      if (cvs.length) { const nouns = [...new Set(cvs.map(q => q.noun || 'setting'))]; return E.name.replace(/\s*\(.*\)$/, '').replace(/\s*\/.*$/, '') + ': ' + nouns.join(' and ') + ' ' + (nouns.length > 1 ? 'change' : 'changes') + ' over time'; }
      switch (r.effect) {
        case 'amplify': return 'Amplify ' + (p.db > 0 ? '+' : '') + num(p.db) + ' dB';
        case 'normalize': return 'Normalize to ' + num(p.target) + (p.mode === 'lufs' ? ' LUFS' : p.mode === 'rms' ? ' dB (average)' : ' dB');
        case 'fadeIn': return 'Fade in ' + dur.toFixed(1) + ' s';
        case 'fadeOut': return 'Fade out ' + dur.toFixed(1) + ' s';
        case 'eq': { const n = (p.points || []).length; return 'EQ: ' + n + ' point' + (n === 1 ? '' : 's'); }
        case 'geq': { let n = 0; for (let i = 0; i < 10; i++) if (Math.abs(p['b' + i]) > 0.01) n++; return 'EQ: ' + n + ' band' + (n === 1 ? '' : 's'); }
        case 'peq': { let n = 0; for (let i = 1; i <= 4; i++) if (p['t' + i] && p['t' + i] !== 'off') n++; return 'EQ: ' + n + ' band' + (n === 1 ? '' : 's'); }
        case 'reverb': return 'Reverb ' + num(p.mix) + '%';
        case 'echo': return 'Echo';
        case 'reverse': return 'Reverse';
        case 'expr': return 'Formula effect';
      }
      const n = E.params.find(q => q.type === 'num'); return E.name.replace(/\s*\(.*\)$/, '') + (n && p[n.id] != null ? ' ' + num(p[n.id]) + (n.unit ? ' ' + n.unit : '') : '');
    }
    const at = (op.a / sr);
    switch (r.t) {
      case 'cut': return 'Cut ' + fmtT(op.a / sr) + '-' + fmtT(op.b / sr);
      case 'delete': return 'Delete ' + fmtT(op.a / sr) + '-' + fmtT(op.b / sr);
      case 'paste': return 'Paste at ' + fmtT(at);
      case 'mixpaste': return 'Mix in at ' + fmtT(at);
      case 'silence': return 'Make silent';
      case 'insertSilence': return 'Insert silence ' + ((r.n || 0) / sr).toFixed(1) + ' s';
      case 'crop': return 'Keep only ' + fmtT(op.a / sr) + '-' + fmtT(op.b / sr);
      case 'duplicate': return 'Duplicate';
      case 'generate': return 'Made sound ' + ((r.n || 0) / sr).toFixed(1) + ' s';
      case 'silences': return 'Shorten silences';
      case 'whole': return r.label || 'Change whole sound';
    }
    return r.label || 'Edit';
  }

  function attach(host) {
    const ctl = { ops: [], marks: [], sel: -1, working: false };
    const dlg = host.dlg, main = dlg.querySelector(host.mainSel);
    const wrap = document.createElement('div'); wrap.className = 'ol-wrap'; main.before(wrap); wrap.append(main);
    const panel = document.createElement('aside'); panel.className = 'ol-panel'; panel.setAttribute('aria-label', 'Applied effects');
    panel.innerHTML = `<div class="ol-head"><button class="ol-chev" type="button" aria-expanded="true" title="Show or hide the list of applied effects" aria-label="Show or hide the list of applied effects"></button><b>Applied effects</b><span class="ol-count"></span></div><ol class="ol-list" aria-label="Applied effects, in order"></ol><p class="ol-empty">Nothing yet. Every effect or edit you apply will be listed here. You can switch one off or remove it later, even after other steps.</p>`;
    const side = host.sideSel ? dlg.querySelector(host.sideSel) : null;
    if (side) { side.classList.add('ol-side'); wrap.classList.add('ol-has-side'); wrap.append(side); side.append(panel); panel.classList.add('ol-docked'); } else wrap.append(panel);
    ctl.side = side;
    const toast = document.createElement('div'); toast.className = 'ol-toast'; toast.hidden = true; toast.setAttribute('role', 'status'); dlg.append(toast);
    const list = panel.querySelector('.ol-list'), chev = panel.querySelector('.ol-chev');
    const setCollapsed = c => { panel.classList.toggle('collapsed', c); chev.textContent = panel.classList.contains('ol-docked') ? (c ? '▸' : '▾') : (c ? '◀' : '▶'); chev.setAttribute('aria-expanded', String(!c)); try { localStorage.setItem('hmp-oplog-collapsed', c ? '1' : ''); } catch { } };
    chev.onclick = () => { setCollapsed(!panel.classList.contains('collapsed')); host.refresh(); };
    let c0 = false; try { c0 = !!localStorage.getItem('hmp-oplog-collapsed'); } catch { } setCollapsed(c0);
    if (matchMedia('(max-width:700px)').matches && !c0) setCollapsed(true);

    let toastTimer = 0;
    const showToast = (text, undoFn) => {
      clearTimeout(toastTimer); toast.textContent = ''; const s = document.createElement('span'); s.textContent = text; toast.append(s);
      if (undoFn) { const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Undo'; b.onclick = () => { toast.hidden = true; undoFn(); }; toast.append(b); }
      toast.hidden = false; toastTimer = setTimeout(() => { toast.hidden = true; }, 9000);
    };

    // current-timeline range of step i (moved forward through the later steps that are on)
    function curRange(i) {
      const op = ctl.ops[i]; if (op.whole) return [0, host.frames()];
      let a = op.a, b = op.b; for (let j = i + 1; j < ctl.ops.length; j++) { const o = ctl.ops[j]; if (o.enabled && o.map) { a = fwd(o.map, a, false); b = fwd(o.map, b, true); } }
      return [a, Math.max(a, b)];
    }
    ctl.wrap = wrap; ctl.highlight = () => (ctl.sel >= 0 && ctl.ops[ctl.sel]) ? curRange(ctl.sel) : null;
    ctl.paint = (g, sx, top, h) => {
      if (ctl.sel < 0 || !ctl.ops[ctl.sel] || panel.classList.contains('collapsed') && false) return; const [a, b] = curRange(ctl.sel); const x0 = sx(a), x1 = sx(b);
      g.save(); g.fillStyle = 'rgba(255,215,64,.20)'; g.fillRect(x0, top, Math.max(2, x1 - x0), h - top); g.fillStyle = '#fd4'; g.fillRect(x0, top, 1, h - top); g.fillRect(x1 - 1, top, 1, h - top); g.restore();
    };

    function render() {
      list.textContent = ''; const n = ctl.ops.length, sr = host.sr();
      panel.querySelector('.ol-count').textContent = n ? '(' + n + ')' : ''; panel.querySelector('.ol-empty').hidden = n > 0;
      ctl.ops.forEach((op, i) => {
        const li = document.createElement('li'); li.className = 'ol-row' + (op.enabled ? '' : ' off') + (i === ctl.sel ? ' sel' : ''); li.tabIndex = 0; li.dataset.i = i; li.dataset.id = op.id;
        const [a, b] = curRange(i), rng = op.whole ? 'Whole sound' : fmtT(a / sr) + ' \u2013 ' + fmtT(b / sr);
        li.innerHTML = '<span class="ol-idx"></span><div class="ol-txt"><b></b><small class="ol-range"></small><small class="ol-note"></small></div><button type="button" class="ol-eye"></button><button type="button" class="ol-del"></button>';
        li.querySelector('.ol-idx').textContent = i + 1; li.querySelector('b').textContent = op.name + (op.enabled ? '' : ' (off)'); li.querySelector('.ol-range').textContent = rng;
        li.querySelector('.ol-note').textContent = op.note || '';
        const eye = li.querySelector('.ol-eye'), del = li.querySelector('.ol-del'); eye.innerHTML = op.enabled ? ICON.eye : ICON.eyeOff; del.innerHTML = ICON.trash;
        const el = op.enabled ? 'Turn this step off for now' : 'Turn this step back on'; eye.title = eye.ariaLabel = el; del.title = del.ariaLabel = 'Remove this step as if it never happened';
        eye.onclick = e => { e.stopPropagation(); void ctl.toggle(i); }; del.onclick = e => { e.stopPropagation(); void ctl.remove(i); };
        li.onclick = () => { ctl.sel = ctl.sel === i ? -1 : i; render(); host.draw(); }; li.onkeydown = e => { if (e.target !== li) return; if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); li.click(); } else if (e.key === 'Delete') { e.preventDefault(); void ctl.remove(i); } };
        list.append(li);
      });
      const s = list.querySelector('.sel'); s?.scrollIntoView?.({ block: 'nearest' });
    }
    ctl.render = render;
    ctl.snapshot = () => ctl.ops;
    ctl.restore = ops => { ctl.ops = ops || []; if (ctl.sel >= ctl.ops.length) ctl.sel = -1; render(); };
    ctl.reset = () => { ctl.ops = []; ctl.marks = []; ctl.sel = -1; render(); };
    ctl.trimmed = n => { for (const o of ctl.ops) o.depth0 -= n; for (const m of ctl.marks) { m.depthBase -= n; m.depthAfter -= n; } };
    ctl.record = d => {
      if (ctl.working) { ctl.lastRec = d; return null; }
      const sr = host.sr(), op = { id: ++idSeq, enabled: true, depth0: host.depth() - 1, whole: false, map: null, fixed: false, note: '', ...d }; op.name = describe(op, sr);
      ctl.ops = [...ctl.ops, op]; ctl.marks = []; render(); return op;
    };

    // ------------------------------------------------ rebuild: roll back to just before step k, apply the new list from there
    async function rebuild(newOps, k, depthBase, label, markMap) {
      const before = ctl.ops.map(clone), marks0 = host.getMarks(), f0 = host.frames();
      const play = async (list, from) => {
        for (let i = from; i < list.length; i++) {
          const op = list[i]; ctl.ops = list.slice(0, i); op.depth0 = host.depth();
          if (!op.enabled) { continue; }
          const a = op.whole ? 0 : Math.max(0, Math.min(host.frames(), op.a)), b = op.whole ? host.frames() : Math.max(a, Math.min(host.frames(), op.b));
          host.say('Re-applying step ' + (i + 1) + ' of ' + list.length + ': ' + op.name + '…');
          const res = await host.replay(op, a, b); if (!res) return i + 1;
          if (res.map !== undefined) op.map = res.map;
        }
        return 0;
      };
      host.lock(true); ctl.working = true; let failed = 0, err = '';
      try {
        await host.rollbackTo(depthBase);
        failed = await play(newOps, k);
        if (failed) { err = 'Step ' + failed + ' could not be applied again.'; await host.rollbackTo(depthBase); const back = before.map(clone); const f2 = await play(back, k); ctl.ops = f2 ? before : back; if (!f2) ctl.ops = back; }
        else ctl.ops = newOps;
      } catch (e) { err = e?.message || 'Something went wrong.'; failed = -1; }
      finally { host.lock(false); ctl.working = false; }
      if (failed) { host.say('Nothing was changed. ' + err); showToast('That step could not be removed, so nothing was changed.'); render(); host.refresh(); return false; }
      if (markMap && markMap.map) { const f = markMap.dir === 'inv' ? (p, e) => inv(markMap.map, p, e) : (p, e) => fwd(markMap.map, p, e); host.setMarks({ markers: marks0.markers.map(m => ({ ...m, pos: f(m.pos, false) })), regions: marks0.regions.map(r => ({ ...r, start: f(r.start, false), end: Math.max(f(r.start, false), f(r.end, true)) })), loop: marks0.loop ? { start: f(marks0.loop.start, false), end: f(marks0.loop.end, true) } : null }); } else host.setMarks(marks0);
      ctl.sel = Math.min(ctl.sel, ctl.ops.length - 1);
      return { before, k, depthBase };
    }

    function rebased(k, dir) { // copy of the list with later steps moved through step k's map (dir: 'out' when k stops counting, 'in' when it counts again)
      const out = ctl.ops.map(clone), K = out[k], notes = [];
      for (let j = k + 1; j < out.length; j++) {
        const op = out[j]; op.note = '';
        if (!K.map) continue;
        const wasLen = op.b - op.a; movePoints(op, dir === 'out' ? (p, e) => inv(K.map, p, e) : (p, e) => fwd(K.map, p, e));
        if (dir === 'out' && !op.whole && op.b - op.a > wasLen + 1 && K.map.removed > K.map.added) { op.note = 'Now also covers sound that was put back.'; notes.push(op.name + ' (step ' + (j + 1) + ')'); }
        if (dir === 'in' && !op.whole && op.b - op.a < wasLen - 1) { op.note = 'Now covers less, because part of it was removed.'; notes.push(op.name + ' (step ' + (j + 1) + ')'); }
      }
      return { out, notes };
    }
    function blocked(k) {
      const K = ctl.ops[k]; for (let j = k + 1; j < ctl.ops.length; j++) { const o = ctl.ops[j]; if (o.recipe && o.recipe.noReplay) return 'Step ' + (j + 1) + ' (' + o.name + ') cannot be re-applied automatically. Remove it first, or use Undo.'; }
      if (!K.enabled || !K.map && !K.fixed) return '';
      if (K.fixed && k < ctl.ops.length - 1) return '"' + K.name + '" changes the whole sound, so steps after it depend on it. Remove the later steps first.';
      return '';
    }
    const canRun = () => !ctl.working && !host.busy();
    async function change(k, kind) {
      if (!canRun()) { showToast('Please wait until the current job has finished.'); return; }
      const K = ctl.ops[k], why = (kind === 'remove' || kind === 'off') ? blocked(k) : '';
      if (why) { showToast(why); return; }
      if (K.depth0 < 0) { showToast('This step is too old to change. The undo history no longer reaches back that far.'); return; }
      let list, notes = [];
      if (kind === 'remove') { const r = K.enabled ? rebased(k, 'out') : { out: ctl.ops.map(clone), notes: [] }; list = r.out; notes = r.notes; list.splice(k, 1); }
      else { const r = rebased(k, K.enabled ? 'out' : 'in'); list = r.out; notes = r.notes; list[k].enabled = !K.enabled; }
      const dirOut = kind === 'remove' ? K.enabled : kind === 'off'; const res = await rebuild(list, k, K.depth0, kind, K.map && (kind === 'remove' && !K.enabled) ? null : { map: K.map, dir: dirOut ? 'inv' : 'fwd' }); if (!res) return;
      res.undoMark = K.map && !(kind === 'remove' && !K.enabled) ? { map: K.map, dir: dirOut ? 'fwd' : 'inv' } : null;
      res.kind = kind; res.depthAfter = host.depth(); res.key = ctl.ops.map(o => o.id).join(','); res.name = K.name; ctl.marks.push(res); if (ctl.marks.length > 20) ctl.marks.shift();
      // the marker positions were moved by the host (rebaseMarks); step list is already updated
      render(); host.refresh();
      const nm = K.name, msg = kind === 'remove' ? 'Removed "' + nm + '".' : kind === 'off' ? 'Turned off "' + nm + '".' : 'Turned "' + nm + '" back on.';
      showToast(msg + (notes.length ? ' Later steps moved to keep their place: ' + notes.join(', ') + '.' : ''), () => void ctl.undoMark());
      host.say(msg + ' Undo is available.');
    }
    ctl.remove = i => change(i, 'remove');
    ctl.toggle = i => change(i, ctl.ops[i].enabled ? 'off' : 'on');
    // Undo of a remove / bypass: put the earlier list back and re-apply from that point
    ctl.canUndoMark = () => { const m = ctl.marks[ctl.marks.length - 1]; return !!m && !ctl.working && m.depthAfter === host.depth() && m.key === ctl.ops.map(o => o.id).join(','); };
    ctl.undoMark = async () => {
      if (!ctl.canUndoMark() || !canRun()) return false; const m = ctl.marks.pop(), list = m.before.map(clone);
      const res = await rebuild(list, m.k, m.depthBase, 'restore', m.undoMark); if (!res) { ctl.marks.push(m); return false; }
      render(); host.refresh(); host.say('Restored "' + m.name + '".'); toast.hidden = true; return true;
    };
    render();
    return ctl;
  }
  globalThis.HmpAudioOpLog = { attach, describe, fwd, inv };
})();
