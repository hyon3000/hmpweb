/* HMP app module "./video-pitch.js" - moved out of the page unchanged; registered here, required by the page bundle. */
(globalThis.__hmpModules??={})["./video-pitch.js"]=function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PitchKernel = void 0;
exports.videoPitchNode = videoPitchNode;
// Streaming phase-vocoder frequency remapping. One common kernel for worklet and JS fallback.
class PitchKernel {
    constructor(rate) { this.rate = rate; this.n = 2048; this.hop = 512; this.pos = 0; this.filled = 0; this.since = 0; this.outPos = 0; this.states = []; this.lastPitch = 0; const n = this.n; this.win = Float64Array.from({ length: n }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / n)); this.cos = Float64Array.from({ length: n / 2 }, (_, i) => Math.cos(2 * Math.PI * i / n)); this.sin = Float64Array.from({ length: n / 2 }, (_, i) => Math.sin(2 * Math.PI * i / n)); this.rev = new Uint16Array(n); for (let i = 1, j = 0; i < n; i++) {
        let bit = n >> 1;
        for (; j & bit; bit >>= 1)
            j ^= bit;
        j ^= bit;
        this.rev[i] = j;
    } }
    state() { const n = this.n; return { in: new Float64Array(n), out: new Float64Array(n * 2), re: new Float64Array(n), im: new Float64Array(n), prev: new Float64Array(n / 2 + 1), phase: new Float64Array(n / 2 + 1), mag: new Float64Array(n / 2 + 1), freq: new Float64Array(n / 2 + 1), initial: true }; }
    fft(re, im, inverse) { const n = this.n; for (let i = 0; i < n; i++) {
        const j = this.rev[i];
        if (j > i) {
            const a = re[i], b = im[i];
            re[i] = re[j];
            im[i] = im[j];
            re[j] = a;
            im[j] = b;
        }
    } for (let len = 2; len <= n; len *= 2) {
        const half = len / 2, step = n / len;
        for (let i = 0; i < n; i += len)
            for (let j = 0; j < half; j++) {
                const a = i + j, b = a + half, k = j * step, c = this.cos[k], s = this.sin[k] * (inverse ? 1 : -1), r = re[b] * c - im[b] * s, t = re[b] * s + im[b] * c;
                re[b] = re[a] - r;
                im[b] = im[a] - t;
                re[a] += r;
                im[a] += t;
            }
    } if (inverse)
        for (let i = 0; i < n; i++) {
            re[i] /= n;
            im[i] /= n;
        } }
    frame(s, ratio) { const n = this.n, half = n / 2, hop = this.hop, omega = 2 * Math.PI * hop / n, { re, im, prev, phase, mag, freq } = s; for (let i = 0; i < n; i++) {
        re[i] = s.in[(this.pos + i) & (n - 1)] * this.win[i];
        im[i] = 0;
    } this.fft(re, im, false); mag.fill(0); freq.fill(0); for (let k = 0; k <= half; k++) {
        const a = Math.hypot(re[k], im[k]), p = Math.atan2(im[k], re[k]);
        let delta = p - prev[k] - omega * k;
        delta -= 2 * Math.PI * Math.round(delta / (2 * Math.PI));
        const f = s.initial ? k : k + delta / omega;
        prev[k] = p;
        const j = Math.round(k * ratio);
        if (j < 0 || j > half || a < 1e-9)
            continue;
        mag[j] += a;
        freq[j] += a * f * ratio;
        if (s.initial)
            phase[j] = p;
    } re.fill(0); im.fill(0); for (let k = 0; k <= half; k++) {
        if (mag[k] > 1e-9) {
            phase[k] += omega * freq[k] / mag[k];
            phase[k] -= 2 * Math.PI * Math.round(phase[k] / (2 * Math.PI));
            re[k] = mag[k] * Math.cos(phase[k]);
            im[k] = mag[k] * Math.sin(phase[k]);
        }
        else
            phase[k] += omega * k;
        if (k === 0 || k === half)
            im[k] = 0;
        else {
            re[n - k] = re[k];
            im[n - k] = -im[k];
        }
    } s.initial = false; this.fft(re, im, true); const mask = s.out.length - 1; for (let i = 0; i < n; i++)
        s.out[(this.outPos + i) & mask] += re[i] * this.win[i] / 1.5; }
    process(input, out, pitch) { const n = this.n, ratio = 2 ** (pitch / 12), bypass = Math.abs(pitch) < .0001; for (let c = 0; c < out.length; c++)
        if (!this.states[c])
            this.states[c] = this.state(); if (bypass) {
        for (let c = 0; c < out.length; c++)
            out[c].set(input[c] || input[0] || new Float32Array(out[c].length));
        if (this.lastPitch !== 0) {
            this.states = [];
            this.pos = this.outPos = this.filled = this.since = 0;
        }
        this.lastPitch = 0;
        return;
    } if (this.lastPitch === 0) {
        this.pos = this.outPos = this.filled = this.since = 0;
    } this.lastPitch = pitch; for (let i = 0; i < out[0].length; i++) {
        for (let c = 0; c < out.length; c++) {
            const s = this.states[c];
            s.in[this.pos] = input[c]?.[i] ?? input[0]?.[i] ?? 0;
            out[c][i] = s.out[this.outPos];
            s.out[this.outPos] = 0;
        }
        this.pos = (this.pos + 1) & (n - 1);
        this.outPos = (this.outPos + 1) & (2 * n - 1);
        this.filled = Math.min(n, this.filled + 1);
        this.since++;
        if (this.filled === n && this.since >= this.hop) {
            this.since = 0;
            for (const s of this.states)
                this.frame(s, ratio);
        }
    } }
}
exports.PitchKernel = PitchKernel;
const source = `${PitchKernel.toString()}\nclass HmpPitch extends AudioWorkletProcessor {static get parameterDescriptors(){return [{name:'semitones',defaultValue:0,minValue:-48,maxValue:48,automationRate:'k-rate'}]}constructor(){super();this.kernel=new PitchKernel(sampleRate);}process(inputs,outputs,params){this.kernel.process(inputs[0],outputs[0],params.semitones[0]);return true;}}registerProcessor('hmp-video-pitch',HmpPitch);`;
const registered = new WeakMap();
async function videoPitchNode(ctx, pitch) { if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined')
    try {
        if (!registered.has(ctx)) {
            const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
            const ready = ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
            registered.set(ctx, ready);
            ready.catch(() => registered.delete(ctx));
        }
        await registered.get(ctx);
        return new AudioWorkletNode(ctx, 'hmp-video-pitch', { outputChannelCount: [2], parameterData: { semitones: pitch } });
    }
    catch { } if (!ctx.createScriptProcessor)
    throw Error('This browser cannot process video pitch.'); const node = ctx.createScriptProcessor(1024, 2, 2), kernel = new PitchKernel(ctx.sampleRate), param = { value: pitch }; node.parameters = new Map([['semitones', param]]); node.onaudioprocess = e => kernel.process(Array.from({ length: e.inputBuffer.numberOfChannels }, (_, c) => e.inputBuffer.getChannelData(c)), Array.from({ length: e.outputBuffer.numberOfChannels }, (_, c) => e.outputBuffer.getChannelData(c)), param.value); return node; }

};
