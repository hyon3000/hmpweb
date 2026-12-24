/* HMP app module "./midi-cursor.js" - moved out of the page unchanged; registered here, required by the page bundle. */
(globalThis.__hmpModules??={})["./midi-cursor.js"]=function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.midiCursor = midiCursor;
const wasm_engine_js_1 = require("./wasm-engine.js");
// One reusable numerical record. No event objects or unbounded event arrays.
// tick, track, status, a, b, meta, offset, length, tempo, sample, time, key signature
// Bounded-memory SMF reader. A browser File stays a File, never arrayBuffer() in full.
// User-selected cap of lazily loaded 1 MiB pages; all tracks share this cache.
const MIDI_PAGE_SIZE=1024*1024, MIDI_CACHE_BYTES=1024*MIDI_PAGE_SIZE;
function configuredMidiCacheBytes(){const b=Number(globalThis.__hmpMidiCacheBytes);return Number.isFinite(b)&&b>=MIDI_PAGE_SIZE?Math.min(65536*MIDI_PAGE_SIZE,b):MIDI_CACHE_BYTES;}
function hmpResetMode(status,b){
    if(status!==240&&status!==247)return 0;
    let i=b[0]===240?1:0;const a=b.subarray(i);
    if(a.length>=4&&a[0]===126&&a[2]===9&&(a[3]===1||a[3]===3))return a[3]===3?3:1;
    if(a.length>=8&&a[0]===65&&a[2]===66&&a[3]===18&&a[4]===64&&a[5]===0&&a[6]===127&&a[7]===0)return 2;
    if(a.length>=7&&a[0]===67&&(a[1]&240)===16&&a[2]===76&&a[3]===0&&a[4]===0&&a[5]===126&&a[6]===0)return 4;
    return 0;
}
function pagedMidiCursor(file,rate,speed,channelMask,exactClock,cacheBytes=configuredMidiCacheBytes()){
    const pageCount=Math.max(1,Math.min(65536,Math.floor(cacheBytes/MIDI_PAGE_SIZE)||1024));
    const size=file.size;
    if(!Number.isSafeInteger(size)||size<14)throw Error('Invalid MIDI size');
    const reader=typeof file.readAt==='function'?null:typeof FileReaderSync==='function'?new FileReaderSync():null;
    if(!reader&&typeof file.readAt!=='function')throw Error('Paged MIDI needs a dedicated browser worker');
    const cache=new Map(); let loaded=0,highWater=0,reads=0, hotIndex=-1,hotPage=null;
    function page(i){if(i===hotIndex)return hotPage;let b=cache.get(i);if(b){cache.delete(i);cache.set(i,b);hotIndex=i;hotPage=b;return b;}const p=i*MIDI_PAGE_SIZE,end=Math.min(size,p+MIDI_PAGE_SIZE);if(p<0||p>=size)throw Error('MIDI read outside file');if(cache.size===pageCount){const k=cache.keys().next().value;loaded-=cache.get(k).length;cache.delete(k);}const raw=reader?reader.readAsArrayBuffer(file.slice(p,end)):file.readAt(p,end-p);b=raw instanceof Uint8Array?raw:new Uint8Array(raw);if(b.length!==end-p)throw Error('Truncated MIDI page');cache.set(i,b);loaded+=b.length;highWater=Math.max(highWater,loaded);reads++;hotIndex=i;hotPage=b;return b;}
    function byte(p){if(p<0||p>=size)throw Error('Truncated MIDI');const i=Math.floor(p/MIDI_PAGE_SIZE),b=cache.get(i)||page(i);return b[p-i*MIDI_PAGE_SIZE];}
    function be(p,n){let v=0;for(let i=0;i<n;i++)v=v*256+byte(p+i);return v;}
    function* chunks(p,n){if(p<0||n<0||p+n>size)throw Error('Truncated MIDI payload');while(n){const i=Math.floor(p/MIDI_PAGE_SIZE),b=page(i),at=p-i*MIDI_PAGE_SIZE,m=Math.min(n,b.length-at);yield b.subarray(at,at+m);p+=m;n-=m;}}
    function bytes(r,max=65536){const n=Math.min(r[7],max);if(!n)return new Uint8Array(0);const out=new Uint8Array(n);let at=0;for(const b of chunks(r[6],n)){out.set(b,at);at+=b.length;}return out;}
    if(be(0,4)!==0x4d546864)throw Error('Invalid MIDI header');const header=be(4,4),format=be(8,2),tracks=be(10,2),division=be(12,2),fps=256-(division>>8);
    if(header<6||header+8>size||format>1||!tracks||(format===0&&tracks!==1)||!division||(division&32768&&(![24,25,29,30].includes(fps)||!(division&255))))throw Error('Unsupported MIDI format');
    const heap=[];let total=0,consumed=0;const less=(a,b)=>a.tick<b.tick||a.tick===b.tick&&a.id<b.id;
    function push(t){let i=heap.length;heap.push(t);while(i){let p=(i-1)>>1;if(!less(t,heap[p]))break;heap[i]=heap[p];i=p;}heap[i]=t;}
    function down(){let i=0,t=heap[0];while(i*2+1<heap.length){let j=i*2+1;if(j+1<heap.length&&less(heap[j+1],heap[j]))j++;if(!less(heap[j],t))break;heap[i]=heap[j];i=j;}heap[i]=t;}
    function take(t){if(t.p>=t.end)throw Error('Truncated MIDI event');const i=Math.floor(t.p/MIDI_PAGE_SIZE);if(i!==t.pageIndex){t.page=page(i);t.pageIndex=i;}return t.page[t.p++-i*MIDI_PAGE_SIZE];}
    // Per-track cached reference is not retained beyond the current read: only page cache owns pages.
    function vl(t){let v=0;for(let i=0;i<4;i++){const b=take(t);v=v*128+(b&127);if(b<128)return v;}throw Error('Invalid MIDI VLQ');}
    function advance(t){try{return advanceEvent(t);}catch(e){if(t.clamped&&/^(Truncated MIDI|Invalid MIDI VLQ)/.test(e.message)){t.p=t.end;return false;}throw e;}}function advanceEvent(t){if(t.p>=t.end)return false;const before=t.p;t.tick+=vl(t);let s=take(t);if(s<128){if(!t.run)throw Error('Invalid MIDI running status');t.p--;s=t.run;}else if(s<240)t.run=s;
        t.s=s;t.a=t.b=t.len=t.off=t.tempo=0;t.meta=256;
        if(s===255||s===240||s===247){if(s===255)t.meta=take(t);const len=vl(t);t.off=t.p;t.len=len;if(t.p+len>t.end)throw Error('Truncated MIDI payload');if(t.meta===81&&len===3)t.tempo=be(t.p,3);t.p+=len;}
        else if(s>=128&&s<240){t.a=take(t);if((s>>4)!==12&&(s>>4)!==13)t.b=take(t);if(t.a>127||t.b>127)throw Error('Invalid MIDI channel data');}
        else throw Error('Unsupported MIDI status '+s);
        consumed+=t.p-before;t.page=null;t.pageIndex=-1;return true;}
    let pos=8+header;for(let id=0;id<tracks;id++){if(pos+8>size||be(pos,4)!==0x4d54726b){if(id)break;throw Error('Missing MIDI track');}let n=be(pos+4,4);pos+=8;const clamped=pos+n>size;if(clamped)n=size-pos;total+=n;const t={id,p:pos,end:pos+n,clamped,tick:0,run:0,page:null,pageIndex:-1};if(advance(t))push(t);pos+=n;}
    let last=0,next=0,sample=0,clockBase=0,period=rate*60/(division*120*speed),time=0;const record=new Float64Array(12),decoder=new TextDecoder();
    return {tracks,division,format,get progress(){return heap.length?Math.min(1,consumed/Math.max(1,total)):1;},get duration(){return (sample+clockBase)/rate;},get pageStats(){return {capacity:MIDI_PAGE_SIZE*pageCount,highWater,reads,tracks};},bytes,byteChunks(r){return chunks(r[6],r[7]);},text(r){return decoder.decode(bytes(r));},next(){while(heap.length){const t=heap[0],s=t.s,tick=t.tick;record[0]=tick;record[1]=t.id;record[2]=s;record[3]=t.a;record[4]=t.b;record[5]=t.meta;record[6]=t.off;record[7]=t.len;record[8]=t.tempo;record[11]=t.meta===89&&t.len>=2?(byte(t.off)<<24)>>24:0;if(s===240||s===247){const mode=hmpResetMode(s,bytes(record,16));if(mode){record[5]=257;record[11]=mode;}}
        if(advance(t))down();else{const z=heap.pop();if(heap.length){heap[0]=z;down();}}
        if(s<240&&!(channelMask&(1<<(s&15))))continue;
        const gap=tick-last;if(division&32768){time+=gap/((fps===29?30000/1001:fps)*(division&255));sample=Math.floor(time*rate/speed);}else if(gap>0){next+=gap*period;sample=Math.floor(next+1e-8);}
        last=tick;record[9]=sample+clockBase;record[10]=record[9]/rate;if(record[5]===81&&record[8]>0)period=rate*60/(division*(60000000 / record[8])*speed);return record;
    }return null;}};
}

