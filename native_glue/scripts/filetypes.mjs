// Regenerates native_glue/shared/file-types.json and native_glue/app/hmp-types.h from tools/count-extensions.mjs.
// ON DEMAND ONLY (make filetypes). The committed files are a snapshot; nothing checks them against the web app.
// Offered: extensions that open in a dedicated viewer/player/editor. Left out on purpose: generic text/config/data,
// executables/libraries and shortcuts (double-clicking those must never open a viewer), and recognised-only formats.
import { execFileSync } from 'node:child_process';
import { writeFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..', '..');
const j = JSON.parse(execFileSync(process.execPath, [join(root, 'tools', 'count-extensions.mjs'), '--json'], { maxBuffer: 1 << 26 }));
const skipCat = new Set(['text-config-data', 'executable-binary', 'shortcut', 'other-in-picker']);
const opens = new Set(j.all.filter(e => !['wps', 'wpd', 'xlsb', 'vsd', 'vsdx', 'pub'].includes(e)));   // the six recognised-only formats have no viewer
const cats = {}; let all = [];
for (const [c, list] of Object.entries(j.byCat)) {
  if (skipCat.has(c)) continue;
  const l = list.filter(e => opens.has(e)).sort(); if (l.length) { cats[c] = l; all = all.concat(l); }
}
// the page groups (exactly these names); every extension gets one group from its snapshot category
const groupOf = { audio: 'Music', midi: 'Scores', soundfont: 'Music', score: 'Scores', video: 'Video', image: 'Images', document: 'Documents', 'pcb-gerber-kicad': 'Drawings', 'cad-3d-vector-gcode': 'Drawings' };
const sheets = 'csv tsv xls xlsm xlt xltx xlsx ods ots fods'.split(' '), slides = 'pps ppsx ppt pptm pptx odp otp fodp'.split(' ');
// hard deny list (single definition: neverRegister in shared/file-types.json): executables, installers, script hosts, libraries, packages. Never offered, never registered.
const deny = new Set(JSON.parse(readFileSync(join(here, '..', 'shared', 'file-types.json'), 'utf8')).neverRegister.map(e => e.toLowerCase()));
const never = new Set(['txt', 'diff', 'patch', 'rej', ...deny]);   // plain text / patches belong to the system's own apps
const names = { mid: 'MIDI', midi: 'MIDI', kar: 'Karaoke MIDI', mp3: 'MP3', wav: 'WAV', flac: 'FLAC', ogg: 'Ogg', m4a: 'AAC/M4A', aac: 'AAC', opus: 'Opus', wma: 'WMA', mp4: 'MP4', mkv: 'Matroska', webm: 'WebM', avi: 'AVI', mov: 'QuickTime', wmv: 'WMV',
  png: 'PNG', jpg: 'JPEG', jpeg: 'JPEG', gif: 'GIF', webp: 'WebP', bmp: 'Bitmap', svg: 'SVG', tif: 'TIFF', tiff: 'TIFF', pdf: 'PDF', doc: 'Word', docx: 'Word', xls: 'Excel', xlsx: 'Excel', ppt: 'PowerPoint', pptx: 'PowerPoint', hwp: 'Hangul', hwpx: 'Hangul',
  odt: 'OpenDocument text', ods: 'OpenDocument sheet', odp: 'OpenDocument slides', rtf: 'Rich text', md: 'Markdown', csv: 'Table', stl: '3D model', obj: '3D model', dwg: 'AutoCAD', dxf: 'AutoCAD', step: 'STEP', gcode: 'G-code', sf2: 'SoundFont', srt: 'Subtitles', lrc: 'Lyrics' };
const groups = {}; const put = (t, e) => { (groups[t] = groups[t] || []).push(e); };
for (const [c, l] of Object.entries(cats)) for (const e of l) { if (never.has(e)) continue; put(sheets.includes(e) ? 'Spreadsheets' : slides.includes(e) ? 'Presentations' : groupOf[c] || 'Other', e); }
const order = ['Music', 'Scores', 'Video', 'Images', 'Documents', 'Spreadsheets', 'Presentations', 'Drawings', 'Other'];
const out = order.filter(t => groups[t]).map(t => ({ title: t, exts: groups[t].sort() }));
if (out.some(g => g.exts.some(e => deny.has(e)))) throw new Error('a denied extension reached the snapshot');
const total = out.reduce((a, c) => a + c.exts.length, 0);
writeFileSync(join(here, '..', 'shared', 'file-types.json'), JSON.stringify({ note: 'Snapshot made by native_glue/scripts/filetypes.mjs', neverRegister: [...deny], groups: out, snapshotCategories: cats, names }, null, 1) + '\n');
// fill the chooser page (the HTML stays the source of truth for the page)
const pagePath = join(here, '..', 'app', 'file-types.html'), page = readFileSync(pagePath, 'utf8');
const data = JSON.stringify({ categories: out, names }).replace(/</g, '\\u003c');
writeFileSync(pagePath, page.replace(/(<script id="data" type="application\/json">)[\s\S]*?(<\/script>)/, (m, a, b) => a + data + b));
writeFileSync(join(here, '..', 'app', 'hmp-deny.h'), '/* Generated from neverRegister in shared/file-types.json (do not edit): extensions that are never registered. */\nstatic const char HMP_DENY[] = " ' + [...deny].join(' ') + ' ";\n');
console.log(total + ' extensions in ' + out.length + ' groups');
