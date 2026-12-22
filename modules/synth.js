/* HMP app module "./synth.js" - moved out of index_dev.html unchanged; registered here, required by the page bundle. */
(globalThis.__hmpModules??={})["./synth.js"]=function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Synth = void 0;
const extras_js_1 = require("./extras.js");
const tuning_js_1 = require("./tuning.js");
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const seconds = (v = -12000) => clamp(2 ** (v / 1200), .001, 30);
class HmpPitchState {
    constructor(){this.wheel=0;this.semitones=2;this.cents=0;this.fine=8192;this.coarse=64;this.rpnMSB=127;this.rpnLSB=127;this.nrpn=false;this.nrpnMSB=127;this.nrpnLSB=127;}
    get range(){return this.semitones+this.cents/100;}
    get bend(){return this.wheel*this.range/8192+(this.fine-8192)/8192+this.coarse-64;}
    get selected(){return !this.nrpn&&this.rpnMSB===0&&this.rpnLSB===0;}
    wheelEvent(a,b){this.wheel=(b<<7)+a-8192;}
    control(a,b){switch(a){
        case 101:this.rpnMSB=b;this.nrpn=false;break;
        case 100:this.rpnLSB=b;this.nrpn=false;break;
        case 99:this.nrpnMSB=b;this.nrpn=true;break;
        case 98:this.nrpnLSB=b;this.nrpn=true;break;
        case 6:if(this.selected)this.semitones=b;else if(!this.nrpn&&this.rpnMSB===0&&this.rpnLSB===1)this.fine=(b<<7)|(this.fine&127);else if(!this.nrpn&&this.rpnMSB===0&&this.rpnLSB===2)this.coarse=b;break;
        case 38:if(this.selected)this.cents=Math.min(99,b);else if(!this.nrpn&&this.rpnMSB===0&&this.rpnLSB===1)this.fine=(this.fine&16256)|b;break;
        case 96:if(this.selected)this.semitones=Math.min(127,this.semitones+1);break;
        case 97:if(this.selected)this.semitones=Math.max(0,this.semitones-1);break;
        case 121:this.wheel=0;this.rpnMSB=this.rpnLSB=127;this.nrpn=false;this.nrpnMSB=this.nrpnLSB=127;break;
    }}
}
class Synth {
    constructor(ctx) { this.ctx = ctx; this.master = ctx.createGain(); this.master.gain.value = .5; this.master.connect(ctx.destination); this.options = Array.from({ length: 16 }, extras_js_1.channelDefaults); this.tuning = 'equal'; this.autoTuning = false; this.reference = 440; this.createEffects(); this.reset(); }
    createEffects() { const c = this.ctx; this.reverb = c.createConvolver(); const n = Math.round(c.sampleRate * 1.5), impulse = c.createBuffer(2, n, c.sampleRate); for (let k = 0; k < 2; k++) {
        const a = impulse.getChannelData(k);
        let seed = 17 + k;
        for (let i = 0; i < n; i++) {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            a[i] = (seed / 2147483648 - 1) * (1 - i / n) ** 3 * .2;
        }
    } this.reverb.buffer = impulse; this.reverb.connect(this.master); this.chorus = c.createDelay(.1); this.chorus.delayTime.value = .023; this.chorus.connect(this.master); }
    reset() { this.stop(); this.keySignature = 8; this.channels = Array.from({ length: 16 }, (_, i) => ({ bank: i === 9 ? 128 : 0, program: 0, volume: 100, expression: 127, pan: 64, midiPitch: new HmpPitchState(), rpn: 16383, modulation: 0, sustain: false, sostenuto: false, soft: false, fine: 0, coarse: 0, reverb: 40, chorus: 0 })); this.voices = []; }
    stop() { for (const v of this.voices || []) {
        try {
            v.src.stop();
        }
        catch { }
        try {
            v.lfo.stop();
            v.src.disconnect();
            v.nodes.forEach(n => n.disconnect());
        }
        catch { }
    } this.voices = []; }
    release(v, t) {
        if (v.released)
            return;
        v.released = true;
        v.releaseAt = t;
        const g = v.gain.gain;
        if (g.cancelAndHoldAtTime)
            g.cancelAndHoldAtTime(t);
        else
            g.cancelScheduledValues(t);
        g.setTargetAtTime(0, t, Math.max(.005, v.release / 5)); // Do not disable looping before the scheduled release time.
        try {
            v.src.stop(t + v.release + .03);
        }
        catch { }
    }
    bend(c) { return c.midiPitch.bend * 100; }
    update(c, ch, t) { for (const v of this.voices) {
        if (v.ch !== ch || (v.released && v.releaseAt <= t))
            continue;
        v.level.gain.setValueAtTime(c.volume * c.expression / 16129, t);
        v.pan.pan.setValueAtTime(clamp((c.pan - 64) / 64 + v.zonePan, -1, 1), t);
        v.src.detune.setValueAtTime(this.bend(c) + v.tune, t);
        v.rev.gain.setValueAtTime(clamp((c.reverb + this.options[ch].reverb) / 127, 0, 1) * .35, t);
        v.cho.gain.setValueAtTime(clamp((c.chorus + this.options[ch].chorus) / 127, 0, 1) * .35, t);
        v.lfoGain.gain.setValueAtTime(clamp((c.modulation + this.options[ch].modulation / 129) / 127, 0, 1) * 50, t);
    } }
    event(e, t, pitch = 0, silent = false) {
        const c = this.channels[e.ch], o = this.options[e.ch], a = e.a, b = e.b, type = e.s >> 4;
        if (e.meta === 89 && e.keySignature) {
            this.keySignature = clamp(e.keySignature[0] + 8, 0, 16);
            return;
        }
        if (!c || e.s >= 240)
            return;
        if (type === 12)
            c.program = a;
        else if (type === 11) {
            c.midiPitch.control(a,b);
            switch (a) {
                case 0:
                    c.bank = e.ch === 9 ? 128 : b;
                    break;
                case 32:
                    c.bankLSB = b;
                    break;
                case 7:
                    c.volume = b;
                    break;
                case 10:
                    c.pan = b;
                    break;
                case 11:
                    c.expression = b;
                    break;
                case 1:
                    c.modulation = b;
                    break;
                case 64:
                    c.sustain = b >= 64;
                    if (!c.sustain)
                        for (const v of this.voices)
                            if (v.ch === e.ch && v.pending && !v.sostenuto)
                                this.release(v, t);
                    break;
                case 66:
                    if (b >= 64 && !c.sostenuto) {
                        for (const v of this.voices)
                            if (v.ch === e.ch && !v.pending && !v.released)
                                v.sostenuto = true;
                    }
                    else if (b < 64) {
                        for (const v of this.voices)
                            if (v.ch === e.ch && v.sostenuto) {
                                v.sostenuto = false;
                                if (v.pending && !c.sustain)
                                    this.release(v, t);
                            }
                    }
                    c.sostenuto = b >= 64;
                    break;
                case 67:
                    c.soft = b >= 64;
                    break;
                case 98: case 99: c.rpn=16383; break;
                case 100:
                    c.rpn = (c.rpn & 16256) | b;
                    break;
                case 101:
                    c.rpn = (c.rpn & 127) | (b << 7);
                    break;
                case 6:
                    if (!c.midiPitch.nrpn && c.rpn === 1) {
                        c.fineMSB = b;
                        c.fine = ((b * 128 + (c.fineLSB || 0)) - 8192) * 100 / 8192;
                    }
                    else if (c.rpn === 2)
                        c.coarse = b - 64;
                    break;
                case 38:
                    if (!c.midiPitch.nrpn && c.rpn === 1) {
                        c.fineLSB = b;
                        c.fine = (((c.fineMSB ?? 64) * 128 + b) - 8192) * 100 / 8192;
                    }
                    break;
                case 91:
                    c.reverb = b;
                    break;
                case 93:
                    c.chorus = b;
                    break;
                case 120:
                    for (const v of this.voices)
                        if (v.ch === e.ch) {
                            this.release(v, t);
                            try {
                                v.src.stop(t);
                            }
                            catch { }
                        }
                    break;
                case 123:
                    for (const v of this.voices)
                        if (v.ch === e.ch && !v.released) {
                            if (c.sustain || v.sostenuto)
                                v.pending = true;
                            else
                                this.release(v, t);
                        }
                    break;
                case 121:
                    Object.assign(c, { expression: 127, pan: 64, sustain: false, sostenuto: false, soft: false, modulation: 0, rpn: 16383 });
                    for (const v of this.voices)
                        if (v.ch === e.ch && v.pending)
                            this.release(v, t);
                    break;
            }
            this.update(c, e.ch, t);
        }
        else if (type === 14) {
            c.midiPitch.wheelEvent(a,b);
            this.update(c, e.ch, t);
        }
        else if (!silent && (type === 8 || type === 9 && !b)) {
            const group = this.voices.find(v => v.ch === e.ch && v.key === a && !v.released && !v.pending)?.group;
            for (const v of this.voices)
                if (v.group === group && group) {
                    if (c.sustain || v.sostenuto)
                        v.pending = true;
                    else
                        this.release(v, t);
                }
        }
        else if (!silent && type === 9 && b && !o.mute) {
            const shift = e.ch === 9 ? 0 : (Number(pitch)||0)+(Number(o.pitch)||0), integral = Math.trunc(shift), fraction = shift-integral, key = a+integral; if(key<0||key>127)return; const lookup = key, bank = o.bank < 0 ? c.bank : o.bank === 127 ? 128 : o.bank, program = o.program === 129 ? c.program : o.program, group = {};
            const zones = this.font ? this.font.regions(bank, program, lookup, b) : [null];
            for (const g of zones) {
                let src, attack = .005, release = .15, decay = .1, sustain = .8, hold = 0, delay = 0, amp = (b / 127) ** 2 * o.volume / 100 * .4, tune = (0, tuning_js_1.tuningCents)(key, this.tuning, this.reference, this.autoTuning ? this.keySignature : 8) + 1200 * Math.log2(Math.max(.01, o.ratio / 100)) + fraction*100, zonePan = (g?.[17] || 0) / 500;
                if (g) {
                    if (g[57])
                        for (const v of this.voices)
                            if (v.ch === e.ch && v.exclusive === g[57] && v.group !== group && !v.released) {
                                v.release = .01;
                                this.release(v, t);
                            }
                    const sample = this.font.audio(this.ctx, g);
                    if (!sample)
                        continue;
                    src = this.ctx.createBufferSource();
                    src.buffer = sample.buffer;
                    src.playbackRate.value = 2 ** ((((g[46] ?? key) - sample.root) * (g[56] ?? 100) + (g[51] || 0) * 100 + (g[52] || 0) - sample.correction) / 1200);
                    src.loop = !!(g[54] & 1) && sample.loopEnd > sample.loopStart && sample.loopStart >= 0 && sample.loopEnd <= sample.buffer.duration;
                    if (src.loop) {
                        src.loopStart = sample.loopStart;
                        src.loopEnd = sample.loopEnd;
                    }
                    delay = seconds(g[33]);
                    attack = seconds(g[34]);
                    hold = seconds((g[35] ?? -12000) + (g[39] || 0) * (60 - key));
                    decay = seconds((g[36] ?? -12000) + (g[40] || 0) * (60 - key));
                    sustain = 10 ** (-clamp(g[37] || 0, 0, 1440) / 200);
                    release = seconds(g[38]);
                    amp *= 10 ** (-(g[48] || 0) / 200);
                    if (g[47] !== undefined)
                        amp *= ((g[47] || 0) / b) ** 2;
                }
                else {
                    src = this.ctx.createOscillator();
                    src.frequency.value = (0, tuning_js_1.frequency)(key);
                }
                if (c.soft)
                    amp *= .65;
                src.detune.value = this.bend(c) + tune;
                const gain = this.ctx.createGain(), level = this.ctx.createGain(), pan = this.ctx.createStereoPanner(), filter = this.ctx.createBiquadFilter(), bass = this.ctx.createBiquadFilter(), mid = this.ctx.createBiquadFilter(), treble = this.ctx.createBiquadFilter();
                filter.type = 'lowpass';
                filter.frequency.value = clamp(8.176 * 2 ** ((g?.[8] ?? 13500) / 1200), 20, this.ctx.sampleRate / 2);
                filter.Q.value = clamp((g?.[9] || 0) / 10, 0, 30);
                bass.type = 'lowshelf';
                bass.frequency.value = 250;
                mid.type = 'peaking';
                mid.frequency.value = 1000;
                treble.type = 'highshelf';
                treble.frequency.value = 4000;
                for (const [node, value] of [[bass, o.bass], [mid, o.mid], [treble, o.treble]])
                    node.gain.value = 20 * Math.log10(Math.max(.001, value / 100));
                level.gain.value = c.volume * c.expression / 16129;
                pan.pan.value = clamp((c.pan - 64) / 64 + zonePan, -1, 1);
                gain.gain.setValueAtTime(0, t);
                gain.gain.setValueAtTime(0, t + delay);
                gain.gain.linearRampToValueAtTime(amp, t + delay + attack);
                gain.gain.setValueAtTime(amp, t + delay + attack + hold);
                gain.gain.linearRampToValueAtTime(amp * sustain, t + delay + attack + hold + decay);
                src.connect(filter).connect(gain).connect(level).connect(bass).connect(mid).connect(treble).connect(pan).connect(this.master);
                const rev = this.ctx.createGain(), cho = this.ctx.createGain(), lfo = this.ctx.createOscillator(), lfoGain = this.ctx.createGain();
                rev.gain.value = clamp((c.reverb + o.reverb) / 127, 0, 1) * .35;
                cho.gain.value = clamp((c.chorus + o.chorus) / 127, 0, 1) * .35;
                pan.connect(rev).connect(this.reverb);
                pan.connect(cho).connect(this.chorus);
                lfo.frequency.value = g ? 8.176 * 2 ** ((g[24] || 0) / 1200) : 5;
                lfoGain.gain.value = clamp((c.modulation + o.modulation / 129) / 127, 0, 1) * 50;
                lfo.connect(lfoGain).connect(src.detune);
                lfo.start(t + (g ? seconds(g[23]) : 0));
                const nodes = [filter, gain, level, bass, mid, treble, pan, rev, cho, lfo, lfoGain];
                const v = { src, gain, level, pan, nodes, rev, cho, lfo, lfoGain, ch: e.ch, key: a, release, tune, zonePan, group, exclusive: g?.[57] || 0, loopRelease: (g?.[54] & 3) === 3 };
                this.voices.push(v);
                src.onended = () => { this.voices = this.voices.filter(x => x !== v); try {
                    lfo.stop();
                }
                catch { } src.disconnect(); nodes.forEach(n => n.disconnect()); };
                src.start(t);
            }
        }
    }
}
exports.Synth = Synth;

};
