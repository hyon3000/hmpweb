(()=>{const modules={"./mev-worker.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const mev_js_1 = require("./mev.js");
let stream;
self.onmessage = async ({ data: d }) => { try {
    if (d.type === 'load') {
        const bytes = d.buffer || await (0, mev_js_1.encodeMev)(d.events, d.wasm);
        stream = await (0, mev_js_1.openMev)(bytes, d.wasm);
        self.postMessage({ id: d.id, ready: true });
    }
    else if (d.type === 'range') {
        if (!stream)
            throw Error('MEV not loaded');
        self.postMessage({ id: d.id, events: stream.range(d.start, d.end), nextTime: stream.nextTime(d.end) });
    }
}
catch (e) {
    self.postMessage({ id: d.id, error: String(e) });
} };

},"./mev.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.encodeMev = encodeMev;
exports.decodeMev = decodeMev;
exports.openMev = openMev;
const wasm_engine_js_1 = require("./wasm-engine.js");
// Original HMP MEV block: uint64 timestamp (ms), uint64 next offset, packed messages.
async function encodeMev(events, wasm) { const m=await (0,wasm_engine_js_1.engine)(wasm),groups=[];let last=-1,g;const rate=22050,div=events.division||960;let tick=0,dp=0,ow=0,lastTick=-1,tempo=120,pending=0,lud=0;const cc=Array.from({length:16},()=>Array(128).fill(-1)),pr=Array(16).fill(0),pb=Array.from({length:16},()=>[0,64]);const off=new Uint8Array(2048),vel=new Uint8Array(2048),sts=new Uint8Array(2048);const flush=()=>{for(let i=0;i<2048;i++)if(off[i])g.words.push((off[i]+(i>>7))|((i&127)<<8));for(let pass=0;pass<3;pass++)for(let i=0;i<2048;i++){const v=vel[i];if(pass===0&&v>80||pass===1&&v>40&&v<=80||pass===2&&v>0&&v<=40)g.words.push((sts[i]+(i>>7))|((i&127)<<8)|(v<<16));}off.fill(0);vel.fill(0);sts.fill(0)};for(const e of events){if(e.tick!==undefined&&e.tick>tick){if(pending)tempo=pending;dp+=(e.tick-tick)*rate*60/(div*tempo);tick=e.tick;pending=0}if(e.tempo>0)pending=(60000000 / e.tempo);const newTick=e.tick!==lastTick;if(newTick){ow=Math.max(ow+1,Math.floor(dp-rate*60/(div*tempo)));lastTick=e.tick}let target=Math.max(0,ow-1),block=Math.floor(target/441),rem=target%441,wptr=block*441+(rem>=220?220:0),t=Math.floor(wptr*1000/rate);if(groups.length===0)t=0;if(t!==last){if(g)flush();g={t,words:[]};if(Math.floor(t/300)!==lud){lud=Math.floor(t/300);g.words.push(0);for(let ch=0;ch<16;ch++){for(let k=0;k<128;k++)if(cc[ch][k]>=0)g.words.push((0xb0+ch)|(k<<8)|(cc[ch][k]<<16));g.words.push((0xc0+ch)|(pr[ch]<<8));g.words.push((0xe0+ch)|(pb[ch][0]<<8)|(pb[ch][1]<<16));}}groups.push(g);last=t}if(e.s<128||e.s>=240)continue;const type=e.s>>4,ix=((e.s&15)<<7)|e.a;if(type===8||type===9){if(!e.b)off[ix]=e.s&240;else if(vel[ix]<e.b){vel[ix]=e.b;sts[ix]=e.s&240}}else g.words.push(e.s|(e.a<<8)|((e.b||0)<<16));if(type===11)cc[e.ch][e.a]=e.b;else if(type===12)pr[e.ch]=e.a;else if(type===14)pb[e.ch]=[e.a,e.b];if(e.tempo>0)tempo=(60000000 / e.tempo);}const max=groups.reduce((x,z)=>Math.max(x,z.words.length),1),aa=m.alloc(max*4),bb=m.alloc(max*4);let len=0;for(const z of groups){m.u32(aa,z.words.length).set(z.words);const n=m.x.mev_sort(aa,z.words.length,bb);z.words=m.u32(bb,n).slice();len+=16+n*3;}const out=new Uint8Array(len),d=new DataView(out.buffer);let q=0;for(const z of groups){d.setBigUint64(q,BigInt(z.t),true);d.setBigUint64(q+8,BigInt(z===groups[groups.length-1]?z.t:q+16+z.words.length*3),true);q+=16;for(const w of z.words){out[q++]=w;out[q++]=w>>8;out[q++]=w>>16;}}return out.buffer; }

async function decodeMev(buffer, wasm) { const m = await (0, wasm_engine_js_1.engine)(wasm), d = new DataView(buffer), base = m.alloc(buffer.byteLength), out = m.alloc(Math.ceil(buffer.byteLength / 3) * 4); m.u8(base, buffer.byteLength).set(new Uint8Array(buffer)); const events = [], blocks = []; let p = 0, last = -1; while (p < buffer.byteLength) {
    let next = m.x.mev_next(base, buffer.byteLength, p); if (next < 0 && p + 16 <= buffer.byteLength && d.getBigUint64(p + 8, true) === d.getBigUint64(p, true) && (buffer.byteLength - p - 16) % 3 === 0) next = buffer.byteLength;
    if (next < 0)
        throw Error('Invalid MEV offset ' + p);
    const time = Number(d.getBigUint64(p, true)) / 1000;
    if (time < last || !Number.isSafeInteger(time * 1000) && time > Number.MAX_SAFE_INTEGER / 1000)
        throw Error('Invalid MEV timestamp');
    last = time;
    const n = m.x.mev_unpack(base, p + 16, next, out), start = events.length;
    for (const w of m.u32(out, n)) {
        const s = w & 255, a = w >> 8 & 255, b = w >> 16 & 255;
        if (s >= 128 && s < 240 && a < 128 && b < 128)
            events.push({ time, s, ch: s & 15, a, b });
    }
    blocks.push({ time, start, end: events.length });
    p = next;
} return { events, blocks }; }
// Keep packed MEV in WASM memory; decode only the requested playback interval.
async function openMev(buffer, wasm) { const m = await (0, wasm_engine_js_1.engine)(wasm), d = new DataView(buffer), base = m.alloc(buffer.byteLength), blocks = []; m.u8(base, buffer.byteLength).set(new Uint8Array(buffer)); let p = 0, last = -1, max = 1; while (p < buffer.byteLength) {
    let next = m.x.mev_next(base, buffer.byteLength, p); if (next < 0 && p + 16 <= buffer.byteLength && d.getBigUint64(p + 8, true) === d.getBigUint64(p, true) && (buffer.byteLength - p - 16) % 3 === 0) next = buffer.byteLength;
    if (next < 0)
        throw Error('Invalid MEV block');
    const ms = d.getBigUint64(p, true);
    if (ms > BigInt(Number.MAX_SAFE_INTEGER))
        throw Error('Invalid MEV block');
    const time = Number(ms) / 1000;
    if (time < last)
        throw Error('Invalid MEV timestamp');
    blocks.push({ time, p, next });
    max = Math.max(max, (next - p - 16) / 3);
    last = time;
    p = next;
} const out = m.alloc(max * 4); return { nextTime(end) { let lo = 0, hi = blocks.length; while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (blocks[mid].time < end)
            lo = mid + 1;
        else
            hi = mid;
    } return blocks[lo]?.time ?? Infinity; }, range(start, end) { let lo = 0, hi = blocks.length; while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (blocks[mid].time < start)
            lo = mid + 1;
        else
            hi = mid;
    } const events = []; for (; lo < blocks.length && blocks[lo].time < end; lo++) {
        const { time, p, next } = blocks[lo], n = m.x.mev_unpack(base, p + 16, next, out);
        for (const w of m.u32(out, n)) {
            const s = w & 255, a = w >> 8 & 255, b = w >> 16 & 255;
            if (s >= 128 && s < 240 && a < 128 && b < 128)
                events.push({ time, s, ch: s & 15, a, b });
        }
    } return events; } }; }

},"./wasm-engine.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.engine = engine;
async function engine(bytes) { let x; const imports = { math: { pow: Math.pow, sin: Math.sin, log10: Math.log10 }, env: { memset: (p, v, n) => { new Uint8Array(x.memory.buffer, p, n).fill(v); return p; } } }; x = (await WebAssembly.instantiate(bytes, imports)).instance.exports; let end = x.heap_base(); return { x, alloc(n) { const p = Math.ceil(end / 8) * 8; end = p + n; const missing = end - x.memory.buffer.byteLength; if (missing > 0)
        x.memory.grow(Math.ceil(missing / 65536)); return p; }, f64(p, n) { return new Float64Array(x.memory.buffer, p, n); }, u32(p, n) { return new Uint32Array(x.memory.buffer, p, n); }, u8(p, n) { return new Uint8Array(x.memory.buffer, p, n); } }; }

}};const cache={};function require(n){if(cache[n])return cache[n].exports;const m=cache[n]={exports:{}};modules[n](m,m.exports,require);return m.exports}return require("./mev-worker.js")})()