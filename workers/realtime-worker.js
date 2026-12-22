(()=>{const modules={"./realtime-worker.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const mev_js_1 = require("./mev.js");
const render_core_js_1 = require("./render-core.js");
let stream, decoder, rate, speed, meta, index = 0, total;
function render(n) { const start = stream.cursor, end = start + n; const a = start / rate * speed, b = end / rate * speed; const events = decoder.range(Math.max(0, a - speed / rate), b + speed / rate).map(e => ({ ...e, sample: Math.floor(e.time / speed * rate) })).filter(e => e.sample >= start && e.sample < end); while (index < meta.length && Math.floor(meta[index].time / speed * rate) < end) {
    const e = meta[index++];
    events.push({ ...e, sample: Math.floor(e.time / speed * rate) });
} events.sort((a, b) => a.sample - b.sample); return stream.render(events, n); }
// Use sample-boundary windows: the same event must not be decoded twice.
self.onmessage = async ({ data: d }) => { try {
    if (d.type === 'load') {
        rate = d.rate;
        speed = d.speed;
        total = Math.ceil(d.duration / speed * rate);
        meta = d.events.filter(e => e.meta === 89);
        index = 0;
        const bytes = await (0, mev_js_1.encodeMev)(d.events, d.wasm);
        decoder = await (0, mev_js_1.openMev)(bytes, d.wasm);
        stream = await (0, render_core_js_1.createChannelStream)(d);
        const target = Math.min(total, Math.floor(d.position / speed * rate));
        while (stream.cursor < target)
            render(Math.min(4096, target - stream.cursor));
        self.postMessage({ id: d.id, ready: true, remaining: total - stream.cursor });
    }
    else if (d.type === 'chunk') {
        const n = Math.min(d.length, total - stream.cursor), raw = render(n);
        const result = new Float32Array(n);
        for (let i = 0; i < n; i++)
            result[i] = (Math.max(-2147483648, Math.min(2147483647, Math.trunc(raw[i] * 2147483648))) >> 16) / 32768;
        self.postMessage({ id: d.id, result, remaining: total - stream.cursor }, [result.buffer]);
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
async function encodeMev(events, wasm) { const m = await (0, wasm_engine_js_1.engine)(wasm), groups = []; let last = -1, g; for (const e of events) {
    if (e.s < 128 || e.s >= 240)
        continue;
    const t = Math.floor(e.time * 1000);
    if (t !== last) {
        g = { t, words: [] };
        groups.push(g);
        last = t;
    }
    g.words.push(e.s | (e.a << 8) | ((e.b || 0) << 16));
} const max = groups.reduce((a, g) => Math.max(a, g.words.length), 1), a = m.alloc(max * 4), b = m.alloc(max * 4); let length = 0; for (const g of groups) {
    m.u32(a, g.words.length).set(g.words);
    const n = m.x.mev_sort(a, g.words.length, b);
    g.words = m.u32(b, n).slice();
    length += 16 + n * 3;
} const bytes = new Uint8Array(length), d = new DataView(bytes.buffer); let p = 0; for (const g of groups) {
    d.setBigUint64(p, BigInt(g.t), true);
    d.setBigUint64(p + 8, BigInt(p + 16 + g.words.length * 3), true);
    p += 16;
    for (const w of g.words) {
        bytes[p++] = w;
        bytes[p++] = w >> 8;
        bytes[p++] = w >> 16;
    }
} return bytes.buffer; }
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

},"./render-core.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createChannelStream = createChannelStream;
exports.renderChannels = renderChannels;
const hmp_rules_js_1 = require("./hmp-rules.js");
const wasm_engine_js_1 = require("./wasm-engine.js");
const sf2_js_1 = require("./sf2.js");
const tuning_js_1 = require("./tuning.js");
const clamp = (x, a, b) => Math.max(a, Math.min(b, x)), tc = (x) => x === undefined ? .001 : 2 ** (x / 1200), holdTc = (x) => 2 ** (x / 1200);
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
async function createChannelStream({ wasm, font, channels, rate, speed = 1, pitch = 0, options, tuning, reference, autoTuning, mirror = false, stereo = false, voiceBudget = 2048 }) {
    const m = await (0, wasm_engine_js_1.engine)(wasm), sf = new sf2_js_1.SoundFont(font), pcm = m.alloc(sf.pcm.byteLength), out = m.alloc(4096 * 8), stride=stereo?2:1, left=stereo?m.alloc(4096*8):out, right=stereo?m.alloc(4096*8):0;
    new Int16Array(m.x.memory.buffer, pcm, sf.pcm.length).set(sf.pcm);
    function channel(ch) {
        const dry=m.alloc(rate*8),wet=m.alloc(rate*8),dryR=stereo?m.alloc(rate*8):0,wetR=stereo?m.alloc(rate*8):0;
        const o=options[ch],shift=ch===9?0:(Number(pitch)||0)+(Number(o.pitch)||0),keyShift=Math.trunc(shift),bendOffset=shift-keyShift;
        const voices=new Map(),held=new Map(),free=[];let serial=0;
        let bank=ch===9?128:0,bankMSB=0,bankLSB=0,program=0,volume=100<<7,expression=127,pan=64,mod=0,pressure=0,rev=0,cho=0,pedal=false,sostenuto=false,soft=false,keySig=8,at=0,regionTable=null,regionId=null,bankOverride=o.bank>=0?o.bank:null,programOverride=o.program<128?o.program:null,hasNote=false,mono=false,bankMode=2;
        const midiPitch=new HmpPitchState();
        const refresh=()=>{const bk=bankOverride??bank,pr=programOverride??program,id=`${bk}:${pr}`;if(id!==regionId){regionTable=sf.hmpTable(bk,pr);regionId=id;}};
        const releaseVoice=q=>{if(!q)return;const v=m.f64(q.p,40);if(!v[30])v[30]=2;};
        const drop=id=>{const q=voices.get(id);if(!q)return;voices.delete(id);free.push(q.p);};
        // NoteOff releases every voice of this channel+key (FluidSynth/BASSMIDI default), so a lost or merged duplicate Off never strands a voice.
        const noteOff=k=>{const a=held.get(k);if(!a?.length)return;held.delete(k);for(const id of a){const q=voices.get(id);if(q){q.down=false;if(!pedal&&!q.sost)releaseVoice(q);}}};
        const releasePending=()=>{for(const q of voices.values())if(!q.down&&!pedal&&!q.sost)releaseVoice(q);};
        const allNotesOff=()=>{for(const q of voices.values()){q.down=false;if(!pedal&&!q.sost)releaseVoice(q);}held.clear();};
        const allSoundOff=()=>{for(const id of voices.keys())drop(id);held.clear();m.f64(dry,rate).fill(0);m.f64(wet,rate).fill(0);if(stereo){m.f64(dryR,rate).fill(0);m.f64(wetR,rate).fill(0);}};
        const bankFor=pr=>{
            if(ch===9||(bankMode===4&&bankMSB===127)||(bankMode===3&&bankMSB===120))return sf.presetIndex.has(128*128+pr)?128:127;
            const order=bankMode===4||bankMode===3?[bankLSB,bankMSB]:[bankMSB,bankLSB];
            for(const b of order)if(b<127&&sf.presetIndex.has(b*128+pr))return b;
            return 0;};
        refresh();
        const render = (end, result, base) => { while (at < end) {
            let n = Math.min(4096, end - at);
            m.f64(out,n).fill(0);if(stereo){m.f64(left,n).fill(0);m.f64(right,n).fill(0);}
            for(const [id,q] of voices){
                const v=m.f64(q.p,40);if(!v[7]){drop(id);continue;}
                const ratio=2**((bendOffset+midiPitch.bend+(0,tuning_js_1.tuningCents)(q.key,tuning,reference,autoTuning?keySig:8)/100)/12)*(o.ratio||100)/100;
                const channelGain=(Math.min(1,volume/16256)*expression/127)**2;
                if(stereo)m.f64(out,n).fill(0);
                m.x.voice(pcm+q.sampleStart*2,sf.pcm.length-q.sampleStart,q.p,out,n,ratio,100*(o.volume??100)*channelGain,clamp(Math.max(mod/16256,pressure/127)+(o.modulation||0)/16384,0,1));
                if(stereo){const p=clamp(q.zonePan+(pan-64)*(pan>=64?500/63:500/64),-500,500),a=(p+500)*Math.PI/2000,l=Math.cos(a),rr=Math.sin(a),src=m.f64(out,n),L=m.f64(left,n),R=m.f64(right,n);for(let j=0;j<n;j++){L[j]+=src[j]*l;R[j]+=src[j]*rr;}}
            }
            const chorus=clamp((cho+(o.chorus||0))/128,0,1),reverb=clamp((rev+(o.reverb||0))/140,0,1);
            m.x.effects(left,n,dry,wet,rate,at%rate,chorus,reverb);
            const L=m.f64(left,n);
            if(stereo){m.x.effects(right,n,dryR,wetR,rate,at%rate,chorus,reverb);const R=m.f64(right,n);
                for(let j=0;j<n;j++){const i=(at-base+j)*2;result[i]+=L[j];result[i+1]+=R[j];}
            }else for(let j=0;j<n;j++)result[at-base+j]+=L[j];
            at += n;
        } };
        m.f64(dry, rate).fill(0);
        m.f64(wet, rate).fill(0);if(stereo){m.f64(dryR,rate).fill(0);m.f64(wetR,rate).fill(0);}
        return {discardRestoredReleases(){for(const [id,q] of voices){const vv=m.f64(q.p,40);if(ch===9||vv[30]||!vv[7])drop(id);}},process(events,length,result,base,finish=true,offset=0){for(const e of events){
                const numeric = ArrayBuffer.isView(e), s = numeric ? e[2] : e.s, meta = numeric ? e[5] : e.meta, ec = numeric ? s & 15 : e.ch;
                if (ec !== ch && meta !== 89 && meta!==257)
                    continue;
                render(Math.min(length, Math.max(at, numeric ? Math.max(0, e[9] - offset) : (e.sample ?? Math.floor(e.time / speed * rate)))), result, base);
                const type = s >> 4, k = numeric ? e[3] : e.a, a = (mirror && (type === 8 || type === 9) ? 127 - k : k) + ((type === 8 || type === 9 || type === 10) ? keyShift : 0), b = numeric ? e[4] : e.b;
                if ((type === 8 || type === 9 || type === 10) && (a < 0 || a > 127)) continue;
                if(meta===257){allSoundOff();bankMode=(numeric?e[11]:e.resetMode)||2;bank=ch===9?128:0;bankMSB=bankLSB=program=0;volume=100<<7;expression=127;pan=64;mod=pressure=cho=0;rev=40;pedal=sostenuto=soft=mono=false;Object.assign(midiPitch,new HmpPitchState());refresh();continue;}
                if (meta === 89) {
                    keySig = clamp((numeric ? e[11] : e.keySignature?.[0]) + 8 || 8, 0, 16);
                    continue;
                }
                if(type===12){if(programOverride===null||hasNote){program=a;programOverride=null;}bank=bankFor(program);if(hasNote)bankOverride=null;refresh();}
                else if(type===14)midiPitch.wheelEvent(a,b);
                else if(type===13)pressure=a;
                else if(type===11){
                    midiPitch.control(a,b);
                    switch(a){
                        case 0:bankMSB=b;break;case 32:bankLSB=b;break;
                        case 1:mod=(b<<7)|(mod&127);break;case 33:mod=(mod&16256)|b;break;
                        case 7:volume=(b<<7)|(volume&127);break;case 39:volume=(volume&16256)|b;break;
                        case 10:pan=b;break;case 11:expression=b;break;
                        case 64:pedal=b>=64;releasePending();break;
                        case 66:if(b>=64&&!sostenuto){for(const q of voices.values())if(q.down)q.sost=true;}else if(b<64){for(const q of voices.values())q.sost=false;releasePending();}sostenuto=b>=64;break;
                        case 67:soft=b>=64;break;
                        case 91:rev=b;break;case 93:cho=b;break;
                        case 120:allSoundOff();break;
                        case 121:pedal=sostenuto=soft=false;expression=127;mod=pressure=0;for(const q of voices.values())q.sost=false;releasePending();break;
                        case 123:case 124:case 125:allNotesOff();break;
                        case 126:allNotesOff();mono=true;break;case 127:allNotesOff();mono=false;break;
                    }
                }else if(type===8||type===9&&!b)noteOff(a);
                else if(type===9&&b&&!o.mute){
                    const vel=b;hasNote=true;refresh();
                    const g=regionTable[a]?.[vel];if(!g)continue;
                    if(mono)allNotesOff();
                    if(g[57])for(const q of voices.values())if(q.exclusive===g[57]){q.down=false;releaseVoice(q);m.f64(q.p,40)[17]=.01;}
                    const s = sf.samples[g[53]];
                    if (!s?.rate)
                        continue;
                    const start = s.start + (g[0] || 0) + 32768 * (g[4] || 0), end = s.end + (g[1] || 0) + 32768 * (g[12] || 0), ls = s.loopStart + (g[2] || 0) + 32768 * (g[45] || 0), le = s.loopEnd + (g[3] || 0) + 32768 * (g[50] || 0), loop = !!g[54] && le >= ls && le < sf.pcm.length - 1 && ls >= start;
                    if (start < 0 || end >= sf.pcm.length || end <= start)
                        continue;
                    // Reuse finished voice memory, never overwrite a still-sounding note.
                    if(voices.size>=voiceBudget){let victim;for(const [id,q] of voices){if(!q.down){victim=id;break;}}drop(victim??voices.keys().next().value);}
                    const id=++serial,p=free.pop()??m.alloc(40*8),v=m.f64(p,40);
                    v.fill(0);const q={p,key:a,sampleStart:s.start,down:true,sost:false,exclusive:g[57]||0,zonePan:g[17]||0};
                    let queue=held.get(a);if(!queue)held.set(a,queue=[]);if(queue.length>=4096)queue.shift();queue.push(id);
                    v[0] = start - s.start;
                    v[7] = 1;
                    v[8] = s.rate / rate * 2 ** (((g[46] ?? a) - (g[58] ?? (s.root === 255 ? 60 : s.root >= 128 ? s.root - 256 : s.root))) * (g[56] ?? 100) / 1200 + (g[51] || 0) / 12 + ((g[52] || 0) + s.correction) / 1200);
                    v[10] = (loop ? le : end) - s.start;
                    v[11] = loop ? Math.max(1, le - ls) : 1;
                    v[12] = tc(g[33]);
                    v[13] = tc(g[34]);
                    v[14] = holdTc((g[35] ?? -12000) + (60 - a) * (g[39] || 0));
                    v[15] = holdTc((g[36] ?? -12000) + (60 - a) * (g[40] || 0));
                    v[16] = g[37] === -10 ? 0 : (g[37] || 0) / 10;
                    v[17] = tc(g[38] ?? -12000);
                    v[18] = ((g[47]??vel)/127)**2 * (0,hmp_rules_js_1.keyGain)(a,o) * 10**(-Math.max(0,g[48]||0)/200) * (soft ? .65 : 1);
                    v[19] = Math.min(rate*.49,8.176 * 2**(Math.max(1500,Math.min(13500,(g[8]??13500)-(vel>=64?2400*(1-vel/127):0)))/1200));
                    v[20] = 10 ** (Math.max(0,g[9]||0) / 200);
                    v[21] = (g[5] || 0) / 1200;
                    v[22] = 6.283185307179586 * 8.176 * 2 ** ((g[22] || 0) / 1200);
                    v[23] = tc(g[21]);
                    v[24] = (g[6] || 0) / 1200;
                    v[25] = 6.283185307179586 * 8.176 * 2 ** ((g[24] || 0) / 1200);
                    v[26] = tc(g[23]);
                    v[27] = g[13] === -10 ? 0 : (g[13] || 0) / 10;
                    v[28] = rate;
                    v[29] = 0;
                    v[31] = vel;
                    v[32] = tc(g[25]);
                    v[33] = tc(g[26]);
                    v[34] = holdTc((g[27] ?? -12000) + (60 - a) * (g[31] || 0));
                    v[35] = holdTc((g[28] ?? -12000) + (60 - a) * (g[32] || 0));
                    v[36] = clamp(1 - (g[29] || 0) / 1000, .00001, 1);
                    v[37] = tc(g[30]);
                    v[38] = (g[7] || 0) / 1200;
                    v[39] = (g[11] || 0) / 1200;
                    v[9] = (g[10] || 0) / 1200;
                    voices.set(id, q);
                }
            } if (finish)
                render(length, result, base); } };
    }
    const states = channels.map(channel), byChannel = new Map(channels.map((ch, i) => [ch, states[i]])), one = [null], empty = [];
    let cursor = 0;
    const scratch = new Float64Array(0);
    return { restoreRecord(e) { one[0] = e; const target = (e[5] === 89||e[5]===257) ? states : [byChannel.get(e[2] & 15)]; for (const state of target)
            state?.process(one, 0, scratch, 0, false, Infinity); }, finishRestore() { for (const state of states)
            state.discardRestoredReleases(); }, renderCursor(input, length, offset = 0) { const result = new Float64Array(length*stride), end = cursor + length; while (input.current && input.current[9] < offset + end) {
            const e = input.current;
            one[0] = e;
            if (e[5] === 89||e[5]===257) {
                for (const state of states)
                    state.process(one, end, result, cursor, false, offset);
            }
            else if (e[2] < 240)
                byChannel.get(e[2] & 15)?.process(one, end, result, cursor, false, offset);
            input.current = input.next();
        } for (const state of states)
            state.process(empty, end, result, cursor); cursor = end; return result; }, restorePrefix(events, final = true) { if (cursor !== 0)
            throw Error("Restore requires a fresh stream"); for (const state of states) {
            state.process(events.map(e => ({ ...e, sample: 0 })), 0, new Float64Array(0), 0);
            if (final)
                state.discardRestoredReleases();
        } }, render(events, length) { if (!Number.isSafeInteger(length) || length < 0)
            throw Error("Invalid render length"); const result = new Float64Array(length*stride); for (const state of states)
            state.process(events, cursor + length, result, cursor); cursor += length; return result; }, get cursor() { return cursor; } };
}
async function renderChannels(opts, progress = () => { }) { const stream = await createChannelStream(opts); const result = stream.render(opts.events, opts.length); progress(1); return result; }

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

},"./sf2.js":function(module,exports,require){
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

},"./tuning.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.frequency = frequency;
exports.tuningCents = tuningCents;
// Reference frequency tables from HMP extern.h. Rows A4..G#5, columns key signatures -8..+8.
const pyt = [[439.5034092, 439.0073789, 438.5119084, 438.0169971, 437.5226444, 437.0288496, 442.491383, 441.9919804, 441.4931415, 440.9948655, 440.4971519, 440], [463.0159373, 468.8032899, 468.2741913, 467.7456898, 467.2177848, 466.6904756, 466.1637615, 465.6376419, 465.1121161, 464.5871834, 464.0628432, 463.5390947], [494.4413354, 493.8833013, 493.325897, 492.7691218, 492.2129749, 491.6574558, 491.1025636, 490.5482977, 496.6797842, 496.1192237, 495.5592959, 495], [520.8929294, 520.3050417, 519.7178174, 526.213901, 525.6200079, 525.026785, 524.4342317, 523.8423471, 523.2511306, 522.6605813, 522.0706985, 521.4814815], [556.2465023, 555.6187139, 554.9916341, 554.365262, 553.7395968, 553.1146377, 552.490384, 551.8668349, 551.2439894, 550.621847, 557.5042078, 556.875], [586.0045456, 585.3431719, 584.6825445, 584.0226628, 583.3635258, 590.6551332, 589.9885107, 589.3226405, 588.6575219, 587.993154, 587.3295358, 586.6666667], [625.7773151, 625.0710532, 624.3655883, 623.6609197, 622.9570464, 622.2539674, 621.551682, 620.8501892, 620.1494881, 619.4495778, 618.7504575, 618.0521262], [659.2551138, 658.5110683, 657.7678626, 657.0254956, 656.2839665, 655.5432743, 654.8034181, 662.9879706, 662.2397122, 661.4922982, 660.7457278, 660], [694.5239059, 693.7400555, 702.4112869, 701.6185347, 700.8266772, 700.0357134, 699.2456423, 698.4564629, 697.6681741, 696.8807751, 696.0942647, 695.308642], [741.6620031, 740.8249519, 739.9888454, 739.1536826, 738.3194624, 737.4861836, 736.6538454, 735.8224465, 734.9919859, 744.1788355, 743.3389438, 742.5], [781.3393942, 780.4575625, 779.576726, 778.6968837, 788.4300118, 787.5401775, 786.6513476, 785.7635207, 784.8766959, 783.990872, 783.1060478, 782.2222222], [834.3697534, 833.4280709, 832.4874511, 831.5478929, 830.6093952, 829.6719566, 828.735576, 827.8002523, 826.8659842, 825.9327705, 825.00061, 835.3125]];
const pure = [[439.5034092, 444.4949712, 443.9933073, 443.4922096, 442.9916774, 437.5223209, 437.0285264, 436.5352893, 436.0426089, 440.9948655, 440.4971519, 440], [463.5387519, 463.015595, 462.4930284, 461.9710517, 467.2177848, 466.6904756, 466.1637615, 465.6376419, 470.9260176, 470.3945232, 469.8636287, 469.3333334], [494.4413354, 493.8833013, 493.325897, 498.9287358, 498.3656371, 497.803174, 497.2413456, 491.1022005, 490.547935, 489.994295, 489.4412799, 495], [527.4040911, 526.8088547, 520.3046569, 519.7174331, 519.130872, 518.5449729, 524.4342317, 523.8423471, 523.2511306, 522.6605813, 528.5965823, 528], [549.3792615, 555.6187139, 554.9916341, 554.365262, 553.7395968, 560.0285707, 559.3965138, 558.7651703, 558.1345393, 551.2435818, 550.6214398, 550], [593.3296024, 592.6599615, 591.9910763, 591.3229461, 584.022231, 583.3630945, 582.7047019, 582.0470524, 588.6575219, 587.993154, 587.3295358, 586.6666667], [618.0516692, 617.3541266, 616.6573712, 623.6609197, 622.9570464, 622.2539674, 621.551682, 628.6108166, 627.9013567, 627.1926976, 626.4848382, 618.75], [659.2551138, 658.5110683, 665.9899609, 665.2383143, 664.4875161, 663.7375653, 655.5427896, 654.8029339, 654.0639133, 653.3257266, 660.7457278, 660], [703.2054547, 694.5233924, 693.7395426, 692.9565774, 692.174496, 700.0357134, 699.2456423, 698.4564629, 697.6681741, 705.5917848, 704.795443, 704], [741.6620031, 740.8249519, 739.9888454, 739.1536826, 747.5484556, 746.7047609, 745.8620184, 745.0202271, 735.8219024, 734.9914425, 734.1619198, 733.3333333], [791.1061366, 790.213282, 789.3214351, 779.5761496, 778.696308, 777.8174593, 776.9396025, 785.7635207, 784.8766959, 783.990872, 783.1060478, 792], [824.0688923, 823.1388354, 832.4874511, 831.5478929, 830.6093952, 829.6719566, 839.0947707, 838.1477554, 837.201809, 836.2569301, 825.9321598, 825]];
function frequency(key, mode = 'equal', reference = 440, keySignature = 8) { const n = key - 69, whole = Math.floor(n), i = ((whole % 12) + 12) % 12; return mode === 'equal' ? reference * 2 ** (n / 12) : (mode === 'just' ? pure : pyt)[i][Math.max(0, Math.min(16, keySignature)) % 12] * 2 ** (Math.floor(whole / 12) + (n - whole) / 12) * reference / 440; }
function tuningCents(key, mode, reference, keySignature) { return 1200 * Math.log2(frequency(key, mode, reference, keySignature) / frequency(key)); }

}};const cache={};function require(n){if(cache[n])return cache[n].exports;const m=cache[n]={exports:{}};modules[n](m,m.exports,require);return m.exports}return require("./realtime-worker.js")})()