/* Subtitle export / import round trip (hmp-editor-subs.js and hmp-editor-text.js): timestamps (rounding such as 59.9996 s)
 * and cue texts with blank lines inside (a title clip may have them; a blank line ends an SRT / VTT cue).
 * Run: ELECTRON_RUN_AS_NODE=1 taskset -c 0-15 nice -n 10 /usr/share/code/code test-editor-subs.cjs [old-subs.js old-text.js] */
const fs = require('fs'), vm = require('vm'), path = require('path');
const [subsFile, textFile] = process.argv[2] ? process.argv.slice(2, 4) : ['hmp-editor-subs.js', 'hmp-editor-text.js'].map(f => path.join(__dirname, f));
const c = { console, Math, Float64Array, Uint32Array, Uint8Array, TextEncoder, TextDecoder, Promise, setTimeout, performance, DOMException };
c.globalThis = c; vm.createContext(c);
for (const f of [subsFile, textFile]) vm.runInContext(fs.readFileSync(f, 'utf8'), c, { filename: f });
const SB = c.HMPEditorSubs, TX = c.HMPEditorText;
let fails = 0; const ok = (n, v, i = '') => { console.log((v ? 'PASS ' : 'FAIL ') + n + (i ? ' ' + i : '')); if (!v) fails++; };
(async () => {
  ok('stamp rounds 59.9996 s up to the minute', SB.stamp(59.9996, true) === '00:01:00,000', SB.stamp(59.9996, true));
  ok('stamp 3599.9995 s', SB.stamp(3599.9995, false) === '01:00:00.000', SB.stamp(3599.9995, false));
  ok('stamp 1.0005 s', SB.stamp(1.0005, true) === '00:00:01,001', SB.stamp(1.0005, true));
  const cues = [{ start: 1, end: 2.5, text: 'Title line\n\nSecond paragraph' }, { start: 3, end: 4, text: 'Next\n  \nafter spaces' }, { start: 5, end: 6, text: 'Plain' }];
  for (const kind of ['srt', 'vtt']) {
    const back = await SB.parse(SB.format(SB.fromCues(cues), kind));
    const texts = Array.from({ length: back.n }, (_, i) => SB.textOf(back, i));
    ok(kind + ': every cue survives export and import', back.n === 3, 'n=' + back.n);
    ok(kind + ': text after a blank line is kept', texts[0] === 'Title line\nSecond paragraph' && texts[1] === 'Next\nafter spaces', JSON.stringify(texts));
    ok(kind + ': times kept', back.starts[2] === 5 && back.ends[0] === 2.5);
  }
  for (const [kind, fmt] of [['srt', TX.formatSrt], ['vtt', TX.formatVtt]]) {
    const back = TX.parseSubtitles(fmt(cues));
    ok('text module ' + kind + ': blank lines inside a cue', back.length === 3 && back[0].text === 'Title line\nSecond paragraph', JSON.stringify(back.map(x => x.text)));
  }
  // Many cues: the 2,000-cue chunks are joined with exactly one blank line.
  const many = Array.from({ length: 4500 }, (_, i) => ({ start: i, end: i + 0.5, text: 'cue ' + i }));
  const big = await SB.parse(SB.format(SB.fromCues(many), 'srt'));
  ok('4,500 cues round trip', big.n === 4500 && SB.textOf(big, 4499) === 'cue 4499');
  console.log(fails ? fails + ' FAILED' : 'all passed');
  process.exitCode = fails ? 1 : 0;
})();
