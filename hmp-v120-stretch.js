(function(g){'use strict';
class MediaStretch {
    constructor(channels, rate, start = 0, speed = 1, semitones = 0, timing) {
        this.channels = channels;
        this.rate = rate;
        this.start = Math.min(channels[0].length, Math.max(0, start));
        this.speed = speed;
        this.pitch = 2 ** (semitones / 12);
        this.hop = Math.max(128, Math.round(rate * .025));
        this.search = Math.round(rate * .012);
        this.timing = timing;
        this.total = timing?.frames ?? Math.ceil((channels[0].length - this.start) / speed);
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
    nextGrain() {
        if (this.timing) this.pitch = this.timing.pitch(this.cursor);
        const h = this.hop, n = this.timing ? this.timing.position(this.cursor) : this.start + this.cursor * this.speed, p = this.align(n); const out = this.channels.map((_, c) => { const a = new Float32Array(h); for (let j = 0; j < h; j++) {
        const x = this.sample(c, p + j * this.pitch), w = .5 - .5 * Math.cos(Math.PI * (j + .5) / h);
        a[j] = this.tail ? this.tail[c][j] * (1 - w) + x * w : x;
    } return a; }); this.tail = this.channels.map((_, c) => Float32Array.from({ length: h }, (_, j) => this.sample(c, p + (j + h) * this.pitch))); this.grain = out; this.offset = 0; }
    read(count) { count = Math.min(count, this.total - this.cursor); const out = this.channels.map(() => new Float32Array(count)); if (!this.timing && Math.abs(this.speed - this.pitch) < 1e-9) {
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

g.HMPMediaStretch=MediaStretch;
})(globalThis);
