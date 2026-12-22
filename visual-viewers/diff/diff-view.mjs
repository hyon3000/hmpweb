// MIT License. Copyright (c) HMP Web contributors.
// Diff viewer: a paper-like document of changes. The file is indexed once by a worker (compact per-file / per-chunk records,
// never the lines); only the chunks near the viewport are read back with slice() and drawn (virtual list, Fenwick tree of heights).
import { decodeBlock, layoutRows, parseHeader, parseMail, u8len, utf8Cut, B_HH, B_FIRST, B_STUB, B_COMB, F_BIN, F_MODE, F_MAIL, F_EMPTY, F_CTX, F_NORM, F_COMB, F_BAD, S_A, S_D, S_R, S_C } from './diff-parse.mjs?v=5ea82219';
import { wordDiff } from './diff-word.mjs?v=d420e195';

const ROW_H = 20, FILE_H = 46, HUNK_H = 30, STUB_H = 64, PAD = 16, CARD_EST = 150, XH = 24, FL_H = 40, MAXH = 8e6, C = 3;
const PREF_KEY = 'hmp-diff-prefs';
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
const fmtN = n => n.toLocaleString('en-US');
const dec = new TextDecoder('utf-8');
const STATUS = { 0: ['M', 'Modified', 'm'], 1: ['A', 'Added', 'a'], 2: ['D', 'Deleted', 'd'], 3: ['R', 'Renamed', 'r'], 4: ['C', 'Copied', 'c'] };

class Col { constructor(T) { this.T = T; this.a = new T(1024); this.n = 0; } append(arr) { const need = this.n + arr.length; if (need > this.a.length) { let c = this.a.length; while (c < need) c *= 2; const b = new this.T(c); b.set(this.a.subarray(0, this.n)); this.a = b; } this.a.set(arr, this.n); this.n = need; } }
const F64 = new Set(['off', 'end', 'preOff']);
function newIndex() { const f = {}, b = {}; for (const k of ['off', 'end', 'add', 'del', 'flags', 'hdr', 'preOff', 'preLen', 'b0', 'bn']) f[k] = new Col(F64.has(k) ? Float64Array : Uint32Array); for (const k of ['off', 'len', 'file', 'os', 'ns', 'rows', 'side', 'add', 'del', 'flags']) b[k] = new Col(k === 'off' ? Float64Array : Uint32Array); return { f, b, names: [], nf: 0, nb: 0, add: 0, del: 0, maxDigits: 3, done: false, bad: 0 }; }
function addBatch(ix, d) {
  for (const k in d.files) ix.f[k].append(d.files[k]); for (const k in d.blocks) ix.b[k].append(d.blocks[k]);
  for (const nm of d.names) ix.names.push(nm); const nf = d.files.off.length, nb = d.blocks.off.length; ix.nf += nf; ix.nb += nb;
  for (let i = 0; i < nb; i++) { const m = d.blocks.os[i] + d.blocks.rows[i], m2 = d.blocks.ns[i] + d.blocks.rows[i]; const dg = String(Math.max(m, m2)).length; if (dg > ix.maxDigits) ix.maxDigits = dg; }
}
// The main-thread fallback re-reads the file from byte 0 after a worker failure: drop the records the worker already delivered
// (batches carry their first file / block number). Returns false when nothing new is left.
export function trimBatch(ix, d) {
  const sf = Math.max(0, ix.nf - (d.firstFile ?? ix.nf)), sb = Math.max(0, ix.nb - (d.firstBlock ?? ix.nb));
  if (sf) { for (const k in d.files) d.files[k] = d.files[k].subarray(sf); d.names = d.names.slice(sf); }
  if (sb) for (const k in d.blocks) d.blocks[k] = d.blocks[k].subarray(sb);
  return !!(d.files.off.length || d.blocks.off.length);
}
function bright(e0) { for (let e = e0; e; e = e.parentElement) { const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/.exec(getComputedStyle(e).backgroundColor || ''); if (m && (m[4] === undefined || +m[4] > 0.5)) return (0.2126 * m[1] + 0.7152 * m[2] + 0.0722 * m[3]) / 255 > 0.6; } return false; }

