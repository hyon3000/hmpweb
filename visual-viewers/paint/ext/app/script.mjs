// Scripting (checklist 238): File > Scripts… A window to write and run your own JavaScript against a small, documented API.
// The script runs in a separate worker (script-sandbox.mjs), never in the page. Scripts can be saved and run again.
import { store } from './store.mjs?v=70f6a263';
import { runScript } from './script-sandbox.mjs?v=9716612e';

export const EXAMPLES = [
  ['Count the layers', `const layers = await paint.layers();\nconsole.log('This picture has ' + layers.length + ' layers:');\nfor (const l of layers) console.log(l.index + ': ' + l.name + ' (' + l.width + ' x ' + l.height + ')');`],
  ['Invert the colours of the active layer', `const d = await paint.doc();\nconst img = await paint.getPixels(d.activeLayer);\nfor (let i = 0; i < img.data.length; i += 4) {\n  img.data[i] = 255 - img.data[i];\n  img.data[i + 1] = 255 - img.data[i + 1];\n  img.data[i + 2] = 255 - img.data[i + 2];\n}\nawait paint.setPixels(d.activeLayer, img, img.x, img.y);\nconsole.log('Done.');`],
  ['Add a red gradient layer', `const d = await paint.doc();\nconst data = new Uint8ClampedArray(d.width * d.height * 4);\nfor (let y = 0; y < d.height; y++) for (let x = 0; x < d.width; x++) {\n  const i = (y * d.width + x) * 4;\n  data[i] = 255; data[i + 3] = Math.round(255 * x / d.width);\n}\nawait paint.addLayer({ name: 'Red fade', width: d.width, height: d.height, data });`],
  ['Blur, then flip', `await paint.applyEffect('gaussian-blur', { radius: 4 });\nawait paint.runCommand('Image > Flip horizontal');`],
];
export const API_HELP = `Everything is asynchronous: use await. Layers are numbered from the bottom (0).
paint.doc()                      -> { width, height, resolution, layerCount, activeLayer, fileName }
paint.layers()                   -> [{ index, name, x, y, width, height, visible, opacity, blend, locked }]
paint.selection()                -> { x, y, w, h } or null
paint.getPixels(layer, rect?)    -> { x, y, width, height, data }   (data: Uint8ClampedArray RGBA; rect: { x, y, w, h })
paint.setPixels(layer, img, x, y)-> writes pixels (one undo step)
paint.addLayer({ name, width, height, x, y, fill: [r,g,b,a], data })   -> the new layer's number
paint.setActive(layer)
paint.effects()                  -> [{ id, name, group, params }]
paint.applyEffect(id, params)    -> true when applied
paint.commands()                 -> menu command names, e.g. 'Image > Flip horizontal'
paint.runCommand(name)
paint.log(...), console.log(...), paint.sleep(ms)`;

export default {
  id: 'app.script',
  name: 'Scripts',
  setup(paint) {
    const h = paint.ui.h;
    paint.addStyle(new URL('./app.css?v=53fddc41', import.meta.url));
    paint.addMenuItem({ menu: 'File', label: 'Scripts…', after: 'Batch (run an action on many pictures)…', run: () => window_() });
    paint.addCommand({ id: 'app.script-run', name: 'Run a script', run: (p, args) => run(String(args?.code || ''), () => {}) });
    const timeout = () => Math.max(5, store.get('scriptSeconds', 60)) * 1000;
    let busy = null;
    const run = (code, onLog) => { if (busy) throw paint.friendly('A script is already running. Stop it first.'); const ac = new AbortController(); busy = ac; return runScript(paint, code, { onLog, timeoutMs: timeout(), signal: ac.signal }).finally(() => { busy = null; }); };

    async function window_() {
      const saved = () => store.get('scripts', []).filter(s => s && typeof s.name === 'string' && typeof s.code === 'string');
      const code = h('textarea', { class: 'pt-app-code', spellcheck: 'false', 'aria-label': 'Script', value: store.get('scriptDraft', EXAMPLES[0][1]) });
      code.addEventListener('input', () => store.set('scriptDraft', code.value));
      const out = h('div', { class: 'pt-app-out', role: 'log', textContent: 'The output of the script shows here.' });
      const name = h('input', { type: 'text', class: 'pt-wideinput', placeholder: 'Name for saving', 'aria-label': 'Script name', maxlength: '60' });
      const list = h('select', { 'aria-label': 'Saved scripts and examples' });
      const fill = () => list.replaceChildren(h('option', { value: '', textContent: 'Open a saved script or an example…' }),
        ...saved().map(s => h('option', { value: 's:' + s.name, textContent: s.name })), ...EXAMPLES.map(([n], i) => h('option', { value: 'e:' + i, textContent: 'Example: ' + n })));
      fill();
      list.addEventListener('change', () => {
        const v = list.value; if (!v) return;
        if (v[0] === 'e') { code.value = EXAMPLES[+v.slice(2)][1]; name.value = ''; } else { const s = saved().find(x => 's:' + x.name === v); if (s) { code.value = s.code; name.value = s.name; } }
        store.set('scriptDraft', code.value);
      });
      const btn = (t, fn, primary) => { const b = h('button', { type: 'button', class: 'pt-mini' + (primary ? ' pt-primary' : ''), textContent: t }); b.addEventListener('click', () => Promise.resolve(fn()).catch(e => paint.fail(e))); return b; };
      const log = t => { out.textContent = (out.dataset.fresh ? out.textContent + '\n' : '') + t; out.dataset.fresh = '1'; out.scrollTop = out.scrollHeight; };
      const runBtn = btn('▶ Run', async () => {
        out.textContent = ''; delete out.dataset.fresh; runBtn.disabled = true; stopBtn.disabled = false;
        try { const r = await run(code.value, log); log(r.result != null ? 'Finished. Result: ' + JSON.stringify(r.result) : 'Finished.'); }
        catch (e) { log(e?.name === 'AbortError' ? 'Stopped.' : 'The script stopped: ' + (e?.friendly ? e.message : 'something went wrong.')); }
        finally { runBtn.disabled = false; stopBtn.disabled = true; }
      }, true);
      const stopBtn = btn('■ Stop', () => busy?.abort()); stopBtn.disabled = true;
      const save = btn('Save', () => { const n = name.value.trim(); if (!n) { paint.toast('Type a name to save the script under.', 'error'); return; } const all = saved().filter(s => s.name !== n); all.push({ name: n, code: code.value }); store.set('scripts', all); fill(); list.value = 's:' + n; paint.toast(`Saved the script "${n}".`); });
      const del = btn('Delete', () => { const n = name.value.trim(); store.set('scripts', saved().filter(s => s.name !== n)); fill(); paint.toast(`Deleted "${n}".`); });
      const body = h('div', {}, h('p', { class: 'pt-hint', textContent: 'Scripts run in a separate worker: they cannot touch the page or your other files, only the picture, through the calls listed below. Everything a script changes can be undone.' }),
        h('div', { class: 'pt-row' }, list), code, h('div', { class: 'pt-row' }, runBtn, stopBtn, name, save, del), out,
        h('details', {}, h('summary', { textContent: 'What a script can do (the Script API)' }), h('pre', { class: 'pt-app-out', textContent: API_HELP })));
      const d = paint.dialog('Scripts', { wide: true, body, buttons: [['Close', 'ok', { primary: true }]], onButton: () => { busy?.abort(); return true; } });
      await d.result;
    }
  },
};
