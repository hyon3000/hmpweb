(()=>{const modules={"./midi-load-worker.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const midi_js_1 = require("./midi.js");
const hmp_rules_js_1 = require("./hmp-rules.js");
const extras_js_1 = require("./extras.js");
self.onmessage = async ({ data: d }) => { try {
    const report = (fraction, phase) => self.postMessage({ id: d.id, progress: fraction, phase });
    report(0, 'Reading file');
    const buffer = await d.file.arrayBuffer();
    report(.12, 'MIDI parsing');
    const raw = (0, midi_js_1.parseMidi)(buffer, (p) => report(.12 + p * .48, 'MIDI parsing'));
    report(.62, 'MIDI timeline');
    const song = (0, hmp_rules_js_1.retimeSong)(raw, d.rate);
    report(.78, '3D data');
    const prepared = d.reverse ? (0, extras_js_1.reverseSong)(song) : song;
    prepared.visualRuns = (0, hmp_rules_js_1.frameRuns)(prepared, false, true);
    prepared.mirrorRuns = (0, hmp_rules_js_1.frameRuns)(prepared, true, true);
    prepared.noteTimes = Float64Array.from(prepared.events.filter(e => e.s >> 4 === 9 && e.b), e => e.time);
    prepared.embeddedLyrics = prepared.events.filter(e => e.meta === 5 && e.text);
    report(.96, 'Data transfer');
    self.postMessage({ id: d.id, result: { raw, song, prepared } });
}
catch (e) {
    self.postMessage({ id: d.id, error: String(e) });
} };

},"./midi.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseMidi = parseMidi;
// Track-local cursor: no event may consume bytes from the next MTrk.
function parseMidi(buffer, progress = () => { }) {
    const d = new DataView(buffer);
    let p = 0, limit = d.byteLength;
    function need(n) { if (n < 0 || p + n > limit)
        throw Error('Truncated MIDI event or chunk'); }
    function u() { need(1); return d.getUint8(p++); }
    function w() { need(2); const x = d.getUint16(p); p += 2; return x; }
    function l() { need(4); const x = d.getUint32(p); p += 4; return x; }
    function str(n) { need(n); let s = ''; while (n--)
        s += String.fromCharCode(u()); return s; }
    function vl() { let x = 0; for (let i = 0; i < 4; i++) {
        const b = u();
        x = x * 128 + (b & 127);
        if (b < 128)
            return x;
    } throw Error('Invalid VLQ'); }
    if (str(4) !== 'MThd')
        throw Error('Not MIDI');
    const len = l(), format = w(), tracks = w(), division = w();
    if (len < 6 || format > 1 || !division || !tracks || (format === 0 && tracks !== 1) || 8 + len > d.byteLength || (division & 32768 && (![24, 25, 29, 30].includes(256 - (division >> 8)) || !(division & 255))))
        throw Error('Unsupported MIDI format');
    p = 8 + len;
    const events = [];
    let lastProgress = 0;
    for (let tr = 0; tr < tracks; tr++) {
        limit = d.byteLength;
        if (p + 8 > limit && tr) break;
            if (str(4) !== 'MTrk') { if (tr) break; throw Error('Missing track'); }
        const size = l(), end = Math.min(p + size, limit);
        limit = end;
        let tick = 0, run = 0;
        while (p < end) {
            tick += vl();
            let s = u();
            if (s < 128) {
                p--;
                s = run;
                if (!s)
                    throw Error('Invalid running status');
            }
            else if (s < 240)
                run = s;
            const e = { tick, tr, s, ch: s & 15 };
            if (s === 255) {
                e.meta = u();
                const n = vl();
                need(n);
                e.data = new Uint8Array(buffer, p, n);
                p += n;
                if (e.meta === 81 && n === 3)
                    e.tempo = e.data[0] * 65536 + e.data[1] * 256 + e.data[2];
            }
            else if (s === 240 || s === 247) {
                const n = vl();
                need(n);
                e.data = new Uint8Array(buffer, p, n);
                p += n; /* HMP oldstate retains previous channel status. */
            }
            else if (s < 240) {
                e.a = u();
                e.b = [12, 13].includes(s >> 4) ? 0 : u();
                if (e.a > 127 || e.b > 127)
                    throw Error('Invalid MIDI data byte');
            }
            else if ([241, 242, 243, 246, 248, 249, 250, 251, 252, 253, 254].includes(s)) {
                const n = s === 242 ? 2 : [241, 243].includes(s) ? 1 : 0;
                need(n);
                e.data = new Uint8Array(buffer, p, n);
                p += n;
            }
            else
                throw Error('Unsupported system event');
            events.push(e);
            if (p - lastProgress >= 262144) {
                lastProgress = p;
                progress(p / d.byteLength);
            }
            if (e.meta === 47)
                break;
        }
        p = end;
    }
    progress(.98);
    events.sort((a, b) => a.tick - b.tick || a.tr - b.tr);
    let t = 0, last = 0, tempo = 500000;
    const fps = 256 - (division >> 8), notes = [], held = new Map();
    for (const e of events) {
        t += (e.tick - last) * (division & 32768 ? 1 / ((fps === 29 ? 30000/1001 : fps) * (division & 255)) : tempo / 1e6 / division);
        e.time = t;
        last = e.tick;
        if (e.tempo > 0)
            tempo = e.tempo;
        if (e.meta === 5 || e.meta === 1)
            e.text = new TextDecoder().decode(e.data);
        if (e.meta === 88 && e.data.length >= 2)
            e.signature = [e.data[0], 2 ** e.data[1]];
        if (e.meta === 89 && e.data.length >= 2)
            e.keySignature = [(e.data[0] << 24) >> 24, e.data[1]];
        const type = e.s >> 4, k = e.ch * 128 + e.a;
        // HMP key3 is one physical state per channel/key, not a FIFO of overlapping notes.
        if (type === 9 && e.b) {
            const old = held.get(k);
            if (old)
                old.end = t;
            const n = { start: t, end: t, key: e.a, ch: e.ch, velocity: e.b, track: e.tr };
            notes.push(n);
            held.set(k, n);
        }
        else if (type === 8 || type === 9) {
            const n = held.get(k);
            if (n)
                n.end = t;
            held.delete(k);
        }
        else if (type === 11 && e.a === 123) {
            for (const [id, n] of held)
                if (n.ch === e.ch) {
                    n.end = t;
                    held.delete(id);
                }
        }
    }
    for (const n of held.values())
        n.end = t;
    progress(1);
    return { events, notes, duration: t, tracks, format, division };
}

},"./hmp-rules.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.keyGain = keyGain;
exports.trackColor = trackColor;
exports.keyGeometry = keyGeometry;
exports.sampleClock = sampleClock;
exports.lateBlock = lateBlock;
exports.bendShift = bendShift;
exports.frameRuns = frameRuns;
exports.retimeSong = retimeSong;
exports.dispatchBlock = dispatchBlock;
exports.splitBend = splitBend;
exports.projectHmp = projectHmp;
exports.frameWindow = frameWindow;
exports.noteContact = noteContact;
exports.keySliceGeometry = keySliceGeometry;
exports.keyFaceQuads = keyFaceQuads;
// Source: Cubeview.cpp, csettings3.cpp (HMP 5.4rev2).
function keyGain(key, o = {}) { const b = o.bass ?? 100, m = o.mid ?? 100, t = o.treble ?? 100; return Math.min(1, key < 64 ? (b * (64 - key) + m * key) / 6400 : (m * (128 - key) + t * (key - 64)) / 6400); }
function trackColor(rgb, track) { const lv = (track % 8 || 7) - 1; return rgb.map(x => lv ? x + (1 - x) / (lv + 1) : x); }
function keyGeometry(k) { const t = ((k % 12) + 12) % 12, x = -3.3625 + .025 * (k + 61); return { black: [1, 3, 6, 8, 10].includes(t), left: x - ([2, 4, 7, 9, 11].includes(t) ? .0125 : 0), right: x + ([0, 2, 5, 7, 9].includes(t) ? .0375 : .025) }; }
// Original clock truncates integer BPM, accumulates sample periods; tempo changes affect the next increment after the current tick.
function sampleClock(events, division, rate, speed = 1) {
    if (!division || division & 32768 || events.some(e => !Number.isFinite(e.tick)))
        return events.map(e => Math.floor(e.time * rate / speed));
    let tick=0, position=0, period=rate*.5/(division*speed);
    return events.map(e=>{position+=(e.tick-tick)*period;tick=e.tick;const sample=Math.floor(position+1e-8);
        if(e.tempo>0)period=rate*e.tempo/(division*1000000*speed);return sample;});
}
function lateBlock(events, now, next, elapsed) { const out = []; let k = 12; for (const e of events) {
    out.push(e);
    if (++k === 16) {
        k = 0;
        const t = elapsed?.() ?? now;
        if (t > next + .002 || (t > next && !(e.s <= 159 && e.b < 60))) {
            return { events: out, reset: true };
        }
    }
} return { events: out, reset: false }; }
function bendShift(value, range = 256, ratio = 100) { return Math.trunc(value * range / 256 / 4096 + 12 * Math.log2(ratio / 100) + .5); }
// Sparse equivalent of the per-key 100 Hz HMP frame history.
function frameRuns(song, mirror = false, exact = false) {
    const runs = [], held = Array.from({ length: 16 }, () => new Map()), bend = Array(16).fill(0), range = Array(16).fill(256), bendValue = Array(16).fill(0);
    const finish = (n, at) => { if (at > n.start)
        runs.push({ ...n, end: at }); };
    const frame = t => Math.max(0, exact ? t : Math.ceil(t * 100 - 1e-9) / 100);
    // key3 in the original tracks physical key state, not the audible sustain tail.
    for (const e of song.events) {
        if (e.s >= 240)
            continue;
        const ch = e.ch, t = frame(e.time), type = e.s >> 4, k = mirror ? 127 - e.a : e.a, map = held[ch];
        if (type === 9 && e.b) {
            if (map.has(k))
                finish(map.get(k), t);
            map.set(k, { start: t, key: k + bend[ch], raw: k, ch, track: e.tr ?? 0 });
        }
        else if (type === 8 || type === 9) {
            if (map.has(k)) {
                finish(map.get(k), t);
                map.delete(k);
            }
        }
        else if (type === 14) {
            bendValue[ch] = e.b * 128 + e.a - 8192;
            const shift = Math.trunc(bendValue[ch] * range[ch] / 256 / 4096);
            if (shift !== bend[ch]) {
                bend[ch] = shift;
                for (const [key, n] of map) {
                    finish(n, t);
                    map.set(key, { ...n, start: t, key: key + shift });
                }
            }
        }
        else if (type === 11) {
            if (e.a === 6)
                range[ch] = (e.b << 7) | (range[ch] & 127);
            if (e.a === 38)
                range[ch] = (range[ch] & 16256) | e.b;
            if (e.a === 120 || e.a === 123) {
                for (const n of map.values())
                    finish(n, t);
                map.clear();
            }
            if (e.a === 121)
                range[ch] = 256;
        }
    }
    for (const map of held)
        for (const n of map.values())
            finish(n, frame(song.duration));
    return runs;
}
// All playback consumers use the same original sample-clock timeline.
function retimeSong(song, rate) {
    const samples = sampleClock(song.events, song.division, rate), events = song.events.map((e, i) => ({ ...e, time: samples[i] / rate, sample: samples[i] }));
    const duration = (samples.at(-1) ?? 0) / rate, notes = [], held = new Map();
    for (const e of events) {
        const type = e.s >> 4, id = e.ch * 128 + e.a;
        if (type === 9 && e.b) {
            const n = { start: e.time, end: duration, key: e.a, ch: e.ch, velocity: e.b, track: e.tr };
            notes.push(n);
            if (!held.has(id))
                held.set(id, []);
            held.get(id).push(n);
        }
        else if (type === 8 || type === 9) {
            const q = held.get(id), n = q?.shift(); if (q) { for (const x of q) x.end = e.time; held.delete(id); }
            if (n)
                n.end = e.time;
        }
    }
    events.division = song.division; events.clockRate = rate; return { ...song, events, notes, duration, clockRate: rate };
}
// C++ playmidievent: check elapsed time AFTER dispatch, starting at message four.
function dispatchBlock(events, next, send, clock, reset) { let k = 12; for (const e of events) {
    send(e);
    if (++k === 16) {
        k = 0;
        const t = clock();
        if (t > next + .002 || (t > next && !(e.s <= 159 && e.b < 60))) {
            reset();
            return false;
        }
    }
} return true; }
// Cubeview.cpp: split the requested tuning and incoming wheel into key and wheel offsets.
function splitBend(value, range = 256, ratio = 100, keyOnly = false) {
    const semitones = 12 * Math.log2(ratio / 100);
    if (keyOnly || range < 128)
        return { key: Math.trunc(semitones + .5), visual: Math.trunc(semitones + .5), wheel: value };
    const unit = 4096 * 256 / range;
    let wheel = value + semitones * unit, key = 0, visual = 0;
    if (range >= 256) {
        if (wheel >= 2 * unit) {
            const n = Math.trunc((wheel - unit) / unit);
            wheel -= n * unit;
            key += n;
            visual += n;
        }
        if (wheel >= 1.5 * unit)
            visual++;
        if (wheel >= .5 * unit)
            visual++;
        if (wheel < -2 * unit) {
            const n = Math.trunc((-wheel - unit) / unit);
            wheel += n * unit;
            key -= n;
            visual -= n;
        }
        if (wheel < -1.5 * unit)
            visual--;
        if (wheel < -.5 * unit)
            visual--;
    }
    else {
        if (wheel >= unit) {
            const n = Math.trunc(wheel / unit);
            wheel -= n * unit;
            key += n;
            visual += n;
        }
        if (wheel >= .5 * unit)
            visual++;
        if (wheel < -unit) {
            const n = Math.trunc(-wheel / unit);
            wheel += n * unit;
            key -= n;
            visual -= n;
        }
        if (wheel < -.5 * unit)
            visual--;
    }
    return { key, visual, wheel: Math.max(-8192, Math.min(8191, Math.trunc(wheel))) };
}
// glOrtho(-1/j,1/j,-1/j,1/j,-100/j,100/j), then translation and rotations.
function projectHmp([x, y, z], { stretch = [1, 1, 1], pitch = 0, yaw = 0, roll = 0, zoom = 1, x: tx = 0, y: ty = 0 } = {}) { x *= stretch[0]; y *= stretch[1]; z *= stretch[2]; [x, y] = [x * Math.cos(roll) - y * Math.sin(roll), x * Math.sin(roll) + y * Math.cos(roll)]; [x, z] = [x * Math.cos(yaw) + z * Math.sin(yaw), -x * Math.sin(yaw) + z * Math.cos(yaw)]; [y, z] = [y * Math.cos(pitch) - z * Math.sin(pitch), y * Math.sin(pitch) + z * Math.cos(pitch)]; return [(x + tx / 10) * zoom, (y + ty / 10) * zoom, -(z - 3) * zoom / 100]; }
// 500 samples at 100 Hz, playback advances five slots at each 20 Hz refresh.
function frameWindow(time) { const offset = Math.max(0, Math.floor(time * 20 + 1e-9)); const first = offset * 5 - 240; return { first, last: first + 500, ring: ((first % 500) + 500) % 500, current: offset * 5 }; }
// Render note geometry relative to the actual playback cursor, not the history ring origin.
function noteContact(n, time, span = 5) {
    if (n.end <= time || n.start >= time + span)
        return null;
    const begin = Math.max(0, n.start - time), end = Math.min(span, n.end - time);
    if (end <= begin)
        return null;
    return { active: n.start <= time && time < n.end, y0: -1 + begin * 100 / 220, y1: -1 + end * 100 / 220, z: .7619047619047619 - .09523809523809524 * (n.ch + .5) };
}
// One closed keyboard solid: all faces share the same front/back vertices.
function keySliceGeometry(key, ch, upper = 1, lower = 1) {
    const { black, left, right } = keyGeometry(key), top = black ? -.999 : -1, bottom = top - (black ? .1 * upper : .3 * lower), step = 2 / 21, back = 16 / 21 - step * ch, front = 16 / 21 - step * (ch + 1);
    const p = [[left, top, front], [right, top, front], [right, top, back], [left, top, back],
        [left, bottom, front], [right, bottom, front], [right, bottom, back], [left, bottom, back]];
    const faces = { top: [0, 1, 2, 3], bottom: [4, 7, 6, 5], left: [0, 3, 7, 4], right: [1, 5, 6, 2], front: [0, 4, 5, 1], back: [3, 2, 6, 7] };
    return { p, faces, top, bottom, front, back };
}
// Preserve the original overlapping silhouettes; remove only coincident areas
// of white front/back faces. Black faces have precedence in their footprint.
function keyFaceQuads(key, ch, upper = 1, lower = 1, face) {
    const g = keySliceGeometry(key, ch, upper, lower);
    if (keyGeometry(key).black || !['front', 'back'].includes(face))
        return [g.faces[face].map(i => g.p[i])];
    const { left, right } = keyGeometry(key), z = g[face];
    let rects = [[left, right, g.bottom, g.top]];
    for (const neighbor of [key - 1, key + 1]) {
        const b = keyGeometry(neighbor);
        if (!b.black)
            continue;
        const bg = keySliceGeometry(neighbor, ch, upper, lower), next = [];
        for (const [x0, x1, y0, y1] of rects) {
            const l = Math.max(x0, b.left), r = Math.min(x1, b.right), lo = Math.max(y0, bg.bottom), hi = Math.min(y1, bg.top);
            if (l >= r || lo >= hi) {
                next.push([x0, x1, y0, y1]);
                continue;
            }
            if (x0 < l)
                next.push([x0, l, y0, y1]);
            if (r < x1)
                next.push([r, x1, y0, y1]);
            if (y0 < lo)
                next.push([l, r, y0, lo]);
            if (hi < y1)
                next.push([l, r, hi, y1]);
        }
        rects = next;
    }
    return rects.map(([l, r, b, t]) => face === 'front' ? [[l, t, z], [l, b, z], [r, b, z], [r, t, z]] : [[l, t, z], [r, t, z], [r, b, z], [l, b, z]]);
}

},"./extras.js":function(module,exports,require){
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
function encodeWav(audio, { hmpPCM = false } = {}) { const n = audio.length, ch = audio.numberOfChannels, b = new ArrayBuffer(44 + n * ch * 2), d = new DataView(b); const str = (p, s) => [...s].forEach((x, i) => d.setUint8(p + i, x.charCodeAt(0))); str(0, 'RIFF'); d.setUint32(4, b.byteLength - 8, true); str(8, 'WAVE'); str(12, 'fmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, ch, true); d.setUint32(24, audio.sampleRate, true); d.setUint32(28, audio.sampleRate * ch * 2, true); d.setUint16(32, ch * 2, true); d.setUint16(34, 16, true); str(36, 'data'); d.setUint32(40, n * ch * 2, true); const data = Array.from({ length: ch }, (_, i) => audio.getChannelData(i)); for (let i = 0, p = 44; i < n; i++)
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

}};const cache={};function require(n){if(cache[n])return cache[n].exports;const m=cache[n]={exports:{}};modules[n](m,m.exports,require);return m.exports}return require("./midi-load-worker.js")})()