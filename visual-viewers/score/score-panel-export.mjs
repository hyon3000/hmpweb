// "Export score…" dialog: page-accurate PDF / PNG / SVG and audio (WAV, MP3, OGG). Loaded only when the dialog is opened. MIT.
// Everything long runs page by page (or chunk by chunk) with a progress bar and a Cancel button; failures turn into friendly sentences.
import { exportScore, countPages, PAPER_CHOICES, defaultExportOptions } from './score-export-pages.mjs?v=c882027d';
import { exportAudio, RATES } from './score-export-audio.mjs?v=ee750bbc';

const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const row = (label, input, help) => { const l = el('label', { className: 'se-row' }, el('span', { textContent: label }), input); if (help) l.append(el('small', { textContent: help })); return l; };
const sel = (opts, val) => { const s = el('select'); for (const [v, t] of opts) s.append(el('option', { value: v, textContent: t })); s.value = val; return s; };
const numIn = (v, min, max, step = 1) => el('input', { type: 'number', value: v, min, max, step });
const download = (blob, name) => { const a = el('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 8000); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ctx: { host, doc: {hdr, staves, count, read, title}, say(text), prepare(): Promise (flush edits) }
export function openExportDialog(ctx) {
  const { doc } = ctx, d0 = defaultExportOptions(), hdr = doc.hdr || {}, pg = hdr.page || {};
  const d = el('dialog', { className: 'se-dlg' }), body = el('div', { className: 'se-dlg-body se-form' });
  const fmt = sel([['pdf', 'PDF document (sheet music pages)'], ['png', 'Pictures (PNG, one per page)'], ['svg', 'Vector pictures (SVG, one per page)'], ['wav', 'Audio: WAV'], ['mp3', 'Audio: MP3'], ['ogg', 'Audio: OGG']], 'pdf');
  const size = sel(PAPER_CHOICES, PAPER_CHOICES.some(p => p[0] === pg.size) ? pg.size : 'a4'), cw = numIn(pg.w || 210, 50, 1500, 1), ch = numIn(pg.h || 297, 50, 1500, 1);
  const orient = sel([['p', 'Upright (portrait)'], ['l', 'Sideways (landscape)']], pg.orient === 'l' ? 'l' : 'p');
  const mg = { ml: numIn(pg.ml ?? 15, 0, 100, 1), mr: numIn(pg.mr ?? 15, 0, 100, 1), mt: numIn(pg.mt ?? 15, 0, 100, 1), mb: numIn(pg.mb ?? 15, 0, 100, 1) };
  const scale = numIn(pg.scale ?? 100, 20, 400, 5), staff = numIn(pg.staff ?? 7, 2, 20, 0.5), pages = el('input', { type: 'text', placeholder: 'All pages, or e.g. 1-3, 5' });
  const parts = sel([['', 'The whole score'], ...(hdr.parts || []).map((p, i) => [String(i), p.name || 'Part ' + (i + 1)])], '');
  const stv = (doc.staves || []).map((s, i) => { const c = el('input', { type: 'checkbox', checked: true }); c.dataset.i = i; return [c, s.name || 'Staff ' + (i + 1)]; });
  const stBox = el('div', { className: 'se-dim' }); for (const [c, n] of stv) stBox.append(el('label', { style: 'white-space:nowrap;margin-right:8px' }, c, ' ' + n));
  const dpi = sel([['96', '96 dpi (screen)'], ['150', '150 dpi'], ['300', '300 dpi (print)'], ['600', '600 dpi (large)']], '150');
  const pnum = el('input', { type: 'checkbox', checked: true }), run = el('input', { type: 'checkbox', checked: true });
  const rate = sel(RATES.map(r => [String(r), r / 1000 + ' kHz']), '44100'), cin = el('input', { type: 'checkbox' }), tail = numIn(2, 0, 30, 0.5), norm = el('input', { type: 'checkbox' }), pbp = el('input', { type: 'checkbox' });
  const pageSec = el('div', {}, el('h3', { textContent: 'Page' }), row('Paper', size), row('Width (mm)', cw), row('Height (mm)', ch), row('Direction', orient), row('Left margin (mm)', mg.ml), row('Right margin (mm)', mg.mr), row('Top margin (mm)', mg.mt), row('Bottom margin (mm)', mg.mb),
    row('Size of the music (%)', scale, '100 is the size set in Page setup. Smaller fits more on a page.'), row('Staff height (mm)', staff, 'Height of one five-line staff. Bigger is easier to read.'),
    el('h3', { textContent: 'What to include' }), row('Part', parts), row('Staves', stBox, 'Untick staves to leave them out.'), row('Pages', pages, 'Leave empty for every page.'), row('Page numbers', pnum), row('Title and composer at the top of later pages', run));
  const pngSec = el('div', {}, row('Picture detail', dpi, 'Very high detail on big pages is lowered automatically if the browser cannot make such a large picture.'));
  const audSec = el('div', {}, el('h3', { textContent: 'Audio' }), row('Sample rate', rate), row('Count-in bar (clicks) before the music', cin), row('Quiet end (seconds)', tail, 'Room for the last notes and the reverb to die away.'), row('Make it as loud as possible without distortion', norm, 'Takes about twice as long.'), row('Include my Playback options (swing, ornaments, humanize ...)', pbp, 'Off: the file sounds the same on every computer.'));
  const msg = el('p', { className: 'se-dim', role: 'status' }), prog = el('progress', { max: 1, value: 0, hidden: true }), info = el('p', { className: 'se-dim' });
  const bar = el('div', { className: 'se-bar' }), go = el('button', { textContent: 'Export' }), cancel = el('button', { textContent: 'Close' }), midiBtn = el('button', { textContent: 'Export MIDI instead', hidden: true });
  bar.append(go, midiBtn, cancel); body.append(row('Export as', fmt), pageSec, pngSec, audSec, info); d.append(el('h2', { textContent: 'Export score' }), body, prog, msg, bar);
  const isAudio = () => ['wav', 'mp3', 'ogg'].includes(fmt.value);
  const refresh = () => {
    const a = isAudio(), p = fmt.value; pageSec.hidden = a; audSec.hidden = !a; pngSec.hidden = p !== 'png'; cw.closest('label').hidden = ch.closest('label').hidden = size.value !== 'custom';
    go.textContent = a ? 'Make audio file' : 'Export'; midiBtn.hidden = true; void pageInfo();
  };
  const read = () => ({ format: fmt.value, size: size.value, w: +cw.value, h: +ch.value, orient: orient.value, ml: +mg.ml.value, mr: +mg.mr.value, mt: +mg.mt.value, mb: +mg.mb.value, scale: +scale.value, staff: +staff.value, dpi: +dpi.value, pages: pages.value,
    part: parts.value === '' ? null : +parts.value, staves: stv.some(([c]) => !c.checked) ? stv.filter(([c]) => c.checked).map(([c]) => +c.dataset.i) : null, pageNumbers: pnum.checked, header: run.checked });
  let infoTok = 0; const pageInfo = async () => {
    const my = ++infoTok; if (isAudio()) { info.textContent = ''; return; } if (doc.count > 3000) { info.textContent = 'This is a long score, so the page count is shown when the export finishes.'; return; }
    info.textContent = 'Counting pages…'; await sleep(250); if (my !== infoTok) return;
    try { const n = await countPages(doc, read()); if (my === infoTok) info.textContent = 'This will be about ' + n + ' page' + (n === 1 ? '' : 's') + '.'; } catch { if (my === infoTok) info.textContent = ''; }
  };
  let ac = null, midiBlob = null, midiName = 'score.mid';
  const setBusy = b => { go.disabled = b; for (const e of body.querySelectorAll('input,select')) e.disabled = b; cancel.textContent = b ? 'Cancel' : 'Close'; prog.hidden = !b; };
  const onProg = (f, t) => { prog.value = Math.max(0, Math.min(1, f)); if (t) msg.textContent = t; };
  async function start() {
    ac = new AbortController(); setBusy(true); msg.textContent = 'Starting…'; midiBtn.hidden = true;
    try {
      await ctx.prepare?.(); const o = read();
      if (isAudio()) {
        let sink = null, fileHandle = null;
        if (o.format === 'wav' && globalThis.showSaveFilePicker) { try { fileHandle = await showSaveFilePicker({ suggestedName: (doc.title || 'score') + '.wav', types: [{ description: 'WAV audio', accept: { 'audio/wav': ['.wav'] } }] }); sink = await fileHandle.createWritable(); } catch (e) { if (e?.name === 'AbortError') { setBusy(false); msg.textContent = 'Cancelled.'; return; } sink = null; } }
        const r = await exportAudio(doc, { format: fmt.value, rate: +rate.value, countIn: cin.checked, tail: +tail.value, normalize: norm.checked, pbPrefs: pbp.checked }, { signal: ac.signal, onProgress: onProg, sink, encode: globalThis.hmpMidiBridge?.encodeAudio });
        if (!r.ok) { if (sink) { try { await sink.abort(); } catch { /* ignore */ } } msg.textContent = r.notes.join(' '); if (r.midi) { midiBlob = r.midi; midiName = r.name; midiBtn.hidden = false; } return; }
        if (r.blob) download(r.blob, r.name); msg.textContent = 'Done. ' + (r.notes.join(' ') || 'The audio file is saved.'); return;
      }
      if (o.format === 'pdf') { const r = await exportScore(doc, o, { signal: ac.signal, onProgress: (f, p) => onProg(f, 'Drawing page ' + p + '…') }); if (r.blob) { download(r.blob, r.name); msg.textContent = 'Done: ' + r.written + ' page' + (r.written === 1 ? '' : 's') + ' saved. ' + r.notes.join(' '); } else msg.textContent = r.notes.join(' '); return; }
      // PNG / SVG: one file per page; a folder when the browser can write into one, otherwise separate downloads
      let dir = null; if (globalThis.showDirectoryPicker) { try { dir = await showDirectoryPicker({ mode: 'readwrite' }); } catch (e) { if (e?.name === 'AbortError') { setBusy(false); msg.textContent = 'Cancelled.'; return; } } }
      const r = await exportScore(doc, o, { signal: ac.signal, onProgress: (f, p) => onProg(f, 'Drawing page ' + p + '…'), onPage: async f => {
        if (dir) { const fh = await dir.getFileHandle(f.name, { create: true }), w = await fh.createWritable(); await w.write(f.blob || f.text); await w.close(); } else { download(f.blob || new Blob([f.text], { type: f.type }), f.name); await sleep(350); } } });
      msg.textContent = 'Done: ' + r.written + ' file' + (r.written === 1 ? '' : 's') + (dir ? ' saved in the folder you chose.' : ' downloaded.') + ' ' + r.notes.join(' ');
    } catch (e) {
      if (e && e.name === 'AbortError') msg.textContent = 'Cancelled.'; else { console.warn('[score] export', e); msg.textContent = 'The export did not work. Try fewer pages, or a smaller picture detail.'; }
    } finally { setBusy(false); ac = null; }
  }
  go.onclick = () => void start(); midiBtn.onclick = () => { if (midiBlob) download(midiBlob, midiName); };
  const close = () => { ac?.abort(); d.close(); d.remove(); };
  cancel.onclick = () => { if (ac) ac.abort(); else close(); }; d.addEventListener('cancel', e => { e.preventDefault(); if (ac) ac.abort(); else close(); }); d.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey && /^(INPUT|SELECT)$/.test(e.target.tagName) && e.target.type !== 'checkbox' && e.target.type !== 'button') { e.preventDefault(); go.click(); } });
  for (const e of [fmt, size, orient, cw, ch, scale, staff, parts, pages, ...Object.values(mg), ...stv.map(s => s[0])]) e.addEventListener('change', refresh);
  ctx.host.append(d); d.showModal(); refresh(); return d;
}
