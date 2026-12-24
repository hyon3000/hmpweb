/* HMP app module "./media-effects.js" - moved out of the page unchanged; registered here, required by the page bundle. */
(globalThis.__hmpModules??={})["./media-effects.js"]=function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createMediaEffects = createMediaEffects;
const media_balance_js_1 = require("./media-balance.js");
// Independent media-only wet/dry effects. Audio and video share this route,
// while MIDI synthesis retains its existing per-channel effect implementation.
const impulses = new WeakMap();
const percent = value => Math.max(0, Math.min(100, Number(value) || 0)) / 100;
function roomImpulse(ctx) {
    let impulse = impulses.get(ctx);
    if (impulse)
        return impulse;
    const length = Math.ceil(ctx.sampleRate * 1.5);
    impulse = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
        const data = impulse.getChannelData(ch);
        let seed = 17 + ch * 1337;
        // A deterministic decaying stereo room response, with a short predelay.
        const pre = Math.round(ctx.sampleRate * .012);
        for (let i = pre; i < length; i++) {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            data[i] = (seed / 2147483648 - 1) * Math.pow(1 - (i - pre) / (length - pre), 3);
        }
    }
    impulses.set(ctx, impulse);
    return impulse;
}
function createMediaEffects(ctx, destination, balance = 0, chorus = 0, reverb = 0, phaseOrigin = 0) {
    const output = (0, media_balance_js_1.createMediaBalance)(ctx, destination, balance);
    const compressed = ctx.createDynamicsCompressor(), dry = ctx.createGain(), wet = ctx.createGain(), mix = ctx.createGain();
    compressed.threshold.value = -24;
    compressed.ratio.value = 4;
    compressed.knee.value = 12;
    compressed.attack.value = .003;
    compressed.release.value = .2;
    dry.gain.value = 1;
    wet.gain.value = 0;
    mix.connect(dry);
    compressed.connect(wet);
    dry.connect(output.input);
    wet.connect(output.input);
    const input = ctx.createGain();
    input.channelCount = 2;
    input.channelCountMode = 'explicit';
    input.channelInterpretation = 'speakers';
    // Preserve the dry signal exactly when both effects are zero.
    input.connect(mix);
    const split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2), cho = ctx.createGain(), rev = ctx.createGain(), convolver = ctx.createConvolver();
    const nodes = [input, split, merge, cho, rev, convolver, compressed, dry, wet, mix], oscillators = [];
    for (let ch = 0; ch < 2; ch++) {
        const delay = ctx.createDelay(.06), lfo = ctx.createOscillator(), depth = ctx.createGain();
        delay.delayTime.value = ch === 0 ? .018 : .024;
        lfo.frequency.value = ch === 0 ? .75 : .92;
        if (phaseOrigin) {
            const phase = 2 * Math.PI * ((lfo.frequency.value * phaseOrigin) % 1);
            lfo.setPeriodicWave(ctx.createPeriodicWave([0, Math.sin(phase)], [0, Math.cos(phase)], { disableNormalization: true }));
        }
        depth.gain.value = ch === 0 ? .003 : -.003;
        split.connect(delay, ch);
        delay.connect(merge, 0, ch);
        lfo.connect(depth);
        depth.connect(delay.delayTime);
        lfo.start();
        oscillators.push(lfo);
        nodes.push(delay, lfo, depth);
    }
    merge.connect(cho);
    cho.connect(mix);
    convolver.connect(rev);
    rev.connect(mix);
    cho.gain.value = percent(chorus) * .45;
    rev.gain.value = percent(reverb) * .65;
    let closed = false;
    const links = { chorus: [input, split], reverb: [input, convolver], compressor: [mix, compressed] }, linked = {}, timers = {};
    function link(name, on) { clearTimeout(timers[name]); timers[name] = null; const [from, to] = links[name]; if (on) {
        if (!linked[name]) {
            if (to === convolver && !convolver.buffer)
                convolver.buffer = roomImpulse(ctx);
            from.connect(to);
            linked[name] = true;
        }
    }
    else if (linked[name])
        timers[name] = setTimeout(() => { timers[name] = null; if (closed || !linked[name])
            return; linked[name] = false; try {
            from.disconnect(to);
        }
        catch { } }, 250); }
    link('chorus', percent(chorus) > 0);
    link('reverb', percent(reverb) > 0);
    function change(gain, value) { const now = ctx.currentTime; gain.cancelScheduledValues(now); gain.setTargetAtTime(value, now, .015); }
    return { input, params: { balanceLeft: output.left, balanceRight: output.right, chorus: cho.gain, reverb: rev.gain, dry: dry.gain, wet: wet.gain, threshold: compressed.threshold, ratio: compressed.ratio }, set: output.set, setCompressor(enabled, threshold = -24, ratio = 4) { if (closed)
            return; link('compressor', !!enabled); change(compressed.threshold, Math.max(-60, Math.min(0, threshold))); change(compressed.ratio, Math.max(1, Math.min(20, ratio))); change(dry.gain, enabled ? 0 : 1); change(wet.gain, enabled ? 1 : 0); }, setEffects(c, r) { if (closed)
            return; link('chorus', percent(c) > 0); link('reverb', percent(r) > 0); change(cho.gain, percent(c) * .45); change(rev.gain, percent(r) * .65); }, close() { if (closed)
            return; closed = true; for (const t of Object.values(timers))
            clearTimeout(t); for (const o of oscillators)
            o.stop(); for (const n of nodes)
            n.disconnect(); output.close(); } };
}

};
