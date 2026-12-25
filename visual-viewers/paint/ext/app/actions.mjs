// Actions: record and play back (checklist 236). Edit > Actions. Menu commands and effects (with their settings) are recorded
// through Paint's 'command' and 'effect' events; named actions are kept in settings, can be edited and exported as JSON.
import { store, later } from './store.mjs?v=70f6a263';
import { stepFromCommand, stepFromEffect, describeStep, removeStep, moveStep, patchStep, exportActions, importActions, freeName, playSteps, cleanAction } from './actions-core.mjs?v=e0a72cbc';

export default {
  id: 'app.actions',
  name: 'Actions (record and play back)',
  setup(paint) {
    const h = paint.ui.h;
    let rec = null, playing = false, badge = null;
    const saved = () => store.get('actions', []).map(cleanAction).filter(Boolean);
    const keep = list => store.set('actions', list);

    paint.addStyle(new URL('./app.css?v=53fddc41', import.meta.url));
    paint.addMenuItem({ menu: 'Edit', label: 'Actions', sub: () => {
      const list = saved();
      return [{ label: 'Actions window…', run: () => manage() }, rec ? { label: 'Stop recording', run: () => stop() } : { label: 'Record a new action…', run: () => start() }, ...(list.length ? ['-'] : []), ...list.map(a => ({ label: 'Play: ' + a.name, run: () => play(a), enabled: () => !rec }))];
    } });
    paint.addCommand({ id: 'app.actions-play', name: 'Play a saved action', run: (p, args) => { const a = saved().find(x => x.name === args?.name); if (!a) throw p.friendly('There is no saved action with that name.'); return play(a); } });

    // recording: the events of menu commands and effects
    paint.on('command', ev => { if (!rec || playing) return; const s = stepFromCommand(ev); if (s) { rec.steps.push(s); note(); } });
    paint.on('effect', ev => { if (!rec || playing) return; const s = stepFromEffect(ev); if (s) { rec.steps.push(s); note(); } });
    const note = () => { if (badge) badge.textContent = `● Recording: ${rec.steps.length} step${rec.steps.length === 1 ? '' : 's'} (click to stop)`; };
    later(() => {
      const slot = paint.slot('status'); if (!slot) return;
      badge = h('button', { type: 'button', class: 'pt-mini pt-app-rec', hidden: true, textContent: '● Recording' });
      badge.addEventListener('click', () => stop());
      slot.append(badge);
    });

    async function start() {
      const r = await ask('Record a new action', 'Name', freeName(saved(), 'Action'), 'Record');
      if (r === null) return;
      rec = { name: r, steps: [] };
      if (badge) { badge.hidden = false; note(); }
      paint.toast('Recording. Do the steps you want to repeat, then click "Recording" in the status bar to stop.');
    }
    function stop() {
      if (!rec) return null;
      const a = rec; rec = null; if (badge) badge.hidden = true;
      if (!a.steps.length) { paint.toast('Nothing was recorded. Use menu commands and effects while recording.'); return null; }
      keep([...saved(), { name: freeName(saved(), a.name), steps: a.steps }]);
      paint.toast(`Saved the action "${a.name}" with ${a.steps.length} step${a.steps.length === 1 ? '' : 's'}.`);
      return a;
    }
    async function ask(title, label, value, ok = 'OK') {
      const inp = h('input', { type: 'text', class: 'pt-wideinput', value, 'aria-label': label, maxlength: '80' });
      const r = await paint.dialog(title, { body: h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: label }), inp), buttons: [[ok, 'ok', { primary: true }], ['Cancel', 'cancel']] }).result;
      return r === 'ok' ? (inp.value.trim() || value) : null;
    }
    async function play(a) {
      if (playing) return;
      playing = true;
      try {
        const res = await paint.job(`Playing "${a.name}"…`, ({ signal, progress }) => playSteps(paint, a.steps, { signal, onStep: (i, n) => progress(i / n) }));
        paint.toast(res.skipped.length ? `Played "${a.name}". Left out: ${res.skipped.join('; ')}.` : `Played "${a.name}" (${res.done} step${res.done === 1 ? '' : 's'}). Undo (Ctrl+Z) takes the steps back one by one.`, res.skipped.length ? 'error' : undefined);
      } catch (e) { paint.fail(e, 'The action could not be played.'); } finally { playing = false; }
    }

    async function manage() {
      let list = saved(), sel = 0;
      const box = h('div', {});
      const redraw = () => {
        if (sel >= list.length) sel = Math.max(0, list.length - 1);
        const names = h('select', { size: '6', class: 'pt-wideinput pt-app-names', 'aria-label': 'Saved actions' }, list.map((a, i) => h('option', { value: String(i), textContent: a.name, selected: i === sel })));
        names.addEventListener('change', () => { sel = +names.value; redraw(); });
        const a = list[sel];
        const btn = (t, fn, o = {}) => { const b = h('button', { type: 'button', class: 'pt-mini' + (o.primary ? ' pt-primary' : ''), textContent: t, title: o.title || t, disabled: o.disabled }); b.addEventListener('click', () => Promise.resolve(fn()).catch(e => paint.fail(e))); return b; };
        const commit = next => { list = next; keep(list); redraw(); };
        const steps = a ? h('div', { class: 'pt-app-list' }, a.steps.length ? a.steps.map((s, i) => h('div', { class: 'pt-app-row' + (s.on === false ? ' off' : '') },
          h('input', { type: 'checkbox', checked: s.on !== false, title: 'Use this step', 'aria-label': 'Use this step', onchange: e => commit(list.map((x, k) => k === sel ? { ...x, steps: patchStep(x.steps, i, { on: e.target.checked }) } : x)) }),
          h('span', { class: 'pt-grow', textContent: describeStep(s), title: describeStep(s) }),
          s.kind === 'effect' ? h('label', { class: 'pt-check', title: 'Show the effect window for this step when playing' }, h('input', { type: 'checkbox', checked: !!s.dialog, onchange: e => commit(list.map((x, k) => k === sel ? { ...x, steps: patchStep(x.steps, i, { dialog: e.target.checked }) } : x)) }), ' window') : null,
          btn('↑', () => commit(list.map((x, k) => k === sel ? { ...x, steps: moveStep(x.steps, i, -1) } : x)), { title: 'Move up', disabled: i === 0 }),
          btn('↓', () => commit(list.map((x, k) => k === sel ? { ...x, steps: moveStep(x.steps, i, 1) } : x)), { title: 'Move down', disabled: i === a.steps.length - 1 }),
          btn('✕', () => commit(list.map((x, k) => k === sel ? { ...x, steps: removeStep(x.steps, i) } : x)), { title: 'Delete this step' }))) : h('p', { class: 'pt-hint', textContent: 'This action has no steps.' })) : h('p', { class: 'pt-hint', textContent: 'No saved actions yet. Click "Record" and use the menus and effects; then stop.' });
        box.replaceChildren(
          h('div', { class: 'pt-row' }, rec ? btn('■ Stop recording', () => { stop(); list = saved(); sel = list.length - 1; redraw(); }, { primary: true }) : btn('● Record a new action…', async () => { d.close('ok'); await start(); }, { primary: true }),
            btn('▶ Play', () => { d.close('ok'); return play(a); }, { disabled: !a || !!rec }), btn('Rename…', async () => { const n = await ask('Rename the action', 'Name', a.name); if (n) commit(list.map((x, k) => k === sel ? { ...x, name: n } : x)); }, { disabled: !a }),
            btn('Delete', () => commit(list.filter((_, k) => k !== sel)), { disabled: !a })),
          names, h('p', { class: 'pt-app-sec', textContent: 'Steps' }), steps,
          h('p', { class: 'pt-hint', textContent: 'A step that opens a window (such as Resize) asks again when played. Untick a step to skip it.' }),
          h('div', { class: 'pt-row' }, btn('Export…', async () => { if (!list.length) return; const blob = new Blob([exportActions(list)], { type: 'application/json' }); await paint.files.save(blob, 'paint-actions.json', 'json'); }, { disabled: !list.length }),
            btn('Import…', async () => {
              const f = await paint.files.pick('.json,application/json'); if (!f) return;
              let r; try { r = importActions(await f.text()); } catch (e) { paint.fail(e, 'This file is not a Paint actions file.'); return; }
              const merged = [...list]; for (const x of r.actions) merged.push({ ...x, name: freeName(merged, x.name) });
              commit(merged); paint.toast(`Added ${r.actions.length} action${r.actions.length === 1 ? '' : 's'}.` + (r.skipped ? ` ${r.skipped} could not be read.` : ''));
            })));
      };
      redraw();
      const d = paint.dialog('Actions', { body: box, buttons: [['Done', 'ok', { primary: true }]] });
      await d.result;
    }
    // for the batch window
    paint.addCommand({ id: 'app.actions-list', name: 'List the saved actions', run: () => saved().map(a => a.name) });
  },
};
