/* HMP app module "./hmp-rules.js" - moved out of index_dev.html unchanged; registered here, required by the page bundle. */
(globalThis.__hmpModules??={})["./hmp-rules.js"]=function(module,exports,require){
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
    return { ...song, events, notes, duration, clockRate: rate };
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

};
