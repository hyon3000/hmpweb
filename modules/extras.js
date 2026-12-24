/* HMP app module "./extras.js" - moved out of the page unchanged; registered here, required by the page bundle. */
(globalThis.__hmpModules??={})["./extras.js"]=function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.channelDefaults = void 0;
exports.parseLrc = parseLrc;
exports.reverseSong = reverseSong;
exports.encodeWav = encodeWav;
exports.noteIndex = noteIndex;
const channelDefaults = () => ({ pitch: 0, ratio: 100, volume: 100, bank: -1, program: 129, bass: 100, mid: 100, treble: 100, reverb: 0, chorus: 0, modulation: 0, mute: false });
exports.channelDefaults = channelDefaults;
function parseLrc(text) { const result = []; for (const line of text.split(/\r?\n/)) {
    const tags = [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    const value = line.replace(/\[[^\]]*\]/g, '').trim();
    for (const [, m, s] of tags)
        result.push({ time: +m * 60 + +s, text: value });
} return result.sort((a, b) => a.time - b.time); }
function reverseSong(song) { const duration = song.duration; const events = []; const states = Array.from({ length: 16 }, () => []); for (const e of song.events) {
    const type = e.s >> 4;
    if (type === 9 || type === 8)
        continue;
    if (type === 11 || type === 12 || type === 14) {
        const k = type === 11 ? `cc${e.a}` : type;
        const prev = states[e.ch][k];
        states[e.ch][k] = e;
        if (prev)
            events.push({ ...prev, time: duration - e.time });
    }
    else if (e.meta !== 47)
        events.push({ ...e, time: duration - e.time });
} for (const state of states)
    for (const e of Object.values(state))
        events.push({ ...e, time: 0 }); const notes = song.notes.map(n => ({ ...n, start: duration - n.end, end: duration - n.start })).sort((a, b) => a.start - b.start); for (const n of notes) {
    events.push({ time: n.start, s: 0x90 + n.ch, ch: n.ch, a: n.key, b: n.velocity }, { time: n.end, s: 0x80 + n.ch, ch: n.ch, a: n.key, b: 0 });
} events.sort((a, b) => a.time - b.time || ((a.s >> 4 === 9 && a.b) ? 1 : 0) - ((b.s >> 4 === 9 && b.b) ? 1 : 0)); const { mevClient, clockRate, ...source } = song; return { ...source, events: events.map(({ tick, sample, ...e }) => e), notes }; }
function encodeWav(audio, { hmpPCM = false } = {}) { const n = audio.length, ch = audio.numberOfChannels, b = new ArrayBuffer(44 + n * ch * 2), d = new DataView(b); new Uint8Array(b).set(HmpWavHeader.make({ frames: n, rate: audio.sampleRate, channels: ch, bits: 16 })); const data = Array.from({ length: ch }, (_, i) => audio.getChannelData(i)); for (let i = 0, p = 44; i < n; i++)
    for (let j = 0; j < ch; j++, p += 2)
        d.setInt16(p, Math.max(-32768, Math.min(32767, Math.round(Math.max(-1, Math.min(1, data[j][i])) * (hmpPCM ? 32768 : 32767)))), true); return b; }
function noteIndex(notes) {
    const sorted = [...notes].sort((a, b) => a.start - b.start), size = 256, blocks = [];
    for (let i = 0; i < sorted.length; i += size) {
        const rows = sorted.slice(i, i + size);
        blocks.push({ rows, start: rows[0].start, end: rows.reduce((m, n) => Math.max(m, n.end), 0) });
    }
    const build = (lo, hi) => { if (lo >= hi)
        return null; if (hi - lo === 1)
        return blocks[lo]; const mid = (lo + hi) >> 1, left = build(lo, mid), right = build(mid, hi); return { left, right, start: left.start, end: Math.max(left.end, right.end) }; };
    const root = build(0, blocks.length);
    return (start, end) => { const result = []; const visit = n => { if (!n || n.start > end || n.end < start)
        return; if (n.rows) {
        for (const row of n.rows) {
            if (row.start > end)
                break;
            if (row.end >= start)
                result.push(row);
        }
    }
    else {
        visit(n.left);
        visit(n.right);
    } }; visit(root); return result; };
}

};
