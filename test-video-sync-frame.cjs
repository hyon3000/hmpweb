/* Fallback (decoded CFR) video path of hmp-video-sync.js and hmp-video-sync-dev2.js: the frame drawn for a time that is exactly
 * a frame boundary (0.7 s at 30 fps is frame 21, but 0.7 * 30 = 20.999999999999996 in floating point).
 * Run: ELECTRON_RUN_AS_NODE=1 taskset -c 0-15 nice -n 10 /usr/share/code/code test-video-sync-frame.cjs [old-sync.js ...] */
const fs = require('fs'), vm = require('vm'), path = require('path');
const files = process.argv.length > 2 ? process.argv.slice(2) : ['hmp-video-sync.js', 'hmp-video-sync-dev2.js'].map(f => path.join(__dirname, f));
let fails = 0; const ok = (n, v, i = '') => { console.log((v ? 'PASS ' : 'FAIL ') + n + (i ? ' ' + i : '')); if (!v) fails++; };
for (const file of files) {
  const c = { console, Math, Map, Set, Number, String, Error, Uint8Array, Uint8ClampedArray, AbortController };
  c.globalThis = c; c.URL = { createObjectURL: () => 'blob:x', revokeObjectURL() {} };
  c.setInterval = () => 1; c.clearInterval = () => {};
  c.ImageData = class { constructor(data, w, h) { this.data = data; this.width = w; this.height = h; } };
  vm.createContext(c);
  vm.runInContext(fs.readFileSync(file, 'utf8'), c, { filename: file });
  const name = path.basename(file), fps = 30, stride = 2 * 2 * 4;
  const video = { style: {}, addEventListener() {}, removeEventListener() {}, pause() {}, load() {}, removeAttribute() {} };
  const engine = { time: 0, duration: 10, speed: 1, playing: false, anchor: null };
  const sync = new c.HMPVideoSync(video, engine, { name: 'a.mp4' }, { reuseVideo: true });
  let drawn = -1;
  Object.assign(sync, { mode: 'wasm', fps, width: 2, height: 2, framesPerBlock: 30,
    canvas: { style: {}, hidden: false, getContext: () => ({ putImageData: img => { drawn = img.data.byteOffset / stride; } }) },
    src: { parallelism: 0, close() {} } });
  sync.blocks.set(0, { width: 2, height: 2, bytes: new Uint8Array(30 * stride) });
  const bad = [];
  for (let f = 0; f < 30; f++) {
    for (const t of [f / fps, f / 10 * 3 / fps * 10 / 3]) {            // two ways of writing the same frame time
      engine.time = t; sync.drawn = null; sync.lastBlock = 0; sync.lastDir = 1; sync.tick();
      if (drawn !== f) bad.push(t + 's->' + drawn);
    }
  }
  for (const [t, want] of [[0.7, 21], [0.1, 3], [0.69, 20], [0.7333, 21], [0.0334, 1]]) {
    engine.time = t; sync.drawn = null; sync.tick();
    if (drawn !== want) bad.push(t + 's->' + drawn + ' (want ' + want + ')');
  }
  ok(name + ': exact frame times draw their own frame', !bad.length, bad.slice(0, 6).join(', '));
}
console.log(fails ? fails + ' FAILED' : 'all passed');
process.exitCode = fails ? 1 : 0;
