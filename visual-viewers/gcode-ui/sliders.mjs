// The two sliders of the preview: the vertical two-handle layer range (right edge) and the horizontal move bar (bottom).
export const h = (tag, props = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) { if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v === true) e.setAttribute(k, ''); else if (v !== false && v != null) e.setAttribute(k, v); } e.append(...kids.flat().filter(x => x != null)); return e; };

// labelOf(i) -> text for layer i (0-based). onChange(lo, hi, by) with by = 'lo' | 'hi' (which handle moved).
export function createLayerSlider({ labelOf, onChange, noun = 'Layer' }) {
  let N = 0, lo = 0, hi = 0;
  const track = h('div', { class: 'gu-track', 'data-gu': 'layer-track' }), fill = h('div', { class: 'gu-fill' });
  const mk = (which, name) => h('div', { class: 'gu-thumb', role: 'slider', tabindex: '0', 'data-thumb': which, 'aria-label': name, 'aria-orientation': 'vertical' });
  const tHi = mk('hi', 'Top ' + noun.toLowerCase()), tLo = mk('lo', 'Bottom ' + noun.toLowerCase());
  const lHi = h('button', { class: 'gu-lab', type: 'button', 'data-gu': 'label-hi', title: 'Click to type a ' + noun.toLowerCase() + ' number' });
  const lLo = h('button', { class: 'gu-lab', type: 'button', 'data-gu': 'label-lo', title: 'Click to type a ' + noun.toLowerCase() + ' number' });
  lHi.style.background = lLo.style.background = '#18212de6'; lHi.style.padding = lLo.style.padding = '1px 5px';
  track.append(fill, tHi, tLo);
  const root = h('div', { class: 'gu-layers', 'data-gu': 'layers' }, track, lHi, lLo);
  const pos = i => (N > 1 ? (1 - i / (N - 1)) * 100 : 100);
  const place = () => {
    const tr = track.offsetTop, hgt = track.offsetHeight || 1;
    for (const [t, l, i, dy] of [[tHi, lHi, hi, -12], [tLo, lLo, lo, 12]]) { t.style.top = pos(i) + '%'; l.style.top = (tr + hgt * pos(i) / 100 + dy) + 'px'; t.setAttribute('aria-valuemin', '1'); t.setAttribute('aria-valuemax', String(N)); t.setAttribute('aria-valuenow', String(i + 1)); t.setAttribute('aria-valuetext', labelOf(i)); }
    fill.style.top = pos(hi) + '%'; fill.style.bottom = (100 - pos(lo)) + '%';
    lHi.textContent = labelOf(hi); lLo.textContent = labelOf(lo);
  };
  const clamp = (i) => Math.max(0, Math.min(N - 1, Math.round(i)));
  const set = (nlo, nhi, by) => { if (N < 1) return; nlo = clamp(nlo); nhi = clamp(nhi); if (by === 'lo' && nlo > nhi) nlo = nhi; else if (by !== 'lo' && nhi < nlo) nhi = nlo; if (nlo === lo && nhi === hi) return; lo = nlo; hi = nhi; place(); onChange(lo, hi, by); };
  const idxAt = y => { const r = track.getBoundingClientRect(); return (1 - (y - r.top) / (r.height || 1)) * (N - 1); };
  for (const [t, which] of [[tHi, 'hi'], [tLo, 'lo']]) {
    t.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); t.setPointerCapture(e.pointerId); t.focus(); });
    t.addEventListener('pointermove', e => { if (!t.hasPointerCapture(e.pointerId)) return; const i = idxAt(e.clientY); if (which === 'hi') set(lo, i, 'hi'); else set(i, hi, 'lo'); });
  }
  track.addEventListener('pointerdown', e => { if (e.target !== track && e.target !== fill) return; const i = idxAt(e.clientY); if (Math.abs(i - hi) <= Math.abs(i - lo)) set(lo, i, 'hi'); else set(i, hi, 'lo'); });
  root.addEventListener('wheel', e => { e.preventDefault(); set(lo, hi + (e.deltaY < 0 ? 1 : -1), 'hi'); }, { passive: false });
  for (const [lab, which] of [[lHi, 'hi'], [lLo, 'lo']]) lab.addEventListener('click', () => {
    const cur = which === 'hi' ? hi : lo, inp = h('input', { type: 'number', min: 1, max: N, value: String(cur + 1), 'aria-label': noun + ' number' });
    lab.textContent = ''; lab.append(inp); inp.focus(); inp.select(); let done = false;
    const fin = ok => { if (done) return; done = true; const v = parseInt(inp.value, 10); if (ok && Number.isFinite(v)) { if (which === 'hi') set(lo, v - 1, 'hi'); else set(v - 1, hi, 'lo'); } place(); };
    inp.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') { fin(true); } else if (e.key === 'Escape') fin(false); });
    inp.addEventListener('blur', () => fin(true));
  });
  return {
    root, get: () => ({ lo, hi, N }), place,
    setCount(n, keepTop) { const was = N; N = n; if (keepTop) { hi = N - 1; } lo = Math.min(lo, N - 1); hi = Math.min(hi, N - 1); if (was === 0) { lo = 0; hi = N - 1; } place(); },
    setRange(a, b) { lo = clamp(a); hi = clamp(b); place(); },
    move(which, d) { if (which === 'lo') set(lo + d, hi, 'lo'); else set(lo, hi + d, 'hi'); },
    refresh: place,
  };
}

export function createMoveBar({ onSeek, onPlay, onSpeed }) {
  const range = h('input', { type: 'range', min: '0', max: '0', step: '1', value: '0', 'aria-label': 'Move in the top layer', 'data-gu': 'move' });
  const play = h('button', { type: 'button', 'data-gu': 'play', 'aria-label': 'Play', title: 'Play the moves of the top layer (Space)' }, '▶ Play');
  const speed = h('select', { 'aria-label': 'Play speed', 'data-gu': 'speed', title: 'Play speed' }, ...[['0.25×', .25], ['0.5×', .5], ['1×', 1], ['2×', 2], ['4×', 4], ['8×', 8]].map(([t, v]) => h('option', { value: String(v), selected: v === 1 }, t)));
  const line = h('span', { class: 'gu-line', 'data-gu': 'line', 'aria-live': 'off' }, 'Line –');
  speed.value = '1';
  range.addEventListener('input', () => onSeek(Number(range.value)));
  play.addEventListener('click', () => onPlay());
  speed.addEventListener('change', () => onSpeed(Number(speed.value)));
  const root = h('div', { class: 'gu-panel gu-move', 'data-gu': 'movebar' }, play, speed, range, line);
  return {
    root, range, line,
    setRange(a, b) { range.min = String(a); range.max = String(b); range.disabled = !(b > a); },
    setValue(v) { range.value = String(v); },
    setPlaying(on) { play.textContent = on ? '❚❚ Pause' : '▶ Play'; play.setAttribute('aria-label', on ? 'Pause' : 'Play'); },
  };
}
