// The small toolbar over a selected picture (doc-picture.mjs). Icons always carry titles; text labels show when there is room.
// A tool the picture's `can` turns off is greyed out with the scanner's `why` line as its title.
const S = (d, extra = '') => `<svg viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}${extra}</svg>`;
const SQ = (x, y, fill) => `<rect x="${x}" y="${y}" width="8" height="8" rx="1" ${fill ? 'fill="currentColor"' : 'fill="#fff" fill-opacity=".0"'}/>`;
export const TOOLS = {
  crop: { title: 'Crop (or double-click the picture)', label: 'Crop', icon: S('<path d="M4 1v11h11M1 4h11v11"/>') },
  front: { title: 'Bring to front (Ctrl+Shift+])', label: 'To front', icon: S(SQ(1.5, 1.5, false) + SQ(6.5, 6.5, true)) },
  forward: { title: 'Bring forward (Ctrl+])', label: 'Forward', icon: S(SQ(1.5, 1.5, false) + SQ(6.5, 6.5, true), '<path d="M13 2v3M11.5 3.5L13 2l1.5 1.5"/>') },
  backward: { title: 'Send backward (Ctrl+[)', label: 'Backward', icon: S(SQ(6.5, 6.5, false) + SQ(1.5, 1.5, true), '<path d="M13 14v-3M11.5 12.5L13 14l1.5-1.5"/>') },
  back: { title: 'Send to back (Ctrl+Shift+[)', label: 'To back', icon: S(SQ(6.5, 6.5, false) + SQ(1.5, 1.5, true)) },
  copy: { title: 'Copy (Ctrl+C)', label: 'Copy', icon: S('<rect x="5.5" y="5.5" width="9" height="9" rx="1.2"/><path d="M10.5 3.5v-1a1 1 0 0 0-1-1h-7a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h1"/>') },
  cut: { title: 'Cut (Ctrl+X)', label: 'Cut', icon: S('<circle cx="4" cy="12.5" r="2"/><circle cx="12" cy="12.5" r="2"/><path d="M5.2 11L12 2M10.8 11L4 2"/>') },
  paste: { title: 'Paste the copied picture (Ctrl+V)', label: 'Paste', icon: S('<rect x="3" y="3" width="10" height="11.5" rx="1.2"/><path d="M6 3V1.8h4V3M6 7.5h4M6 10.5h4"/>') },
  del: { title: 'Delete (Delete key)', label: 'Delete', icon: S('<path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.8 6.5v5M9.2 6.5v5"/>') },
  done: { title: 'Finish cropping (Enter)', label: 'Done', icon: S('<path d="M3 8.5l3.2 3.2L13 4.5"/>') },
  reset: { title: 'Reset the crop: show the whole picture', label: 'Reset crop', icon: S('<path d="M3 8a5 5 0 1 0 1.6-3.7M3 2.5v3h3"/>') },
};
const NORMAL = ['crop', 'front', 'forward', 'backward', 'back', 'copy', 'cut', 'paste', 'del'], CROPPING = ['done', 'reset'];
let cssDone = false;
function css() {
  if (cssDone) return; cssDone = true;
  const s = document.createElement('style');
  s.textContent = '.hmp-pic-bar{position:fixed;z-index:14;display:flex;flex-wrap:nowrap;gap:2px;padding:3px;background:#fff;border:1px solid #9aa7bd;border-radius:7px;box-shadow:0 2px 8px #0003;font:13px system-ui,sans-serif;color:#17325c;max-width:calc(100vw - 8px);touch-action:manipulation}'
    + '.hmp-pic-bar[hidden]{display:none}.hmp-pic-bar button{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;gap:5px;min-width:34px;height:34px;padding:0 7px;justify-content:center;border-radius:5px;cursor:pointer;white-space:nowrap}'
    + '.hmp-pic-bar button:hover{background:#e6eefb}.hmp-pic-bar button:focus-visible{outline:2px solid #1a6fd6}.hmp-pic-bar button[aria-pressed=true]{background:#1a6fd6;color:#fff}'
    + '.hmp-pic-bar button[disabled]{opacity:.38;cursor:default;background:none}.hmp-pic-bar button[hidden]{display:none}.hmp-pic-bar .sep{width:1px;background:#d3dae6;margin:4px 2px}'
    + '@media (max-width:640px){.hmp-pic-bar button{min-width:32px;padding:0 5px}}';
  document.head.append(s);
}
// state = { cropping, can:{move,resize,crop,z,delete,copy}, why:{}, zok:{front,forward,backward,back}, clip }
export function makeBar(onCmd) {
  css();
  const el = Object.assign(document.createElement('div'), { className: 'hmp-pic-bar', hidden: true });
  el.setAttribute('role', 'toolbar'); el.setAttribute('aria-label', 'Picture tools');
  const btn = {};
  for (const k of [...NORMAL, ...CROPPING]) {
    const t = TOOLS[k], b = document.createElement('button'); b.type = 'button'; b.dataset.cmd = k; b.title = t.title; b.setAttribute('aria-label', t.title.replace(/\s*\(.*\)$/, ''));
    b.innerHTML = t.icon + '<span class="lbl"></span>'; b.querySelector('.lbl').textContent = ''; btn[k] = b;
    b.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); }); // never take the focus (and the selection) away from the picture
    b.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); if (!b.disabled) onCmd(k); });
    el.append(b);
  }
  const why = (st, k, what) => st.why?.[what] || (k === 'paste' ? '' : "This can't be done to this picture.");
  function update(st) {
    const labels = innerWidth >= 900;
    for (const k of Object.keys(btn)) {
      const t = TOOLS[k], b = btn[k], show = st.cropping ? CROPPING.includes(k) : NORMAL.includes(k) && (k !== 'paste' || st.clip);
      b.hidden = !show; b.querySelector('.lbl').textContent = labels ? t.label : '';
      let off = false, why = '';
      const c = st.can || {};
      if (k === 'crop') { off = !c.crop; why = st.why?.crop; b.setAttribute('aria-pressed', 'false'); }
      else if (['front', 'forward', 'backward', 'back'].includes(k)) { off = !c.z || !st.zok?.[k]; why = !c.z ? st.why?.z : ''; }
      else if (k === 'copy') { off = !c.copy; why = st.why?.copy; }
      else if (k === 'cut') { off = !(c.copy && c.delete); why = st.why?.copy || st.why?.delete; }
      else if (k === 'del') { off = !c.delete; why = st.why?.delete; }
      else if (k === 'reset') { off = !st.cropped; }
      b.disabled = off; b.title = off && why ? why : (off && ['front', 'forward', 'backward', 'back'].includes(k) && c.z ? t.title.replace(/\s*\(.*\)$/, '') + ': already there' : t.title);
    }
  }
  // Above the picture when there is room, else below, else at the edge of the view: never over its handles.
  function place(box, vp) {
    el.hidden = false; const w = el.offsetWidth, h = el.offsetHeight, gap = 14;
    const L = Math.max(4, Math.min(innerWidth - w - 4, box.left + box.width / 2 - w / 2));
    let T = box.top - h - gap; if (T < Math.max(4, vp.top + 2)) { T = box.top + box.height + gap; if (T + h > Math.min(innerHeight, vp.bottom) - 2) T = Math.max(4, Math.max(vp.top, 0) + 4); }
    el.style.left = L + 'px'; el.style.top = T + 'px';
  }
  document.body.append(el);
  return { el, update, place, hide() { el.hidden = true; }, destroy() { el.remove(); } };
}
