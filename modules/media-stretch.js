/* HMP app module "./media-stretch.js" - moved out of the page unchanged; registered here, required by the page bundle. */
(globalThis.__hmpModules??={})["./media-stretch.js"]=function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MediaStream = exports.MediaStretch = void 0;
const media_noise_js_1 = require("./media-noise.js");
// Streaming multichannel WSOLA with a common alignment and independent resampling.
class MediaStretch {
    constructor(channels, rate, start = 0, speed = 1, semitones = 0) {
        this.channels = channels;
        this.rate = rate;
        this.start = Math.min(channels[0].length, Math.max(0, start));
        this.speed = speed;
        this.pitch = 2 ** (semitones / 12);
        this.hop = Math.max(128, Math.round(rate * .025));
        this.search = Math.round(rate * .012);
        this.total = Math.ceil((channels[0].length - this.start) / speed);
        this.cursor = 0;
        this.tail = null;
        this.grain = null;
        this.offset = 0;
    }
    sample(c, x) { const a = this.channels[c], i = Math.floor(x), f = x - i; return (a[i] || 0) * (1 - f) + (a[i + 1] || 0) * f; }
    // Match the previous overlap against a bounded neighborhood of the ideal source location.
    align(nominal) { if (!this.tail)
        return nominal; let best = nominal, score = -Infinity; const step = Math.max(1, Math.floor(this.rate / 8000)), stride = Math.max(4, Math.floor(this.hop / 128)); const max = Math.max(0, this.channels[0].length - 1); for (let d = -this.search; d <= this.search; d += step) {
        const p = nominal + d;
        if (p < this.start || p > max)
            continue;
        let dot = 0, aa = 0, bb = 0;
        for (let j = 0; j < this.hop; j += stride) {
            for (let c = 0; c < this.channels.length; c++) {
                const a = this.tail[c][j], b = this.sample(c, p + j * this.pitch);
                dot += a * b;
                aa += a * a;
                bb += b * b;
            }
        }
        const q = aa * bb > 1e-15 ? dot / Math.sqrt(aa * bb) - .0002 * Math.abs(d) / Math.max(1, this.search) : -Math.abs(d);
        if (q > score) {
            score = q;
            best = p;
        }
    } return best; }
    nextGrain() { const h = this.hop, n = this.start + this.cursor * this.speed, p = this.align(n); const out = this.channels.map((_, c) => { const a = new Float32Array(h); for (let j = 0; j < h; j++) {
        const x = this.sample(c, p + j * this.pitch), w = .5 - .5 * Math.cos(Math.PI * (j + .5) / h);
        a[j] = this.tail ? this.tail[c][j] * (1 - w) + x * w : x;
    } return a; }); this.tail = this.channels.map((_, c) => Float32Array.from({ length: h }, (_, j) => this.sample(c, p + (j + h) * this.pitch))); this.grain = out; this.offset = 0; }
    read(count) { count = Math.min(count, this.total - this.cursor); const out = this.channels.map(() => new Float32Array(count)); if (Math.abs(this.speed - this.pitch) < 1e-9) {
        for (let c = 0; c < out.length; c++)
            for (let j = 0; j < count; j++)
                out[c][j] = this.sample(c, this.start + (this.cursor + j) * this.speed);
        this.cursor += count;
        return out;
    } let done = 0; while (done < count) {
        if (!this.grain || this.offset === this.hop)
            this.nextGrain();
        const n = Math.min(count - done, this.hop - this.offset);
        for (let c = 0; c < out.length; c++)
            out[c].set(this.grain[c].subarray(this.offset, this.offset + n), done);
        this.offset += n;
        this.cursor += n;
        done += n;
    } return out; }
}
exports.MediaStretch = MediaStretch;
// Queue short rendered blocks, never the entire transformed song. Playback clock stops during underruns.
class MediaStream {
    constructor(ctx, buffer, destination, split, start, speed, pitch, noiseWasm = null, noiseAmount = 0, eqPoints = [], clock = null) {
        this.ctx = ctx; this.destination = destination; this.split = split; this.clock = clock;
        const rate = buffer.sampleRate, channels = Array.from({length: buffer.numberOfChannels}, (_, i) => buffer.getChannelData(i));
        if (clock) {
            this.outputStart = clock.output(start);
            const sourceAt = frame => clock.source(this.outputStart + frame / rate);
            const timing = {
                frames: Math.ceil((clock.output(buffer.duration) - this.outputStart) * rate),
                position: frame => sourceAt(frame) * rate,
                pitch: frame => clock.pitch(sourceAt(frame)),
            };
            this.engine = new HMPMediaStretch(channels, rate, start * rate, speed, pitch, timing);
        } else this.engine = new MediaStretch(channels, rate, start * rate, speed, pitch);
        if (noiseWasm)
        this.engine = new media_noise_js_1.MediaNoise(this.engine, noiseWasm, noiseAmount, eqPoints); this.nodes = new Set(); this.rate = buffer.sampleRate; this.segments = []; this.completed = 0; this.next = 0; this.closed = false; this.lead = .25; this.lastPump = null; this.started = false; }
    start(at) { this.next = at; this.pump(); }
    get sourceTime() { return this.clock.source(this.outputStart + this.elapsed); }
    get elapsed() { const now = this.ctx.currentTime; let t = this.completed; for (const s of this.segments) {
        t += Math.max(0, Math.min(s.duration, now - s.at));
    } return t; }
    pump() { if (this.closed)
        return; const now = this.ctx.currentTime; if (this.lastPump !== null && now - this.lastPump > .1 && this.engine.cursor < this.engine.total)
        this.lead = Math.min(2, Math.max(this.lead + .25, (now - this.lastPump) * 1.5)); this.lastPump = now; while (this.segments.length && this.segments[0].at + this.segments[0].duration <= now) {
        this.completed += this.segments.shift().duration;
    } let blocks = 0; while (this.engine.cursor < this.engine.total && this.next < now + this.lead && blocks++ < 4) {
        const offset = this.engine.cursor;
        const data = this.engine.read(Math.round(this.rate * .06));
        if (!data[0].length)
            break;
        const b = this.ctx.createBuffer(data.length, data[0].length, this.rate);
        data.forEach((a, i) => b.getChannelData(i).set(a));
        const src = this.ctx.createBufferSource();
        src.buffer = b;
        src.connect(this.destination);
        src.connect(this.split);
        const at = Math.max(this.next, this.ctx.currentTime + .008);
        if (this.started && at > this.next + .001)
            this.lead = Math.min(2, this.lead + .25);
        this.started = true;
        this.nodes.add(src);
        src.onended = () => { this.nodes.delete(src); src.disconnect(); };
        src.start(at);
        this.onPCM?.(data, offset);
        this.segments.push({ at, duration: b.duration });
        this.next = at + b.duration;
    } }
    get done() { return this.engine.cursor >= this.engine.total && this.ctx.currentTime >= this.next; }
    close() { this.closed = true; for (const n of this.nodes) {
        try {
            n.stop();
            n.disconnect();
        }
        catch { }
    } this.nodes.clear(); }
}
exports.MediaStream = MediaStream;

};
