/* HMP score editor shell: creates the docked (non-modal) panel container and loads the editor module only when it is used.
 * Tools > Score editor, and .hmpscore files. The editor lives in visual-viewers/score/. */
(() => {
  'use strict';
  const css = document.createElement('style');
  css.textContent = `#dlg-score-editor{padding:0;border:1px solid #666;background:#1b1d22;color:#e6e6e6;width:min(1100px,96vw);height:min(92vh,900px);max-width:none}
#dlg-score-editor[open]{display:flex;flex-direction:column;position:fixed;inset:56px 0 70px;margin:0;width:100%;height:auto;max-width:none;max-height:none;border-radius:0;border-width:1px 0;z-index:85}
#dlg-score-editor .se-bar{display:flex;flex-wrap:wrap;gap:5px;align-items:center;padding:5px 8px;background:#262a31}
#dlg-score-editor .se-bar{flex-shrink:0}
#dlg-score-editor .se-bar h2{margin:0 auto 0 0;font-size:16px}
#dlg-score-editor button,#dlg-score-editor select,#dlg-score-editor input{font:inherit}
#dlg-score-editor button{padding:3px 8px;background:#3a4150;color:#fff;border:1px solid #556;border-radius:3px;cursor:pointer}
#dlg-score-editor button.on{background:#2f5fb8}
#dlg-score-editor button:disabled{opacity:.45;cursor:default}
#dlg-score-editor select,#dlg-score-editor input[type=number],#dlg-score-editor input[type=text]{background:#2b303a;color:#eee;border:1px solid #556;border-radius:3px}
#dlg-score-editor .se-main{flex:1;min-height:0;display:flex;background:#3a3d44}
#dlg-score-editor .se-wrap{flex:1;min-width:0;position:relative;overflow:hidden}
#dlg-score-editor canvas{position:absolute;inset:0;width:100%;height:100%;display:block;outline:none;touch-action:none}
#dlg-score-editor canvas:focus{box-shadow:inset 0 0 0 2px #58f}
#dlg-score-editor .se-scroll{writing-mode:vertical-lr;width:22px;margin:0}
#dlg-score-editor .se-dim{color:#9aa;font-size:12px}
#dlg-score-editor .se-status{padding:3px 8px;background:#14161a;font-size:13px;min-height:18px;flex:1;min-width:0}
#dlg-score-editor .se-statusrow{display:flex;align-items:stretch;background:#14161a;flex:none}
#dlg-score-editor .se-mode{flex:none;align-self:center;margin:2px 0 2px 8px;padding:1px 8px;border-radius:9px;background:#2f5fb8;color:#fff;font-size:12px;white-space:nowrap}
#dlg-score-editor .se-help{margin:2px 8px;font-size:12px;color:#9aa;flex:none}
#dlg-score-editor .se-help summary{cursor:pointer;color:#9bd}
#dlg-score-editor .se-helpbody{max-height:20vh;overflow:auto;padding:2px 0;line-height:1.35}
#dlg-score-editor .se-helpbody>div{margin:3px 0}
#dlg-score-editor .se-wrap canvas{touch-action:none}
#dlg-score-editor .se-band{position:absolute;border:1px dashed #7af;background:rgba(80,140,255,.18);pointer-events:none;z-index:2}
#dlg-score-editor .se-insp{width:290px;flex:none;overflow:auto;padding:6px 8px;background:#1f2228;border-left:1px solid #555;font-size:13px}
#dlg-score-editor .se-insp h3,#dlg-score-editor .se-form h3{margin:8px 0 4px;font-size:13px;color:#9bd}
#dlg-score-editor .se-insp .se-json{width:100%;box-sizing:border-box;font:12px monospace}
#dlg-score-editor .se-warn{color:#fb7;margin:2px 0}
#dlg-score-editor .se-tabs button.on{background:#2f5fb8}
#dlg-score-editor .se-pal{background:#20242b;max-height:130px;overflow:auto}
#dlg-score-editor .se-top{flex:none}
#dlg-score-editor .se-popup{position:absolute;left:8px;right:8px;top:90px;z-index:60;background:#20242b;border:1px solid #778;border-radius:6px;box-shadow:0 8px 28px rgba(0,0,0,.6);max-height:min(62%,560px);overflow:auto}
#dlg-score-editor .se-popup .se-tabs{display:flex;flex-wrap:wrap;gap:5px;padding:6px 8px;background:#262a31;position:sticky;top:0;z-index:1}
#dlg-score-editor .se-popup .se-pal{max-height:none;overflow:visible}
#dlg-score-editor #se-zoomlbl{min-width:3.2em;text-align:center}
#dlg-score-editor .se-main{position:relative}
#dlg-score-editor .se-pal details{display:inline-block;margin-right:6px;vertical-align:top}
#dlg-score-editor .se-pal summary{cursor:pointer;color:#9bd}
#dlg-score-editor .se-bar.se-pal>.se-sec{flex:1 1 100%;min-width:0;display:flex;flex-wrap:wrap;gap:4px;align-items:center;padding:4px 0;border-top:1px solid #3a3f48}
#dlg-score-editor .se-pal>.se-sec:first-child{border-top:0}
#dlg-score-editor .se-sec>.se-sechead{flex:0 0 100%;color:#9bd;font-size:12px;font-weight:600}
#dlg-score-editor .se-sec>div{flex:1 1 100%;min-width:0}
#dlg-score-editor .se-pal button,#dlg-score-editor .se-pal select{font-size:13px;padding:3px 8px;min-height:28px;box-sizing:border-box}
#dlg-score-editor .se-form{display:grid;grid-template-columns:1fr;gap:4px}
#dlg-score-editor .se-row{display:grid;grid-template-columns:44% 1fr;gap:6px;align-items:center}
#dlg-score-editor .se-row.wide{grid-template-columns:1fr}
#dlg-score-editor .se-row small{grid-column:1/-1;color:#9aa}
#dlg-score-editor .se-row textarea,#dlg-score-editor .se-row input[type=text],#dlg-score-editor .se-row input[type=number],#dlg-score-editor .se-row select{width:100%;box-sizing:border-box;background:#2b303a;color:#eee;border:1px solid #556;border-radius:3px;padding:2px 4px}
#dlg-score-editor .se-row .bad{outline:2px solid #e55}
#dlg-score-editor .se-flags{display:flex;flex-wrap:wrap;gap:2px 10px;margin:4px 0}
#dlg-score-editor dialog.se-dlg{background:#1b1d22;color:#e6e6e6;border:1px solid #778;border-radius:6px;padding:10px 14px;width:min(640px,94vw);max-height:86vh}
#dlg-score-editor dialog.se-dlg.wide{width:min(900px,96vw)}
#dlg-score-editor dialog.se-dlg[open]{display:flex;flex-direction:column;overflow:hidden}
#dlg-score-editor dialog.se-dlg>*{flex:none}
#dlg-score-editor dialog.se-dlg>.se-dlg-body{flex:1 1 auto;min-height:90px;max-height:none}
#dlg-score-editor dialog.se-dlg::backdrop{background:rgba(0,0,0,.55)}
#dlg-score-editor .se-dlg-body{max-height:62vh;overflow:auto;padding:2px 4px}
#dlg-score-editor .se-mix td{padding:2px 6px}
#dlg-score-editor .se-piano{background:#181a1f;border-top:1px solid #555;max-height:210px;overflow:auto}
#dlg-score-editor .pn-key.w{background:#f4f4f0;border:1px solid #888;box-sizing:border-box;color:#555;font-size:10px;display:flex;align-items:flex-end;justify-content:center;user-select:none;touch-action:none}
#dlg-score-editor .pn-key.b{background:#222;border:1px solid #000;box-sizing:border-box;z-index:2;user-select:none;touch-action:none}
#dlg-score-editor .pn-key.down{background:#58f!important}
#dlg-score-editor .pn-pad{min-width:96px;min-height:56px;margin:3px}
#dlg-score-editor .pn-frow{display:flex;flex-wrap:wrap;gap:2px;align-items:center;margin:2px 8px}
#dlg-score-editor .pn-frow>span{width:110px}
#dlg-score-editor .pn-frow button{min-width:28px;padding:2px 4px}
#dlg-score-editor .pn-pane{padding:4px 8px}
#dlg-score-editor .se-playcur{position:absolute;pointer-events:none;background:rgba(255,170,0,.28);border-left:2px solid #f90;border-right:2px solid #f90;z-index:1}
#dlg-score-editor button:focus-visible,#dlg-score-editor select:focus-visible,#dlg-score-editor input:focus-visible,#dlg-score-editor textarea:focus-visible,#dlg-score-editor summary:focus-visible,#dlg-score-editor [tabindex]:focus-visible{outline:2px solid #8cf;outline-offset:1px}
#dlg-score-editor canvas:focus-visible{outline:none;box-shadow:inset 0 0 0 3px #8cf}
@media (max-width:640px){
#dlg-score-editor .se-top{display:flex;flex-wrap:nowrap;align-items:center;overflow-x:auto;scrollbar-width:thin;gap:4px;padding:3px 6px;background:#262a31}
#dlg-score-editor .se-top>.se-bar{display:contents}
#dlg-score-editor .se-top .se-bar>*,#dlg-score-editor .se-top>*{flex:none}
#dlg-score-editor .se-top .se-bar h2{display:none}
#dlg-score-editor .se-bar{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:thin;gap:4px;padding:3px 6px}
#dlg-score-editor .se-bar>*{flex:none}
#dlg-score-editor .se-bar h2{font-size:14px;margin-right:6px}
#dlg-score-editor button{min-height:34px;padding:4px 10px}
#dlg-score-editor .se-main{flex-direction:column;min-height:150px;position:relative}
#dlg-score-editor .se-main>.se-wrap{min-height:140px}
#dlg-score-editor .se-insp{position:absolute;left:0;right:0;bottom:0;width:auto;max-height:46%;border:0;border-top:2px solid #58f;border-radius:10px 10px 0 0;box-shadow:0 -8px 18px rgba(0,0,0,.55);z-index:5}
#dlg-score-editor .se-scroll{display:none}
#dlg-score-editor .se-statusrow{flex-wrap:wrap}
#dlg-score-editor .se-mode{white-space:normal;margin:2px 6px;align-self:flex-start}
#dlg-score-editor .se-popup{left:4px;right:4px;max-height:64%}
#dlg-score-editor .se-bar.se-pal{flex-wrap:wrap;overflow-x:hidden;overflow-y:auto;max-height:110px!important}
#dlg-score-editor .se-bar.se-pal>*{flex:0 1 auto}
#dlg-score-editor #se-help{display:none}
#dlg-score-editor .se-chords{max-height:64px;overflow:auto}
#dlg-score-editor .se-status{flex:1 1 100%;max-height:none;overflow:visible}
#dlg-score-editor .se-piano{max-height:150px}
#dlg-score-editor dialog.se-dlg{width:96vw;padding:8px 10px}
#dlg-score-editor .se-row{grid-template-columns:1fr}
}
#dlg-score-editor .se-grp{display:inline-flex;flex-wrap:wrap;gap:4px;align-items:center;padding-right:10px;margin-right:2px;border-right:1px solid #4a5160}
#dlg-score-editor .se-grp:last-child{border-right:0}
#dlg-score-editor .se-mode{white-space:nowrap}
@media (max-width:640px){#dlg-score-editor button,#dlg-score-editor select{min-height:40px!important}#dlg-score-editor .se-bar button{min-width:40px!important}#dlg-score-editor .se-bar .se-grp{flex-wrap:nowrap}#dlg-score-editor input[type=checkbox]{width:22px;height:22px}#dlg-score-editor .se-bar label{min-height:40px;display:inline-flex;align-items:center;gap:4px}}
#dlg-score-editor [hidden]{display:none!important}`;
  document.head.appendChild(css);
  const dlg = document.createElement('dialog'); dlg.id = 'dlg-score-editor'; dlg.classList.add('hmp-editor'); for (const [t, a, b] of [['link', 'href', 'hmp-editor-ui.css?v=517adaa4'], ['script', 'src', 'hmp-editor-shortcuts.js?v=d1f48738']]) { const n = b.split('?')[0]; if (!document.querySelector(`${t}[${a}^="${n}"]`)) { const el = document.createElement(t); if (t === 'link') el.rel = 'stylesheet'; el[a] = b; document.head.appendChild(el); } } dlg.setAttribute('aria-labelledby', 'se-title');
  dlg.innerHTML = '<div class="se-bar"><h2 id="se-title">Score editor</h2><span class="tool-stub se-dim">Loading the score editor…</span></div>';
  document.body.appendChild(dlg);
  let api = null, loading = null;
  const load = () => loading ||= (globalThis.HmpEditorShortcuts ? Promise.resolve() : new Promise(r => { const t = setTimeout(r, 1500), el = document.querySelector('script[src^="hmp-editor-shortcuts.js"]'); el ? (el.addEventListener('load', () => { clearTimeout(t); r(); }), el.addEventListener('error', () => r())) : r(); })).then(() => import('./visual-viewers/score/score-panel.mjs?v=335384be')).then(m => (api = m.mountPanel(dlg)), e => { console.error('[score] panel failed', e); dlg.querySelector('.tool-stub').textContent = 'The score editor could not be loaded. Please reload the page.'; return null; });
  globalThis.hmpScoreReady = new Promise(res => { globalThis.hmpScoreResolve = res; });
  const openStand = async (items, opt) => { const { openStand: o } = await import('./visual-viewers/score/score-stand.mjs?v=9503289f'); return o({ items: items || [], ...opt }); };
  document.getElementById('tool-score-stand')?.addEventListener('click', () => { for (const m of document.querySelectorAll('.menu')) m.open = false; openStand().catch(() => alert('The music stand could not be opened. Try again.')); });
  globalThis.hmpScoreEdit = { stand: openStand, isOpen: () => dlg.open && !!api, saveAs: () => api?.saveScore(), openFile: async f => { hmpTools.open('score-editor'); const a = await load(); return a?.openFile(f); }, state: () => api?.state, test: () => api?._test };
  document.addEventListener('keydown', e => { if (e.ctrlKey && e.altKey && !e.shiftKey && !e.metaKey && (e.key === 'e' || e.key === 'E')) { e.preventDefault(); if (dlg.open && api) api.focus(); else globalThis.hmpTools?.open('score-editor'); } });   // Ctrl+Alt+E opens the score editor from anywhere (keyboard only: no menu needed)
  globalThis.hmpTools?.register('score-editor', { open() { load().then(a => { a && globalThis.hmpScoreResolve?.(a); a?.onOpen(); }); }, close() { api?.onClose(); }, beforeClose: () => api ? api.confirmClose() : true });
})();
