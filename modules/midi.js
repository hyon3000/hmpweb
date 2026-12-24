/* HMP app module "./midi.js" - moved out of the page unchanged; registered here, required by the page bundle. */
(globalThis.__hmpModules??={})["./midi.js"]=function(module,exports,require){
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

};