const CSS = `
.hmpdf{--desk:#e8ebef;--paper:#fff;--fg:#1f2328;--mut:#59636e;--bd:#d1d9e0;--bar:#f3f5f7;--link:#0969da;--addbg:#e9fbee;--addg:#ccf5d6;--addw:#9be9ae;--delbg:#fff0ee;--delg:#ffd9d6;--delw:#ffb3ad;--chip:#ddf4ff;--ctxg:#f6f8fa;--hit:#fff1b8;--acc:#1a7f37;--rem:#cf222e;height:100%;display:flex;flex-direction:column;position:relative;background:var(--desk);color:var(--fg);font:14px system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;overflow:hidden}
.hmpdf.dark{--desk:#05080c;--paper:#0d1117;--fg:#e6edf3;--mut:#9198a1;--bd:#30363d;--bar:#161b22;--link:#58a6ff;--addbg:#0f2a1a;--addg:#15381f;--addw:#2a7d42;--delbg:#301316;--delg:#431a1d;--delw:#8e3a3f;--chip:#12263a;--ctxg:#161b22;--hit:#5c4b00;--acc:#3fb950;--rem:#f85149}
.hmpdf *{box-sizing:border-box}
.hmpdf [hidden]{display:none!important}
.hmpdf-bar{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;padding:6px 10px;background:var(--bar);border-bottom:1px solid var(--bd);flex:none}
.hmpdf-bar button,.hmpdf-bar select{font:inherit;padding:3px 10px;border:1px solid var(--bd);border-radius:6px;background:var(--paper);color:var(--fg);cursor:pointer}
.hmpdf-bar button:hover{border-color:var(--link)}.hmpdf-bar button[aria-pressed=true]{background:var(--link);color:#fff;border-color:var(--link)}
.hmpdf-bar label{display:inline-flex;gap:4px;align-items:center;white-space:nowrap;cursor:pointer}
.hmpdf-seg{display:inline-flex}.hmpdf-seg button:first-child{border-radius:6px 0 0 6px}.hmpdf-seg button:last-child{border-radius:0 6px 6px 0;margin-left:-1px}
.hmpdf-sum{font-weight:600}.hmpdf-sum .a{color:var(--acc)}.hmpdf-sum .d{color:var(--rem)}
.hmpdf-st{color:var(--mut);margin-left:auto;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;max-width:40%}
.hmpdf-note{display:flex;gap:10px;align-items:center;padding:6px 12px;background:#fff4d6;color:#4a3b00;border-bottom:1px solid #e6cf84;flex:none}
.hmpdf.dark .hmpdf-note{background:#3a2f0b;color:#f3dfa0;border-color:#6b5712}
.hmpdf-note[hidden]{display:none}
.hmpdf-note button{font:inherit;padding:2px 10px;border-radius:6px;border:1px solid currentColor;background:transparent;color:inherit;cursor:pointer}
.hmpdf-main{flex:1;min-height:0;display:flex;position:relative}
.hmpdf-files{width:290px;flex:none;display:flex;flex-direction:column;background:var(--paper);border-right:1px solid var(--bd);min-height:0}
.hmpdf-files[hidden]{display:none}
.hmpdf-files h2{margin:0;padding:8px 12px;font-size:12px;letter-spacing:.04em;text-transform:uppercase;color:var(--mut);border-bottom:1px solid var(--bd)}
.hmpdf-fl{flex:1;min-height:0;overflow:auto;position:relative}
.hmpdf-flv{position:sticky;top:0;left:0;overflow:hidden;margin-bottom:0}
.hmpdf-fr{position:absolute;left:0;right:0;height:${FL_H}px;padding:4px 10px;cursor:pointer;display:grid;grid-template-columns:22px 1fr auto;grid-template-rows:18px 14px;column-gap:8px;align-items:center;border-left:3px solid transparent}
.hmpdf-fr:hover{background:var(--ctxg)}.hmpdf-fr.cur{background:var(--chip);border-left-color:var(--link)}
.hmpdf-fr .bg{grid-row:1/3;width:22px;height:22px;border-radius:5px;font:700 11px/22px system-ui;text-align:center;color:#fff}
.bg.m{background:#9a6700}.bg.a{background:#1a7f37}.bg.d{background:#cf222e}.bg.r{background:#0969da}.bg.c{background:#6639ba}.bg.b{background:#57606a}
.hmpdf-fr .nm{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-weight:600;font-size:13px}.hmpdf-fr .dr{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:var(--mut);font-size:11px;direction:rtl;text-align:left}
.hmpdf-fr .ct{grid-row:1;grid-column:3;font:11px ui-monospace,Consolas,monospace;white-space:nowrap}.hmpdf-fr .ct .a{color:var(--acc)}.hmpdf-fr .ct .d{color:var(--rem)}
.hmpdf-fr .pb{grid-row:2;grid-column:3;height:5px;display:flex;width:44px;justify-self:end;background:var(--bd);border-radius:2px;overflow:hidden}.pb i{display:block;height:100%}.pb .ga{background:var(--acc)}.pb .gd{background:var(--rem)}
.hmpdf-doc{flex:1;min-width:0;overflow:auto;position:relative;outline:none}
.hmpdf-view{position:sticky;top:0;left:0;overflow:hidden;margin:0 auto;background:var(--paper);box-shadow:0 1px 6px #0003;border:1px solid var(--bd);border-top:0;border-bottom:0}
.hmpdf-layer{position:absolute;left:0;top:0;will-change:transform}
.hmpdf-blk{position:absolute;left:0;right:0}
.hmpdf-head{position:absolute;left:0;right:0;top:0;background:var(--paper)}
.hmpdf-fh{height:${FILE_H}px;display:flex;align-items:center;gap:10px;padding:0 14px;border-top:2px solid var(--bd);border-bottom:1px solid var(--bd);background:var(--bar);white-space:nowrap}
.hmpdf-fh .bg{flex:none;padding:0 8px;height:22px;border-radius:11px;font:600 12px/22px system-ui;color:#fff}
.hmpdf-fh .pt{font:600 15px system-ui;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:0 1 auto}
.hmpdf-fh .ct{font:12px ui-monospace,Consolas,monospace;flex:none}.hmpdf-fh .ct .a{color:var(--acc)}.hmpdf-fh .ct .d{color:var(--rem)}
.hmpdf-fh .meta{color:var(--mut);font-size:12px;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:1 1 0}
.hmpdf-fh button,.hmpdf-hh button{font:12px system-ui;padding:2px 8px;border:1px solid var(--bd);border-radius:5px;background:var(--paper);color:var(--fg);cursor:pointer;flex:none}
.hmpdf-fh button:hover,.hmpdf-hh button:hover{border-color:var(--link)}
.hmpdf-card{margin:12px 14px;padding:10px 14px;border:1px solid var(--bd);border-radius:8px;background:var(--paper);overflow:hidden}
.hmpdf-card h3{margin:0 0 2px;font:600 16px/1.3 system-ui;overflow-wrap:anywhere}.hmpdf-card .by{color:var(--mut);font-size:12px;margin-bottom:6px}
.hmpdf-card pre{margin:4px 0 0;font:12.5px/1.45 ui-monospace,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere;max-height:220px;overflow:hidden}
.hmpdf-card .tag{display:inline-block;padding:0 6px;border-radius:9px;background:var(--chip);color:var(--link);font-size:11px;margin-right:6px;vertical-align:2px}
.hmpdf-stub{height:${STUB_H}px;display:flex;align-items:center;justify-content:center;color:var(--mut);background:var(--ctxg);border-bottom:1px solid var(--bd);padding:0 14px;text-align:center}
.hmpdf-hh{position:absolute;left:0;right:0;height:${HUNK_H}px;display:flex;align-items:center;gap:10px;padding:0 14px;background:var(--chip);border-bottom:1px solid var(--bd);white-space:nowrap}
.hmpdf-hh .chip{font:600 12px system-ui;color:var(--link);flex:none}.hmpdf-hh .fn{font:12px ui-monospace,Consolas,monospace;color:var(--mut);overflow:hidden;text-overflow:ellipsis;flex:1;min-width:0}
.hmpdf-r{position:absolute;left:0;display:flex;font:13px/${ROW_H}px ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;tab-size:var(--tab,4)}
.hmpdf-r .h{display:flex;flex:1 1 0;min-width:0;overflow:hidden}
.hmpdf-r .g{flex:none;width:var(--gw,48px);text-align:right;padding-right:8px;color:var(--mut);background:var(--ctxg);user-select:none;-webkit-user-select:none;font-size:12px}
.hmpdf-r .g::before{content:attr(data-n)}
.hmpdf-r .s{flex:none;width:18px;text-align:center;user-select:none;-webkit-user-select:none;font-weight:700}.hmpdf-r .s::before{content:attr(data-s)}
.hmpdf-r .t{flex:1 1 auto;white-space:pre;padding-right:12px;min-width:0;overflow:hidden;text-indent:calc(-1 * var(--sx,0px))}
.hmpdf.wrap .hmpdf-r .t{white-space:pre-wrap;overflow-wrap:anywhere;text-indent:0}
.hmpdf-r.d .t,.hmpdf-r .h.d .t,.hmpdf-r.d .s,.hmpdf-r .h.d .s{background:var(--delbg)}.hmpdf-r.d .g,.hmpdf-r .h.d .g{background:var(--delg)}
.hmpdf-r.a .t,.hmpdf-r .h.a .t,.hmpdf-r.a .s,.hmpdf-r .h.a .s{background:var(--addbg)}.hmpdf-r.a .g,.hmpdf-r .h.a .g{background:var(--addg)}
.hmpdf-r.d .s,.hmpdf-r .h.d .s{color:var(--rem)}.hmpdf-r.a .s,.hmpdf-r .h.a .s{color:var(--acc)}
.hmpdf-r .h.e .t,.hmpdf-r .h.e .s,.hmpdf-r .h.e .g{background:repeating-linear-gradient(135deg,transparent 0 5px,var(--bd) 5px 6px)}
.hmpdf-r .h+.h{border-left:1px solid var(--bd)}
.hmpdf-r .w{border-radius:3px}.hmpdf-r .d .w,.hmpdf-r.d .w{background:var(--delw)}.hmpdf-r .a .w,.hmpdf-r.a .w{background:var(--addw)}
.hmpdf-r .nn::after{content:"\\00a0 No newline at end of file";font:italic 11px system-ui;color:var(--mut);user-select:none}
.hmpdf-r.hit{outline:2px solid var(--link);outline-offset:-2px}.hmpdf-r.cur{box-shadow:inset 3px 0 0 var(--link)}
.hmpdf-r.x{background:var(--ctxg);color:var(--link);cursor:pointer;font:12px/${XH}px system-ui;padding-left:14px;border-top:1px dashed var(--bd);border-bottom:1px dashed var(--bd)}
.hmpdf-r.x::before{content:"\\22EF  "}.hmpdf-r.x:hover{text-decoration:underline}
.hmpdf-ph{position:absolute;left:0;right:0;color:var(--mut);padding:10px 14px;font-size:12px}
.hmpdf.selR .hmpdf-r .h:first-child .t{user-select:none;-webkit-user-select:none}.hmpdf.selL .hmpdf-r .h+.h .t{user-select:none;-webkit-user-select:none}
.hmpdf-msg{padding:30px;text-align:center;color:var(--mut)}
.hmpdf-text{flex:1;min-height:0;position:relative}
.hmpdf-toggle-files{display:none}
@media (max-width:700px){.hmpdf-files{position:absolute;z-index:5;left:0;top:0;bottom:0;width:min(86%,320px);box-shadow:4px 0 14px #0005}.hmpdf-view{margin:0;border-left:0;border-right:0}.hmpdf-st{max-width:100%;margin-left:0}}
@media print{.hmpdf-bar,.hmpdf-files,.hmpdf-note{display:none!important}}
`;

