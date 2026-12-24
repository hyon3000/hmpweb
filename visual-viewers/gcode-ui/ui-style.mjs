// Styles of the G-code preview UI (one <style> element, added once). Dark panels like the other CAD controls; works from 360 px wide.
export const CSS = `
.gu-host{position:absolute;inset:0;overflow:hidden;background:#12161c;font:12px/1.4 system-ui,sans-serif;color:#fff;outline:none;touch-action:none}
.gu-host canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.gu-host canvas.gu-ov{pointer-events:none}
.gu-host canvas.gu-gl{touch-action:none;cursor:grab}
.gu-host canvas.gu-gl:focus-visible{outline:2px solid #6ab0ff;outline-offset:-2px}
.gu-host{--gu-bot:62px}.gu-left{position:absolute;top:8px;left:8px;bottom:var(--gu-bot);width:min(310px,calc(100% - 200px));display:flex;flex-direction:column;gap:6px;overflow:hidden;pointer-events:none;color-scheme:dark}
.gu-left>*{pointer-events:auto;flex:none}
.gu-left>.gu-scroll{flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:hidden;display:flex;flex-direction:column;gap:6px;pointer-events:none;scrollbar-width:thin;scrollbar-color:#3b4a5e transparent;outline:none}
.gu-scroll>*{pointer-events:auto;flex:none}
.gu-scroll:focus-visible{box-shadow:0 0 0 1px #4a90d9 inset}
.gu-viewrow{padding:4px 8px}.gu-viewrow .gu-views{margin-top:0}
.gu-panel{background:#18212de6;border:1px solid #ffffff22;border-radius:4px;padding:5px 8px}
.gu-panel summary{cursor:pointer;font-weight:600;user-select:none}
.gu-panel[open] summary{margin-bottom:4px}
.gu-row{display:flex;align-items:center;gap:6px;padding:1px 0;min-width:0}
.gu-row label{display:flex;align-items:center;gap:6px;cursor:pointer;min-width:0;flex:1}
.gu-row .gu-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0}
.gu-row .gu-num{color:#c7d0dc;white-space:nowrap;font-variant-numeric:tabular-nums;font-size:10.5px}
.gu-host input[type=color]{width:18px;height:18px;padding:0;border:1px solid #fff6;border-radius:3px;background:none;cursor:pointer;flex:none}
.gu-host select,.gu-host button{font:12px system-ui,sans-serif}
.gu-host button{background:#2b394b;color:#fff;border:1px solid #ffffff33;border-radius:3px;padding:2px 8px;cursor:pointer}
.gu-host button:hover{background:#38506b}
.gu-host button:focus-visible,.gu-host select:focus-visible,.gu-host input:focus-visible,.gu-host a:focus-visible,.gu-thumb:focus-visible{outline:2px solid #6ab0ff;outline-offset:1px}
.gu-host select{background:#223044;color:#fff;border:1px solid #ffffff33;border-radius:3px;padding:2px 4px;max-width:100%}
.gu-views{display:flex;flex-wrap:wrap;gap:4px;margin-top:5px}
.gu-views button{padding:1px 7px}
.gu-bar{height:12px;border-radius:2px;border:1px solid #ffffff44;margin:3px 0 2px}
.gu-ticks{display:flex;justify-content:space-between;font-size:10.5px;color:#d5dde8;font-variant-numeric:tabular-nums}
.gu-sw{width:14px;height:14px;border-radius:2px;border:1px solid #fff6;flex:none}
.gu-kv{display:flex;justify-content:space-between;gap:8px}.gu-kv span:first-child{color:#c7d0dc}
.gu-note{color:#ffd88a;font-size:11px}
.gu-foot{font-size:11px;padding:3px 8px}.gu-foot a{color:#9fd0ff}
.gu-table{width:100%;border-collapse:collapse;font-size:11px;margin-top:4px}.gu-table td,.gu-table th{padding:1px 3px;text-align:right;white-space:nowrap}.gu-table td:first-child,.gu-table th:first-child{text-align:left;overflow:hidden;text-overflow:ellipsis;max-width:90px}
.gu-layers{position:absolute;right:8px;top:48px;bottom:var(--gu-bot);width:76px;pointer-events:none}
.gu-track{position:absolute;right:10px;top:12px;bottom:12px;width:6px;background:#ffffff33;border-radius:3px;pointer-events:auto;cursor:pointer;touch-action:none}
.gu-fill{position:absolute;left:0;right:0;background:#4aa3ff;border-radius:3px;pointer-events:none}
.gu-thumb{position:absolute;right:-6px;width:18px;height:18px;margin-top:-9px;border-radius:50%;background:#fff;border:2px solid #4aa3ff;pointer-events:auto;cursor:grab;touch-action:none;box-sizing:border-box}
.gu-thumb[data-thumb=lo]{border-color:#8fd18f}
.gu-lab{position:absolute;right:22px;transform:translateY(-50%);background:#18212de6;border:1px solid #ffffff33;border-radius:3px;padding:1px 5px;white-space:nowrap;font-size:11px;pointer-events:auto;cursor:text;color:#fff}
.gu-lab input{width:54px;font:11px system-ui;background:#fff;color:#000;border:0;border-radius:2px}
.gu-move{position:absolute;left:8px;right:92px;bottom:8px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:5px 8px}
.gu-move input[type=range]{flex:1 1 120px;min-width:90px}
.gu-move .gu-line{min-width:110px;color:#e5ebf3;font-variant-numeric:tabular-nums;font-size:11px}
.gu-toast{position:absolute;left:50%;bottom:64px;transform:translateX(-50%);background:#18212df2;padding:3px 10px;border-radius:4px;pointer-events:none;max-width:90%;text-align:center}
.gu-toast:empty{display:none}
@media (max-width:480px){.gu-row>.gu-num~.gu-num{display:none}.gu-viewrow .gu-views button{padding:1px 4px}.gu-host{--gu-bot:100px}.gu-left{width:min(210px,calc(100% - 96px))}.gu-lab{font-size:10px}.gu-move{right:90px}.gu-move .gu-line{min-width:0;flex:1 0 100%}}
`;