async function midiCursor(buffer, wasm, rate = 44100, speed = 1, channelMask = 65535, cacheBytes = configuredMidiCacheBytes()) {
    if (typeof buffer?.size === "number" && (typeof FileReaderSync === "function" || typeof buffer.readAt === "function")) return pagedMidiCursor(buffer,rate,speed,channelMask,false,cacheBytes);
    if(typeof buffer?.size === "number") throw Error("Paged MIDI requires a dedicated worker");
    const m = await (0, wasm_engine_js_1.engine)(wasm), size = buffer.byteLength, p = m.alloc(size), q = m.alloc(8192 * 80);
    m.u8(p, size).set(new Uint8Array(buffer));
    buffer = null;
    const tracks = m.x.midi_init(p, size);
    if (tracks < 0)
        throw Error('Invalid MIDI (' + tracks + ')');
    const division = m.x.midi_division(), format = m.x.midi_format(), fps = 256 - (division >> 8);
    if (division & 32768 && (![24, 25, 29, 30].includes(fps) || !(division & 255)))
        throw Error('Invalid SMPTE division');
    const bytes = m.x.midi_bytes(), batch = m.f64(q, 8192 * 10), record = new Float64Array(12), decoder = new TextDecoder();
    let last = 0, next = 0, sample = 0, period = rate * 60 / (division * 120 * speed), t = 0, idx = 0, n = 0, done = false;
    return { tracks, division, format, get progress() { return Math.min(1, m.x.midi_progress() / Math.max(1, bytes)); }, get duration() { return sample / rate; }, bytes(r) { return m.u8(p + r[6], r[7]); }, text(r) { return decoder.decode(m.u8(p + r[6], Math.min(r[7], 65536))); }, next() { if (done)
            return null; if (idx === n) {
            n = channelMask === 65535 ? m.x.midi_batch(q, 8192) : m.x.midi_batch_mask(q, 8192, channelMask);
            idx = 0;
            if (n < 0)
                throw Error('Invalid MIDI event');
            if (!n) {
                done = true;
                return null;
            }
        } const j = idx++ * 10; for (let k = 0; k < 9; k++)
            record[k] = batch[j + k]; const tick = record[0], gap = tick - last; if (division & 32768) {
            t += gap / ((fps === 29 ? 30000/1001 : fps) * (division & 255));
            sample = Math.floor(t * rate / speed);
        }
        else if (gap > 0) {
            next += gap * period;
            sample = Math.floor(next+1e-8);
        } last = tick; record[9] = sample; record[10] = sample / rate; record[11] = 0; if (record[5] === 81 && record[8] > 0)
            period = rate * 60 / (division * (60000000 / record[8]) * speed); if (record[5] === 89 && record[7] >= 2)
            record[11] = (m.u8(p + record[6], 1)[0] << 24) >> 24; if(record[2]===240||record[2]===247){const mode=hmpResetMode(record[2],m.u8(p+record[6],Math.min(record[7],16)));if(mode){record[5]=257;record[11]=mode;}}return record; } };
}

};