export async function mountDiff(file, container, { signal } = {}) {
  signal?.throwIfAborted();
  let prefs = {}; try { prefs = JSON.parse(localStorage.getItem(PREF_KEY) || '{}') || {}; } catch { }
  const savePrefs = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify({ mode: S.mode, wrap: S.wrap, tab: S.tab, files: S.showFiles })); } catch { } };
  const S = { mode: prefs.mode === 'side' || prefs.mode === 'unified' ? prefs.mode : null, wrap: !!prefs.wrap, tab: [2, 4, 8].includes(prefs.tab) ? prefs.tab : 4, ws: false, all: false, showFiles: prefs.files === undefined ? (typeof innerWidth === 'number' && innerWidth > 700) : prefs.files !== false, exp: new Set() };
  const root = el('section', 'hmpdf'), style = el('style'); style.textContent = CSS; root.append(style); root.tabIndex = -1;
  if (!bright(container)) root.classList.add('dark');
  const bar = el('div', 'hmpdf-bar'), noteBar = el('div', 'hmpdf-note'), main = el('div', 'hmpdf-main'), filesPane = el('aside', 'hmpdf-files'), flScroll = el('div', 'hmpdf-fl'), flView = el('div', 'hmpdf-flv'), flSpacer = el('div'), doc = el('div', 'hmpdf-doc'), view = el('div', 'hmpdf-view'), layer = el('div', 'hmpdf-layer'), spacer = el('div'), textHost = el('div', 'hmpdf-text');
  noteBar.hidden = true; textHost.hidden = true; doc.tabIndex = 0; doc.setAttribute('aria-label', 'Changes'); filesPane.setAttribute('aria-label', 'Files changed');
  const h2 = el('h2', null, 'Files'); flScroll.append(flView, flSpacer); filesPane.append(h2, flScroll); view.append(layer); doc.append(view, spacer); main.append(filesPane, doc, textHost); root.append(bar, noteBar, main); container.append(root);

  // ---- toolbar ----
  const btn = (txt, title, fn) => { const b = el('button', null, txt); b.type = 'button'; if (title) b.title = title; b.onclick = fn; return b; };
  const bFiles = btn('Files', 'Show or hide the file list', () => { S.showFiles = !S.showFiles; filesPane.hidden = !S.showFiles; bFiles.setAttribute('aria-pressed', String(S.showFiles)); savePrefs(); resize(); });
  const sum = el('span', 'hmpdf-sum', 'Reading…'), st = el('span', 'hmpdf-st');
  const seg = el('span', 'hmpdf-seg'), bUni = btn('Unified', 'One column', () => setMode('unified')), bSide = btn('Side by side', 'Old and new next to each other', () => setMode('side')); seg.append(bUni, bSide);
  const lab = (txt, fn) => { const l = el('label'), i = el('input'); i.type = 'checkbox'; i.onchange = () => fn(i.checked); l.append(i, document.createTextNode(txt)); return [l, i]; };
  const [lWs] = lab('Ignore whitespace', v => { S.ws = v; recount(); });
  const [lWrap, iWrap] = lab('Wrap lines', v => { S.wrap = v; root.classList.toggle('wrap', v); savePrefs(); relayoutAll(); }); iWrap.checked = S.wrap; root.classList.toggle('wrap', S.wrap);
  const [lAll, ] = lab('Show all lines', v => { S.all = v; relayoutAll(); });
  const tabSel = el('select'); tabSel.title = 'Tab size'; for (const n of [2, 4, 8]) { const o = el('option', null, 'Tab ' + n); o.value = n; tabSel.append(o); } tabSel.value = S.tab; tabSel.onchange = () => { S.tab = +tabSel.value; root.style.setProperty('--tab', S.tab); savePrefs(); };
  const bPrint = btn('Print', 'Print the changes', () => printAll()), bText = btn('Plain text', 'Show the file as plain text', () => togglePlain());
  bar.append(bFiles, sum, seg, lWs, lWrap, lAll, tabSel, bPrint, bText, st); bFiles.setAttribute('aria-pressed', String(S.showFiles)); filesPane.hidden = !S.showFiles; root.style.setProperty('--tab', S.tab);
  const status = t => { st.textContent = t; };
  let toastT = 0; const toast = t => { st.textContent = t; clearTimeout(toastT); toastT = setTimeout(() => updateStatus(), 2500); };

  // ---- state ----
  let closed = false, ix = newIndex(), plainIx = null, worker = null, passId = 0, reading = true, readPct = 0;
  let viewW = 800, viewH = 600, cw = 7.8, docY = 0, sx = 0, total = 0, ratio = 1, fw = new Float64Array(1025), fwN = 0, hh = new Float32Array(1024), contentW = 0, curFile = -1, built = null, raf = 0, plain = null, plainAbort = null, plainCleanup = null;
  const cache = new Map(), hdrCache = new Map(), nameCache = new Map(), cardH = new Map(), disposers = [];
  const listen = (t, ev, fn, o) => { t.addEventListener(ev, fn, o); disposers.push(() => t.removeEventListener(ev, fn, o)); };
  const live = () => !closed && !signal?.aborted;

  // Fenwick tree over block heights
  const fwPrefix = i => { let s = 0; for (; i > 0; i -= i & -i) s += fw[i]; return s; };
  const fwAdd = (i, d) => { for (i++; i <= fwN; i += i & -i) fw[i] += d; };
  const fwFind = y => { let pos = 0, rem = y, step = 1; while (step * 2 <= fwN) step *= 2; for (; step; step >>= 1) { const n = pos + step; if (n <= fwN && fw[n] <= rem) { pos = n; rem -= fw[n]; } } return Math.min(pos, fwN - 1); };
  const prefix = i => fwPrefix(i);
  function fwPush(v) {
    const n = ++fwN; if (n >= fw.length) { const b = new Float64Array(fw.length * 2); b.set(fw); fw = b; const h = new Float32Array(fw.length); h.set(hh); hh = h; }
    const lb = n & -n; fw[n] = v + (fwPrefix(n - 1) - fwPrefix(n - lb)); hh[n - 1] = v; total += v;
  }
  function fwRebuild() { fw.fill(0); for (let i = 1; i <= fwN; i++) { fw[i] += hh[i - 1]; const j = i + (i & -i); if (j <= fwN) fw[j] += fw[i]; } total = 0; for (let i = 0; i < fwN; i++) total += hh[i]; }
  const sideMode = () => S.mode === 'side' && viewW >= 600;
  const metrics = () => { const dg = ix.maxDigits; const gw = Math.ceil(dg * cw) + 16; return { gw, sign: 18 }; };
  function estH(bi) {
    const b = ix.b, fl = b.flags.a[bi], fi = b.file.a[bi]; let h = 0;
    if (fl & B_FIRST || fl & B_STUB) { h += FILE_H; if (ix.f.flags.a[fi] & F_MAIL && ix.f.preLen.a[fi]) h += CARD_EST; }
    if (fl & B_STUB) h += STUB_H;
    if (fl & B_HH) h += HUNK_H;
    h += (sideMode() && !(fl & B_COMB) ? b.side.a[bi] : b.rows.a[bi]) * ROW_H;
    if (bi === ix.f.b0.a[fi] + ix.f.bn.a[fi] - 1) h += PAD;
    return h;
  }
  function onNewBlocks(from) { for (let i = from; i < ix.nb; i++) fwPush(estH(i)); updateSpacer(); schedule(true); }
  function updateSpacer() {
    const tp = total + 40, hs = Math.min(tp, MAXH);
    ratio = tp > hs && hs > viewH ? (tp - viewH) / (hs - viewH) : 1;
    const { gw, sign } = metrics(), area = sideMode() ? viewW / 2 - gw - sign - 14 : viewW - 2 * gw - sign - 14, extra = S.wrap ? 0 : Math.max(0, Math.ceil(contentW - area));
    spacer.style.height = Math.ceil(hs) + 'px'; spacer.style.width = ((doc.clientWidth || viewW) + extra) + 'px';
  }
  function setH(bi, h) {
    const d = h - hh[bi]; if (!d || Math.abs(d) < 0.01) return; const bottom = prefix(bi + 1); hh[bi] = h; fwAdd(bi, d); total += d;
    if (bottom <= docY) { docY += d; }
    updateSpacer();
  }
  function setDocY(y) { docY = Math.max(0, Math.min(y, Math.max(0, total + 40 - viewH))); doc.scrollTop = docY / ratio; schedule(); }
  function resize() {
    const r = doc.getBoundingClientRect(); const w = Math.max(200, Math.floor(doc.clientWidth || r.width)), h = Math.max(100, Math.floor(doc.clientHeight || r.height));
    const margin = w <= 700 ? 0 : 16; viewW = w - margin * 2 - (doc.offsetWidth - doc.clientWidth > 0 ? 0 : 0); viewH = h;
    lastDim = doc.clientWidth + 'x' + doc.clientHeight + 'x' + filesPane.clientHeight;
    view.style.width = viewW + 'px'; view.style.height = viewH + 'px'; view.style.marginBottom = -viewH + 'px'; view.style.marginLeft = margin + 'px'; view.style.marginRight = margin + 'px';
    layer.style.setProperty('--vw', viewW + 'px'); flView.style.height = flScroll.clientHeight + 'px';
    if (S.mode === null) S.mode = w >= 900 ? 'side' : 'unified'; syncModeButtons();
    relayoutAll(true);
  }
  function syncModeButtons() { const sd = sideMode(); bUni.setAttribute('aria-pressed', String(!sd)); bSide.setAttribute('aria-pressed', String(sd)); bSide.disabled = viewW < 600; bSide.title = viewW < 600 ? 'Not enough room for two columns' : 'Old and new next to each other'; }
  function setMode(m) { if (S.mode === m) return; const a = anchor(); S.mode = m; syncModeButtons(); savePrefs(); relayoutAll(); restore(a); }
  function anchor() { const bi = fwN ? fwFind(docY) : 0; return { off: ix.nb ? ix.b.off.a[bi] : 0, dy: docY - prefix(bi), bi }; }
  function bsearchBlock(off) { let lo = 0, hi = ix.nb - 1, r = 0; const a = ix.b.off.a; while (lo <= hi) { const m = (lo + hi) >> 1; if (a[m] <= off) { r = m; lo = m + 1; } else hi = m - 1; } return r; }
  function restore(a) { if (!ix.nb) return; const bi = bsearchBlock(a.off); setDocY(prefix(bi) + Math.min(a.dy, hh[bi])); }

  // ---- block loading ----
  async function getHeader(fi) {
    let h = hdrCache.get(fi); if (h) return h;
    const off = ix.f.off.a[fi], len = Math.min(ix.f.hdr.a[fi], 65536);
    const text = dec.decode(new Uint8Array(await file.slice(off, off + len).arrayBuffer())); h = parseHeader(text.split('\n').slice(0, 60));
    if (hdrCache.size > 3000) hdrCache.clear(); hdrCache.set(fi, h); return h;
  }
  async function nameOf(fi) {
    const n = ix.names[fi]; if (n != null) return n.split('\u0000');
    const c = nameCache.get(fi); if (c) return c;
    const h = await getHeader(fi); const r = h.o !== h.n && (h.status === S_R || h.status === S_C) ? [h.o, h.n] : [h.path]; if (nameCache.size > 4000) nameCache.clear(); nameCache.set(fi, r); return r;
  }
  const loading = new Map();
  function ensure(bi) {
    const c = cache.get(bi); if (c) { cache.delete(bi); cache.set(bi, c); return Promise.resolve(c); }
    let p = loading.get(bi); if (p) return p; const myIx = ix;
    p = (async () => {
      const b = ix.b, off = b.off.a[bi], len = b.len.a[bi], fl = b.flags.a[bi], fi = b.file.a[bi];
      const L = { bi, fl, fi, raw: [], head: null, mail: null, hdr: null, disp: null };
      if (!(fl & B_STUB)) { const text = dec.decode(new Uint8Array(await file.slice(off, off + len).arrayBuffer())); const r = decodeBlock(text, { off, flags: fl, os: b.os.a[bi], ns: b.ns.a[bi] }); L.raw = r.rows; L.head = r.head; }
      if (fl & B_FIRST || fl & B_STUB) {
        L.hdr = await getHeader(fi);
        if (ix.f.flags.a[fi] & F_MAIL && ix.f.preLen.a[fi]) { const po = ix.f.preOff.a[fi], pl = Math.min(ix.f.preLen.a[fi], 65536); const tx = dec.decode(new Uint8Array(await file.slice(po + ix.f.preLen.a[fi] - pl, po + ix.f.preLen.a[fi]).arrayBuffer())); L.mail = parseMail(tx); }
      }
      if (myIx !== ix || !live()) return L;
      cache.set(bi, L); if (cache.size > 40) { const k = cache.keys().next().value; cache.delete(k); }
      layoutLoaded(L); return L;
    })().finally(() => loading.delete(bi)); loading.set(bi, p); return p;
  }
  // ---- per-loaded-block layout: display items, wrap heights, collapsed context ----
  const wrapCols = side => { const { gw, sign } = metrics(); const avail = side ? viewW / 2 - gw - sign - 14 : viewW - 2 * gw - sign - 14; return Math.max(8, Math.floor(avail / cw)); };
  const dw = s => { let w = 0; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); w += c === 9 ? S.tab : c >= 0x1100 && (c <= 0x115f || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xff00 && c <= 0xff60)) ? 2 : 1; } return w; };
  function layoutLoaded(L) {
    const comb = !!(L.fl & B_COMB), side = sideMode() && !comb; L.side = side;
    if (L.layWs !== S.ws || !L.lay) { L.lay = layoutRows(L.raw, S.ws); L.layWs = S.ws; for (const [l, r] of L.lay.side) if (l && r && l.k === 1 && r.k === 2) { l.pw = r; r.pw = l; l.m = r.m = undefined; } }
    let items = side ? L.lay.side.map(([l, r]) => ({ l, r })) : L.lay.uni.map(r => ({ r }));
    const isCtx = it => (side ? it.l && it.l === it.r : it.r) && (it.r.k === 0 && !it.r.ws);
    if (!S.all) {
      const out = []; let i = 0; const n = items.length;
      while (i < n) {
        if (!isCtx(items[i])) { out.push(items[i++]); continue; }
        let j = i; while (j < n && isCtx(items[j])) j++;
        const lead = i === 0 && (L.fl & B_HH), nx = L.bi + 1, endHunk = nx >= ix.nb || (ix.b.flags.a[nx] & (B_HH | B_FIRST)), trail = j === n && endHunk, len = j - i;
        const ka = lead ? 0 : C, kb = trail ? 0 : C;
        const hidden = len - ka - kb;
        if (hidden >= 5 && !S.exp.has(items[i + ka].r.off)) { for (let q = i; q < i + ka; q++) out.push(items[q]); out.push({ x: hidden, key: items[i + ka].r.off }); for (let q = j - kb; q < j; q++) out.push(items[q]); }
        else for (let q = i; q < j; q++) out.push(items[q]);
        i = j;
      }
      items = out;
    }
    L.items = items; const cum = new Float32Array(items.length + 1); const cols = S.wrap ? wrapCols(side) : 0;
    for (let i = 0; i < items.length; i++) {
      const it = items[i]; let h = ROW_H;
      if (it.x) h = XH; else if (S.wrap) { const a = it.r ? Math.ceil(Math.max(1, dw(it.r.t)) / cols) : 1, c = side && it.l ? Math.ceil(Math.max(1, dw(it.l.t)) / cols) : 1; h = ROW_H * Math.max(a, c); }
      cum[i + 1] = cum[i] + h;
      if (!S.wrap && !it.x) { const w = Math.max(it.r ? it.r.t.length : 0, it.l ? it.l.t.length : 0); if (w > L.maxc) L.maxc = w; }
    }
    L.cum = cum; L.bodyH = cum[items.length];
    L.starts = []; let prev = true; for (let i = 0; i < items.length; i++) { const it = items[i], chg = !it.x && (side ? (it.l !== it.r) : it.r.k !== 0); if (chg && prev) L.starts.push(i); prev = !chg; }
    L.mc = L.mc || 0; if (!S.wrap) { let mc = 0; for (const r of L.raw) if (r.t.length > mc) mc = r.t.length; L.maxc = Math.min(mc, 4000); if (L.maxc) { const need = L.maxc * cw; if (need > contentW) { contentW = need; updateSpacer(); } } }
    L.headH = headHeight(L); const bi = L.bi, fl = L.fl;
    let h = L.headH + (fl & B_HH ? HUNK_H : 0) + L.bodyH; if (bi === ix.f.b0.a[L.fi] + ix.f.bn.a[L.fi] - 1) h += PAD;
    setH(bi, h);
  }
  function headHeight(L) { let h = 0; if (L.fl & B_FIRST || L.fl & B_STUB) { h += FILE_H; if (L.mail) h += cardH.get(L.fi) || CARD_EST; if (L.fl & B_STUB) h += STUB_H; } return h; }
  function relayoutAll(keep) {
    const a = keep ? null : null; void a; contentW = 0;
    for (const L of cache.values()) layoutLoaded(L);
    for (let i = 0; i < fwN; i++) if (!cache.has(i)) hh[i] = estH(i);
    fwRebuild(); updateSpacer(); built = null; schedule(true);
  }

  // ---- drawing ----
  function schedule(force) { if (force) built = null; if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (live()) render(); }); }
  function mkCell(row, cls, which) {
    const h = el('div', 'h ' + cls); const { gw } = metrics();
    if (!row) { h.className = 'h e'; const g = el('span', 'g'); g.dataset.n = ''; const s = el('span', 's'); h.append(g, s, el('span', 't')); return h; }
    const g = el('span', 'g'); g.dataset.n = which === 'L' ? (row.o || '') : (row.n || ''); g.style.setProperty('--gw', gw + 'px');
    const s = el('span', 's'); s.dataset.s = row.k === 1 ? '−' : row.k === 2 ? '+' : ' ';
    h.append(g, s, mkText(row)); return h;
  }
  function marks(row) { if (row.m === undefined) { row.m = null; if (row.pw) { const d = row.k === 1 ? wordDiff(row.t, row.pw.t) : wordDiff(row.pw.t, row.t); if (d) { if (row.k === 1) { row.m = d.a; row.pw.m = d.b; } else { row.m = d.b; row.pw.m = d.a; } } else row.pw.m = null; } } return row.m; }
  function mkText(row) {
    const t = el('span', 't' + (row.nn ? ' nn' : '')), m = row.k !== 0 ? marks(row) : null;
    if (!m || !m.length) { t.textContent = row.t; return t; }
    let p = 0; for (let i = 0; i < m.length; i += 2) { if (m[i] > p) t.append(document.createTextNode(row.t.slice(p, m[i]))); const w = el('span', 'w'); w.textContent = row.t.slice(m[i], m[i + 1]); t.append(w); p = m[i + 1]; }
    if (p < row.t.length) t.append(document.createTextNode(row.t.slice(p))); return t;
  }
  const kindCls = r => r.k === 1 ? 'd' : r.k === 2 ? 'a' : 'c';
  function mkRow(L, it, top, h, width) {
    const { gw, sign } = metrics();
    if (it.x) { const r = el('div', 'hmpdf-r x', fmtN(it.x) + ' unchanged lines — show'); r.style.top = top + 'px'; r.style.height = h + 'px'; r.style.width = width + 'px'; r.onclick = () => { S.exp.add(it.key); relayoutAll(); }; r.tabIndex = 0; r.onkeydown = e => { if (e.key === 'Enter') r.onclick(); }; return r; }
    const r = el('div', 'hmpdf-r'); r.style.top = top + 'px'; r.style.height = h + 'px'; r.style.width = width + 'px'; r.style.setProperty('--gw', gw + 'px');
    if (L.side) { r.dataset.o = (it.r || it.l).off; const l = it.l ? mkCell(it.l, it.l === it.r ? 'c' : kindCls(it.l), 'L') : mkCell(null), rr = it.r ? mkCell(it.r, it.l === it.r ? 'c' : kindCls(it.r), 'R') : mkCell(null); r.append(l, rr); }
    else { const row = it.r; r.className += ' ' + kindCls(row); r.dataset.o = row.off; const g1 = el('span', 'g'), g2 = el('span', 'g'); g1.dataset.n = row.o || ''; g2.dataset.n = row.n || ''; g2.style.setProperty('--gw', gw + 'px'); const s = el('span', 's'); s.dataset.s = row.p ? row.p : row.k === 1 ? '−' : row.k === 2 ? '+' : ' '; if (row.p) s.style.width = Math.max(18, row.p.length * cw + 6) + 'px'; r.append(g1, g2, s, mkText(row)); void sign; }
    return r;
  }
  function mkHead(L) {
    const f = el('div', 'hmpdf-head'), fi = L.fi, h = L.hdr, flg = ix.f.flags.a[fi], stt = flg & 7, [letter, label, cls] = STATUS[stt] || STATUS[0];
    const fh = el('div', 'hmpdf-fh'), bg = el('span', 'bg ' + (flg & F_BIN ? 'b' : cls), flg & F_BIN ? 'Binary' : label); fh.append(bg);
    const pt = el('span', 'pt', h ? h.disp : '…'); pt.title = h ? h.disp : ''; fh.append(pt);
    const ct = el('span', 'ct'); const a = ix.f.add.a[fi], d = ix.f.del.a[fi]; if (a || d) { const sa = el('span', 'a', '+' + fmtN(a)), sd = el('span', 'd', '−' + fmtN(d)); ct.append(sa, document.createTextNode(' '), sd); fh.append(ct); }
    const meta = []; if (h) { if (h.modes) meta.push('mode ' + h.modes[0] + ' → ' + h.modes[1]); if (h.sim && h.sim < 100 && (stt === S_R || stt === S_C)) meta.push(h.sim + '% similar'); else if (h.sim === 100) meta.push('no content changes'); if (flg & F_COMB) meta.push('merge (combined) diff'); if (flg & F_CTX) meta.push('context diff'); if (flg & F_NORM) meta.push('normal diff'); }
    fh.append(el('span', 'meta', meta.join(' · ')));
    fh.append(btn('Copy path', 'Copy the file path', () => copyText(h ? h.path : '')), btn('Open raw', 'Open the raw changes of this file', () => openRaw(fi)));
    f.append(fh);
    if (L.mail) { const c = el('div', 'hmpdf-card'), m = L.mail, t = el('h3'); if (m.tag) t.append(el('span', 'tag', m.tag)); t.append(document.createTextNode(m.subject || '(no subject)')); c.append(t, el('div', 'by', [m.from, m.date].filter(Boolean).join(' · ') + (m.commit ? ' · ' + m.commit.slice(0, 10) : ''))); if (m.body) c.append(el('pre', null, m.body.length > 3000 ? m.body.slice(0, 3000) + '…' : m.body)); if (m.stat) c.append(el('pre', null, m.stat.split('\n').slice(0, 12).join('\n'))); f.append(c); L.card = c; }
    if (L.fl & B_STUB) { let t = flg & F_BIN ? 'Binary file — the changes can’t be shown here.' : stt === S_R ? 'Renamed' + (h && h.sim ? ' (' + h.sim + '% similar)' : '') + ' — no changes inside the file.' : h && h.modes ? 'Only the file permissions changed.' : stt === S_A ? 'Empty file added.' : stt === S_D ? 'Empty file deleted.' : 'No changes to show.'; f.append(el('div', 'hmpdf-stub', t)); }
    return f;
  }
  function mkHunkHead(L, top) {
    const hd = el('div', 'hmpdf-hh'); hd.style.top = top + 'px'; const hdr = L.head; hd.append(el('span', 'chip', hdr ? hdr.label : 'Changes'), el('span', 'fn', hdr && hdr.fn ? hdr.fn : '')); hd.append(btn('Copy hunk', 'Copy this hunk', () => copyHunk(L.bi))); return hd;
  }
  let flash = null;
  function render() {
    if (!ix.nb) { layer.replaceChildren(); return; }
    const H = viewH, y0 = Math.max(0, docY - H), y1 = docY + H * 2;
    if (!built || docY < built.y0 + H * 0.2 && built.y0 > 0 || docY + H > built.y1 - H * 0.2 && built.y1 < total) { rebuild(y0, y1); }
    if (!built) { schedule(); return; }
    layer.style.transform = `translateY(${built.y0 - docY}px)`; layer.style.setProperty('--sx', (S.wrap ? 0 : sx) + 'px');
    const cf = ix.b.file.a[fwFind(docY + H * 0.25)]; if (cf !== curFile) { curFile = cf; const ch = flScroll.clientHeight, ty = curFile * FL_H / flRatio; if (ty < flScroll.scrollTop || ty + FL_H > flScroll.scrollTop + ch) flScroll.scrollTop = Math.max(0, ty - ch / 2); renderFiles(); updateStatus(); }
  }
  function rebuild(y0, y1) {
    const H = viewH;
    const myBuilt = { y0, y1 }; let bi = fwFind(y0), top = prefix(bi); const frag = document.createDocumentFragment(), need = []; y0 = top; myBuilt.y0 = top;
    const width = viewW;
    for (; bi < ix.nb && top < y1; bi++) {
      const h = hh[bi], L = cache.get(bi), blk = el('div', 'hmpdf-blk'); blk.style.top = (top - y0) + 'px'; blk.style.height = h + 'px'; blk.dataset.b = bi;
      if (!L) { const ph = el('div', 'hmpdf-ph', 'Loading…'); ph.style.top = '0'; blk.append(ph); need.push(bi); }
      else {
        let ry = 0; if (L.fl & B_FIRST || L.fl & B_STUB) { blk.append(mkHead(L)); ry += L.headH; }
        if (L.fl & B_HH) { blk.append(mkHunkHead(L, ry)); ry += HUNK_H; }
        const n = L.items.length; if (n) { let a = 0, b = n; const cum = L.cum, bt = Math.max(0, y0 - top - ry - 1 - 0), lo = Math.max(0, docY - H - top - ry), hi = docY + H * 2 - top - ry; void bt;
          a = ub(cum, lo, n); b = Math.min(n, lb(cum, hi, n) + 1);
          for (let i = a; i < b; i++) blk.append(mkRow(L, L.items[i], ry + cum[i], cum[i + 1] - cum[i], width)); }
      }
      frag.append(blk); top += h;
    }
    myBuilt.y1 = top; built = myBuilt; layer.replaceChildren(frag); layer.style.width = viewW + 'px';
    for (const blk of layer.children) { const bi2 = +blk.dataset.b, L = cache.get(bi2); if (L && L.card) { const hgt = L.card.offsetHeight + FILE_H + 24 + (L.fl & B_STUB ? STUB_H : 0); const cH = hgt - FILE_H - (L.fl & B_STUB ? STUB_H : 0); if (Math.abs((cardH.get(L.fi) || 0) - cH) > 1) { cardH.set(L.fi, cH); layoutLoaded(L); built = null; schedule(); } } }
    if (flash) { markFlash(); }
    for (const b2 of need) ensure(b2).then(() => { if (live()) schedule(true); }).catch(() => { });
  }
  const ub = (cum, y, n) => { let lo = 0, hi = n; while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m + 1] <= y) lo = m + 1; else hi = m; } return lo; };
  const lb = (cum, y, n) => { let lo = 0, hi = n; while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < y) lo = m + 1; else hi = m; } return Math.min(lo, n); };
  function markFlash() { const f = flash; if (!f) return; const r = layer.querySelector(`.hmpdf-r[data-o="${f.off}"]`); if (!r) return; r.classList.add('hit'); if (f.q && !f.sel) { f.sel = true; try { const re = f.re; const tn = [...r.querySelectorAll('.t')].find(t => re.test(t.textContent)); if (tn) { re.lastIndex = 0; const m = re.exec(tn.textContent); const w = document.createTreeWalker(tn, 4); let pos = 0, n; const s = m.index, e = m.index + m[0].length; const range = document.createRange(); let set = false; while ((n = w.nextNode())) { const l = n.nodeValue.length; if (!set && s < pos + l) { range.setStart(n, s - pos); set = true; } if (set && e <= pos + l) { range.setEnd(n, e - pos); break; } pos += l; } if (set) { const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range); } } } catch { } } }

  // ---- file list ----
  let flRatio = 1;
  function renderFiles() {
    const n = ix.nf; const hs = Math.min(n * FL_H, MAXH), ch = flScroll.clientHeight; flRatio = n * FL_H > hs && hs > ch ? (n * FL_H - ch) / (hs - ch) : 1; flSpacer.style.height = hs + 'px'; flView.style.height = ch + 'px'; flView.style.marginBottom = -ch + 'px';
    const top = flScroll.scrollTop * flRatio, first = Math.floor(top / FL_H), cnt = Math.ceil(ch / FL_H) + 1; const frag = document.createDocumentFragment(); const maxCh = ix.maxChange || 1;
    for (let i = first; i < Math.min(n, first + cnt); i++) {
      const r = el('div', 'hmpdf-fr' + (i === curFile ? ' cur' : '')); r.style.top = (i * FL_H - top) + 'px'; r.dataset.f = i; r.setAttribute('role', 'button'); r.tabIndex = -1;
      const flg = ix.f.flags.a[i], [letter, label, cls] = STATUS[flg & 7] || STATUS[0], bg = el('span', 'bg ' + (flg & F_BIN ? 'b' : cls), flg & F_BIN ? 'B' : letter); bg.title = flg & F_BIN ? 'Binary' : label;
      const nm = el('span', 'nm'), dr = el('span', 'dr'), ct = el('span', 'ct'), pb = el('span', 'pb'); const a = ix.f.add.a[i], d = ix.f.del.a[i]; ct.append(el('span', 'a', '+' + fmtN(a)), document.createTextNode(' '), el('span', 'd', '−' + fmtN(d)));
      const t = a + d, wpx = t ? Math.max(6, Math.round(44 * Math.sqrt(t / maxCh))) : 0; if (t) { const ga = el('i', 'ga'), gd = el('i', 'gd'); ga.style.width = (wpx * a / t) + 'px'; gd.style.width = (wpx * d / t) + 'px'; pb.append(ga, gd); }
      const names = ix.names[i] != null ? ix.names[i].split('\u0000') : nameCache.get(i);
      const fill = nmz => { const p = nmz[nmz.length - 1], k = p.lastIndexOf('/'); nm.textContent = (nmz.length > 1 ? nmz[0].slice(nmz[0].lastIndexOf('/') + 1) + ' → ' : '') + p.slice(k + 1); dr.textContent = k >= 0 ? p.slice(0, k) : ''; r.title = nmz.length > 1 ? nmz[0] + ' → ' + p : p; };
      if (names) fill(names); else { nm.textContent = '…'; const idx = i; nameOf(i).then(x => { if (r.isConnected && +r.dataset.f === idx) fill(x); }).catch(() => { }); }
      r.append(bg, nm, ct, dr, pb); frag.append(r);
    }
    flView.replaceChildren(frag);
  }
  flView.addEventListener('click', e => { const r = e.target.closest('.hmpdf-fr'); if (!r) return; gotoFile(+r.dataset.f); if (innerWidthNarrow()) { filesPane.hidden = true; S.showFiles = false; bFiles.setAttribute('aria-pressed', 'false'); } });
  const innerWidthNarrow = () => root.clientWidth <= 700;
  listen(flScroll, 'scroll', () => renderFiles());
  function gotoFile(fi) { if (fi < 0 || fi >= ix.nf) return; const b0 = ix.f.b0.a[fi]; setDocY(prefix(b0)); curFile = -1; schedule(true); settle(b0); }
  function settle(b0, n = 0) { setTimeout(() => { if (!live() || n > 6) return; const want = prefix(b0); if (Math.abs(want - docY) > 2 && cache.has(b0)) { setDocY(want); } if (!cache.has(b0) || n < 3) settle(b0, n + 1); }, 120); }

  // ---- header / status ----
  function summary() {
    sum.textContent = ''; if (!ix.nf && reading) { sum.textContent = 'Reading… ' + readPct + '%'; return; }
    const n = ix.nf; sum.append(document.createTextNode(fmtN(n) + (n === 1 ? ' file changed, ' : ' files changed, ')), el('span', 'a', '+' + fmtN(ix.add)), document.createTextNode(' '), el('span', 'd', '−' + fmtN(ix.del)));
    if (reading) sum.append(document.createTextNode(' · reading… ' + readPct + '%'));
    if (recounting) sum.append(document.createTextNode(' · recounting…'));
  }
  function updateStatus() { if (curFile >= 0 && curFile < ix.nf) { nameOf(curFile).then(n => { if (live()) status('File ' + fmtN(curFile + 1) + ' of ' + fmtN(ix.nf) + ' · ' + n[n.length - 1]); }).catch(() => { }); } else status(''); }

  // ---- worker passes ----
  let recounting = false, lastProg = 0;
  function startPass(ws, target, onDone) {
    const id = ++passId; let w = null, fallbackStarted = false;
    const handle = m => {
      if (m.id !== id && m.id !== undefined || closed) return;
      if (m.type === 'batch') { const from = target.nb; if (!trimBatch(target, m.d)) return; addBatch(target, m.d); if (target === ix) { if (target.nf) target.maxChange = Math.max(target.maxChange || 1, ...(Array.from(m.d.files.add).map((v, i) => v + m.d.files.del[i]).slice(0, 5000))); onNewBlocks(from); renderFiles(); summary(); } }
      else if (m.type === 'progress') { readPct = Math.min(99, Math.floor(m.bytes / Math.max(1, file.size) * 100)); if (target === ix) { ix.add = m.add; ix.del = m.del; summary(); } }
      else if (m.type === 'done') { target.done = true; target.add = m.add; target.del = m.del; target.bad = m.bad; target.mails = m.mails; try { w?.terminate(); } catch { } if (w === worker) worker = null; onDone(m); }
      else if (m.type === 'error') { try { w?.terminate(); } catch { } onDone(m); }
    };
    const runMain = async () => { if (fallbackStarted) return; fallbackStarted = true; const { indexFile } = await import('./diff-index.mjs?v=fe428ff4'); indexFile(file, { ws, post: x => handle({ ...x, id }), cancelled: () => closed || id !== passId, yieldFn: () => new Promise(r => setTimeout(r, 0)) }); };
    try { w = new Worker(new URL('./diff-worker.mjs?v=4d0667f5', import.meta.url), { type: 'module' }); w.onmessage = e => handle(e.data); w.onerror = e => { try { w.terminate(); } catch { } if (!target.done) { e.preventDefault?.(); runMain(); } }; w.postMessage({ type: 'start', file, ws, id }); if (target === ix) worker = w; }
    catch { runMain(); }
    return () => { try { w?.postMessage({ type: 'cancel' }); w?.terminate(); } catch { } };
  }
  let cancelPass = null;
  function finishInitial(m) {
    reading = false; readPct = 100;
    if (m.type === 'error' || !ix.nf) { fallbackPlain(m.binary ? 'This file doesn’t look like text, so it is shown as plain text.' : 'Some parts of this file couldn’t be read as a diff, shown as plain text.'); return; }
    summary(); if (ix.bad) showNote('Some parts of this file couldn’t be read as a diff, shown as plain text.', 'View as plain text', () => togglePlain(true)); renderFiles(); schedule(true);
  }
  function recount() {
    if (reading) { lWs.querySelector('input').checked = S.ws = false; toast('Please wait until the file has been read.'); return; }
    cancelPass?.(); const ws = S.ws, a = anchor();
    if (!ws && plainIx) { swapIndex(plainIx, a); return; }
    if (!plainIx && !S.ws) { /* first pass is plain; nothing cached yet */ }
    if (ws && !plainIx && ix.nb < 100000) plainIx = ix;
    recounting = true; summary(); const target = newIndex();
    cancelPass = startPass(ws, target, m => { recounting = false; if (!live()) return; if (m.type === 'error') { toast('Couldn’t recount. Showing the usual counts.'); S.ws = false; lWs.querySelector('input').checked = false; summary(); return; } swapIndex(target, anchor0(a)); });
  }
  const anchor0 = a => a;
  function swapIndex(next, a) {
    if (ix !== plainIx && plainIx !== next && ix.nb >= 100000) { /* drop the big one */ }
    ix = next; cache.clear(); hdrCache.clear(); nameCache.clear(); cardH.clear(); hh = new Float32Array(Math.max(1024, ix.nb + 16)); fw = new Float64Array(hh.length + 1); fwN = 0; total = 0;
    for (let i = 0; i < ix.nb; i++) fwPush(estH(i)); ix.maxChange = 1; for (let i = 0; i < ix.nf; i += 1) { const t = ix.f.add.a[i] + ix.f.del.a[i]; if (t > ix.maxChange) ix.maxChange = t; }
    updateSpacer(); summary(); curFile = -1; built = null; restore(a); renderFiles(); schedule(true);
  }

  // ---- plain text fallback ----
  async function ensurePlain() {
    if (plain) return; plain = true; plainAbort = new AbortController(); const stem = file.name.replace(/\.[^.\\/]+$/, '') || file.name;
    try { const m = await import('../office-region/mount-text-region.mjs?v=cf8711b3'); plainCleanup = await m.mountTextRegion(new File([file], stem + '.txt', { type: 'text/plain', lastModified: file.lastModified }), textHost, { signal: plainAbort.signal }); } catch { textHost.textContent = 'The plain text view could not be opened.'; }
  }
  async function togglePlain(force) {
    const on = force === true ? true : textHost.hidden; textHost.hidden = !on; filesPane.hidden = on || !S.showFiles; doc.hidden = on; bText.textContent = on ? 'Show changes' : 'Plain text'; for (const b of [seg, lWs, lWrap, lAll, tabSel, bPrint, bFiles]) b.hidden = on; if (on) await ensurePlain(); else { resize(); }
  }
  async function fallbackPlain(msg) { showNote(msg, null); reading = false; sum.textContent = 'Plain text'; doc.hidden = true; filesPane.hidden = true; for (const b of [seg, lWs, lWrap, lAll, tabSel, bPrint, bFiles, bText]) b.hidden = true; textHost.hidden = false; await ensurePlain(); }
  function showNote(msg, label, fn) { noteBar.hidden = false; noteBar.replaceChildren(el('span', null, msg)); if (label) noteBar.append(btn(label, '', fn)); const x = btn('Dismiss', 'Hide this message', () => { noteBar.hidden = true; resize(); }); noteBar.append(x); resize(); }

  // ---- actions ----
  async function copyText(t) { try { await navigator.clipboard.writeText(t); toast('Copied'); } catch { try { const ta = el('textarea'); ta.value = t; ta.style.cssText = 'position:fixed;opacity:0'; root.append(ta); ta.select(); document.execCommand('copy'); ta.remove(); toast('Copied'); } catch { toast('Couldn’t copy. Select the text and press Ctrl+C.'); } } }
  async function copyHunk(bi) {
    let last = bi; while (last + 1 < ix.nb && !(ix.b.flags.a[last + 1] & B_HH) && !(ix.b.flags.a[last + 1] & B_FIRST) && ix.b.file.a[last + 1] === ix.b.file.a[bi]) last++;
    const a = ix.b.off.a[bi], e = ix.b.off.a[last] + ix.b.len.a[last]; if (e - a > 5242880) { toast('This hunk is too large to copy at once.'); return; }
    copyText(dec.decode(new Uint8Array(await file.slice(a, e).arrayBuffer())));
  }
  function openRaw(fi) {
    const a = ix.f.off.a[fi], e = Math.min(ix.f.end.a[fi], a + 33554432); try { const u = URL.createObjectURL(new Blob([file.slice(a, e)], { type: 'text/plain;charset=utf-8' })); const w = window.open(u, '_blank'); if (!w) toast('Please allow pop-ups to open the raw text.'); setTimeout(() => URL.revokeObjectURL(u), 120000); } catch { toast('Couldn’t open the raw text.'); }
  }
  async function printAll() {
    let rows = 0; for (let i = 0; i < ix.nb; i++) rows += ix.b.rows.a[i]; if (rows > 30000 || ix.nb > 3000) { toast('Printing is available for diffs up to about 30,000 lines.'); return; }
    toast('Preparing…'); const w = window.open('', '_blank'); if (!w) { toast('Please allow pop-ups to print.'); return; }
    const d = w.document; d.title = file.name; const st2 = d.createElement('style'); st2.textContent = 'body{font:12px system-ui;margin:12px;color:#111}h2{font:600 14px system-ui;margin:16px 0 4px;border-top:2px solid #999;padding-top:6px;break-after:avoid}.r{font:11px/1.35 ui-monospace,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere;break-inside:avoid}.r.a{background:#e6ffec}.r.d{background:#ffebe9}.hh{font:11px system-ui;color:#0550ae;background:#eef6ff;margin-top:4px}.r span{display:inline-block;width:4.5em;color:#777;text-align:right;margin-right:6px}'; d.head.append(st2);
    let lastFi = -1; for (let bi = 0; bi < ix.nb; bi++) { const L = await ensure(bi), fi = L.fi; if (!live() || w.closed) return; if (fi !== lastFi) { lastFi = fi; const h = await getHeader(fi); const t = d.createElement('h2'); t.textContent = h.disp + '   +' + ix.f.add.a[fi] + ' −' + ix.f.del.a[fi]; d.body.append(t); }
      if (L.head) { const t = d.createElement('div'); t.className = 'hh'; t.textContent = L.head.label + ' ' + (L.head.fn || ''); d.body.append(t); }
      for (const r of L.lay.uni) { const x = d.createElement('div'); x.className = 'r ' + (r.k === 1 ? 'd' : r.k === 2 ? 'a' : ''); const n = d.createElement('span'); n.textContent = (r.o || '') + ' ' + (r.n || ''); x.append(n, d.createTextNode((r.k === 1 ? '−' : r.k === 2 ? '+' : ' ') + r.t)); d.body.append(x); } }
    w.focus(); setTimeout(() => { try { w.print(); } catch { } }, 300); status('');
  }
  // ---- navigation ----
  function blockTop(L) { return prefix(L.bi) + L.headH + (L.fl & B_HH ? HUNK_H : 0); }
  async function nav(dir) {
    if (!ix.nb) return; const ref = docY + viewH * 0.3; let bi = fwFind(ref);
    for (let guard = 0; guard < 200000; guard++) {
      if (bi < 0 || bi >= ix.nb) return;
      if (ix.b.add.a[bi] + ix.b.del.a[bi] > 0 || (S.ws && false)) {
        const L = await ensure(bi); if (!live()) return;
        const top = blockTop(L); let pick = -1;
        if (dir > 0) { for (const s of L.starts) if (top + L.cum[s] > ref + 2) { pick = s; break; } } else { for (let q = L.starts.length - 1; q >= 0; q--) if (top + L.cum[L.starts[q]] < ref - 2) { pick = L.starts[q]; break; } }
        if (pick >= 0) { setDocY(top + L.cum[pick] - viewH * 0.3); cur = { bi, i: pick }; schedule(true); return; }
      }
      bi += dir;
    }
  }
  let cur = null;
  function navFile(dir) { if (!ix.nb) return; const fi = ix.b.file.a[fwFind(docY + 2)], top = prefix(ix.f.b0.a[fi]); if (dir < 0 && docY - top > 8) return gotoFile(fi); gotoFile(Math.max(0, Math.min(ix.nf - 1, fi + dir))); }
  async function gotoOffset(off, q) {
    const bi = bsearchBlock(off), L = await ensure(bi); if (!live()) return; let y = prefix(bi);
    if (L.items) { const hb = L.headH + (L.fl & B_HH ? HUNK_H : 0); let found = -1; for (let i = 0; i < L.items.length; i++) { const it = L.items[i]; const r = it.x ? null : (it.r || it.l); if (r && r.off >= off) { found = i; break; } if (it.x && it.key >= off) { S.exp.add(it.key); layoutLoaded(L); found = -2; break; } } if (found === -2) { return gotoOffset(off, q); } if (found >= 0) { y += hb + L.cum[found]; flash = { off: L.items[found].r ? L.items[found].r.off : L.items[found].l.off, q, re: q ? new RegExp(q.source, q.flags) : null }; } }
    setDocY(y - viewH * 0.3); schedule(true);
  }

  // ---- Ctrl+F adapter (streams the file, O(1) memory) ----
  const finder = {
    note: 'Searching the whole file',
    async iterate(query, opts, onHit, signal2, onProgress) {
      const m = await import('../doc-find.mjs?v=4946f02b'); const re = m.makeMatcher(query, opts.matchCase); if (!re) return { total: 0 };
      let n = 0, pos = 0, chunks = 0; const size = file.size, dec2 = new TextDecoder('utf-8', { ignoreBOM: true });
      while (pos < size) {
        if (signal2.aborted) return { total: n };
        const end = Math.min(size, pos + 2097152), bytes = new Uint8Array(await file.slice(pos, end).arrayBuffer()); let use = bytes.length;
        if (end < size) { const nl = bytes.lastIndexOf(10); if (nl >= 0) use = nl + 1; else { const cut = utf8Cut(bytes); if (cut > 0) use = cut; } }
        const text = dec2.decode(bytes.subarray(0, use)); let lastChar = 0, lastByte = pos; re.lastIndex = 0; let mm, lastLine = -1;
        while ((mm = re.exec(text))) { if (!mm[0].length) { re.lastIndex++; continue; } const ls = text.lastIndexOf('\n', mm.index) + 1; if (ls === lastLine) continue; lastLine = ls; lastByte += u8len(text.slice(lastChar, ls)); lastChar = ls; onHit({ off: lastByte, ctx: text.slice(Math.max(0, mm.index - 20), mm.index + mm[0].length + 20), src: re.source, fl: re.flags }); if (++n >= opts.cap) return { total: n, truncated: true }; }
        pos += use; onProgress?.(pos, size); if (++chunks % 4 === 0) await new Promise(r => setTimeout(r, 0));
      }
      return { total: n };
    },
    async reveal(hit) { flash = null; document.getSelection()?.removeAllRanges(); layer.querySelectorAll('.hit').forEach(x => x.classList.remove('hit')); await gotoOffset(hit.off, { source: hit.src, flags: hit.fl.replace('g', '') }); return true; },
    clear() { flash = null; layer.querySelectorAll('.hit').forEach(x => x.classList.remove('hit')); }
  };
  import('../doc-find.mjs?v=4946f02b').then(m => { if (!live()) return; try { m.installDocFind(); globalThis.hmpDocFind?.register?.(container, finder); } catch { } }).catch(() => { });
  disposers.push(() => { try { globalThis.hmpDocFind?.unregister?.(container); } catch { } });

  // ---- events ----
  listen(doc, 'scroll', () => { const t = doc.scrollTop * ratio; if (Math.abs(t - docY) > ratio + 1.5) docY = t; if (doc.scrollLeft !== sx) sx = doc.scrollLeft; schedule(); });
  listen(doc, 'wheel', e => { if (ratio <= 1.01 || e.ctrlKey) return; e.preventDefault(); const d = e.deltaMode === 1 ? e.deltaY * 20 : e.deltaMode === 2 ? e.deltaY * viewH : e.deltaY; setDocY(docY + d); }, { passive: false });
  listen(doc, 'mousedown', e => { root.classList.remove('selL', 'selR'); const h = e.target.closest?.('.hmpdf-r .h'); if (h && h.parentNode.children.length === 2 && h.parentNode.classList.contains('hmpdf-r')) root.classList.add(h === h.parentNode.firstChild ? 'selL' : 'selR'); });
  listen(doc, 'keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return; const k = e.key; let d = null;
    if (k === 'PageDown' || k === ' ' && !e.shiftKey) d = viewH * 0.9; else if (k === 'PageUp' || k === ' ' && e.shiftKey) d = -viewH * 0.9; else if (k === 'ArrowDown') d = ROW_H * 2; else if (k === 'ArrowUp') d = -ROW_H * 2;
    else if (k === 'Home') { e.preventDefault(); setDocY(0); return; } else if (k === 'End') { e.preventDefault(); setDocY(1e12); return; }
    if (d != null && ratio > 1.01) { e.preventDefault(); setDocY(docY + d); }
  });
  listen(document, 'keydown', e => {
    if (!root.isConnected) return; if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return; const t = e.target; if (t && t.closest && t.closest('input,textarea,select,[contenteditable=true],#hmp-docfind')) return;
    if (!root.contains(t) && t !== document.body) return; if (doc.hidden) return;
    if (e.key === 'n' || e.key === 'j') { e.preventDefault(); nav(1); } else if (e.key === 'p' || e.key === 'k') { e.preventDefault(); nav(-1); } else if (e.key === ']') { e.preventDefault(); navFile(1); } else if (e.key === '[') { e.preventDefault(); navFile(-1); }
  });
  let rq = 0, lastDim = ''; const ro = new ResizeObserver(() => { if (rq) return; rq = requestAnimationFrame(() => { rq = 0; if (live() && lastDim !== doc.clientWidth + 'x' + doc.clientHeight + 'x' + filesPane.clientHeight) resize(); }); }); ro.observe(doc); disposers.push(() => ro.disconnect());

  // cw measure
  { const m = el('span', null, 'M'.repeat(40)); m.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;font:13px ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace'; root.append(m); const w = m.getBoundingClientRect().width / 40; if (w > 3) cw = w; m.remove(); }

  const cleanup = () => {
    if (closed) return; closed = true; passId++; try { cancelPass?.(); } catch { } try { worker?.terminate(); } catch { } for (const f of disposers) { try { f(); } catch { } }
    try { plainAbort?.abort(); plainCleanup?.(); } catch { } cache.clear(); hdrCache.clear(); nameCache.clear(); cancelAnimationFrame(raf); clearTimeout(toastT); root.remove(); signal?.removeEventListener('abort', cleanup);
  };
  signal?.addEventListener('abort', cleanup, { once: true });
  resize(); summary();
  cancelPass = startPass(false, ix, finishInitial);
  globalThis.__hmpDiff = { get ix() { return ix; }, S, nav, gotoOffset, get docY() { return docY; }, get total() { return total; }, get ratio() { return ratio; } };
  return cleanup;
}
