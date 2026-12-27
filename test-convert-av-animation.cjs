// Node test: the HMPConvertAV animation family (GIF, WebP, APNG): table, labels, notes and the FFmpeg arguments finish() builds.
const assert = require('assert');
require('./hmp-convert-av.js');
const A = globalThis.HMPConvertAV;
let n = 0; const t = (name, fn) => { fn(); n++; console.log('PASS', name); };
const specs = { audio: {}, video: {} }; A.extend(specs);
const base = { mapping: ['-map', '0:V:0', '-map', '0:a:0?', '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-pix_fmt', 'yuv420p'], codec: [], timing: ['-enc_time_base', '1:1000', '-t', '99'] };
for (const ext of ['gif', 'webp', 'apng']) {
  const a = A.ANIM[ext];
  t(ext + ': in video list, labelled, spec present', () => {
    assert(A.formats.video.includes(ext)); assert(A.label('video', ext).length > 6); assert(specs.video[ext]);
    assert(A.animated(ext)); assert(!A.audioOnly(ext));
  });
  t(ext + ': finish() builds a bounded silent looping animation', () => {
    const f = A.finish(ext, base.mapping, base.codec, base.timing);
    assert(f.mapping.includes('-an')); assert(!f.mapping.includes('-pix_fmt'));
    const vf = f.mapping[f.mapping.indexOf('-vf') + 1];
    assert(vf.includes(`fps=${a.fps}`) && vf.includes(`min(${a.width},iw)`));
    assert.strictEqual(vf.includes('palettegen'), ext === 'gif');
    assert.deepStrictEqual(f.timing.slice(f.timing.indexOf('-t')), ['-t', String(a.seconds)]);
    assert.strictEqual(f.timing[f.timing.indexOf('-enc_time_base') + 1], a.tb);
    assert.strictEqual(f.timing.filter(x => x === '-t').length, 1);
  });
  t(ext + ': filter_complex path keeps [vout]', () => {
    const f = A.finish(ext, ['-filter_complex', '[0:v]null[vout]', '-map', '[vout]'], [], []);
    assert(/null,fps=\d+.*\[vout\]$/.test(f.mapping[1]));
  });
  t(ext + ': note says what is kept', () => {
    const s = A.note('video', ext, 1e6, true);
    assert(s.includes(`${a.seconds} seconds`) && s.includes(`${a.width} pixels`) && s.includes('no sound') && s.includes('forever'), s);
  });
}
t('muxers and loop options', () => {
  assert.deepStrictEqual(specs.video.webp.slice(0, 4), ['image/webp', 'webp', '-c:v', 'libwebp_anim']);
  assert(specs.video.webp.join(' ').includes('-loop 0'));
  assert.deepStrictEqual(specs.video.apng.slice(0, 4), ['image/apng', 'apng', '-c:v', 'apng']);
  assert(specs.video.apng.join(' ').includes('-plays 0'));
});
t('other formats untouched by finish()', () => {
  const f = A.finish('mp4', base.mapping, base.codec, base.timing); assert.deepStrictEqual(f.mapping, base.mapping); assert.deepStrictEqual(f.timing, base.timing);
});
t('audio note unchanged for webp on audio', () => assert.strictEqual(A.note('audio', 'webp', 1, true), ''));
console.log('ALL PASSED', n);
