/* HMP app module "./sf2.js" - moved out of the page unchanged; registered here, required by the page bundle. */
(globalThis.__hmpModules??={})["./sf2.js"]=function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SoundFont = void 0;
class SoundFont {
    constructor(buffer) { this.rawBuffer = buffer; const d = new DataView(buffer), str = (p, n) => String.fromCharCode(...new Uint8Array(buffer, p, n)), u = p => d.getUint16(p, true), i = p => d.getInt16(p, true), l = p => d.getUint32(p, true); if (str(0, 4) !== 'RIFF' || str(8, 4) !== 'sfbk')
        throw Error('Not SF2'); let chunks = {}; const walk = (p, end) => { while (p + 8 <= end) {
        let id = str(p, 4), n = l(p + 4), a = p + 8;
        if (a + n > end)
            throw Error('Invalid SF2 chunk');
        if (id === 'LIST')
            walk(a + 4, a + n);
        else
            chunks[id] = [a, n];
        p = a + n + (n & 1);
    } }; walk(12, Math.min(d.byteLength, l(4) + 8)); const rows = (id, size, fn) => { if (!chunks[id])
        throw Error('Missing ' + id); let [p, n] = chunks[id]; return Array.from({ length: Math.floor(n / size) }, (_, j) => fn(p + j * size)); }; if (!chunks.smpl || chunks.smpl[1] % 2)
        throw Error('Invalid SF2 sample data'); this.pcm = new Int16Array(buffer, chunks.smpl[0], chunks.smpl[1] / 2); this.presets = rows('phdr', 38, p => ({ name: str(p, 20).split('\0')[0], program: u(p + 20), bank: u(p + 22), bag: u(p + 24) })); this.insts = rows('inst', 22, p => u(p + 20)); this.pb = rows('pbag', 4, p => u(p)); this.ib = rows('ibag', 4, p => u(p)); const gen = p => [u(p), i(p + 2)]; this.pg = rows('pgen', 4, gen); this.ig = rows('igen', 4, gen); this.samples = rows('shdr', 46, p => ({ start: l(p + 20), end: l(p + 24), loopStart: l(p + 28), loopEnd: l(p + 32), rate: l(p + 36), root: d.getUint8(p + 40), correction: d.getInt8(p + 41), link: u(p + 42), type: u(p + 44) })); this.sm24 = chunks.sm24 ? new Uint8Array(buffer, ...chunks.sm24) : null; this.cache = new WeakMap(); this.regionCache = new Map(); this.presetIndex = new Map(this.presets.slice(0, -1).map((p, i) => [p.bank * 128 + p.program, i])); }
    zones(bags, gens, start, end, link) { let global = {}; let out = []; for (let j = start; j < end; j++) {
        let g = Object.fromEntries(gens.slice(bags[j], bags[j + 1]));
        if (!(link in g)) {
            global = { ...global, ...g };
            continue;
        }
        out.push({ ...global, ...g, _bag: j - start });
    } return out; }
    regions(bank, program, key, vel) { const cacheKey = `${bank}:${program}:${key}:${vel}`; if (this.regionCache.has(cacheKey))
        return this.regionCache.get(cacheKey); let p = this.presetIndex.get(bank * 128 + program) ?? ((bank===128||bank===127)?(this.presetIndex.get((bank===128?127:128)*128+program)??this.presetIndex.get(128*128)??this.presetIndex.get(127*128)):undefined) ?? this.presetIndex.get(program) ?? -1; if (p < 0 || p >= this.presets.length - 1)
        return []; let valid = (g, k, v) => { let r = g[k]; return r === undefined || ((r & 255) <= v && v <= ((r >> 8) & 255)); }; let out = []; for (const a of this.zones(this.pb, this.pg, this.presets[p].bag, this.presets[p + 1].bag, 41)) {
        if (!valid(a, 43, key) || !valid(a, 44, vel))
            continue;
        for (const b of this.zones(this.ib, this.ig, this.insts[a[41]], this.insts[a[41] + 1], 53)) {
            if (!valid(b, 43, key) || !valid(b, 44, vel))
                continue;
            let g = { 8: 13500, 21: -12000, 23: -12000, 25: -12000, 26: -12000, 27: -12000, 28: -12000, 30: -12000, 33: -12000, 34: -12000, 35: -12000, 36: -12000, 38: -12000, 56: 100, ...b };
            for (const [k, v] of Object.entries(a))
                if (k !== '_bag' && ![0, 1, 2, 3, 4, 12, 41, 43, 44, 45, 46, 47, 50, 53, 54, 57, 58].includes(+k))
                    g[k] = (g[k] || 0) + v;
            out.push(g);
        }
    } if (this.regionCache.size >= 32768)
        this.regionCache.clear(); this.regionCache.set(cacheKey, out); return out; }
    // Original readsf keeps each bag independent. Global bags without a link
    // are skipped by reparsesf, not inherited by following bags.
    hmpZones(bags, gens, start, end, link) {
        const out = [];
        const additive = new Set([0, 1, 2, 3, 4, 12, 45, 50]);
        for (let j = start; j < end; j++) {
            const g = { _bag: j - start };
            for (const [op, value] of gens.slice(bags[j], bags[j + 1]))
                g[op] = additive.has(op) ? (g[op] ?? 0) + value : value;
            if (g[link] !== undefined && g[link] !== -1)
                out.push(g);
        }
        return out;
    }
    // HMP reparsesf uses last matching instrument zone, with instrument generators overriding preset values.
    hmpRegion(bank, program, key, vel) { return this.hmpTable(bank, program)[key]?.[vel]; }
    hmpTable(bank, program, previous = null) {
        this.hmpCache ??= new Map();
        const id=`${bank}:${program}`;
        if(this.hmpCache.has(id))return this.hmpCache.get(id);
        const p=this.presetIndex.get(bank*128+program) ??
            ((bank===128||bank===127)?(this.presetIndex.get((bank===128?127:128)*128+program)??this.presetIndex.get(128*128)??this.presetIndex.get(127*128)):undefined) ??
            this.presetIndex.get(program) ?? this.presetIndex.get(0) ?? 0;
        const table=Array.from({length:128},()=>Array(128)), indices=Array.from({length:128},()=>new Uint8Array(128));
        const excluded=new Set([0,1,2,3,4,12,41,43,44,45,46,47,50,53,54,57,58]);
        for(const a of this.zones(this.pb,this.pg,this.presets[p].bag,this.presets[p+1].bag,41)){
            for(const b of this.zones(this.ib,this.ig,this.insts[a[41]],this.insts[a[41]+1],53)){
                const g={8:13500,21:-12000,23:-12000,25:-12000,26:-12000,27:-12000,28:-12000,30:-12000,33:-12000,34:-12000,35:-12000,36:-12000,38:-12000,56:100,...b};
                for(const [k,val] of Object.entries(a))if(k!=='_bag'&&!excluded.has(+k))g[k]=(g[k]||0)+val;
                const ak=a[43]??32512,bk=b[43]??32512,av=a[44]??32512,bv=b[44]??32512;
                const kl=Math.max(ak&255,bk&255),kh=Math.min(127,ak>>>8,bk>>>8),vl=Math.max(av&255,bv&255),vh=Math.min(127,av>>>8,bv>>>8);
                for(let k=kl;k<=kh;k++)for(let vel=vl;vel<=vh;vel++){table[k][vel]=g;indices[k][vel]=vl;}
            }
        }
        Object.defineProperties(table,{raw:{value:table},indices:{value:indices}});
        if(this.hmpCache.size>=32)this.hmpCache.clear();this.hmpCache.set(id,table);return table;
    }
    audio(ctx, g) { let s = this.samples[g[53]]; if (!s)
        return null; let start = s.start + (g[0] || 0) + 32768 * (g[4] || 0), end = s.end + (g[1] || 0) + 32768 * (g[12] || 0); if (start < 0 || end > this.pcm.length || end <= start || !s.rate)
        return null; let id = [start, end, s.rate].join(':'); if (!this.cache.has(ctx))
        this.cache.set(ctx, new Map()); const cache = this.cache.get(ctx); if (!cache.has(id)) {
        let b = ctx.createBuffer(1, end - start, s.rate), a = b.getChannelData(0);
        for (let j = 0; j < a.length; j++)
            a[j] = (this.pcm[start + j] * 256 + (this.sm24?.[start + j] || 0)) / 8388608;
        cache.set(id, b);
    } return { buffer: cache.get(id), root: g[58] ?? (s.root === 255 ? 60 : s.root), correction: s.correction, loopStart: (s.loopStart + (g[2] || 0) + 32768 * (g[45] || 0) - start) / s.rate, loopEnd: (s.loopEnd + (g[3] || 0) + 32768 * (g[50] || 0) - start) / s.rate }; }
}
exports.SoundFont = SoundFont;

};
