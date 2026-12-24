/* HMP app module "./stft.js" - moved out of the page unchanged; registered here, required by the page bundle. */
(globalThis.__hmpModules??={})["./stft.js"]=function(module,exports,require){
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
    } this.norm = 2 / sum; this.magnitude = new Float32Array(mem, this.mag, n / 2 + 1); this.reset(0); }
    reset(offset) { this.offset = offset; this.write = 0; this.filled = 0; this.until = this.size; }
    push(data, offset, emit) { if (data.length !== this.channels || !data.every(a => a.length === data[0].length))
        throw Error('Invalid STFT channels'); if (offset !== this.offset)
        this.reset(offset); const n = this.size, bins = n / 2 + 1; for (let i = 0; i < data[0].length; i++) {
        for (let c = 0; c < this.channels; c++)
            this.rings[c * n + this.write] = data[c][i];
        this.write = (this.write + 1) & (n - 1);
        this.offset++;
        this.filled = Math.min(n, this.filled + 1);
        if (--this.until !== 0)
            continue;
        this.until = this.hop;
        const db = new Uint8Array(bins * this.channels);
        for (let c = 0; c < this.channels; c++) {
            this.x.stft_fft(this.ring + c * n * 4, this.write, n, this.win, this.cos, this.sin, this.re, this.im, this.mag, this.norm);
            for (let b = 0; b < bins; b++)
                db[c * bins + b] = Math.max(0, Math.min(255, Math.round((20 * Math.log10(Math.max(1e-6, this.magnitude[b])) + 100) * 2.55)));
        }
        emit(this.offset, db);
    } }
}
exports.STFT = STFT;

};
