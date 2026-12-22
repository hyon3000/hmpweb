(()=>{const modules={"./large-midi-worker.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const packed_mev_js_1 = require("./packed-mev.js");
const midi_cursor_js_1 = require("./midi-cursor.js");
const mev_cursor_js_1 = require("./mev-cursor.js");
const large_visual_js_1 = require("./large-visual.js");
const render_core_js_1 = require("./render-core.js");
const seek_index_js_1 = require("./seek-index.js");
let cursor, stream, input, offset = 0, remaining = 0, rate, wasm, visual, file, externalState, renderChannels;
const post = (id, fields, transfer = []) => self.postMessage({ id, ...fields }, transfer);
const yieldTask = () => new Promise(r => setTimeout(r, 0));
// Embedded SMF lyrics (FF 05) and legacy text/Soft Karaoke (FF 01).
// Embedded MIDI text: UTF-8, UTF-16 (BOM) or a legacy 8-bit code page chosen once per file by scoring plausible text.
function decodeLyricBatch(list){
    const out=new Array(list.length),legacy=[];
    const strict=new TextDecoder('utf-8',{fatal:true});
    for(let i=0;i<list.length;i++){
        let b=list[i]||new Uint8Array(0);
        if(b.length>65536)b=b.subarray(0,65536);
        if(b[0]===255&&b[1]===254){out[i]=new TextDecoder('utf-16le').decode(b.subarray(2));continue;}
        if(b[0]===254&&b[1]===255){out[i]=new TextDecoder('utf-16be').decode(b.subarray(2));continue;}
        if(b[0]===0xEF&&b[1]===0xBB&&b[2]===0xBF)b=b.subarray(3);
        try{out[i]=strict.decode(b);}catch{out[i]=null;legacy.push(i);list[i]=b;}
    }
    if(legacy.length){
        const KO='가나다라마바사아자차카타파하이의그는은을를에도로서한랑너우리당신내음람늘별꽃눈물해요세상오늘밤시간날꿈빛노래생각기억처음마지막모든름다운지금정말대어디누구있없같은것수고게기가지서야여도부오리만';
        const ZH='的一是不了人我在有他这中大来上国个到说们为子和你地出道也时年得就那要下以生会自着去之过家学对可她里后小么心多天而能好都然没日于起还发成事只作当想看文无开手十用主行方又如前所本见经头面公同三已老从动两长知民样现分将外但身些与高意进把法此实回二理美点月明其种声全工话儿者向情部正名定女问力机给等几很业最间新什打便位因重被走电四第门相次东政海口使教西再平真听世气信北少关并内加化由却代军产入先山无书应路爱界';
        const all=[];for(const i of legacy){for(const x of list[i])all.push(x);all.push(32);}
        const joined=Uint8Array.from(all);let best='euc-kr',bestScore=-1e9;
        for(const enc of ['euc-kr','shift_jis','gbk']){
            let t;try{t=new TextDecoder(enc,{fatal:true}).decode(joined);}catch{continue;}
            let sc=0;for(const ch of t){const c=ch.codePointAt(0);
                if(c>=0xAC00&&c<=0xD7A3)sc+=KO.includes(ch)?1:.1;
                else if(c>=0x3040&&c<=0x30FF||c>=0xFF66&&c<=0xFF9F)sc+=1;
                else if(c>=0x4E00&&c<=0x9FFF)sc+=ZH.includes(ch)?1:.2;
                else if(c>127&&!(c>=0x3000&&c<=0x303F||c>=0xFF00&&c<=0xFFEF||c>=0x2010&&c<=0x203A))sc-=.5;}
            if(sc>bestScore){bestScore=sc;best=enc;}
        }
        let fatal=false;try{new TextDecoder(best,{fatal:true}).decode(joined);}catch{fatal=true;}
        for(const i of legacy)out[i]=fatal?new TextDecoder('windows-1252').decode(list[i]):new TextDecoder(best).decode(list[i]);
    }
    return out;
}
function finishMidiText(list){const t=decodeLyricBatch(list.map(x=>x.b));list.forEach((x,k)=>{x.text=t[k];delete x.b;});}
function embeddedMidiRows(events){
    const tracks=new Map();
    for(const e of events){let t=tracks.get(e.track);if(!t)tracks.set(e.track,t={lyric:[],text:[]});(e.meta===5?t.lyric:t.text).push(e);}
    const selected=[];
    for(const [track,t] of tracks){
        // Prefer explicit lyrics within that track; do not confuse metadata with words.
        const source=t.lyric.length?t.lyric:t.text.filter(e=>!/^\s*@(?:[A-Z]|KMIDI)/i.test(e.text));
        const karaoke=t.lyric.length>0||t.text.some(e=>/^\s*[\\/]/.test(e.text)||/^\s*@(?:KMIDI|L)/i.test(e.text));
        for(const e of source)selected.push({...e,karaoke});
    }
    selected.sort((a,b)=>a.time-b.time||a.order-b.order);
    const state=new Map(),rows=[];
    for(let i=0;i<selected.length;){const time=selected[i].time;let j=i;
        for(;j<selected.length&&selected[j].time===time;j++){
            const e=selected[j],value=e.text.replace(/\0/g,'').replace(/\r\n?/g,'\n');
            if(!value){state.delete(e.track);continue;}
            if(!e.karaoke){state.set(e.track,value);continue;}
            let line=state.get(e.track)||'';
            // Karaoke slash/backslash or a newline starts a fresh displayed line.
            const pieces=value.split(/[\n\\/]/);if(pieces.length>1)line=pieces.at(-1);else{
                if(line.length+value.length>120)line='';
                line+=value;
            }
            state.set(e.track,line);
        }
        const text=[...new Set([...state.values()].filter(Boolean))].join('\n');
        if(!rows.length||rows.at(-1).text!==text)rows.push({time,text});
        i=j;
    }
    return rows;
}
// Loudness estimate for automatic MIDI volume (HMP): one pass over the events during the initial scan.
// The SF2 renderer (WASM voices) is very quiet and program dependent, so the model is calibrated on real exports:
// (tables hold power in 0.5 dB steps) note power = (vel/127)^4 * (CC7*CC11/16129)^4 * PK[program][register] (dB, measured at vel 127 / CC 127 / default
// slider), drums use a per-key energy table, a few one-shot programs end early (CAP). Sounding notes are tracked per
// channel (sustain pedal included) and their power is integrated into 0.5 s bins. Level = sqrt(90th percentile of the
// active bins), peak = sqrt(max bin). The constant gain brings the level to HMP_LOUD_TARGET (RMS at the default slider).
const HMP_LOUD_TARGET = 0.18, HMP_LOUD_PEAK = 1.5, HMP_LOUD_CREST = 6.5, HMP_LOUD_MIN_GAIN = 1, HMP_LOUD_MAX_GAIN = 400;
const HMP_LOUD_TAIL = 0.08, HMP_LOUD_KEYS = [36, 48, 60, 72, 84, 96];
const HMP_LOUD_PK = Float64Array.from("80866d72797e74757372757d6566656e686d767862625d6e5d5b5b5a5c5c7474746c697b6f72716f72736563635f697e5a5b5b5b5b5b5454545453744f50595959525a5a5e64516a6a6a68685a5a5e666b6b6b5f6a6a6969697747496162626a5e5e5e5e727c555555535d5c585950555657797879787a776b78785d676852516262614f6a6a6a666360515b5b5c5d585f61635e5f6b5f615d6469755251504c5361686a6b6a61615e5e5e585b6b6866645d5d5a63645c5e546a5c5c5c546b7b534d4c4c51745855505062625d5f5f5f616a575656606c755b5858585857595a685858575c5656565656595252576160666565615e5f5e5d5c6058515d63625e5e545859555555656e6b6e6d7a794c51555b5c5b484b4d504e5e4c526691ffff615e61606d6c615e61606c6c6868616262626d6d6667676754514f4e4e6264636254545249495554545c4a48494e5664605c5956524f68636561615b5a55534f4f52676767746e6554535d5370705d5c5c56505662635a5a625b595b5c555654656362505a4f616056554d48716a676162586a666460604a52525254514d5655596b5a4f65655355544f5d5d54514a616b5e5b5a56565151514f444c5a595858585f534d555455545859595a5a5a7773725a565a494946464646403e3e3e444c555560645c5b5351444b4c4e46454749454552555757545a535564665d5f605f5f4546454948465053544f61625a655c615f5f505e5d5d5e6165656575746264656648465150515063616160625a767862615c6e4f4c4a49495762625c5c5c5c57585756515767566b8872ff484545464646494b4e4d48485150505050507373737373734f4c4a494945626262624c4b616161656a6a474e4f524a735457555559564f5758584f4e434445454545595a5359594d605f5f5b585950505a564c4696897d65535251575f6cb9ff5c5f646b7072657488a1ffc050505153535356575a5c5d5d4b4b4b4b4b4b646463657167797e8593ffffa6a7abadae93595959585859676767696b84706f6f7172705c5c5b5c5c5b4c4c4c4c4c4d4a4c50576481".match(/../g), h => 10 ** (-parseInt(h, 16) / 20));
const HMP_LOUD_DRUM = Float64Array.from("ffffffffffffffffffffffffffffffffffffffffffffffffffffff81666e6758787662484c6a5165524b754b844c514c4b4e4b6c5965646e554e656d5a538a564f5c5a68696b746d696a735e646168686c675f5565714b44ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff".match(/../g), h => 10 ** (-parseInt(h, 16) / 20));
const HMP_LOUD_CAP = {47:0.81,55:0.52,113:0.77,114:0.78,120:0.5,127:0.56};
function hmpLoudnessMeter() {
    const BIN = .5, cc7 = new Float64Array(16).fill(100), cc11 = new Float64Array(16).fill(127), prog = new Uint8Array(16), sus = new Float64Array(16), gain = new Float64Array(16), pedal = new Uint8Array(16);
    const on = new Float64Array(2048), held = new Uint8Array(2048), cap = new Float64Array(2048), at = new Float64Array(2048);
    let bins = new Float64Array(1024), last = 0, power = 0, dirty = true;
    const gch = ch => (cc7[ch] * cc11[ch] / 16129) ** 4;
    for (let c = 0; c < 16; c++) gain[c] = gch(c);
    const add = (t0, t1, p) => { if (!(p > 0) || t1 <= t0) return; for (let k = Math.floor(t0 / BIN); k * BIN < t1; k++) {
        const lo = Math.max(t0, k * BIN), hi = Math.min(t1, (k + 1) * BIN);
        if (hi <= lo) continue;
        if (k >= 2097152) return; if (k >= bins.length) { const n = new Float64Array(Math.max(k + 1, bins.length * 2)); n.set(bins); bins = n; }
        bins[k] += p * (hi - lo) / BIN; } };
    const sum = () => { if (dirty) { power = 0; for (let c = 0; c < 16; c++) power += sus[c] * gain[c]; dirty = false; } return power; };
    const base = (ch, key) => { // note power at vel 127 / CC 127
        if (ch === 9) return HMP_LOUD_DRUM[key];
        const v = HMP_LOUD_PK, o = prog[ch] * 6; let i = 0; while (i < 4 && key > HMP_LOUD_KEYS[i + 1]) i++;
        const a = HMP_LOUD_KEYS[i], f = Math.max(0, Math.min(1, (key - a) / (HMP_LOUD_KEYS[i + 1] - a)));
        return v[o + i] * (1 - f) + v[o + i + 1] * f; };
    const stop = (key, t) => { // note ends (note-off, or pedal released)
        const ch = key >> 7;
        if (cap[key] > 0) add(at[key], Math.min(t + HMP_LOUD_TAIL, at[key] + cap[key]), on[key] * gain[ch]);
        else { sus[ch] -= on[key]; if (sus[ch] < 1e-30) sus[ch] = 0; dirty = true; add(t, t + HMP_LOUD_TAIL, on[key] * gain[ch]); }
        on[key] = 0; held[key] = 0; };
    return {
        event(t, s, a, b) { const type = s >> 4, ch = s & 15; if (t > last) { add(last, t, sum()); last = t; }
            if (type === 11) {
                if (a === 7 || a === 11) { if (a === 7) cc7[ch] = b; else cc11[ch] = b; gain[ch] = gch(ch); dirty = true; }
                else if (a === 64) { const p = b >= 64 ? 1 : 0; if (pedal[ch] && !p) for (let k = ch * 128; k < ch * 128 + 128; k++) if (held[k]) stop(k, t); pedal[ch] = p; }
                else if (a === 120 || a === 123) { for (let k = ch * 128; k < ch * 128 + 128; k++) if (on[k]) stop(k, t); }
                else if (a === 121) { cc7[ch] = 100; cc11[ch] = 127; gain[ch] = gch(ch); pedal[ch] = 0; dirty = true; } }
            else if (type === 12) prog[ch] = a;
            else if (type === 9 && b > 0) { const key = ch * 128 + a; if (on[key]) stop(key, t);
                const p = base(ch, a) * (b / 127) ** 4;
                on[key] = p; held[key] = 0; cap[key] = ch === 9 ? 0.1 : (HMP_LOUD_CAP[prog[ch]] || 0); at[key] = t;
                if (cap[key] > 0) { /* energy added when the note ends */ } else { sus[ch] += p; dirty = true; } }
            else if (type === 8 || type === 9) { const key = ch * 128 + a; if (on[key]) { if (pedal[ch] && !cap[key]) held[key] = 1; else stop(key, t); } } },
        result(duration) {
            const end = Math.max(last, duration || 0) + 2; add(last, end, sum());
            for (let k = 0; k < 2048; k++) if (on[k]) stop(k, end);
            const v = Array.from(bins).filter(x => x > 0).sort((x, y) => x - y);
            if (!v.length) return { loudness: 0, loudnessPeak: 0, hmpGain: 1 };
            const level = Math.sqrt(v[Math.min(v.length - 1, Math.floor(.9 * v.length))]), peak = Math.sqrt(v[v.length - 1]);
            const gain = Math.max(HMP_LOUD_MIN_GAIN, Math.min(HMP_LOUD_MAX_GAIN, HMP_LOUD_TARGET / level, HMP_LOUD_PEAK / (peak * HMP_LOUD_CREST)));
            return { loudness: level, loudnessPeak: peak, hmpGain: Math.round(gain * 100) / 100 };
        } };
}
// Note-on count of every 100 ms of the file (HMP note density / NPS meter).
function hmpOnsetBins() {
    let bins = new Uint32Array(1024), used = 0, inv = 10; const CAP = 1048576, merge = () => { const h = Math.ceil(used / 2); for (let i = 0; i < h; i++) bins[i] = bins[2 * i] + (2 * i + 1 < used ? bins[2 * i + 1] : 0); bins.fill(0, h, used); used = h; inv /= 2; };
    return {
        rate() { return inv; },
        add(t) { let k = t > 0 ? Math.floor(t * inv) : 0; while (k >= CAP) { merge(); k = Math.floor(t * inv); } if (k >= bins.length) { const n = new Uint32Array(Math.max(k + 1, bins.length * 2)); n.set(bins); bins = n; } bins[k]++; if (k >= used) used = k + 1; },
        done(duration) { while (Math.ceil((duration || 0) * inv) + 1 > CAP) merge(); return bins.slice(0, Math.max(1, used, Math.ceil((duration || 0) * inv) + 1)); }
    };
}
async function open(f, w, r, s = 1, mask = 65535, cacheBytes, resume) { return (0, midi_cursor_js_1.midiCursor)(f, w, r, s, mask, cacheBytes, resume); }
self.onmessage = async ({ data: d }) => {
    try {
        if (d.type === 'scanWav') {
            const c = await open(d.file, d.wasm, d.rate, 1, 65535, d.midiCacheBytes);
            const weights = Array(16).fill(0); let count=0;
            for(let e;(e=c.next());){if(e[2]<240)weights[e[2]&15]++;if((++count&65535)===0){post(d.id,{progress:c.progress});await yieldTask();}}
            post(d.id,{result:{duration:c.duration,channels:weights.map((w,i)=>w?i:-1).filter(i=>i>=0),weights}});
        }
        else if (d.type === 'scan') {
            // One pass through the MIDI cursor for metadata and canonical MEV.
            const c = await open(d.file, d.wasm, 22050);
            let count = 0, notes = 0, lyrics = [], weights = Array(16).fill(0); const onset = hmpOnsetBins();
            const loud = hmpLoudnessMeter();
            // Seek index: checkpoints for far seeks in very large files (see seek-index.js); skipped for small files.
            const sk = d.seek !== false && d.file.size >= 64 * 1048576 && c.tracks <= 1024 ? seek_index_js_1.SeekIndexer(c, d.file.size) : null;
            const observed = { get progress(){return c.progress}, get duration(){return c.duration}, next(){
                const e=c.next(); if(!e)return null;
                count++; if(sk)sk.step(e); const s=e[2]; if(s<240)weights[s&15]++;
                if(s>>4===9 && e[4]){notes++;onset.add(e[10]);}
                if(s<240)loud.event(e[10],s,e[3],e[4]);
                if((e[5]===5||e[5]===1)&&lyrics.length<100000)lyrics.push({time:e[10],track:e[1],meta:e[5],order:count,b:Uint8Array.from(c.bytes(e,65536).subarray(0,65536))});
                return e;
            }};
            let packed; const quick = d.file.size > 268435456 && d.quick !== false, QUICK_MS = 20000; let approx = false;
            if(d.prepareMev !== false && !quick) packed = await (0, packed_mev_js_1.packCanonicalMev)(observed, d.wasm, 22050, p => post(d.id,{progress:p,count,notes}), d.file.size>=16*1024*1024);
            else {const q0=Date.now();while(observed.next()){if((count & 65535)===0){post(d.id,{progress:c.progress,count,notes});await yieldTask();if(quick&&Date.now()-q0>QUICK_MS){approx=true;break;}}}}
            finishMidiText(lyrics); const fr = approx ? Math.max(c.progress, 1e-6) : 1;
            post(d.id, { result: { duration: c.duration / fr, approximate: approx, tracks: c.tracks, division: c.division, format: c.format, count: Math.round(count / fr), noteCount: Math.round(notes / fr), onsetBins: onset.done(c.duration), onsetRate: onset.rate(), channels: weights.map((w,i)=>w?i:-1).filter(i=>i>=0), weights, lyrics:embeddedMidiRows(lyrics), lyricEvents:lyrics, ...loud.result(c.duration), ...(sk ? { seek: sk.result(!approx) } : {}) }, packed }, packed ? packed.pages.flat().map(p=>p.buffer) : []);
        }
        else if (d.type === 'seekIndex') {
            // Background checkpoint build for the part of a very large file the quick scan did not reach (cancel = terminate this worker).
            const c = await open(d.file, d.wasm, 22050, 1, 65535, 16 * 1048576, d.resume || undefined);
            const sk = seek_index_js_1.SeekIndexer(c, d.file.size, d.resume || null);
            for (let e, n = 0; (e = c.next()); ) { sk.step(e); if ((++n & 1048575) === 0) { post(d.id, { progress: c.progress, seekCps: sk.drain(), covered: sk.secs }); await yieldTask(); } }
            post(d.id, { result: { seekCps: sk.drain(), done: true, duration: c.duration } });
        }
        else if (d.type === 'density') {
            // Lazy note-on histogram for scans cached before onsetBins existed: one pass, note-ons only.
            const c = await open(d.file, d.wasm, 22050), onset = hmpOnsetBins();
            for (let e, n = 0; (e = c.next()); ) { if ((e[2] >> 4) === 9 && e[4]) onset.add(e[10]); if ((++n & 65535) === 0) { post(d.id, { progress: c.progress }); await yieldTask(); } }
            post(d.id, { onsetBins: onset.done(c.duration), onsetRate: onset.rate() });
        }
        else if (d.type === 'pack') {
            const raw = await open(d.file, d.wasm, 22050);
            const packed = await (0, packed_mev_js_1.packCanonicalMev)(raw, d.wasm, 22050, progress=>post(d.id,{progress}), d.file.size>=16*1024*1024);
            post(d.id,{packed},packed.pages.flat().map(p=>p.buffer));
        }
        else if (d.type === 'visualInit') {
            file = d.file;
            wasm = d.wasm;
            rate = d.rate;
            cursor = await open(file, wasm, rate);
            input = { current: cursor.next(), next: () => cursor.next() };
            visual = new large_visual_js_1.LargeVisual();
            post(d.id, { ready: true });
        }
        else if (d.type === 'visual') {
            const origin = d.reverse ? Math.max(0, d.duration - d.end) : d.start;
            const first = Math.max(0, !d.reverse && Number.isSafeInteger(d.firstFrame) ? d.firstFrame : Math.floor(origin * 100 + 1e-7));
            const last = first + Math.min(d.reverse ? large_visual_js_1.HISTORY_FRAMES - 1 : 499, Math.max(0, !d.reverse && Number.isSafeInteger(d.frameCount) ? d.frameCount - 1 : Math.ceil((d.end - d.start) * 100)));
            // Forward gaps can be consumed from the current cursor; only old history needs a restart.
            // Restart unless the requested start is still inside the contiguous, unevicted history.
            if (first < visual.lowest()) {
                cursor = await open(file, wasm, rate);
                input = { current: cursor.next(), next: () => cursor.next() };
                visual = new large_visual_js_1.LargeVisual();
            }
            let seen = 0;
            for (let i = visual.next; i <= last; i++) {
                while (input.current && input.current[10] <= i / 100) {
                    visual.event(input.current);
                    input.current = input.next();
                    if (!input.current) visual.held.fill(0);
                    if ((++seen & 65535) === 0)
                        await yieldTask();
                }
                if (i >= first)
                    visual.snapshot(i);
                else
                    visual.next = i + 1;
            }
            const result = d.reverse ? visual.window(first, last, d.mirror) : visual.packedWindow(first, last, d.mirror);
            result.start = first / 100;
            result.end = (last + 1) / 100;
            result.counts = Float64Array.from({ length: last - first + 1 }, (_, j) => visual.counts[(first + j) % large_visual_js_1.HISTORY_FRAMES]);
            if (d.reverse) {
                for (const r of result.runs) {
                    const start = d.duration - r.end;
                    r.end = d.duration - r.start;
                    r.start = start;
                }
                const start = d.duration - result.end;
                result.end = d.duration - result.start;
                result.start = start;
                result.counts.reverse();
                for (let j = 0; j < result.counts.length; j++)
                    result.counts[j] = Math.max(0, (d.noteCount || 0) - result.counts[j]);
                result.count = result.counts[0];
            }
            post(d.id, { result }, result.packedRuns ? [result.counts.buffer, result.packedRuns.buffer] : [result.counts.buffer]);
        }
        else if (d.type === 'externalInit') {
            rate = d.rate;
            if(!d.packed)throw Error("Canonical MEV required");
            cursor = (0, packed_mev_js_1.openPackedMev)(d.packed, d.packed.rate, 1);
            externalState = new mev_cursor_js_1.MevState();
            input = { current: cursor.next(), next: () => cursor.next() };
            let seen = 0;
            while (input.current && input.current[10] < d.position) {
                const e = input.current;
                externalState.accept(e[2], e[3], e[4]);
                input.current = input.next();
                if ((++seen & 65535) === 0) {
                    post(d.id, { progress: cursor.progress });
                    await yieldTask();
                }
            }
            const state = externalState.playbackSnapshot();
            post(d.id, { state, nextTime: input.current?.[10] ?? Infinity }, [state.buffer]);
        }
        else if (d.type === 'externalPull') {
            const max = Math.min(8192, Math.max(1, d.limit || 8192)), records = new Float64Array(max * 2);
            let n = 0;
            while (input.current && n < max && input.current[10] <= d.end) {
                const e = input.current;
                if (e[2] < 240) {
                    records[2 * n] = e[10];
                    records[2 * n + 1] = e[2] | (e[3] << 8) | (e[4] << 16);
                    n++;
                }
                input.current = input.next();
            }
            const result = records.subarray(0, 2 * n);
            post(d.id, { result, nextTime: input.current?.[10] ?? Infinity }, [records.buffer]);
        }
        else if (d.type === 'load') {
            rate = d.rate; let seeked = false;
            if (d.mode === 'pcm') {
                if (d.packed || !d.file) throw Error('Direct WAV requires MIDI, never MEV');
                // Original HMP Cubeview.cpp getmidieventacc: direct MIDI events, no MEV reducer.
                // Keep full raw event timing and ordering, including note-off release velocities.
                const mask = d.channels.reduce((m,ch)=>m|(1<<ch),0);
                seeked = !!d.seek;
                try { cursor = await open(d.file, d.wasm, rate, d.speed, mask, d.midiCacheBytes, d.seek || undefined); }
                catch (x) { if (!d.seek) throw x; seeked = false; cursor = await open(d.file, d.wasm, rate, d.speed, mask, d.midiCacheBytes); }
            } else {
                if(!d.packed || d.file)throw Error('MEV WAV requires existing MEV, never MIDI');
                cursor = (0, packed_mev_js_1.openPackedMev)(d.packed, rate, d.speed);
            }
            renderChannels = [...d.channels].sort((a,b)=>a-b); stream = await (0, render_core_js_1.createChannelStream)({...d,voiceBudget:d.packed?.compressed?256:2048});
            offset = Math.floor(d.position / d.speed * rate);
            if (seeked) (0, seek_index_js_1.emitSeekState)(d.seek.st, r => stream.restoreRecord(r));
            remaining = Math.max(1, (d.mode === 'pcm' && rate === 22050 && d.speed === 1 ? Math.round(d.duration * rate) : Math.ceil(d.duration / d.speed * rate)) - offset);
            input = { current: cursor.next(), next: () => cursor.next() };
            let seen = 0;
            while (input.current && input.current[9] < offset) {
                stream.restoreRecord(input.current);
                input.current = input.next();
                if ((++seen & 65535) === 0)
                    await yieldTask();
            }
            stream.finishRestore();
            post(d.id, { ready: true, remaining });
        }
        else if (d.type === 'chunk') {
            const n = Math.min(d.length, remaining);
            if(d.separate){const parts=stream.renderCursor(input,n,offset,true);remaining-=n;post(d.id,{parts,channels:renderChannels,remaining},parts.map(p=>p.buffer));}
            else {const result=stream.renderCursor(input,n,offset);remaining-=n;post(d.id,{result,remaining},[result.buffer]);}
        }
    }
    catch (e) {
        post(d.id, { error: String(e.stack || e), message: String(e && e.message || e) });
    }
};

},"./packed-mev.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.packCanonicalMev = packCanonicalMev;
exports.openPackedMev = openPackedMev;
const mev_cursor_js_1 = require("./mev-cursor.js");
// Separate immutable pages per channel plus a common key-signature stream.
// A third word retains the original global ordering for simultaneous events.
async function packCanonicalMev(raw, wasm, rate, progress = () => { }, compressed = false) {
    const c = compressed ? await (0, mev_cursor_js_1.mevCursor)(raw, wasm, rate) : raw, size = 8192, pages = Array.from({ length: 17 }, () => []), buffers = Array.from({ length: 17 }, () => new Uint32Array(size * 3 + 2)), used = new Uint32Array(17), base = new Float64Array(17);
    let total = 0, e;
    while ((e = c.next())) {
        if(e[2]>=240&&e[5]!==89&&e[5]!==257)continue;
        // Positions are 64-bit capable: every page starts with its base (lo, hi words), events store a 32-bit delta.
        if (!(e[9] >= 0) || !(e[9] <= 9007199254740991) || !(e[0] <= 9007199254740991))
            throw Error(e[9] >= 0 ? 'MEV index exceeds limit' : 'MEV index invalid position');
        if (total >= 0xffffffff)
            throw Error('MEV event count exceeds limit');
        const meta=e[5]===89||e[5]===257,k=meta?16:e[2]&15,w=meta?((e[5]===257?0xc0000000:0x80000000)|(e[11]&255)): e[2] | (e[3] << 8) | (e[4] << 16);
        let b = buffers[k], i = used[k] * 3 + 2, d = e[9] - base[k];
        if (used[k] === 0 || !(d >= 0 && d <= 0xffffffff)) {
            if (used[k]) {
                pages[k].push(b.slice(0, i));
                b = buffers[k] = new Uint32Array(size * 3 + 2);
                used[k] = 0;
                i = 2;
            }
            const p = Math.floor(e[9]);
            base[k] = p;
            b[0] = p >>> 0;
            b[1] = (p - (p >>> 0)) / 4294967296;
            d = 0;
        }
        b[i] = d;
        b[i + 1] = w;
        b[i + 2] = total++;
        if (++used[k] === size) {
            pages[k].push(b);
            buffers[k] = new Uint32Array(size * 3 + 2);
            used[k] = 0;
        }
        if ((total & 65535) === 0) {
            progress(c.progress);
            await new Promise(r => setTimeout(r, 0));
        }
    }
    // End of song (last End of Track): All Notes Off on every channel with events, as players do.
    { let last = 0; for (let k = 0; k < 17; k++) { let b, n, bs; if (used[k]) { b = buffers[k]; n = used[k]; bs = base[k]; } else { b = pages[k][pages[k].length - 1]; n = b ? (b.length - 2) / 3 : 0; bs = b ? b[0] + b[1] * 4294967296 : 0; } if (n) last = Math.max(last, bs + b[(n - 1) * 3 + 2]); }
      const at = Math.max(last, Math.round((Number(c.duration) || 0) * rate));
      if (!(at <= 9007199254740991)) throw Error('MEV index exceeds limit');
      for (let k = 0; k < 16; k++) if (used[k] || pages[k].length) { let b = buffers[k], i = used[k] * 3 + 2, d = at - base[k];
        if (used[k] === 0 || !(d >= 0 && d <= 0xffffffff)) { if (used[k]) { pages[k].push(b.slice(0, i)); b = buffers[k] = new Uint32Array(size * 3 + 2); used[k] = 0; i = 2; } base[k] = at; b[0] = at >>> 0; b[1] = (at - (at >>> 0)) / 4294967296; d = 0; }
        b[i] = d; b[i + 1] = 0xb0 | k | (123 << 8); b[i + 2] = total++; if (++used[k] === size) { pages[k].push(b); buffers[k] = new Uint32Array(size * 3 + 2); used[k] = 0; } } }
    for (let k = 0; k < 17; k++)
        if (used[k])
            pages[k].push(buffers[k].slice(0, used[k] * 3 + 2));
    progress(1);
    return { rate, total, pages, compressed, ver: 2 };
}
function openPackedMev(packed, rate, speed) { if (!(rate > 0 && speed > 0))
    throw Error('Invalid PCM clock'); if (packed.ver !== 2)
    throw Error('Unsupported MEV index'); const r = new Float64Array(12), streams = packed.pages.filter(a => a.length).map(a => ({ a, p: 0, i: 2, b: a[0], base: a[0][0] + a[0][1] * 4294967296, q: a[0][4] })); const scale = rate / (packed.rate * speed); return { next() { let best = null, seq = Infinity; for (const s of streams) {
        if (s.q < seq) {
            seq = s.q;
            best = s;
        }
    } if (!best)
        return null; const b = best.b, sample = best.base + b[best.i], w = b[best.i + 1]; best.i += 3; if (best.i === b.length) {
        const nb = best.a[++best.p];
        if (nb) { best.b = nb; best.i = 2; best.base = nb[0] + nb[1] * 4294967296; best.q = nb[4]; }
        else { best.b = null; best.q = Infinity; }
    } else best.q = b[best.i + 2]; r[9] = Math.floor(sample * scale); r[10] = r[9] / rate; if (w >>> 31) {
        r[2] = 255;
        r[5] = w & 0x40000000 ? 257 : 89;
        r[11] = (w << 24) >> 24;
        r[3] = r[4] = 0;
    }
    else {
        r[2] = w & 255;
        r[3] = (w >>> 8) & 127;
        r[4] = (w >>> 16) & 127;
        r[5] = 256;
        r[11] = 0;
    } return r; } }; }

},"./mev-cursor.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MevState = void 0;
exports.mevCursor = hmpEventCursor;
exports.hmpEventCursor = hmpEventCursor;
const wasm_engine_js_1 = require("./wasm-engine.js");
// Fixed controller state, matching the HMP 300 ms recovery snapshots.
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
class MevState {
    constructor() { this.cc = new Int16Array(2048).fill(-1); this.program = new Uint8Array(16); this.bend = new Uint16Array(16).fill(8192); this.pitchState=Array.from({length:16},()=>new HmpPitchState()); }
    accept(s, a, b) { const ch = s & 15; switch (s >> 4) {
        case 11:
            this.cc[ch * 128 + a] = b; this.pitchState[ch].control(a,b);
            break;
        case 12:
            this.program[ch] = a;
            break;
        case 14:
            this.bend[ch] = b * 128 + a; this.pitchState[ch].wheelEvent(a,b);
            break;
    } }
    playbackSnapshot() { const words=[]; const cc=(ch,a,b)=>words.push((176|ch)|(a<<8)|(b<<16));
        for(let ch=0;ch<16;ch++){const p=this.pitchState[ch];
            // Reset comes before restored CCs, and the RPN data entry must follow selection.
            if(this.cc[ch*128+121]>=0)cc(ch,121,0);
            for(let a=0;a<128;a++){const b=this.cc[ch*128+a];if(b>=0&&![6,38,96,97,98,99,100,101,120,121,123].includes(a))cc(ch,a,b);}
            cc(ch,101,0);cc(ch,100,0);cc(ch,6,p.semitones);cc(ch,38,p.cents);cc(ch,101,0);cc(ch,100,1);cc(ch,6,p.fine>>7);cc(ch,38,p.fine&127);cc(ch,101,0);cc(ch,100,2);cc(ch,6,p.coarse);
            if(p.nrpn){cc(ch,99,p.nrpnMSB);cc(ch,98,p.nrpnLSB);}else{cc(ch,101,p.rpnMSB);cc(ch,100,p.rpnLSB);}
            words.push((192|ch)|(this.program[ch]<<8));const w=p.wheel+8192;words.push((224|ch)|((w&127)<<8)|((w>>7)<<16));
        }return Uint32Array.from(words);}
    snapshot() { const words = new Uint32Array(2080); let n = 0; for (let ch = 0; ch < 16; ch++) {
        for (let a = 0; a < 128; a++) {
            const b = this.cc[ch * 128 + a];
            if (b >= 0)
                words[n++] = (176 | ch) | (a << 8) | (b << 16);
        }
        words[n++] = (192 | ch) | (this.program[ch] << 8);
        words[n++] = (224 | ch) | ((this.bend[ch] & 127) << 8) | ((this.bend[ch] >> 7) << 16);
    } return words.subarray(0, n); }
}
exports.MevState = MevState;
// Notes are reduced in WASM; controls pass through before the sorted notes.
async function hmpEventCursor(raw, wasm, rate, { snapshots = false } = {}) {
    const m = await (0, wasm_engine_js_1.engine)(wasm), out = m.alloc(4096 * 4), words = m.u32(out, 4096), record = new Float64Array(12), state = new MevState();
    let input = raw.next(), block = -1, stamp = 0, n = 0, i = 0, done = false, epoch = 0, snapshot = null, si = 0;
    // Preserve changes of gate state within a 10 ms block. The old reducer discarded
    // Note On whenever the same key had Note Off in that block.
    const lastType=new Int8Array(2048).fill(-1),lastWord=new Uint32Array(2048), touched=[], transitions=new Map();let extra=[], ei=0;
    function remember(s,k,v){const key=(s&15)*128+k,on=(s>>4===9&&v>0)?1:0,w=(on?144:128)|(s&15)|(k<<8)|(v<<16),last=lastType[key];if(last<0){touched.push(key);lastType[key]=on;lastWord[key]=w;return;}let q=transitions.get(key);if(last!==on){if(!q)transitions.set(key,q=[lastWord[key]]);q.push(w);lastType[key]=on;lastWord[key]=w;}else if(v>((lastWord[key]>>>16)&127)){lastWord[key]=w;if(q)q[q.length-1]=w;}}

    record[5] = 256;
    m.x.mev_block_reset();
    const blockOf = s => Math.max(0, Math.ceil(s * 100 / rate) - 1);
    function drain() { const count=m.x.mev_block_flush(out); n=0;i=0;extra=[];ei=0;for(let j=0;j<count;j++){const w=words[j],k=(w&15)*128+((w>>>8)&127);if(!transitions.has(k))words[n++]=w;}for(const q of transitions.values())for(const w of q)extra.push(w);for(const k of touched)lastType[k]=-1;touched.length=0;transitions.clear(); }
    function word(w) { record[5] = 256; record[2] = w & 255; record[3] = w >> 8 & 127; record[4] = w >> 16 & 127; record[9] = stamp; record[10] = stamp / rate; return record; }
    return { get progress() { return raw.progress; }, get duration() { return raw.duration; }, next() { for (;;) {
            if (snapshot && si < snapshot.length)
                return word(snapshot[si++]);
            if (i < n)
                return word(words[i++]);
            if(ei<extra.length)return word(extra[ei++]);
            if (done)
                return null;
            if (!input) {
                done = true;
                continue;
            }
            const b = blockOf(input[9]);
            if (b !== block) {
                if (block >= 0) {
                    drain();
                    block = -1;
                    if (n || extra.length)
                        continue;
                }
                block = b;
                stamp = Math.floor(Math.floor(Math.floor(block * rate / 100) * 1000 / rate) * rate / 1000);
                const ep = Math.floor(block / 30);
                if (snapshots && ep !== epoch) {
                    epoch = ep;
                    snapshot = state.snapshot();
                    si = 0;
                    continue;
                }
            }
            const s = input[2];
            if (s >= 128 && s < 160) {
                remember(s,input[3],input[4]);m.x.mev_block_note(s, input[3], input[4]);
                input = raw.next();
                continue;
            }
            if ((s >= 160 && s < 240)||input[5]===89||input[5]===257) {
                record.set(input);
                record[9] = stamp;
                record[10] = stamp / rate;
                if (s < 240)
                    state.accept(s, input[3], input[4]);
                input = raw.next();
                return record;
            }
            input = raw.next();
        } } };
}

},"./wasm-engine.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.engine = engine;
async function engine(bytes) { let x; const imports = { math: { pow: Math.pow, sin: Math.sin, log10: Math.log10 }, env: { memset: (p, v, n) => { new Uint8Array(x.memory.buffer, p, n).fill(v); return p; } } }; x = (await WebAssembly.instantiate(bytes, imports)).instance.exports; let end = x.heap_base(); return { x, alloc(n) { const p = Math.ceil(end / 8) * 8; end = p + n; const missing = end - x.memory.buffer.byteLength; if (missing > 0)
        x.memory.grow(Math.ceil(missing / 65536)); return p; }, f64(p, n) { return new Float64Array(x.memory.buffer, p, n); }, u32(p, n) { return new Uint32Array(x.memory.buffer, p, n); }, u8(p, n) { return new Uint8Array(x.memory.buffer, p, n); } }; }

},"./midi-cursor.js":function(module,exports,require){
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
function pagedMidiCursor(file,rate,speed,channelMask,exactClock,cacheBytes=configuredMidiCacheBytes(),resume=null){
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
    function advance(t){try{return advanceEvent(t);}catch(e){if(t.clamped&&/^(Truncated MIDI|Invalid MIDI VLQ)/.test(e.message)){t.p=t.end;return false;}throw e;}}function advanceEvent(t){if(t.p>=t.end)return false;const before=t.p;t.q=before;t.k=t.tick;t.r=t.run;t.tick+=vl(t);let s=take(t);if(s<128){if(!t.run)throw Error('Invalid MIDI running status');t.p--;s=t.run;}else if(s<240)t.run=s;
        t.s=s;t.a=t.b=t.len=t.off=t.tempo=0;t.meta=256;
        if(s===255||s===240||s===247){if(s===255)t.meta=take(t);const len=vl(t);t.off=t.p;t.len=len;if(t.p+len>t.end)throw Error('Truncated MIDI payload');if(t.meta===81&&len===3)t.tempo=be(t.p,3);t.p+=len;}
        else if(s>=128&&s<240){t.a=take(t);if((s>>4)!==12&&(s>>4)!==13)t.b=take(t);if(t.a>127||t.b>127)throw Error('Invalid MIDI channel data');}
        else throw Error('Unsupported MIDI status '+s);
        consumed+=t.p-before;t.page=null;t.pageIndex=-1;return true;}
    const rmap=resume?new Map(Array.from({length:resume.tr.length/4},(_,i)=>[resume.tr[i*4],i])):null;if(resume)consumed=resume.used;
    let pos=8+header;for(let id=0;id<tracks;id++){if(pos+8>size||be(pos,4)!==0x4d54726b){if(id)break;throw Error('Missing MIDI track');}let n=be(pos+4,4);pos+=8;const clamped=pos+n>size;if(clamped)n=size-pos;total+=n;const t={id,p:pos,end:pos+n,clamped,tick:0,run:0,page:null,pageIndex:-1};if(rmap){const i=rmap.get(id);if(i===undefined){pos+=n;continue;}t.p=resume.tr[i*4+1];t.tick=resume.tr[i*4+2];t.run=resume.tr[i*4+3];}if(advance(t))push(t);pos+=n;}
    let last=0,next=0,sample=0,clockBase=0,period=rate*60/(division*120*speed),time=0;const record=new Float64Array(12),decoder=new TextDecoder();
    // Resume from a seek-index checkpoint: tick-domain position -> this cursor's own rate/speed clock.
    if(resume){last=resume.last;if(division&32768){time=resume.secs;sample=Math.floor(time*rate/speed);}else{period=rate*resume.tempo/(division*1e6*speed);next=resume.secs*rate/speed;sample=Math.floor(next+1e-8);}}
    return {tracks,division,format,snapshot(){const tr=new Float64Array(heap.length*4);let pend=0;for(let i=0;i<heap.length;i++){const t=heap[i];tr[i*4]=t.id;tr[i*4+1]=t.q;tr[i*4+2]=t.k;tr[i*4+3]=t.r;pend+=t.p-t.q;}return {tr,last,used:consumed-pend};},get consumed(){return consumed;},get progress(){return heap.length?Math.min(1,consumed/Math.max(1,total)):1;},get duration(){return (sample+clockBase)/rate;},get pageStats(){return {capacity:MIDI_PAGE_SIZE*pageCount,highWater,reads,tracks};},bytes,byteChunks(r){return chunks(r[6],r[7]);},text(r){return decoder.decode(bytes(r));},next(){while(heap.length){const t=heap[0],s=t.s,tick=t.tick;record[0]=tick;record[1]=t.id;record[2]=s;record[3]=t.a;record[4]=t.b;record[5]=t.meta;record[6]=t.off;record[7]=t.len;record[8]=t.tempo;record[11]=t.meta===89&&t.len>=2?(byte(t.off)<<24)>>24:0;if(s===240||s===247){const mode=hmpResetMode(s,bytes(record,16));if(mode){record[5]=257;record[11]=mode;}}
        if(advance(t))down();else{const z=heap.pop();if(heap.length){heap[0]=z;down();}}
        if(s<240&&!(channelMask&(1<<(s&15))))continue;
        const gap=tick-last;if(division&32768){time+=gap/((fps===29?30000/1001:fps)*(division&255));sample=Math.floor(time*rate/speed);}else if(gap>0){next+=gap*period;sample=Math.floor(next+1e-8);}
        last=tick;record[9]=sample+clockBase;record[10]=record[9]/rate;if(record[5]===81&&record[8]>0)period=rate*60/(division*(60000000 / record[8])*speed);return record;
    }return null;}};
}

async function midiCursor(buffer, wasm, rate = 44100, speed = 1, channelMask = 65535, cacheBytes = configuredMidiCacheBytes(), resume = null) {
    if (typeof buffer?.size === "number" && (typeof FileReaderSync === "function" || typeof buffer.readAt === "function")) return pagedMidiCursor(buffer,rate,speed,channelMask,true,cacheBytes,resume);
    if(typeof buffer?.size === "number") throw Error("Paged MIDI requires a dedicated worker");
    if(resume)throw Error("Seek resume needs a paged MIDI source");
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
    let clockBase = 0; let last = 0, next = 0, sample = 0, period = rate * 60 / (division * 120 * speed), t = 0, idx = 0, n = 0, done = false;
    return { tracks, division, format, get progress() { return Math.min(1, m.x.midi_progress() / Math.max(1, bytes)); }, get duration() { return (sample + clockBase) / rate; }, bytes(r) { return m.u8(p + r[6], r[7]); }, text(r) { return decoder.decode(m.u8(p + r[6], Math.min(r[7], 65536))); }, next() { if (done)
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
            for (let clockTick = 0; clockTick < gap; clockTick++) { sample = Math.max(sample + 1, Math.trunc(next)); next += period; if (next > 300000) { next -= 200000; sample -= 200000; clockBase += 200000; } }
        } last = tick; record[9] = sample + clockBase; record[10] = (sample + clockBase) / rate; record[11] = 0; if (record[5] === 81 && record[8] > 0)
            period = rate * 60 / (division * (60000000 / record[8]) * speed); if (record[5] === 89 && record[7] >= 2)
            record[11] = (m.u8(p + record[6], 1)[0] << 24) >> 24; if(record[2]===240||record[2]===247){const mode=hmpResetMode(record[2],m.u8(p+record[6],Math.min(record[7],16)));if(mode){record[5]=257;record[11]=mode;}}return record; } };
}

},"./large-visual.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LargeVisual = void 0;
// Circular key history of HISTORY_FRAMES frames at 100 frames/s (15 s = the largest 3D Fall display time).
// The cursor is owned by the visual worker.
const HISTORY_FRAMES = 1500;
exports.HISTORY_FRAMES = HISTORY_FRAMES;
class LargeVisual {
    constructor() { this.frames = new Uint16Array(HISTORY_FRAMES * 2064); this.counts = new Float64Array(HISTORY_FRAMES); this.tags = new Float64Array(HISTORY_FRAMES).fill(-1); this.low = 0; this.prev = -2; this.held = new Uint16Array(2048); this.bend = new Int16Array(16); this.bendValue = new Int16Array(16); this.range = new Uint16Array(16).fill(256); this.next = 0; this.count = 0; }
    event(e) { const s = e[2], type = s >> 4, c = s & 15, a = e[3], b = e[4], k = c * 128 + a; if (type === 9 && b) {
        this.count++;
        this.held[k] = e[1] + 1;
    }
    else if (type === 8 || type === 9)
        this.held[k] = 0;
    else if (type === 14) {
        this.bendValue[c] = b * 128 + a - 8192;
        this.bend[c] = Math.trunc(this.bendValue[c] * this.range[c] / 256 / 4096);
    }
    else if (type === 11) {
        if (a === 6)
            this.range[c] = (b << 7) | (this.range[c] & 127);
        if (a === 38)
            this.range[c] = (this.range[c] & 16256) | b;
        if (a === 120 || a === 123)
            this.held.fill(0, c * 128, c * 128 + 128);
        if (a === 121)
            this.range[c] = 256;
    } }
    // lowest(): first frame that is still in the ring AND part of the current contiguous run of snapshots.
    lowest() { return Math.max(this.low, this.next - HISTORY_FRAMES); }
    snapshot(i) { if (this.prev !== i - 1) this.low = i; this.prev = i; const slot = i % HISTORY_FRAMES, row = this.frames.subarray(slot * 2064, (slot + 1) * 2064); row.set(this.held); for (let c = 0; c < 16; c++)
        row[2048 + c] = this.bend[c] + 32768; this.counts[slot] = this.count; this.tags[slot] = i; this.next = i + 1; }
    packedWindow(first,last,mirror=false) {
        let data=new Int32Array(5*4096),used=0;const prev=new Uint32Array(2048),begins=new Float64Array(2048);
        const finish=(k,i)=>{const v=prev[k];if(!v)return;if(used+5>data.length){const n=new Int32Array(data.length*2);n.set(data);data=n;}data[used++]=begins[k]-first;data[used++]=i-first;data[used++]=k>>7;data[used++]=(mirror?127-(k&127):k&127)+(v>>>16)-32768;data[used++]=(v&65535)-1;};
        for(let i=first;i<=last;i++){const slot=i%HISTORY_FRAMES;if(this.tags[slot]!==i)continue;const row=this.frames.subarray(slot*2064,(slot+1)*2064);for(let k=0;k<2048;k++){const v=row[k]?((row[2048+(k>>7)]<<16)|row[k])>>>0:0;if(v!==prev[k]){finish(k,i);prev[k]=v;begins[k]=i;}}}
        for(let k=0;k<2048;k++)finish(k,last+1);
        return {packedRuns:data.slice(0,used),count:this.counts[first%HISTORY_FRAMES],first,last,overflow:false};
    }
    window(first, last, mirror = false, limit = Infinity) { const runs = [], prev = new Uint32Array(2048), begins = new Uint32Array(2048); let overflow = false; const finish = (k, i) => { if (!prev[k] || runs.length >= limit) {
        if (prev[k])
            overflow = true;
        return;
    } const track = (prev[k] & 65535) - 1, shift = (prev[k] >>> 16) - 32768, ch = k >> 7, key = (mirror ? 127 - (k & 127) : k & 127) + shift; runs.push({ start: begins[k] / 100, end: i / 100, ch, key, track }); }; for (let i = first; i <= last; i++) {
        const slot = i % HISTORY_FRAMES;
        if (this.tags[slot] !== i)
            continue;
        const row = this.frames.subarray(slot * 2064, (slot + 1) * 2064);
        for (let k = 0; k < 2048; k++) {
            const value = row[k] ? ((row[2048 + (k >> 7)] << 16) | row[k]) >>> 0 : 0;
            if (value !== prev[k]) {
                finish(k, i);
                prev[k] = value;
                begins[k] = i;
            }
        }
    } for (let k = 0; k < 2048; k++)
        finish(k, last + 1); return { runs, count: this.counts[first % HISTORY_FRAMES], overflow, first, last }; }
}
exports.LargeVisual = LargeVisual;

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
exports.HmpPitchState = HmpPitchState;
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
                render(Math.min(length, Math.max(at, numeric ? Math.max(0, e[9] - offset) : Math.max(0, e.sample ?? Math.floor(e.time / speed * rate)))), result, base);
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
    channels = [...channels].sort((a,b)=>a-b);
    const states = channels.map(channel), byChannel = new Map(channels.map((ch, i) => [ch, states[i]])), one = [null], empty = [];
    let cursor = 0, songEnded = false;
    const scratch = new Float64Array(0);
    // Safety net: when the last event (final End of Track) has passed, release every channel.
    const endOfSong = (sample, end, parts, offset) => { if (songEnded) return; songEnded = true; const r = new Float64Array(12); r[5] = 256; r[3] = 123; r[9] = Math.max(sample, offset + cursor); r[10] = r[9] / rate; for (const [ch, state] of byChannel) { r[2] = 176 | ch; one[0] = r; state.process(one, end, parts.get(state), cursor, false, offset); } one[0] = null; };
    return { restoreRecord(e) { one[0] = e; const target = (e[5] === 89||e[5]===257) ? states : [byChannel.get(e[2] & 15)]; for (const state of target)
            state?.process(one, 0, scratch, 0, false, Infinity); }, finishRestore() { for (const state of states)
            state.discardRestoredReleases(); }, renderCursor(input, length, offset = 0, separate = false) { const result = separate ? null : new Float64Array(length*stride), end = cursor + length, parts = states.map(()=>new Float64Array(length*stride)), partByState = new Map(states.map((s,i)=>[s,parts[i]])); while (input.current && input.current[9] < offset + end) {
            const e = input.current;
            one[0] = e;
            if (e[5] === 89||e[5]===257) {
                for (const state of states)
                    state.process(one, end, partByState.get(state), cursor, false, offset);
            }
            else if (e[2] < 240)
                { const state=byChannel.get(e[2] & 15); if(state)state.process(one,end,partByState.get(state),cursor,false,offset); }
            input.current = input.next();
            if (!input.current) endOfSong(e[9], end, partByState, offset);
        } if (!input.current) endOfSong(offset + cursor, end, partByState, offset); for (const state of states) { const part=partByState.get(state); state.process(empty, end, part, cursor); if(!separate)for(let j=0;j<length*stride;j++)result[j]+=part[j]; } cursor = end; return separate ? parts : result; }, restorePrefix(events, final = true) { if (cursor !== 0)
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

},"./seek-index.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SeekTracker = SeekTracker;
exports.emitSeekState = emitSeekState;
const render_core_js_1 = require("./render-core.js");
// Seek index (checkpoint) support. A checkpoint is the exact reading position of every track plus the small playback state that the render
// stream would have after replaying every earlier event: the tracker below mirrors the per-channel state machine of render-core's process()
// (bank/program, controllers, pitch bend/RPN, pedal, held and pedal-sustained notes). emitSeekState() turns a saved state back into a short
// list of synthetic events for stream.restoreRecord(), so a far seek replays only the bytes after the nearest checkpoint, not the whole file.
// Approximations (documented): sostenuto-held voices, CC126 mono mode and stacked same-key voices beyond 4 are not reproduced.
// Voices: up to STACK same-key voices per key and kind (down / pedal-sustained), each (velocity | soft<<7, preset context); VS ints per saved voice.
const NF = 28, KEYS = 2048, STACK = 4, MAX_SAVED_VOICES = 512, VS = 4;
// per-channel field layout
const MSB = 0, LSB = 1, PCM = 2, PCL = 3, PROG = 4, VOL = 5, EXPR = 6, PAN = 7, MOD = 8, PRESS = 9, REV = 10, CHO = 11, HASNOTE = 12, PCSEEN = 13, PCAFTER = 14, PEDAL = 15, SOFT = 16, SOST = 17,
    WHEEL = 18, SEMI = 19, CENTS = 20, FINE = 21, COARSE = 22, RPNM = 23, RPNL = 24, NRPN = 25, NRPNM = 26, NRPNL = 27;
function SeekTracker(division) {
    const smpte = !!(division & 32768), fps = 256 - (division >> 8), tickSecs = smpte ? 1 / ((fps === 29 ? 30000 / 1001 : fps) * (division & 255)) : 0, tempoScale = 1 / (division * 1e6);
    let secs = 0, lastTick = 0, tempo = 500000, rst = 0, ks = null;
    const F = new Int32Array(16 * NF), pit = Array.from({ length: 16 }, () => new render_core_js_1.HmpPitchState());
    const dn = new Uint8Array(KEYS), sn = new Uint8Array(KEYS), dvv = new Uint8Array(KEYS * STACK), svv = new Uint8Array(KEYS * STACK), dcx = new Int32Array(KEYS * STACK), scx = new Int32Array(KEYS * STACK);
    // preset context of a voice = the bank/program in force when its note started (the render stream picks the sample at note-on)
    const ctxOf = o => (F[o + PCM] << 14) | (F[o + PCL] << 7) | F[o + PROG];
    const add = (n, vv, cx, k, v, x) => { let m = n[k]; if (m === STACK) { vv.copyWithin(k * STACK, k * STACK + 1, k * STACK + STACK); cx.copyWithin(k * STACK, k * STACK + 1, k * STACK + STACK); m--; } vv[k * STACK + m] = v; cx[k * STACK + m] = x; n[k] = m + 1; };
    for (let c = 0; c < 16; c++) { F[c * NF + VOL] = 100 << 7; F[c * NF + EXPR] = 127; F[c * NF + PAN] = 64; }
    const clearVoices = c => { dn.fill(0, c << 7, (c << 7) + 128); sn.fill(0, c << 7, (c << 7) + 128); };
    const releasePending = c => sn.fill(0, c << 7, (c << 7) + 128);
    const sustain = k => { for (let q = 0; q < dn[k]; q++) add(sn, svv, scx, k, dvv[k * STACK + q], dcx[k * STACK + q]); dn[k] = 0; };
    const allNotesOff = c => { const o = c * NF; for (let k = c << 7, e = k + 128; k < e; k++) if (dn[k]) { if (F[o + PEDAL]) sustain(k); else dn[k] = 0; } if (!F[o + PEDAL]) releasePending(c); };
    const noteOff = (c, k) => { const i = (c << 7) + k; if (!dn[i]) return; if (F[c * NF + PEDAL]) sustain(i); else dn[i] = 0; };
    function reset(mode) {
        for (let c = 0; c < 16; c++) {
            const o = c * NF; clearVoices(c);
            F[o + MSB] = F[o + LSB] = F[o + PCM] = F[o + PCL] = F[o + PROG] = F[o + PCSEEN] = F[o + PCAFTER] = 0;
            F[o + VOL] = 100 << 7; F[o + EXPR] = 127; F[o + PAN] = 64; F[o + MOD] = F[o + PRESS] = F[o + CHO] = 0; F[o + REV] = 40;
            F[o + PEDAL] = F[o + SOFT] = F[o + SOST] = 0; Object.assign(pit[c], new render_core_js_1.HmpPitchState());
        }
        rst = mode;
    }
    function event(e) {
        const tick = e[0];
        if (tick !== lastTick) { const g = tick - lastTick; secs += smpte ? g * tickSecs : g * tempo * tempoScale; lastTick = tick; }
        const s = e[2], meta = e[5];
        if (s >= 240) {
            if (meta === 81) { if (e[8] > 0) tempo = e[8]; }
            else if (meta === 257) reset(e[11] || 2);
            else if (meta === 89) ks = e[11];
            return;
        }
        const type = s >> 4, c = s & 15, a = e[3], b = e[4], o = c * NF;
        if (type === 9 && b) {
            F[o + HASNOTE] = 1; if (a > 127) return;
            add(dn, dvv, dcx, (c << 7) + a, b | (F[o + SOFT] << 7), ctxOf(o));
        }
        else if (type === 8 || type === 9) noteOff(c, a);
        else if (type === 11) {
            pit[c].control(a, b);
            switch (a) {
                case 0: F[o + MSB] = b; break; case 32: F[o + LSB] = b; break;
                case 1: F[o + MOD] = (b << 7) | (F[o + MOD] & 127); break; case 33: F[o + MOD] = (F[o + MOD] & 16256) | b; break;
                case 7: F[o + VOL] = (b << 7) | (F[o + VOL] & 127); break; case 39: F[o + VOL] = (F[o + VOL] & 16256) | b; break;
                case 10: F[o + PAN] = b; break; case 11: F[o + EXPR] = b; break;
                case 64: F[o + PEDAL] = b >= 64 ? 1 : 0; if (!F[o + PEDAL]) releasePending(c); break;
                case 66: F[o + SOST] = b >= 64 ? 1 : 0; break;
                case 67: F[o + SOFT] = b >= 64 ? 1 : 0; break;
                case 91: F[o + REV] = b; break; case 93: F[o + CHO] = b; break;
                case 120: clearVoices(c); break;
                case 121: F[o + PEDAL] = F[o + SOST] = F[o + SOFT] = 0; F[o + EXPR] = 127; F[o + MOD] = F[o + PRESS] = 0; releasePending(c); break;
                case 123: case 124: case 125: case 126: case 127: allNotesOff(c); break;
            }
        }
        else if (type === 12) { F[o + PCM] = F[o + MSB]; F[o + PCL] = F[o + LSB]; F[o + PROG] = a; F[o + PCSEEN] = 1; if (F[o + HASNOTE]) F[o + PCAFTER] = 1; }
        else if (type === 14) pit[c].wheelEvent(a, b);
        else if (type === 13) F[o + PRESS] = a;
    }
    function save() {
        const ch = Int32Array.from(F), v = [];
        for (let c = 0; c < 16; c++) { const p = pit[c], o = c * NF; ch[o + WHEEL] = p.wheel; ch[o + SEMI] = p.semitones; ch[o + CENTS] = p.cents; ch[o + FINE] = p.fine; ch[o + COARSE] = p.coarse; ch[o + RPNM] = p.rpnMSB; ch[o + RPNL] = p.rpnLSB; ch[o + NRPN] = p.nrpn ? 1 : 0; ch[o + NRPNM] = p.nrpnMSB; ch[o + NRPNL] = p.nrpnLSB; }
        for (let k = 0; k < KEYS && v.length < MAX_SAVED_VOICES * VS; k++) if ((k >> 7) !== 9) {
            for (let q = 0; q < sn[k]; q++) v.push(k, 1, svv[k * STACK + q], scx[k * STACK + q]);
            for (let q = 0; q < dn[k]; q++) v.push(k, 0, dvv[k * STACK + q], dcx[k * STACK + q]);
        }
        return { ch, v: Int32Array.from(v), rst, ks };
    }
    function load(st) {
        F.set(st.ch); rst = st.rst; ks = st.ks;
        for (let c = 0; c < 16; c++) { const p = pit[c], o = c * NF; p.wheel = F[o + WHEEL]; p.semitones = F[o + SEMI]; p.cents = F[o + CENTS]; p.fine = F[o + FINE]; p.coarse = F[o + COARSE]; p.rpnMSB = F[o + RPNM]; p.rpnLSB = F[o + RPNL]; p.nrpn = !!F[o + NRPN]; p.nrpnMSB = F[o + NRPNM]; p.nrpnLSB = F[o + NRPNL]; }
        dn.fill(0); sn.fill(0);
        for (let j = 0; j < st.v.length; j += VS) { const k = st.v[j]; if (st.v[j + 1]) add(sn, svv, scx, k, st.v[j + 2], st.v[j + 3]); else add(dn, dvv, dcx, k, st.v[j + 2], st.v[j + 3]); }
    }
    return {
        event, save, load, get secs() { return secs; },
        // Continue from a checkpoint object (see take).
        resume(cp) { secs = cp.secs; tempo = cp.tempo; lastTick = cp.last; load(cp.st); },
        // A checkpoint taken between two next() calls of cursor c: reading positions + this tracker's state.
        take(c) { const sn0 = c.snapshot(); return { secs, tempo, last: sn0.last, used: sn0.used, tr: sn0.tr, st: save() }; },
    };
}
// Synthetic events that rebuild a saved state in a fresh render stream (put(record) = stream.restoreRecord).
function emitSeekState(st, put) {
    const r = new Float64Array(12), F = st.ch;
    const ev = (status, a, b) => { r[2] = status; r[3] = a; r[4] = b; r[5] = 256; r[8] = 0; r[11] = 0; put(r); };
    if (st.rst) { r[2] = 240; r[3] = r[4] = 0; r[5] = 257; r[11] = st.rst; put(r); }
    if (st.ks !== null && st.ks !== undefined) { r[2] = 255; r[3] = r[4] = 0; r[5] = 89; r[11] = st.ks; put(r); }
    const voices = new Map();
    for (let j = 0; j < st.v.length; j += VS) { const c = st.v[j] >> 7; if (!voices.has(c)) voices.set(c, []); voices.get(c).push(st.v.subarray(j, j + VS)); }
    for (let c = 0; c < 16; c++) {
        const o = c * NF, cc = (n, v) => ev(176 | c, n, v), prog = () => { cc(0, F[o + PCM]); cc(32, F[o + PCL]); ev(192 | c, F[o + PROG], 0); };
        if (F[o + PCSEEN]) prog();
        if (F[o + HASNOTE]) { ev(144 | c, 0, 1); ev(144 | c, 0, 0); }
        if (F[o + PCAFTER]) prog();
        cc(7, F[o + VOL] >> 7); cc(39, F[o + VOL] & 127); cc(1, F[o + MOD] >> 7); cc(33, F[o + MOD] & 127);
        cc(10, F[o + PAN]); cc(11, F[o + EXPR]); cc(91, F[o + REV]); cc(93, F[o + CHO]); ev(208 | c, F[o + PRESS], 0);
        const wheel = F[o + WHEEL] + 8192; if (F[o + WHEEL]) ev(224 | c, wheel & 127, wheel >> 7);
        let data = false;
        if (F[o + SEMI] !== 2 || F[o + CENTS]) { cc(101, 0); cc(100, 0); cc(6, F[o + SEMI]); cc(38, F[o + CENTS]); data = true; }
        if (F[o + FINE] !== 8192) { cc(101, 0); cc(100, 1); cc(6, F[o + FINE] >> 7); cc(38, F[o + FINE] & 127); data = true; }
        if (F[o + COARSE] !== 64) { cc(101, 0); cc(100, 2); cc(6, F[o + COARSE]); data = true; }
        if (data || F[o + NRPN] || F[o + RPNM] !== 127 || F[o + RPNL] !== 127 || F[o + NRPNM] !== 127 || F[o + NRPNL] !== 127) {
            if (F[o + NRPN] || F[o + NRPNM] !== 127 || F[o + NRPNL] !== 127) { cc(99, F[o + NRPNM]); cc(98, F[o + NRPNL]); }
            cc(101, F[o + RPNM]); cc(100, F[o + RPNL]);
            if (F[o + NRPN]) { cc(99, F[o + NRPNM]); cc(98, F[o + NRPNL]); }
        }
        if (F[o + SOST]) cc(66, 127);
        if (F[o + PEDAL]) cc(64, 127);
        const final = (F[o + PCM] << 14) | (F[o + PCL] << 7) | F[o + PROG]; let at = final;
        const context = x => { if (x !== at) { cc(0, (x >> 14) & 127); cc(32, (x >> 7) & 127); ev(192 | c, x & 127, 0); at = x; } };
        const list = voices.get(c) || [];
        for (let a = 0; a < list.length;) {
            const key = list[a][0] & 127; let b = a, sus = false; while (b < list.length && (list[b][0] & 127) === key) b++;
            for (let q = a; q < b; q++) if (list[q][1]) { context(list[q][3]); cc(67, list[q][2] >> 7 ? 127 : 0); ev(144 | c, key, list[q][2] & 127); sus = true; }
            if (sus) ev(128 | c, key, 0);
            for (let q = a; q < b; q++) if (!list[q][1]) { context(list[q][3]); cc(67, list[q][2] >> 7 ? 127 : 0); ev(144 | c, key, list[q][2] & 127); }
            a = b;
        }
        context(final);
        cc(0, F[o + MSB]); cc(32, F[o + LSB]); cc(67, F[o + SOFT] ? 127 : 0);
    }
}

// Checkpoint policy shared by the scan and the background indexer: one checkpoint about every `spacing` bytes, at most `maxEntries` in total
// (spacing grows with the file size), so the table is O(1) in the file size.
function SeekIndexer(c, size, resume) {
    const t = SeekTracker(c.division), maxEntries = Math.max(8, Math.min(4096, Math.floor(12 * 1048576 / (c.tracks * 32 + 3600)))), spacing = Math.max(32 * 1048576, Math.ceil(size / maxEntries / 1048576) * 1048576);
    let next = (resume ? resume.used : 0) + spacing, cps = [];
    if (resume) t.resume(resume);
    return {
        spacing, get secs() { return t.secs; },
        step(e) { t.event(e); if (c.consumed >= next) { cps.push(t.take(c)); next = c.consumed + spacing; } },
        drain() { const r = cps; cps = []; return r; },
        result(done) { return { cps: this.drain(), done, spacing, tracks: c.tracks, size }; },
    };
}
exports.SeekIndexer = SeekIndexer;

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

}};const cache={};function require(n){if(cache[n])return cache[n].exports;const m=cache[n]={exports:{}};modules[n](m,m.exports,require);return m.exports}return require("./large-midi-worker.js")})()