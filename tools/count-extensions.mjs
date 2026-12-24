// Counts the distinct file extensions HMP Web recognises, straight from the source files.
// Usage: node tools/count-extensions.mjs [--list] [--json] [--accept]
// Every source below is parsed with an exact anchor. If an anchor stops matching, or a list
// comes back suspiciously short, this throws: the count must never drift silently.
// Rules: tokens are lower-case, without the dot. A multi-part name such as .gcode.gz is not a
// separate extension (the app treats it as .gcode). 'macho' is a pseudo-extension (sniffed
// Mach-O) and is not counted. Special file names (Makefile, Dockerfile, .gitignore ...) are
// counted separately and only when they are not already an extension token.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const { pageSource } = createRequire(import.meta.url)('./page-source.cjs');   // index_dev.html with the files moved out of it put back

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const cache = new Map();
const read = rel => { if (!cache.has(rel)) cache.set(rel, rel === 'index_dev.html' ? pageSource(join(ROOT, rel)) : readFileSync(join(ROOT, rel), 'utf8')); return cache.get(rel); };
const fail = m => { throw new Error('count-extensions: ' + m); };
const norm = t => t.trim().toLowerCase().replace(/^\./, '');
const toks = (s, min, label) => { const a = s.split(/[\s,|]+/).map(norm).filter(Boolean); if (a.length < min) fail(label + ': only ' + a.length + ' tokens (expected at least ' + min + ')'); return a; };
const quoted = (s, min, label) => { const a = [...s.matchAll(/'([^']*)'/g)].map(m => norm(m[1])).filter(Boolean); if (a.length < min) fail(label + ': only ' + a.length + ' tokens (expected at least ' + min + ')'); return a; };
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const HTML = 'index_dev.html';
// 'const NAME=new Set('a b c'.split(' '))'
const setStr = (file, name, min) => { const m = new RegExp('const ' + esc(name) + '\\s*=\\s*new Set\\(\\s*\'([^\']*)\'').exec(read(file)); if (!m) fail(file + ': ' + name + ' not found'); return toks(m[1], min, name); };
// 'const NAME=new Set(['a','b',...X])'
const setArr = (file, name, min) => { const m = new RegExp('const ' + esc(name) + '\\s*=\\s*new Set\\(\\[([^\\]]*)\\]').exec(read(file)); if (!m) fail(file + ': ' + name + ' not found'); return quoted(m[1], min, name); };
// '/\.(a|b|c)$/i' following an anchor
const regexAfter = (file, anchor, min) => { const t = read(file), i = t.indexOf(anchor); if (i < 0) fail(file + ': anchor not found: ' + anchor); const m = /\/\\\.\(([a-z0-9_|]+)\)\$\/i/.exec(t.slice(i)); if (!m) fail(file + ': no extension regex after ' + anchor); return toks(m[1], min, anchor); };

export function countExtensions() {
  let groups = [];
  const src = {};           // source name -> tokens (what each file says)
  const add = (name, arr) => { src[name] = arr.map(norm).filter(Boolean); };

  // 1. the file picker literal on #midi
  const inp = /<input[^>]*id="midi"[^>]*accept="([^"]*)"/.exec(read(HTML)); if (!inp) fail('#midi accept literal not found');
  const literal = inp[1].split(',').map(norm).filter(x => x && !/\.(gcode)\.gz$/.test(x) && x !== 'gcode.gz');
  if (literal.length < 300) fail('#midi accept literal too short: ' + literal.length);
  add('picker-literal', literal);

  // 2. playback regexes and runtime sets
  add('isVideoFile', regexAfter(HTML, 'const isVideoFile =', 20));
  add('isAudioFile', regexAfter(HTML, 'const isAudioFile =', 30));
  add('HMP_EXTRA_EXT', regexAfter(HTML, 'const HMP_EXTRA_EXT=', 20));
  add('HMP_XAUDIO_EXT', setStr(HTML, 'HMP_XAUDIO_EXT', 40));
  add('HMP_XVIDEO_EXT', setStr(HTML, 'HMP_XVIDEO_EXT', 40));
  add('isSubtitleFile', regexAfter(HTML, 'const isSubtitleFile =', 6));
  add('midi-sf2', ['mid', 'midi', 'sf2']);
  if (!/if\(\/\\\.midi\?\$\/i\.test\(f\.name\)\)return \{kind:'midi'/.test(read(HTML)) || !read(HTML).includes("if(ext==='sf2')return {kind:'sf2'")) fail('midi/sf2 routing lines changed');

  // 3. routing tables
  add('HMP_CODE_EXT', setStr(HTML, 'HMP_CODE_EXT', 60));
  { const m = /const HMP_ALIAS_GROUPS=Object\.freeze\(\{([\s\S]*?)\n\}\);/.exec(read(HTML)); if (!m) fail('HMP_ALIAS_GROUPS not found');
    const keys = [], vals = []; for (const g of m[1].matchAll(/^\s*'?([a-z0-9]+)'?:'([^']*)'/gm)) { keys.push(g[1]); vals.push(...g[2].split(' ')); }
    if (keys.length < 10 || vals.length < 150) fail('HMP_ALIAS_GROUPS parsed too small');
    add('HMP_ALIAS_GROUPS', [...keys, ...vals]); groups = [...m[1].matchAll(/^\s*'?([a-z0-9]+)'?:'([^']*)'/gm)].map(g => [g[1], g[2].split(' ')]); }
  add('HMP_DOC_EXT', setStr(HTML, 'HMP_DOC_EXT', 40));
  add('HMP_IMG_EXT', setStr(HTML, 'HMP_IMG_EXT', 15));
  add('HMP_KICAD_EXT', setStr(HTML, 'HMP_KICAD_EXT', 15));
  add('HMP_CAD_EXT', setArr(HTML, 'HMP_CAD_EXT', 25));
  add('HMP_EXE_EXT', setStr(HTML, 'HMP_EXE_EXT', 30));
  { const m = /for \(const extension of '(dot dotx[^']*)'\.split/.exec(read(HTML)); if (!m) fail('extra office accept list not found'); add('picker-extra-office', toks(m[1], 10, 'extra office list')); }
  { const m = /for \(const extension of '(hmpscore nwc[^']*)'\.split\(' '\)\) accept\.add/.exec(read(HTML)); if (!m) fail('score accept list not found'); add('scores', toks(m[1], 10, 'score list')); }
  { const m = /for\(const extension of '(epub mobi[^']*)'\.split\(' '\)\)hmpDev2PageMounts\.set\(extension,async\(file,container,opts\)=>\(await import\('\.\/visual-viewers\/ebook\/mount\.mjs/.exec(read(HTML)); if (!m) fail('e-book mount list not found'); add('ebook', toks(m[1], 8, 'e-book list')); }
  { const m = /for\(const extension of \['(lnk','desktop[^\]]*)\]\)hmpDev2PageMounts/.exec(read(HTML)); if (!m) fail('shortcut list not found'); add('shortcuts', quoted("'" + m[1], 8, 'shortcut list')); }
  { const m = /for\(const x of \['\.diff','\.patch','\.rej'\]\)/.exec(read(HTML)); if (!m) fail('diff accept list not found'); add('diff', ['diff', 'patch', 'rej']); }
  if (!/hmpDev2PageMounts\.set\('diff'/.test(read(HTML))) fail('diff mount not found');
  { const m = /\['txt'[\s\S]*?\['tex'[\s\S]*?\['dvi'/.exec(read(HTML)); if (!m) fail('tex/dvi mounts not found'); add('tex-dvi', ['txt', 'tex', 'dvi', 'html']); }

  // 4. viewer modules
  { const t = read('visual-viewers/image-viewer-dev2.js'), m = /const mimeByExtension = \{([\s\S]*?)\n\s*\};/.exec(t); if (!m) fail('mimeByExtension not found');
    add('image-viewer', [...m[1].matchAll(/\b([a-z0-9]+): '/g)].map(x => x[1])); if (src['image-viewer'].length < 15) fail('mimeByExtension too small'); }
  { const t = read('visual-viewers/cad-viewer-dev2.js'), m = /registry\.set\('svg',mountSvg\);for\(const ext of \[([^\]]*)\]/.exec(t); if (!m) fail('cad-viewer registry list not found'); add('cad-viewer', ['svg', ...quoted(m[1], 20, 'cad-viewer list')]); }
  { const t = read('visual-viewers/cad-exchange-dev2.js'), m = /extensions=\[([^\]]*)\]/.exec(t); if (!m) fail('cad-exchange list not found'); add('cad-exchange', quoted(m[1], 4, 'cad-exchange')); }
  { const t = read('visual-viewers/fcstd-viewer.js'); if (!/registry\.set\('fcstd'/.test(t)) fail('fcstd registration not found'); add('fcstd', ['fcstd']); }
  { const t = read('visual-viewers/kicad-viewer.js'), m = /ext='([^']*)'\.split/.exec(t); if (!m) fail('kicad-viewer ext list not found'); add('kicad-viewer', toks(m[1], 15, 'kicad-viewer')); }
  { const t = read('visual-viewers/pdf-viewer-dev2.mjs'), m = /export const officeExtensions = new Set\('([^']*)'/.exec(t); if (!m) fail('officeExtensions not found'); add('officeExtensions', toks(m[1], 30, 'officeExtensions'));
    if (!/hmpVisualViewers\.set\('ai', mountAiFile\)/.test(t) || !/set\('eps', mountAiFile\)/.test(t) || !/set\('pdf', mountPdfFile\)/.test(t)) fail('pdf/ai/eps registration changed'); add('pdf-ai-eps', ['pdf', 'ai', 'eps']); }
  { const t = read('visual-viewers/doc-edit.mjs'), m = /export const ZIP_KINDS = \{([^}]*)\}/.exec(t); if (!m) fail('ZIP_KINDS not found'); add('ZIP_KINDS(editable)', [...m[1].matchAll(/(\w+):/g)].map(x => x[1])); }
  { const t = read('mcp.js'), m = /const SCORE_CONV_EXT = new Set\('([^']*)'/.exec(t); if (!m) fail('mcp SCORE_CONV_EXT not found'); add('mcp-score', toks(m[1], 8, 'mcp score')); }
  { const j = JSON.parse(read('manifest.webmanifest')); const a = (j.file_handlers || []).flatMap(h => Object.values(h.accept || {}).flat()); if (a.length < 10) fail('manifest file_handlers too small'); add('manifest-file_handlers', a); }

  // 5. special names
  const names = (() => { const m = /const HMP_TEXT_NAMES=new Set\('([^']*)'/.exec(read(HTML)); if (!m) fail('HMP_TEXT_NAMES not found'); return toks(m[1], 30, 'HMP_TEXT_NAMES'); })();

  // ---- category assignment (same priority order as hmpRouteExt) ----
  const S = k => new Set(src[k]);
  const PSEUDO = new Set(['macho']);
  const all = new Set();
  for (const [k, v] of Object.entries(src)) if (k !== 'ZIP_KINDS(editable)' && k !== 'mcp-score' && k !== 'manifest-file_handlers' && k !== 'picker-literal') for (const x of v) all.add(x);
  for (const x of src['picker-literal']) all.add(x);
  for (const p of PSEUDO) all.delete(p);
  // The alias table lists 'lst' in text too and 'md' etc: they are text-like routes; fine.

  const order = [
    ['score', S('scores')],
    ['midi', new Set(['mid', 'midi', 'kar', 'rmi'])],
    ['soundfont', new Set(['sf2'])],
    ['subtitle-lyrics', S('isSubtitleFile')],
    ['shortcut', S('shortcuts')],
    ['executable-binary', new Set([...S('HMP_EXE_EXT')].filter(x => x !== 'obj'))],
    ['pcb-gerber-kicad', new Set([...S('HMP_KICAD_EXT'), 'lib', 'kicad_sym'])],
    ['cad-3d-vector-gcode', new Set([...S('HMP_CAD_EXT'), ...S('cad-viewer'), ...S('cad-exchange'), 'fcstd', 'eps', 'ai', 'obj'])],
    ['image', new Set([...S('HMP_IMG_EXT'), ...S('image-viewer')])],
    ['ebook-comic', S('ebook')],
    ['document', new Set([...S('officeExtensions'), ...S('picker-extra-office'), 'pdf', 'tex', 'ltx', 'latex', 'dvi', 'html', 'htm', 'xhtml', 'rtf', 'md', 'markdown', 'mdown', 'mkd', 'mkdn', 'csv', 'tsv', 'diff', 'patch', 'rej'])],
    ['source-code', S('HMP_CODE_EXT')],
    ['video', new Set([...S('isVideoFile'), ...S('HMP_XVIDEO_EXT')])],
    ['audio', new Set([...S('isAudioFile'), ...S('HMP_XAUDIO_EXT'), ...S('HMP_EXTRA_EXT')])],
    ['text-config-data', new Set(src['HMP_ALIAS_GROUPS'])],
  ];
  const aliasOf = new Map(); for (const [canon, list] of groups) if (canon !== 'txt') for (const x of list) aliasOf.set(x, canon);
  const cat = new Map(), byCat = Object.fromEntries(order.map(([k]) => [k, []]));
  byCat['other-in-picker'] = [];
  for (const x of [...all].sort()) {
    const hit = order.find(([k, s]) => s.has(x) && !(k === 'text-config-data' && aliasOf.has(x))) || (aliasOf.has(x) ? order.find(([, s]) => s.has(aliasOf.get(x))) : null);
    const c = hit ? hit[0] : 'other-in-picker'; cat.set(x, c); byCat[c].push(x);
  }

  // ---- derived counts ----
  const manifestOnly = src['manifest-file_handlers'].filter(x => !all.has(x)).sort();
  const mcpOnly = src['mcp-score'].filter(x => !all.has(x)).sort();
  const playable = new Set([...byCat.audio, ...byCat.video, ...byCat.midi]);
  const editable = new Set(); // in-place editing paths found in the code
  const editableUnrouted = src['ZIP_KINDS(editable)'].filter(x => !all.has(x)).sort();
  for (const x of src['ZIP_KINDS(editable)']) if (all.has(x)) editable.add(x);
  for (const x of [...byCat['source-code'], ...byCat['text-config-data'], 'txt', 'md', 'markdown', 'mdown', 'mkd', 'mkdn', 'html', 'htm', 'xhtml', 'hmpscore']) if (all.has(x)) editable.add(x);
  // Candidate set for the picker (what the page really offers at run time): literal + every runtime addition.
  const runtimePicker = new Set([...src['picker-literal'], ...S('HMP_KICAD_EXT'), ...S('HMP_CAD_EXT'), ...S('picker-extra-office'), ...S('scores'), ...S('HMP_CODE_EXT'), ...S('HMP_XAUDIO_EXT'), ...S('HMP_XVIDEO_EXT'), ...S('HMP_EXE_EXT'), ...S('shortcuts'), 'psd', 'diff', 'patch', 'rej', ...S('HMP_DOC_EXT'), ...S('HMP_IMG_EXT'), ...src['HMP_ALIAS_GROUPS'], 'eps']);
  if (!read(HTML).includes('const more=[...HMP_DOC_EXT,...HMP_IMG_EXT,...HMP_ALIAS_MAP.keys(),\'eps\']')) fail('the picker-completing line in index_dev.html is missing');
  // Extensions the code routes (any table), not counting pure-listing sources.
  const routed = [...all].filter(x => !PSEUDO.has(x));
  const missingFromLiteral = routed.filter(x => !src['picker-literal'].includes(x)).sort();
  const missingFromRuntimePicker = routed.filter(x => !runtimePicker.has(x)).sort();

  const nameOnly = names.map(n => n.replace(/^\./, '')).filter(n => !all.has(n));
  const specialNames = [...new Set(nameOnly)].sort();

  return {
    total: all.size, byCat, cat, sources: Object.fromEntries(Object.entries(src).map(([k, v]) => [k, v.length])),
    playable: playable.size, editable: [...editable].sort(),
    specialNames, literalCount: src['picker-literal'].length, missingFromLiteral, missingFromRuntimePicker,
    pseudo: [...PSEUDO], manifestOnly, mcpOnly, editableUnrouted, opens: all.size, all: [...all].sort(),
  };
}

if (process.argv[1] && process.argv[1] === fileURLToPath(import.meta.url)) {
  const r = countExtensions(), a = new Set(process.argv.slice(2));
  if (a.has('--json')) { console.log(JSON.stringify({ ...r, cat: undefined }, null, 1)); process.exit(0); }
  console.log('Distinct extensions recognised: ' + r.total);
  for (const [k, v] of Object.entries(r.byCat)) console.log('  ' + k.padEnd(22) + String(v.length).padStart(4) + (a.has('--list') ? '  ' + v.join(' ') : ''));
  console.log('Manifest file_handlers tokens that the app does not route: ' + (r.manifestOnly.join(' ') || 'none') + '; editing-code extensions not routed: ' + (r.editableUnrouted.join(' ') || 'none'));
  console.log('Special file names (not extensions): ' + r.specialNames.length + (a.has('--list') ? '  ' + r.specialNames.join(' ') : ''));
  console.log('Playable (audio+video+midi): ' + r.playable + '; with an in-place editing path: ' + r.editable.length);
  console.log('Picker literal tokens: ' + r.literalCount + '; routed but not in the literal: ' + r.missingFromLiteral.length + '; not in the picker even after run-time additions: ' + r.missingFromRuntimePicker.length + (r.missingFromRuntimePicker.length ? ' -> ' + r.missingFromRuntimePicker.join(' ') : ''));
  if (a.has('--list')) console.log('Not in literal: ' + r.missingFromLiteral.join(' '));
  console.log('Sources: ' + Object.entries(r.sources).map(([k, v]) => k + '=' + v).join(', '));
}
