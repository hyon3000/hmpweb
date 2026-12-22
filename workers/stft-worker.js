(()=>{const modules={"./stft-worker.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const stft_js_1 = require("./stft.js");
let transform, chain = Promise.resolve();
self.onmessage = ({ data: m }) => { chain = chain.then(async () => { if (m.type === 'init') {
    const wasm = await WebAssembly.instantiate(m.wasm);
    transform = new stft_js_1.STFT(wasm.instance.exports, m.channels, m.rate, m.size, m.overlap);
    return;
} if (m.type === 'pcm') {
    const frames = [];
    transform.push(m.data, m.offset, (offset, db) => frames.push({ offset, db }));
    self.postMessage({ type: 'frames', frames }, frames.map(f => f.db.buffer));
} }).catch(e => self.postMessage({ type: 'error', message: e.message })); };

},"./stft.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.STFT = exports.STFT_SIZES = void 0;
exports.stftConfig = stftConfig;
exports.STFT_SIZES = [256, 512, 1024, 2048, 4096, 8192, 16384, 32768];
function stftConfig(size = 2048, overlap = 75) { size = Number(size); overlap = Number(overlap); if (!exports.STFT_SIZES.includes(size))
    throw Error('Invalid STFT window size'); if (!Number.isFinite(overlap) || overlap < 0 || overlap > 95)
    throw Error('STFT overlap must be 0–95%'); return { size, overlap, hop: Math.max(1, Math.round(size * (1 - overlap / 100))) }; }
// Fixed-size per-channel sample rings, with an exact sample-domain hop.
class STFT {
    constructor(wasm, channels, rate, size, overlap) { Object.assign(this, stftConfig(size, overlap)); this.x = wasm; this.channels = channels; this.rate = rate; const n = this.size; let at = Number(wasm.__heap_base.value); const alloc = bytes => { at = Math.ceil(at / 8) * 8; const p = at; at += bytes; return p; }; this.ring = alloc(n * 4 * channels); this.win = alloc(n * 8); this.cos = alloc(n * 4); this.sin = alloc(n * 4); this.re = alloc(n * 8); this.im = alloc(n * 8); this.mag = alloc((n / 2 + 1) * 4); const extra = at - wasm.memory.buffer.byteLength; if (extra > 0)
        wasm.memory.grow(Math.ceil(extra / 65536)); const mem = wasm.memory.buffer; this.rings = new Float32Array(mem, this.ring, n * channels); const win = new Float64Array(mem, this.win, n), cos = new Float64Array(mem, this.cos, n / 2), sin = new Float64Array(mem, this.sin, n / 2); let sum = 0; for (let i = 0; i < n; i++) {
        win[i] = .5 - .5 * Math.cos(2 * Math.PI * i / n);
        sum += win[i];
        if (i < n / 2) {
            cos[i] = Math.cos(2 * Math.PI * i / n);
            sin[i] = -Math.sin(2 * Math.PI * i / n);
        }
    } this.norm = 2 / sum; this.magnitude = new Float32Array(mem, this.mag, n / 2 + 1); this.mn = new Float64Array(channels); this.mx = new Float64Array(channels); this.reset(0); }
    reset(offset) { this.offset = offset; this.write = 0; this.filled = 0; this.until = this.size; this.mn.fill(Infinity); this.mx.fill(-Infinity); }
    push(data, offset, emit) { if (data.length !== this.channels || !data.every(a => a.length === data[0].length))
        throw Error('Invalid STFT channels'); if (offset !== this.offset)
        this.reset(offset); const n = this.size, bins = n / 2 + 1; for (let i = 0; i < data[0].length; i++) {
        for (let c = 0; c < this.channels; c++)
            { const v = data[c][i]; this.rings[c * n + this.write] = v; if (v < this.mn[c]) this.mn[c] = v; if (v > this.mx[c]) this.mx[c] = v; }
        this.write = (this.write + 1) & (n - 1);
        this.offset++;
        this.filled = Math.min(n, this.filled + 1);
        if (--this.until !== 0)
            continue;
        this.until = this.hop;
        const db = new Uint8Array(bins * this.channels + 2 * this.channels);
        for (let c = 0; c < this.channels; c++) {
            this.x.stft_fft(this.ring + c * n * 4, this.write, n, this.win, this.cos, this.sin, this.re, this.im, this.mag, this.norm);
            for (let b = 0; b < bins; b++)
                db[c * bins + b] = Math.max(0, Math.min(255, Math.round((20 * Math.log10(Math.max(1e-6, this.magnitude[b])) + 100) * 2.55)));
        }
        for (let c = 0; c < this.channels; c++) { const wb = bins * this.channels + 2 * c; db[wb] = Math.round((Math.max(-1, Math.min(1, this.mn[c])) + 1) * 127.5); db[wb + 1] = Math.round((Math.max(-1, Math.min(1, this.mx[c])) + 1) * 127.5); this.mn[c] = Infinity; this.mx[c] = -Infinity; } emit(this.offset, db);
    } }
}
exports.STFT = STFT;

}};const cache={};function require(n){if(cache[n])return cache[n].exports;const m=cache[n]={exports:{}};modules[n](m,m.exports,require);return m.exports}return require("./stft-worker.js")})()