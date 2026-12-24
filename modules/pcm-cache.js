/* HMP app module "./pcm-cache.js" - moved out of the page unchanged; registered here, required by the page bundle. */
(globalThis.__hmpModules??={})["./pcm-cache.js"]=function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.pcmCacheKey = pcmCacheKey;
exports.readPCMCache = readPCMCache;
exports.writePCMCache = writePCMCache;
const wav_export_js_1 = require("./wav-export.js");
const DB = 'hmp-pcm-cache-v1', MAX = 256 * 1024 * 1024;
const hashes = new WeakMap();
async function hash(data) { if (!globalThis.crypto?.subtle)
    return null; if (!hashes.has(data))
    hashes.set(data, (async () => { const bytes = data instanceof Blob ? await data.arrayBuffer() : data; return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), x => x.toString(16).padStart(2, '0')).join(''); })()); return hashes.get(data); }
async function pcmCacheKey(file, font, config) { try {
    if (!globalThis.indexedDB)
        return null;
    const [a, b] = await Promise.all([hash(file), hash(font)]);
    return a && b ? JSON.stringify(['v29-dsp', a, b, config]) : null;
}
catch {
    return null;
} }
async function db() { return new Promise((resolve, reject) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore('wav', { keyPath: 'id' }); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); r.onblocked = () => reject(Error('Cache blocked')); }); }
async function tx(mode, fn) { const d = await db(); return new Promise((resolve, reject) => { const t = d.transaction('wav', mode), r = fn(t.objectStore('wav')); t.oncomplete = () => { d.close(); resolve(r?.result); }; t.onabort = t.onerror = () => { d.close(); reject(t.error); }; }); }
async function readPCMCache(key, offset, rate) { if (!key)
    return null; try {
    const row = await tx('readonly', s => s.get(key + ':' + offset));
    if (!row || row.rate !== rate || row.offset !== offset || row.wav.size !== 44 + row.length * 2)
        return null;
    const bytes = await row.wav.arrayBuffer(), d = new DataView(bytes);
    if (d.getUint16(20, true) !== 1 || d.getUint16(22, true) !== 1 || d.getUint32(24, true) !== rate || d.getUint16(34, true) !== 16)
        return null;
    const samples = new Float32Array(row.length);
    for (let i = 0; i < samples.length; i++) {
        if (i && !(i & 65535))
            await new Promise(r => setTimeout(r, 0));
        samples[i] = d.getInt16(44 + i * 2, true) / 32768;
    }
    return samples;
}
catch {
    return null;
} }
async function writePCMCache(key, offset, rate, samples) { if (!key || samples.length * 2 + 44 > MAX)
    return false; try {
    const bytes = await (0, wav_export_js_1.encodeWavAsync)({ length: samples.length, numberOfChannels: 1, sampleRate: rate, getChannelData: () => samples }, { hmpPCM: true });
    const row = { id: key + ':' + offset, rate, offset, length: samples.length, time: Date.now(), wav: new Blob([bytes], { type: 'audio/wav' }) };
    const all = await tx('readonly', s => s.getAll());
    let size = row.wav.size;
    for (const old of all.sort((a, b) => b.time - a.time)) {
        if (old.id === row.id)
            continue;
        size += old.wav.size;
        if (size > MAX)
            await tx('readwrite', s => s.delete(old.id));
    }
    await tx('readwrite', s => s.put(row));
    return true;
}
catch {
    return false;
} }

};
