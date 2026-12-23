(()=>{const modules={"./sheet-worker.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const score_pages_js_1 = require("./score-pages.js");
self.onmessage = async ({ data: d }) => { try {
    if(d.type==='skim'){
        // Index pass of the windowed score: one checkpoint per chunk (thinned when there would be too many) + the staff layout of the whole file.
        const sp=score_pages_js_1; let buf=[],count=0,stride=1,cap=0,covered=0;const post=(extra)=>{const m={id:d.id,progress:lastP,stride,covered};if(buf.length)m.cps=buf;Object.assign(m,extra);buf=[];self.postMessage(m);};let lastP=0;
        const r=await sp.skimScore(d.file,d.wasm,d.rate,{staves:true,groups:d.groups,clefMode:d.clefMode,onChunk:cp=>{const chunk=cp.bar/sp.CHUNK_BARS;covered=cp.time;if(!cap)cap=Math.max(64,Math.min(20000,Math.floor(16*1048576/((cp.cur.tr.length/4)*32+800))));
            if(chunk%stride)return;buf.push(cp);if(++count>cap){stride*=2;count=Math.ceil(count/2);}
            if(buf.length>=256)post();}},p=>{lastP=p;if(buf.length)post();});
        self.postMessage({id:d.id,result:{staves:r.staves,stride,covered}});return;
    }
    if(d.type==='prescan'){const t0=Date.now(),r=score_pages_js_1.prescanStaves(d.file,{groups:d.groups,clefMode:d.clefMode});self.postMessage({id:d.id,result:{staves:r&&!r.uncertain?r.staves:null,uncertain:!!r?.uncertain,ms:Date.now()-t0}});return;}
    if(d.type==='renderPage'){await score_pages_js_1.loadScoreFont();const canvas=score_pages_js_1.renderPage(d.defs,d.measures,true,d.layout,d.scale||1,d.measureWidth||undefined);self.postMessage({id:d.id,result:await score_pages_js_1.pageImages(canvas)});return;}
    if(d.type==='throttle'){self.__hmpThrottle&&self.__hmpThrottle(!!d.low);return;}
    if (d.type === 'prepare' || d.type === 'window') {
        const workers=[], idle=[];let url=null,seq=0,lastProgress=0;
        const pending=new Map();const options={...d.scoreOptions};
        // Early playback: every finished page is posted at once (first message carries defs + layout); out-of-order is fine.
        if(d.partial){let sentLayout=false;options.onPage=m=>{try{if(sentLayout){delete m.defs;delete m.layout;}sentLayout=true;self.postMessage({id:d.id,progress:lastProgress,renderWorkers:workers.length||1,page:m});}catch(e){}};}
        try{
            if(d.pageWorkerSource&&typeof Worker!=='undefined'){
                const n=Math.max(1,Math.min(8,Math.floor(d.renderWorkers)||1));
                try{url=URL.createObjectURL(new Blob(['globalThis.__hmpScoreFontURL='+JSON.stringify(globalThis.__hmpScoreFontURL)+';\n',d.pageWorkerSource],{type:'text/javascript'}));for(let i=0;i<n;i++){const w=new Worker(url);workers.push(w);idle.push(w);w.onmessage=({data:m})=>{const p=pending.get(m.id);if(!p)return;pending.delete(m.id);idle.push(w);m.error?p.reject(Error(m.error)):p.resolve(m.result);};w.onerror=e=>{for(const p of pending.values())p.reject(Error(e.message||'Score render worker failed'));pending.clear();};}}catch(e){workers.forEach(w=>w.terminate());workers.length=idle.length=0;}
                if(workers.length){options.renderConcurrency=workers.length;self.__hmpThrottle=low=>{options.renderConcurrency=low?Math.max(1,Math.ceil(workers.length/2)):workers.length;};options.renderPageAsync=(defs,measures,layout,scale,measureWidth)=>new Promise((resolve,reject)=>{const w=idle.pop(),id=++seq;if(!w){reject(Error('No page worker available'));return;}pending.set(id,{resolve,reject});try{w.postMessage({id,type:'renderPage',defs,measures,layout,scale,measureWidth});}catch(e){pending.delete(id);idle.push(w);reject(e);}});}
            }
            if(d.type==='window'){
                // One chunk. Pass A (no engraving) finds the checkpoint at the chunk start and the clock second where the chunk ends; pass B engraves it.
                const sp=score_pages_js_1;let g=d.chunk,from=d.resume||null,found=null;options.chords=d.scoreOptions?.chords!==false;
                if(g===undefined){
                    // By clock second: the chunk that contains it is the last chunk start at or before it (walk from the given checkpoint).
                    let last=from;await sp.skimScore(d.file,d.wasm,d.rate,{resume:from,stopTime:d.time,onChunk:c=>{if(c.time<=d.time)last=c;}});
                    from=last;g=last?last.bar/sp.CHUNK_BARS:0;
                }
                const a=await sp.skimScore(d.file,d.wasm,d.rate,{resume:from,stopBar:(g+1)*sp.CHUNK_BARS,onChunk:c=>{if(c.bar===g*sp.CHUNK_BARS)found=c;}});
                if(g>0&&!found){self.postMessage({id:d.id,result:{pages:[],eof:true,firstBar:g*sp.CHUNK_BARS}});return;}
                const r=await sp.windowScore(d.file,d.wasm,d.rate,{cp:g>0?found:null,endTime:a.stopped?a.stopped.time:Infinity,staves:d.staves||null,options},progress=>{lastProgress=progress;self.postMessage({id:d.id,progress,renderWorkers:workers.length||1});});
                self.postMessage({id:d.id,result:{...r,eof:!a.stopped,provisional:!d.staves}});
            }else{const result=await score_pages_js_1.prepareScore(d.file,d.wasm,d.rate,d.duration,progress=>{lastProgress=progress;self.postMessage({id:d.id,progress,renderWorkers:workers.length||1});},true,options);self.postMessage({id:d.id,result});}
        }finally{self.__hmpThrottle=null;workers.forEach(w=>w.terminate());if(url)URL.revokeObjectURL(url);}
    }
}
catch (e) {
    self.postMessage({ id: d.id, error: String(e.stack || e) });
} };

},"./score-pages.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.WIDTH = exports.W = exports.L = void 0;
exports.splitDuration = splitDuration;
exports.classify = classify;
exports.scoreLayout = scoreLayout;
exports.prepareScore = prepareScore;
exports.renderPage = renderPage;
exports.pageImages = pageImages;
exports.loadScoreFont = loadScoreFont;
exports.pageAt = pageAt;
exports.playheadX = playheadX;
exports.scoreCountAt = scoreCountAt;
exports.CHUNK_BARS = 48;
exports.skimScore = skimScore;
exports.prescanStaves = prescanStaves;
exports.windowScore = windowScore;
// Fixed-layout score preparation. MIDI records are consumed through the reusable WASM cursor.
const midi_cursor_js_1 = require("./midi-cursor.js");
const score_repeats_js_1 = require("./score-repeats.js");
const score_notation_js_1 = require("./score-notation.js");
exports.L = 100, exports.W = 560, exports.WIDTH = exports.L + 4 * exports.W + 12;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const durValues = [64, 48, 32, 24, 16, 12, 8, 6, 4, 3, 2, 1];
function splitDuration(n, at = 0, beat = 16) { const out = []; while (n > 0) {
    let d = durValues.find(v => v <= n && (v >= beat ? (at % beat === 0) : v <= beat - at % beat));
    if (!d)
        d = 1;
    out.push(d);
    at += d;
    n -= d;
} return out; }
const DIATONIC=Int16Array.from({length:128},(_,k)=>Math.floor(k/12)*7+[0,0,1,1,2,3,3,4,4,5,5,6][k%12]);
const diatonic=k=>k>=0&&k<128&&Number.isInteger(k)?DIATONIC[k]:Math.floor(k/12)*7+[0,0,1,1,2,3,3,4,4,5,5,6][k%12];
// Cost counts real ledger lines, not diatonic distance squared.
// A note in the space directly outside the five staff lines costs zero.
// E4 (64) and G2 (43) are the bottom staff lines for treble and bass.
function clefDistance(k,clef,key=0){const p=spelling(k,key).degree-diatonic(clef==='bass'?43:64);return Math.max(0,-p,p-8);}
function ledgerCount(k,clef,key=0){return Math.floor(clefDistance(k,clef,key)/2);}
let clefTables;function getClefTables(){return clefTables??=Array.from({length:2},(_,flat)=>Object.fromEntries(['treble','bass'].map(clef=>[clef,Array.from({length:128},(_,k)=>{const d=clefDistance(k,clef,flat?-1:0);return [Math.floor(d/2),d*d];})])));}
function classify(treble, bass, ch, trebleDistance=0, bassDistance=0) { return ch === 9 ? 'perc' : treble < bass ? 'treble' : bass < treble ? 'bass' : trebleDistance <= bassDistance ? 'treble' : 'bass'; }
exports.ledgerCount=ledgerCount;
function normalizeGroups(v) { return Array.from({length:16},(_,i)=> {const x=Number(v?.[i]);return v?.[i]!=null && Number.isInteger(x)&&x>=1&&x<=16?x:i===9?10:1;}); }
function notationDetailsThreshold(v){const n=Number(v);return Number.isFinite(n)?Math.max(50000,Math.floor(n)):50000;}
// Notation timebase, inferred from the notes themselves. Some exporters declare one division but
// write their notes on another beat (e.g. division 120 with quarter notes 180 ticks apart): every
// value then reads as dotted and the bars drift. The onset ticks give the grid unit g, the largest
// period that nearly all onsets sit on (small jitter allowed). The quarter is the multiple of g that
// makes the note values simplest: plain whole/half/quarter/8th/16th common; dotted, triplet, 32nd and
// odd values rare. The declared division is only one more hypothesis and is kept unless another
// quarter is far simpler. Notation division and tempo per notated quarter are rescaled together;
// ticks and real time are unchanged. A file without any time signature that opens with a rest shorter
// than a beat and whose last attack falls on a later beat gets a pickup bar (a synthetic 4/4
// signature at the first downbeat). Drum-channel notes are ignored: one-shot lengths carry no value.
const scoreTimebases = new WeakMap();
const scoreValueCosts = [[1, 0], [.5, 0], [.25, 0], [2, .15], [4, .3], [1.5, .5], [.75, .5], [3, .5], [.375, .6], [2 / 3, .5], [1 / 3, .5], [1 / 6, .6], [.125, .8]];
function scoreValueCost(v) { for (const [p, c] of scoreValueCosts) if (v >= p * .85 && v <= p * 1.04) return c; return 1; }
function scoreQuarter(onsets, durations, div, bpm = 120) {
    const hist = [...onsets].sort((a, b) => b[1] - a[1]).slice(0, 4096), total = hist.reduce((a, b) => a + b[1], 0);
    // Periods under 12 ticks cannot be told apart from jitter (a 1-tick window then covers any data).
    let g = 0;
    for (let P = 12; P <= 4 * div; P++) {
        const tol = Math.max(1, P / 24), limit = .1 * total; let miss = 0;
        for (const [t, n] of hist) { const r = t % P; if (r > tol && P - r > tol && (miss += n) > limit) break; }
        if (miss <= limit) g = P;
    }
    let durationCount = 0; for (const n of durations.values()) durationCount += n;
    const offGrid = q => { const tol = Math.max(.5, q / 48); let n = 0; for (const [t, c] of hist) { const x = t % q; let ok = false; for (const s of [q / 4, q / 3]) { const r = x % s; if (r <= tol || s - r <= tol) { ok = true; break; } } if (!ok) n += c; } return n / total; };
    const cost = q => { const o = offGrid(q); let d = 0; for (const [v, n] of durations) d += scoreValueCost(v / q) * n; return [o + d / Math.max(1, durationCount), o]; };
    const hyp = new Map([[div, cost(div)]]);
    // Multiples of the grid unit, kept to quarters that give a playable tempo (30-300 bpm).
    for (let k = 1; g && k <= 48 && g * k <= 4 * div; k++) { const q = g * k, b = bpm * div / q; if (b >= 30 && b <= 300 && !hyp.has(q)) hyp.set(q, cost(q)); }
    const far = q => Math.abs(Math.log2(q / div));
    let best = div;
    for (const [q, c] of hyp) { const b = hyp.get(best)[0]; if (c[0] < b - 1e-12 || (Math.abs(c[0] - b) <= 1e-12 && far(q) < far(best))) best = q; }
    const [plainCost, plainOff] = hyp.get(div), [bestCost, bestOff] = hyp.get(best);
    const quarter = best !== div && bestOff <= .02 && bestCost <= .5 * plainCost && plainCost - bestCost >= .15 ? best : div;
    return { g, quarter, offGrid: quarter === div ? plainOff : bestOff };
}
// SMF PPQ, tempo and time signatures are authoritative. Never infer a new
// quarter-note length or insert a synthetic pickup in the score renderer.
function scoreTimebase(file, wasm, rate) { return Promise.resolve({ factor: 1, pickup: 0 }); }
// win (windowed score only): { resume (checkpoint), limit (stop after this clock second), cacheBytes, onEvent(record) }.
// The cursor continues at a checkpoint taken between two bars: the one event that was already read ahead is replayed first.
async function scoreCursor(file, wasm, rate, win = null) {
    const base = await scoreTimebase(file, wasm, rate), c0 = await (0, midi_cursor_js_1.midiCursor)(file, wasm, rate, 1, 65535, win?.cacheBytes, win?.resume?.cur);
    let c = c0;
    if (win) {
        let pend = win.resume ? Float64Array.from(win.resume.e) : null, tempoUs = win.resume ? win.resume.tempoUs : 500000;
        const limit = win.limit ?? Infinity, hook = win.onEvent || null;
        c = Object.create(c0);
        c.tempoUs = () => tempoUs;
        c.next = () => { let r; if (pend) { r = pend; pend = null; } else r = c0.next(); if (!r || r[10] > limit) return null; if (r[5] === 81 && r[8] > 0) tempoUs = r[8]; if (hook) hook(r); return r; };
    }
    if (base.factor === 1 && !base.pickup) return c;
    const f = base.factor, sig = new Float64Array(12), sigBytes = Uint8Array.of(4, 2, 24, 8), synthetic = r => r === sig;
    let held = null, pending = base.pickup > 0;
    sig[0] = base.pickup; sig[2] = 255; sig[5] = 88; sig[7] = 4;
    const scale = r => { if (r && r[5] === 81 && r[8] > 0) r[8] *= f; return r; };
    return { tracks: c.tracks, format: c.format, division: c.division * f, timebase: base,
        get progress() { return c.progress; }, get duration() { return c.duration; },
        bytes(r, ...a) { return synthetic(r) ? sigBytes.slice() : c.bytes(r, ...a); },
        byteChunks: c.byteChunks ? function* (r) { if (synthetic(r)) yield sigBytes.slice(); else yield* c.byteChunks(r); } : undefined,
        text(r) { return synthetic(r) ? '' : c.text(r); },
        next() {
            if (held) { const r = held; held = null; return r; }
            const r = scale(c.next());
            if (pending && (!r || r[0] >= sig[0])) {
                pending = false;
                if (r) { held = Float64Array.from(r); sig[9] = r[9]; sig[10] = r[10]; }
                return sig;
            }
            return r;
        } };
}
// One note-on into the per-subtrack statistics (keys used, ledger-line cost per clef). Shared by the full layout scan and the windowed score's index pass.
function staffNote(stats, tracks, costs, scoreKey, e) {
    const track = e[1], ch = e[2] & 15, id = track * 16 + ch, k = e[3];
    let s = stats.get(id);
    if (!s) {
        stats.set(id, s = { track, ch, keys: new Uint8Array(128), lastTick: NaN, cost: null });
        if (ch !== 9) { s.cost = { track, channel: ch, notes: 0, treble: 0, bass: 0, trebleDistance: 0, bassDistance: 0 }; tracks.set(id, s.cost); }
    }
    s.keys[k] = 1;
    if (ch !== 9) {
        const t = s.cost, cost = costs[scoreKey < 0 ? 1 : 0], tr = cost.treble[k], ba = cost.bass[k];
        t.notes++; t.treble += tr[0]; t.bass += ba[0]; t.trebleDistance += tr[1]; t.bassDistance += ba[1];
    }
    return s;
}
function buildStaffDefs(stats, tracks, groups, clefMode) {
    const clefId = (track, ch) => track * 16 + ch;
    // Clef unit: MIDI subtrack (physical track + channel), all formats.
    // Channel -> group; channel+clef -> source staff layer, independent of clef selection.
    const defs = [], mapping = new Map(), pitchSplit = new Map(), ranges = [], byStaff = new Map(), trackClefs=new Map();
    for(const [track,t] of tracks)trackClefs.set(track,{...t,clef:classify(t.treble,t.bass,0,t.trebleDistance,t.bassDistance)});
    for (const [id,s] of stats) {
        const clef=s.ch===9?'perc':trackClefs.get(clefId(s.track,s.ch)).clef,staffId=s.ch+':'+clef;let staff=byStaff.get(staffId);
        if(!staff)byStaff.set(staffId,staff={staffId,ch:s.ch,clef,tracks:new Set(),keys:new Uint8Array(128)});
        staff.tracks.add(s.track);mapping.set(id,staffId);for(let k=0;k<128;k++)if(s.keys[k])staff.keys[k]=1;
    }
    for(const staff of [...byStaff.values()].sort((a,b)=>a.ch-b.ch||a.clef.localeCompare(b.clef))){
        // clefMode 'single' (option "Keep each track on one clef"): no split at middle C; the whole subtrack sits on the clef that needs fewer ledger lines (trackClefs above)
        const split=clefMode!=='single',low=split&&staff.ch!==9&&staff.keys.slice(0,60).some(Boolean), high=split&&staff.ch!==9&&staff.keys.slice(60).some(Boolean);
        if(low&&high){
            const lo={...staff,staffId:staff.staffId+':bass',clef:'bass',keys:staff.keys.slice(),tracks:new Set(staff.tracks)};
            const hi={...staff,staffId:staff.staffId+':treble',clef:'treble',keys:staff.keys.slice(),tracks:new Set(staff.tracks)};
            lo.keys.fill(0,60);hi.keys.fill(0,0,60);
            for(const track of staff.tracks)pitchSplit.set(track*16+staff.ch,[lo.staffId,hi.staffId]);
            defs.push({staffId:lo.staffId,group:groups[staff.ch],ch:staff.ch,channels:[staff.ch],clef:lo.clef,tracks:[...lo.tracks].sort((a,b)=>a-b),pitchMin:0,pitchMax:59});
            ranges.push(lo.keys);
            defs.push({staffId:hi.staffId,group:groups[staff.ch],ch:staff.ch,channels:[staff.ch],clef:hi.clef,tracks:[...hi.tracks].sort((a,b)=>a-b),pitchMin:60,pitchMax:127});
            ranges.push(hi.keys);
        }else{
            defs.push({staffId:staff.staffId,group:groups[staff.ch],ch:staff.ch,channels:[staff.ch],clef:staff.clef,tracks:[...staff.tracks].sort((a,b)=>a-b)});
            ranges.push(staff.keys);
        }
    }
    return { defs, mapping, pitchSplit, ranges, trackClefs };
}
async function scoreLayout(file, wasm, rate, progress = () => { }, options = {}) {
    let lastOn = -1;
    const tempoEvents = [];
    const groups=normalizeGroups(options.groups);
    const c = await scoreCursor(file, wasm, rate, options.win), stats = new Map(), tracks = new Map();
    // A logical MIDI subtrack is a physical track/channel pair, in every SMF format.
    // Channel alone is used for grouping, never for clef selection.
    const clefId=(track,ch)=>track*16+ch;
    let e, n = 0, scoreKey=0;
    const costs=getClefTables();
    const ppq = c.division, performance = new score_notation_js_1.PerformanceScan(ppq, file.size <= 16 * 1024 * 1024);
    const threshold=notationDetailsThreshold(options.notationThreshold),denseMeasures=[];let pendingPerformance=[];
    const repeatScan=(0,score_repeats_js_1.createMeasureHasher)(c,(start,end,notes)=>{if(notes>=threshold){denseMeasures.push({start,end,notes});const ge=performance.graceEnabled;performance.graceEnabled=false;for(const r of pendingPerformance)performance.event(r,start);performance.graceEnabled=ge;for(const st of performance.states.values())performance.flush(st);performance.states.clear();}else for(const r of pendingPerformance)performance.event(r,start);pendingPerformance=[];},!!options.collectRepeats);
    while (e = c.next()) {
        repeatScan.consume(e);
        if(performance.graceEnabled&&((e[2]>>4)===8||(e[2]>>4)===9)&&(e[2]&15)!==9&&(repeatScan.noteCount<threshold||pendingPerformance.length<262144))pendingPerformance.push([e[0],e[1],e[2],e[3],e[4]]);
        if(e[5]===81&&e[8])tempoEvents.push([e[0],60000000/e[8]]);if(e[5]===89&&e[7]>=2)scoreKey=clamp(e[11],-7,7);
        if ((e[2] >> 4) === 9 && e[4]) {
            if (e[0] > lastOn)
                lastOn = e[0];
            const ch = e[2] & 15, k = e[3], s = staffNote(stats, tracks, costs, scoreKey, e);
            if (ch !== 9 && !performance.graceEnabled && s.lastTick !== e[0]) { s.lastTick = e[0]; if (repeatScan.noteCount < threshold) pendingPerformance.push([e[0], e[1], e[2], e[3], e[4]]); }
        }
        if ((++n & 262143) === 0)
            progress(c.progress * .18);
    }
    let { defs, mapping, pitchSplit, ranges, trackClefs } = options.staves || buildStaffDefs(stats, tracks, groups, options.clefMode);
    const repeatIds=repeatScan.finish();return { defs, mapping, pitchSplit, ranges, trackClefs, repeatIds:options.collectRepeats?repeatIds:undefined, denseMeasures, lastOn, tempoEvents, ...performance.finish() };
}
const flags = n => Math.max(0, Math.round(Math.log2(16 / baseLength(n))));
const baseLength = n => [64, 32, 16, 8, 4, 2, 1].find(v => v <= n);
// Score-only rhythm policy. len remains the exact existing score-grid span;
// written is the engraved duration (approx=true if not exactly representable).
function scoreGlyphDuration(len,at,beat,scale,triplets) {
    const candidates=durValues.map(written=>({written,actual:written*scale,triplet:false}));
    if(scale===3&&triplets.has(Math.floor(at/beat))&&at%8===0&&at+len<=(Math.floor(at/beat)+1)*beat)
        for(const written of [16,8,4]) candidates.push({written,actual:written*2,triplet:true});
    // Exact glyph first, otherwise minimum relative error, with ordinary
    // values preferred to tuplets in a tie. The score-grid interval is exact.
    let c=candidates[0], cost=Infinity;
    for(const d of candidates){const e=Math.abs(Math.log(d.actual/len));if(e<cost-1e-12){c=d;cost=e;}}
    return {len,written:c.written,triplet:c.triplet,approx:c.actual!==len};
}
function scoreDurations(n, at, beat, scale, triplets, allowSplit=true) {
    const out=[];
    while(n>0){
        const max=64*scale;
        let len=n;
        if(n>max){len=Math.floor((at+max)/beat)*beat-at;if(len<=0)len=Math.min(n,max);}
        const single=scoreGlyphDuration(len,at,beat,scale,triplets);
        let exactPair=null;
        // Keep a necessary metrical tie if both sides have exact, substantial
        // conventional durations. Never split off a tiny release residual.
        const minimum=Math.max(2*scale,Math.ceil(beat/4));
        if(allowSplit&&single.approx&&len>=2*minimum){
            for(let boundary=(Math.floor(at/beat)+1)*beat;boundary<=at+len-minimum;boundary+=beat){
                const l=boundary-at,r=len-l;if(l<minimum)continue;
                const a=scoreGlyphDuration(l,at,beat,scale,triplets),b=scoreGlyphDuration(r,boundary,beat,scale,triplets);
                if(!a.approx&&!b.approx){exactPair=[a,b];break;}
            }
        }
        if(exactPair)out.push(...exactPair);else out.push(single);
        at+=len;n-=len;
    }
    return out;
}
function scoreRestRuns(result, used, beat, scale, triplets) {
    const length = used.length;
    if (!used.some(Boolean)) return [{at:0,len:length,written:64,k:-1,measureRest:true}];
    for (let i=0;i<length;) {
        if (used[i]) { i++; continue; }
        let j=i+1; while(j<length&&!used[j]) j++;
        let at=i;
        // One glyph for a short empty span. Longer rests are aligned to beats
        // when practical, with no artificial subdivisions inside a beat.
        while (at<j) {
            const remaining=j-at, local=at%beat;
            const len=remaining>beat && local ? Math.min(remaining,beat-local) : Math.min(remaining,64*scale);
            for(const d of scoreDurations(len,at,beat,scale,triplets)) { result.push({at,...d,k:-1}); at+=d.len; }
        }
        i=j;
    }
    return result.sort((a,b)=>a.at-b.at||a.k-b.k);
}
function segs(cells, attacks, prev, next, staff, beat, scale=1, triplets=new Set(), usedPitches=null, percussion=false) {
    const result=[], length=cells.length, used=new Uint8Array(length), base=staff*128;
    if(percussion) {
        // A percussion event is an attack, not a sustained melodic gate.
        // Group simultaneous hits, use the next attack to choose the printed
        // duration, and leave the remaining unoccupied span as rests.
        const groups=[];
        for(let i=0;i<length;i++) {
            const keys=[]; for(let k=0;k<128;k++) if(attacks[i][base+k]) keys.push(k);
            if(keys.length) groups.push({at:i,keys});
        }
        for(let i=0;i<groups.length;i++) {
            const {at,keys}=groups[i], gap=(groups[i+1]?.at??length)-at;
            const len=Math.min(gap,Math.max(1,Math.floor(beat/2))), d=scoreDurations(len,at,beat,scale,triplets,false)[0];
            for(const k of keys) result.push({at,...d,k,tieIn:false,tieOut:false});
            used.fill(1,at,at+len);
        }
        return scoreRestRuns(result,used,beat,scale,triplets);
    }
    for(let k=0;k<128;k++) {
        const idx=base+k;if(usedPitches&&!usedPitches[idx])continue;
        for(let i=0;i<length;) {
            if(!cells[i][idx]){i++;continue;}
            let j=i+1;while(j<length&&cells[j][idx]&&!attacks[j][idx])j++;
            // A new attack always starts a new run, even at the same pitch.
            let at=i;const ds=scoreDurations(j-i,i,beat,scale,triplets);
            for(let p=0;p<ds.length;p++) {
                const d=ds[p], end=at+d.len;
                result.push({at,...d,k,tieIn:p>0||(i===0&&!!prev[idx]&&!attacks[0][idx]),tieOut:p+1<ds.length||(end===length&&!!next?.[idx]),runStart:i,runEnd:j});
                used.fill(1,at,end);at=end;
            }
            i=j;
        }
    }
    return scoreRestRuns(result,used,beat,scale,triplets);
}
// Reconcile both ends against the next actually displayed measure, including
// page edges and skipped repeat measures. Never leave a one-sided tie.
function reconcileScoreTies(left,right) {
    if(!left&&!right)return;
    const adjacent=left&&right&&right.originalIndex===left.originalIndex+1;
    const n=Math.max(left?.rows?.length||0,right?.rows?.length||0);
    for(let si=0;si<n;si++) {
        const l=(left?.rows?.[si]||[]).filter(s=>s.k>=0&&s.at+s.len===left.units&&s.tieOut);
        const r=(right?.rows?.[si]||[]).filter(s=>s.k>=0&&s.at===0&&s.tieIn);
        const lm=new Set(l.filter(s=>!s.articulation).map(s=>s.k)),rm=new Set(r.filter(s=>!s.articulation).map(s=>s.k));
        for(const s of l) s.tieOut=!!(adjacent&&rm.has(s.k)&&!s.articulation);
        for(const s of r) s.tieIn=!!(adjacent&&lm.has(s.k)&&l.some(a=>a.k===s.k&&a.tieOut)&&!s.articulation);
    }
}
const chordKinds=[['',[0,4,7]],['m',[0,3,7]],['dim',[0,3,6]],['aug',[0,4,8]],['sus2',[0,2,7]],['sus4',[0,5,7]],['7',[0,4,7,10]],['maj7',[0,4,7,11]],['m7',[0,3,7,10]],['mMaj7',[0,3,7,11]],['dim7',[0,3,6,9]],['m7b5',[0,3,6,10]],['6',[0,4,7,9]],['m6',[0,3,7,9]],['add9',[0,2,4,7]],['madd9',[0,2,3,7]],['7sus4',[0,5,7,10]],['9',[0,2,4,7,10]],['maj9',[0,2,4,7,11]],['m9',[0,2,3,7,10]]];
// Chord evidence is based on sounding/attacked pitch classes, not a raw note count.
function rankChords(hist,bass,key=0,minor=false,evidence=null,margin=12,top=5){
 const total=hist.reduce((a,b)=>a+b,0),bassTotal=bass.reduce((a,b)=>a+b,0);if(!total)return [];
 const peak=Math.max(...hist),present=hist.map(v=>v>=peak*.09),distinct=present.filter(Boolean).length;
 const names=key<0?['C','Db','D','Eb','E','F','Gb','G','Ab','A','Bb','B']:['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];const out=[];
 const tonic=((key*7+(minor?9:0))%12+12)%12,scale=(minor?[0,2,3,5,7,8,10]:[0,2,4,5,7,9,11]).map(p=>(p+tonic)%12);
 const masks=evidence?.masks||[], voices=evidence?.voices||[], n=masks.length||1;
 for(let root=0;root<12;root++)for(let j=0;j<chordKinds.length;j++){
  const [suffix,intervals]=chordKinds[j],pcs=intervals.map(i=>(root+i)%12),covered=pcs.reduce((a,p)=>a+hist[p],0)/total,missing=pcs.filter(p=>!present[p]).length,matched=pcs.length-missing,extended=pcs.length>3;
  if(covered<.42||matched<Math.min(2,distinct)||missing>2||(!present[root]&&distinct<2))continue;
  if(distinct===1&&(!present[root]||extended||!['','m'].includes(suffix)))continue;
  if(extended&&(missing||pcs.some(p=>hist[p]<peak*.35)))continue;
  let mask=0;for(const p of pcs)mask|=1<<p;
  const base=pcs.slice(0,3);let tri=0;for(const p of base)tri|=1<<p;
  let together=0,full=0,extraTogether=0;for(const m of masks){if((m&tri)===tri)together++;if((m&mask)===mask)full++;}
  let voiceFit=0;for(const v of voices){let a=0,b=0;for(const [m,count] of v){if((m&tri)===tri)a+=count;if((m&mask)===mask)b+=count;}voiceFit=Math.max(voiceFit,a/n);extraTogether=Math.max(extraTogether,b/n);}
  if(extended&&masks.length&&Math.max(full/n,extraTogether)<.18)continue;
  const third=hist[pcs[1]]/peak,rootFit=hist[root]/peak,bassFit=bassTotal?bass[root]/bassTotal:0,diatonic=pcs.every(p=>scale.includes(p))?3:0;
  const penalty=suffix.includes('add')?32:extended?(pcs.length>4?27:20):suffix.startsWith('sus')?7:0;
  const score=covered*78+rootFit*7+third*7+bassFit*5+diatonic-missing*14-penalty-(present[root]?0:10)+12*together/n+24*voiceFit;
  out.push({name:names[root]+suffix,id:root+':'+suffix,score:Math.round(score*1000)/1000,complexity:intervals.length,order:j,root});}
 out.sort((a,b)=>b.score-a.score||a.complexity-b.complexity||a.order-b.order||a.root-b.root);
 return out.slice(0,top).filter(x=>x.score>=out[0].score-margin);
}
function chordHalf(cells,onsets,begin,end,sel=null){
 const hist=Array(12).fill(0),bass=Array(12).fill(0),masks=[],voices=Array.from({length:16},()=>new Map()),per=Array.from({length:16},()=>Array(12).fill(0)),atk=Array.from({length:16},()=>Array(12).fill(0));
 if(onsets instanceof Map){for(const [t,counts] of onsets)if(t>=begin&&t<end)for(let ch=0;ch<16;ch++)for(let p=0;p<12;p++)atk[ch][p]+=counts[ch*12+p];}
 else for(const [t,k,ch] of onsets)if(t>=begin&&t<end)atk[ch][k%12]++;
 for(const [mask0,low,channelMasks] of cells){let mask=mask0;if(sel){mask=0;for(let ch=0;ch<16;ch++)if(sel[ch])mask|=channelMasks[ch];}masks.push(mask);if(low>=0)bass[low]++;for(let ch=0;ch<16;ch++){const m=channelMasks[ch];if(!m||(sel&&!sel[ch]))continue;voices[ch].set(m,(voices[ch].get(m)||0)+1);for(let p=0;p<12;p++)if(m&(1<<p))per[ch][p]++;}}
 for(let ch=0;ch<16;ch++){if(sel&&!sel[ch])continue;const v=per[ch],a=atk[ch],peak=Math.max(...v,1),distinct=v.filter((x,p)=>x>0||a[p]>0).length;if(!distinct)continue;
  let poly=0;for(const [m,count] of voices[ch])if(m&(m-1))poly+=count;
  const weight=distinct===1?.22:poly>cells.length*.25?1.45:1;
  for(let p=0;p<12;p++)hist[p]+=weight*(v[p]/peak+Math.min(.55,Math.sqrt(a[p])*.12));
 }
 return {hist,bass,evidence:{masks,voices}};
}
exports.chordHalf=chordHalf;
function chooseChords(a,b){const common=a.map((x,i)=>({x,i,j:b.findIndex(y=>y.id===x.id)})).filter(v=>v.j>=0).sort((u,v)=>(u.i+u.j)-(v.i+v.j)||Math.max(u.i,u.j)-Math.max(v.i,v.j)||u.x.complexity-v.x.complexity||u.i-v.i);return common.length?[common[0].x.name]:[a[0]?.name||'?',b[0]?.name||'?'];}
exports.rankChords=rankChords; exports.chooseChords=chooseChords;
// ---- Bar chords at beat resolution. Before: the bar was cut into two halves and showed ONE chord (when the halves had any candidate in common)
// or TWO; a bar with three or four real harmony changes lost them. Now every beat (2..4 units per bar) is ranked on its own and the chord sequence of the bar is
// chosen by dynamic programming: a beat whose candidate list lacks the current chord costs LOSS0 points, a change of chord costs SWITCH points (so a single beat
// of different harmony survives, an isolated passing-note beat does not), a beat with fewer than two distinct pitch classes carries no evidence.
// Progression prior (tie-break only): a change additionally costs TIE*(1-plausibility) <= TIE points (TIE=3 of ~100), so it only decides between candidates whose
// evidence differs by about TIE points or less; it can never outvote a clear observation. It sees the previous chord (also across the bar line) and the next one.
// plausibility 0..1 of root-position triad p -> k in the relative-major frame (A minor = C major): I=0 ii=2 iii=4 IV=5 V=7 vi=9. Named: V-I, ii-V, IV-V, I-IV, IV-I,
// I-V, vi-IV, I-vi, vi-ii, iii-vi, V-vi, circle of fifths (root up a fourth) .9; minor: V(major)-i, iv-V, VI-III-VII; secondary dominant V/x -> x .9;
// borrowed bVII bIII bVI iv .55; other chromatic .4.
function progPlaus(rp,mp,rk,mk,tonic,minorKey){
 const ton=minorKey?(tonic+3)%12:tonic,dp=(rp-ton+12)%12,dk=(rk-ton+12)%12,iv=(dk-dp+12)%12;
 const dia=(d,m)=>(d===0||d===5||d===7)?!m:(d===2||d===4||d===9)?(m||(minorKey&&d===4)):false,bor=(d,m)=>((d===10||d===3||d===8)&&!m)||((d===5||d===7)&&m);
 const gen=[.2,.15,.65,.6,.5,.9,.15,.8,.5,.7,.5,.2],named={'7M>0M':1,'2m>7M':1,'5M>7M':.9,'0M>5M':.9,'5M>0M':.85,'0M>7M':.85,'9m>5M':.9,'0M>9m':.8,'9m>2m':.85,'4m>9m':.8,'7M>9m':.7,'4M>9m':1,'2m>4M':.9};
 let pl=gen[iv];const nv=named[dp+(mp?'m':'M')+'>'+dk+(mk?'m':'M')];if(nv!==undefined)pl=Math.max(pl,nv);
 const a=dia(dp,mp),b=dia(dk,mk);
 if(!a&&!mp&&b&&iv===5)return Math.max(pl,.9);
 return (a&&b)?pl:pl*(((a||bor(dp,mp))&&(b||bor(dk,mk)))?.55:.4);
}
const chordFn=id=>{const i=id.indexOf(':'),s=id.slice(i+1);return {root:+id.slice(0,i),minor:/^(m(?!aj)|dim)/.test(s)};};
function barChords(cells,onsets,startTick,end,mn,md,key,minor,state,opt,time){
 const beats=md===8&&mn%3===0&&mn>3?mn/3:md===8?Math.ceil(mn/2):mn,n=Math.max(2,Math.min(4,beats)),L=cells.length;
 const tonic=((key*7+(minor?9:0))%12+12)%12,TIE=opt?.chordTie??3,SW=opt?.chordSwitch??5,LOSS0=14;
 // Harmony channels: those that hold three or more notes at once in a quarter of the bar's cells. A melody line then does not vote for a chord; without such a channel everything votes.
 const pc3=m=>{m=m-((m>>1)&0x555)&0xFFFF;m=(m&0x333)+((m>>2)&0x333);return ((m+(m>>4))&0xF0F)%255;},share=new Float64Array(16);
 for(const c of cells)for(let ch=0;ch<16;ch++)if(c[2][ch]&&pc3(c[2][ch])>=3)share[ch]++;
 const sel=new Uint8Array(16);let nsel=0;for(let ch=0;ch<16;ch++)if(share[ch]>=L*.25&&L){sel[ch]=1;nsel++;}
 const lists=[],info=new Map();
 for(let i=0;i<n;i++){const a=Math.floor(i*L/n),b=Math.floor((i+1)*L/n),h=chordHalf(cells.slice(a,b),onsets,startTick+(end-startTick)*i/n,startTick+(end-startTick)*(i+1)/n,nsel?sel:null);
  const peak=Math.max(0,...h.hist),distinct=h.hist.filter(v=>v>=peak*.09&&v>0).length;
  const r=peak>0&&distinct>=2?rankChords(h.hist,h.bass,key,minor,h.evidence,12,8):null,l=r&&r.length?new Map(r.map(x=>[x.id,{loss:r[0].score-x.score,x}])):null;
  lists.push(l);if(l)for(const [id,v] of l)if(!info.has(id))info.set(id,v.x);
  if(state&&opt?.chordDebug)(state.units||(state.units=[])).push([Math.round(time*100)/100,i,distinct,r&&r.length?r[0].score:0,r?r.length:0,r&&r.length?r[0].name:'']);}
 const ids=[...info.keys()];if(!ids.length)return {names:['?'],cuts:null};
 const fn=new Map(ids.map(id=>[id,chordFn(id)])),prev=state?.prev||null,S=ids.length;
 const run=usePrior=>{
  // pen(p,k): cost of changing chord p -> k; the prior part is <= TIE
  const pp=(p,k)=>usePrior?TIE*(1-progPlaus(p.root,p.minor,k.root,k.minor,tonic,minor)):0;
  let dp=null;const back=[];
  for(let i=0;i<n;i++){const l=lists[i],nd=new Float64Array(S),bk=new Int16Array(S);
   for(let k=0;k<S;k++){const e=l?(l.has(ids[k])?l.get(ids[k]).loss:LOSS0)+info.get(ids[k]).complexity*.01:0;
    if(dp===null){nd[k]=e+(prev&&prev.id!==ids[k]?pp(prev,fn.get(ids[k])):0);bk[k]=-1;continue;}
    let bv=dp[k],bi=k;for(let q=0;q<S;q++){if(q===k)continue;const v=dp[q]+SW+pp(fn.get(ids[q]),fn.get(ids[k]));if(v<bv-1e-9){bv=v;bi=q;}}
    nd[k]=bv+e;bk[k]=bi;}
   dp=nd;back.push(bk);}
  let k=0;for(let q=1;q<S;q++)if(dp[q]<dp[k]-1e-9)k=q;
  const seq=new Array(n);for(let i=n-1;i>=0;i--){seq[i]=k;k=back[i][k];}
  return seq;};
 const seq=run(true);
 if(state&&opt?.chordDebug){const o=run(false);if(o.some((v,i)=>v!==seq[i])){state.fired++;if(state.examples.length<600)state.examples.push([Math.round(time*100)/100,o.map(v=>info.get(ids[v]).name).join(' '),seq.map(v=>info.get(ids[v]).name).join(' ')]);}}
 state&&(state.prev={id:ids[seq[n-1]],...fn.get(ids[seq[n-1]])});
 const out=[];for(let i=0;i<n;i++){const id=ids[seq[i]],last=out[out.length-1];if(last&&last.id===id)last.to=i+1;else out.push({id,name:info.get(id).name,from:i,to:i+1});}
 if(out.length===1)return {names:[out[0].name],cuts:null};
 const cuts=out.map((g,i)=>i?Math.round(g.from/n*1e4)/1e4:0);
 return {names:out.map(g=>g.name),cuts:cuts.length===2&&cuts[1]===.5?null:cuts};
}
exports.barChords=barChords;
// Fixed numeric note slots for dense SMFs. No allocation per event. Sparse fallback for many tracks.
class DenseNoteState {
 constructor(n){this.slots=new Int32Array(n);}
 has(k){return this.slots[k]!==0;}
 get(k){const v=this.slots[k];return v?v-1:undefined;}
 set(k,v){this.slots[k]=v+1;return this;}
 delete(k){const v=this.slots[k];this.slots[k]=0;return !!v;}
 *[Symbol.iterator](){const a=this.slots;for(let i=0;i<a.length;i++)if(a[i])yield [i,a[i]-1];}
}
const CHUNK_BARS = 48;   // a chunk = 12 pages of 4 bars: windows start at chunk boundaries, so the rows of a window never shift when the next one is loaded
const SKIM_CACHE = 16 * 1048576;
// Windowed score (very long / huge MIDI, O(1) memory). skimScore walks the bars without engraving anything (events still update tempo, meter and key) and
//   - reports a checkpoint at the start of every stride-th chunk (o.onChunk), each a few hundred bytes (cursor positions + the small bar state),
//   - gathers the staff layout of the whole file (o.staves) from the same pass,
//   - can start at a checkpoint (o.resume) and stop at a bar (o.stopBar) or a clock second (o.stopTime).
async function skimScore(file, wasm, rate, o = {}, progress = () => { }) {
    const stats = new Map(), tracks = new Map(), costs = getClefTables(); let scoreKey = 0, stopped = null;
    const stride = Math.max(1, o.stride | 0 || 1);
    const onEvent = o.staves ? r => { if (r[5] === 89 && r[7] >= 2) scoreKey = clamp(r[11], -7, 7); if ((r[2] >> 4) === 9 && r[4]) staffNote(stats, tracks, costs, scoreKey, r); } : null;
    const skim = {
        chunk: o.onChunk ? cp => { if ((cp.bar / CHUNK_BARS) % stride === 0) o.onChunk(cp); } : null,
        stop: (o.stopBar !== undefined || o.stopTime !== undefined) ? (bar, time) => { if (bar >= (o.stopBar ?? Infinity) || time >= (o.stopTime ?? Infinity)) { stopped = { bar, time }; return true; } return false; } : null
    };
    await prepareScore(file, wasm, rate, 1e12, progress, false, { chords: false, win: { resume: o.resume || null, cacheBytes: SKIM_CACHE, onEvent }, skim });
    return { staves: o.staves ? buildStaffDefs(stats, tracks, normalizeGroups(o.groups), o.clefMode) : null, stopped };
}
// Early staff layout of the windowed score: one tight scan of the raw note-on bytes (running status, no clock, no checkpoints, track after track) that yields exactly the
// inputs buildStaffDefs needs - per subtrack (track, channel) a count per key and per key-signature sign (flat keys use the flat ledger-line cost table). The result is the
// same layout as skimScore's (the view checks that when the index pass ends). { staves, uncertain }: uncertain = a flat key signature in a later track starts before notes
// of an earlier one, so which cost table those notes use would depend on the merged clock order; the caller then waits for the index pass instead. null = unreadable.
function prescanStaves(file, o = {}) {
    const size = file.size; if (!Number.isSafeInteger(size) || size < 14) return null;
    let reader = null;
    const readAt = typeof file.readAt === 'function' ? (p, n) => file.readAt(p, n) : typeof FileReaderSync === 'function' ? (p, n) => new Uint8Array((reader ??= new FileReaderSync()).readAsArrayBuffer(file.slice(p, p + n))) : null;
    if (!readAt) return null;
    const be4 = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
    const h = readAt(0, 14); if (be4(h, 0) !== 0x4d546864) return null;
    const header = be4(h, 4), format = (h[8] << 8) | h[9], ntracks = (h[10] << 8) | h[11], division = (h[12] << 8) | h[13];
    if (header < 6 || header + 8 > size || format > 1 || !ntracks || (format === 0 && ntracks !== 1) || !division) return null;
    const BLOCK = 4 << 20, subs = new Map(), ks = []; let pos = 8 + header, maxEarlier = 0, anyNeg = false, uncertain = false;
    try {
        for (let id = 0; id < ntracks; id++) {
            if (pos + 8 > size) { if (id) break; return null; }
            const th = readAt(pos, 8); if (be4(th, 0) !== 0x4d54726b) { if (id) break; return null; }
            let n = be4(th, 4); pos += 8; if (pos + n > size) n = size - pos;
            const end = pos + n, prior = ks.slice().sort((a, b) => a.tick - b.tick || a.track - b.track);
            let buf = null, bs = 0, bend = 0, p = pos, tick = 0, run = 0, ep = 0, pTick = -1, pNeg = 0, oTick = -1, oNeg = 0, neg = 0, nextPT = prior.length ? prior[0].tick : Infinity, trackMax = 0, cur = null, curId = -1;
            while (p < end) {
                if (p + 16 > bend && bend < end) { bs = p; const len = Math.min(BLOCK, end - p); buf = readAt(p, len); bend = p + len; }
                let i = p - bs, v = 0, b, c = 0;
                do { b = buf[i++]; v = v * 128 + (b & 127); if (++c > 4) return null; } while (b >= 128);
                tick += v;
                let s = buf[i++];
                if (s < 128) { if (!run) return null; i--; s = run; } else if (s < 240) run = s;
                if (tick >= nextPT) { while (ep < prior.length && prior[ep].tick <= tick) { pTick = prior[ep].tick; pNeg = prior[ep].neg; ep++; } nextPT = ep < prior.length ? prior[ep].tick : Infinity; neg = oTick >= pTick ? oNeg : pNeg; }
                if (s === 255 || s === 240 || s === 247) {
                    let meta = 0; if (s === 255) meta = buf[i++];
                    let L = 0; c = 0; do { b = buf[i++]; L = L * 128 + (b & 127); if (++c > 4) return null; } while (b >= 128);
                    if (meta === 89 && L >= 2) {
                        const k = (buf[i] << 24) >> 24, ng = k < 0 ? 1 : 0;
                        if (tick < maxEarlier && (ng || anyNeg)) uncertain = true;
                        if (ng) anyNeg = true;
                        ks.push({ tick, track: id, neg: ng }); oTick = tick; oNeg = ng; neg = oTick >= pTick ? oNeg : pNeg;
                    }
                    p = bs + i + L; continue;
                }
                if (s < 128 || s >= 240) return null;
                const hi = s >> 4, a = buf[i++]; let bb = 0; if (hi !== 12 && hi !== 13) bb = buf[i++];
                if (a > 127 || bb > 127) return null;
                p = bs + i;
                if (p > end) break;   // truncated last event (the cursor clamps the track the same way)
                if (hi === 9 && bb) {
                    const cid = id * 16 + (s & 15);
                    if (cid !== curId) { curId = cid; if (!(cur = subs.get(cid))) subs.set(cid, cur = { track: id, ch: s & 15, cnt: new Uint32Array(256) }); }
                    cur.cnt[(neg << 7) | a]++; if (tick > trackMax) trackMax = tick;
                }
            }
            if (trackMax > maxEarlier) maxEarlier = trackMax;
            pos += n;
        }
    } catch { return null; }
    const costs = getClefTables(), stats = new Map(), tracks = new Map();
    for (const [id, u] of [...subs].sort((a, b) => a[0] - b[0])) {
        const s = { track: u.track, ch: u.ch, keys: new Uint8Array(128), lastTick: NaN, cost: null };
        if (u.ch !== 9) s.cost = { track: u.track, channel: u.ch, notes: 0, treble: 0, bass: 0, trebleDistance: 0, bassDistance: 0 };
        for (let f = 0; f < 2; f++) for (let k = 0; k < 128; k++) {
            const m = u.cnt[f * 128 + k]; if (!m) continue; s.keys[k] = 1;
            if (u.ch !== 9) { const t = s.cost, tr = costs[f].treble[k], ba = costs[f].bass[k]; t.notes += m; t.treble += m * tr[0]; t.bass += m * ba[0]; t.trebleDistance += m * tr[1]; t.bassDistance += m * ba[1]; }
        }
        stats.set(id, s); if (s.cost) tracks.set(id, s.cost);
    }
    return { staves: buildStaffDefs(stats, tracks, normalizeGroups(o.groups), o.clefMode), uncertain };
}
// Engrave one chunk (CHUNK_BARS bars from the checkpoint cp, or from the start when cp is null) as raster pages. endTime = clock second where the chunk ends (Infinity at the end of the file).
async function windowScore(file, wasm, rate, o, progress = () => { }) {
    const first = o.cp ? o.cp.bar : 0, options = o.options;   // options: the worker's score options (+ page render hooks); staves/win are set here
    options.staves = o.staves || undefined;
    options.win = { resume: o.cp || null, limit: Number.isFinite(o.endTime) ? o.endTime + .5 : Infinity, cacheBytes: SKIM_CACHE, retainFrom: first, retainTo: first + CHUNK_BARS };
    const r = await prepareScore(file, wasm, rate, 1e12, progress, true, options);
    return { defs: r.defs, pages: r.pages, sourceLayout: r.sourceLayout, firstBar: first, staves: r.staves };
}
async function prepareScore(file, wasm, rate, duration, progress = () => { }, raster = false, options = {}) {
    const win = options.win || null, skim = options.skim || null;
    // Windowed score (huge MIDI): no repeat folding, no whole-file scan; the staff layout comes from the index pass (options.staves) or from the window itself.
    let { repeatIds, defs, mapping, pitchSplit = new Map(), ranges, tripletBeats, graces, ornamentOn, ornamentOff, denseMeasures, lastOn = -1, tempoEvents = [] } = skim
        ? { repeatIds: [], defs: [], mapping: new Map(), ranges: [], tripletBeats: new Set(), graces: new Map(), ornamentOn: new Map(), ornamentOff: new Map(), denseMeasures: [] }
        : await scoreLayout(file, wasm, rate, progress, {...options,collectRepeats:!win});
    if (win) lastOn = -1;
    progress(.18);
    function denseAt(t){let lo=0,hi=denseMeasures.length;while(lo<hi){const m=(lo+hi)>>>1;if(denseMeasures[m].end<=t)lo=m+1;else hi=m;}const m=denseMeasures[lo];return m&&m.start<=t?m:null;}
    const identities = repeatIds || [], plan = win ? { keep: [], map: [], marks: [] } : (0, score_repeats_js_1.repeatPlan)(identities), keep = new Set(plan.keep), timeline = [];
    let previousBar = null;
    const fixedLayout = staffLayout(defs, ranges);
    const exportList = options.exportScore ? [] : null, exportStem = exportList ? { rows: scoreRowsForStems(defs), pos: scoreStemPositions(defs) } : null, exportInfo = { dense: false };
    const c = await scoreCursor(file, wasm, rate, win);
    let e = c.next(), ppq = c.division, smpte = !!(ppq & 32768);
    if (smpte) {
        const f = 256 - (ppq >> 8);
        ppq = (f === 29 ? 29.97 : f) * (ppq & 255) / 2;
    }
    // Fermatas written as a brief tempo drop: a sudden slowdown (>=25%) that returns to the earlier tempo within 3 beats.
    // Gradual ritardandos never recover and are ignored; a tempo map with many such drops is an expressive performance, not fermatas.
    const fermataSpans = [];
    if (!smpte && tempoEvents.length > 2) {
        const ev = [];
        for (const [t, bpm] of tempoEvents.slice().sort((a, b) => a[0] - b[0]))
            if (ev.length && ev.at(-1)[0] === t)
                ev[ev.length - 1] = [t, bpm];
            else
                ev.push([t, bpm]);
        for (let i = 1; i < ev.length; i++) {
            const base = ev[i - 1][1];
            if (!(ev[i][1] <= base * .75))
                continue;
            let j = i + 1;
            while (j < ev.length && ev[j][1] < base * .85 && ev[j][0] - ev[i][0] <= 3 * ppq)
                j++;
            if (j < ev.length && ev[j][1] >= base * .85 && ev[j][0] - ev[i][0] <= 3 * ppq && (lastOn < 0 || ev[i][0] <= lastOn)) {
                fermataSpans.push({ a: ev[i][0], b: ev[j][0], base });
                i = j;
            }
        }
        if (fermataSpans.length > Math.max(4, (lastOn > 0 ? lastOn : 0) / ppq / 16))
            fermataSpans.length = 0;
    }
    const state=()=>file.size>16*1024*1024&&c.tracks<=512?new DenseNoteState(c.tracks*2048):new Map();
    const size = defs.length * 128, held = new Uint32Array(size), hits = new Uint8Array(size), active = state(), index = new Map(defs.map((d, i) => [d.staffId, i]));
    const staffIndex=new Map([...mapping].map(([id,s])=>[id,index.get(s)]));
    const splitIndex=new Map([...pitchSplit].map(([id,[lo,hi]])=>[id,[index.get(lo),index.get(hi)]]));
    let tick = 0, time = 0, tempo = 120, num = 4, den = 4, key = 0, minor = false, bar = 1, processed = 0, prev = new Uint8Array(size);
    const chordState={prev:null,fired:0,examples:[]},chordCutsByDisplay=[];let chordOnsets=new Map(),onsetTick=NaN,onsetCounts=null;const chordPC=new Uint32Array(192),channelMasks=new Uint16Array(16);function pressed(ch,k,delta){const p=k%12,i=ch*12+p;chordPC[i]+=delta;if(chordPC[i])channelMasks[ch]|=1<<p;else channelMasks[ch]&=~(1<<p);}const chordEnabled=options.chords!==false, chordKeys=new Uint32Array(128), chordActive=state(), chordSustain=state(), chordPedal=new Uint8Array(16);
    function chordEvent(type,ch,k,id,vel){if(!chordEnabled||ch===9)return;
      if(type===9&&vel){if(chordSustain.delete(id))chordKeys[k]--;if(!chordActive.has(id)){chordActive.set(id,k);chordKeys[k]++;pressed(ch,k,1);}}
      else if(type===8||type===9){if(chordActive.delete(id)){pressed(ch,k,-1);if(chordPedal[ch])chordSustain.set(id,k);else chordKeys[k]--;}}
      else if(type===11&&(k===64||k===120||k===123||k===121)){if(k===64)chordPedal[ch]=vel>=64;else if(k===121)chordPedal[ch]=0;
       if(!chordPedal[ch]||k===120||k===123){for(const [i,p] of chordSustain)if((i%2048>>7)===ch){chordSustain.delete(i);chordKeys[p]--;}}
       if(k===120||k===123)for(const [i,p] of chordActive)if((i%2048>>7)===ch){chordActive.delete(i);chordKeys[p]--;pressed(ch,p,-1);}
      }}
    const ornamentHeld = new Map(), velocityBucket=new Float64Array(defs.length).fill(-1), velocityRecord=Array(defs.length);
    const graceQueue = [], markQueue = [], navigationQueue = [], velocityStats = new Map(), expression = new Uint8Array(16).fill(127), legato = new Uint8Array(16), pedal = new Uint8Array(16), previousDynamics = new Int8Array(defs.length).fill(-1), explicitDynamics = new Uint8Array(defs.length);
    const pages = [], pending = [], counts = new Float64Array(win ? 2 : Math.ceil(duration * 100) + 2);
    if (win?.resume) { const r = win.resume; tick = r.tick; time = r.time; tempo = r.tempo; num = r.num; den = r.den; key = r.key; minor = r.minor; bar = r.bar + 1; expression.set(r.expr); legato.set(r.leg); pedal.set(r.ped); }
    // A checkpoint between two bars: everything needed to start engraving at this bar without the earlier ones (notes sounding across the boundary are not carried).
    const checkpoint = (index, t, tm) => ({ bar: index, tick: t, time: tm, tempo, tempoUs: c.tempoUs ? c.tempoUs() : 500000, num, den, key, minor, e: Float64Array.from(e), cur: { ...c.snapshot(), secs: e[10], tempo: c.tempoUs ? c.tempoUs() : 500000 }, expr: Array.from(expression), leg: Array.from(legato), ped: Array.from(pedal) });
    const move = t => { time += Math.max(0, t - tick) / ppq * 60 / (smpte ? 120 : tempo); tick = t; };
    function consume() {
        const s = e[2], type = s >> 4, ch = s & 15, k = e[3], id = e[1] * 2048 + ch * 128 + k, t = e[0];
        const dense=denseMeasures.length?denseAt(t):null;
        chordEvent(type,ch,k,id,e[4]);if(chordEnabled&&ch!==9&&type===9&&e[4]){const bucket=dense?(t<(dense.start+dense.end)/2?dense.start:(dense.start+dense.end)/2):t;if(bucket!==onsetTick||!onsetCounts){onsetTick=bucket;onsetCounts=chordOnsets.get(bucket);if(!onsetCounts)chordOnsets.set(bucket,onsetCounts=new Float64Array(192));}onsetCounts[ch*12+k%12]++;}
        if (type === 9 && e[4]) {
            counts[Math.min(counts.length - 1, Math.max(0, Math.ceil(e[10] * 100 - 1e-8)))]++;
            const split = splitIndex.get(e[1] * 16 + ch);
            const si = split ? (k < 60 ? split[0] : split[1]) : staffIndex.get(e[1] * 16 + ch);
            if (si !== undefined) {
                const g = !dense && graces.size && graces.get((0, score_notation_js_1.graceId)(e[1], ch, k, t));
                const orn=!dense&&ornamentOn.size&&ornamentOn.get((0, score_notation_js_1.graceId)(e[1],ch,k,t));
                if(orn){if(orn.first){const q=orn.c,slot=si*128+q.principal;held[slot]++;hits[slot]=1;ornamentHeld.set(q,slot);markQueue.push({si,t,kind:"ornament",text:q.kind,pitch:q.principal,inferred:true});}}
                else if (g) {
                    graceQueue.push({ ...g, si });
                }
                else {
                    const p = si * 128 + k;
                    if (!active.has(id)) {
                        active.set(id, p);
                        held[p]++;
                    }
                    hits[p] = 1;
                    {const bucket = Math.floor(t / ppq), key = bucket * defs.length + si;
                    let v=velocityRecord[si];if(velocityBucket[si]!==bucket||!v){v=velocityStats.get(key);if(!v)velocityStats.set(key,v={si,t,sum:0,n:0});velocityRecord[si]=v;velocityBucket[si]=bucket;}
                    v.sum += e[4] * (.55 + .45 * expression[ch] / 127);
                    v.n++;}
                }
            }
        }
        else if (type === 8 || type === 9) {
            const orn=ornamentOff.size&&ornamentOff.get((0, score_notation_js_1.graceId)(e[1],ch,k,t));
            if(orn){if(orn.last&&ornamentHeld.has(orn.c)){held[ornamentHeld.get(orn.c)]--;ornamentHeld.delete(orn.c);}}
            else if (active.has(id)) {
                held[active.get(id)]--;
                active.delete(id);
            }
        }
        else if (type === 11) {
            if (k === 11)
                expression[ch] = e[4];
            else if (k === 64 && ch !== 9) {
                const on = e[4] >= 64 ? 1 : 0;
                if (on !== pedal[ch]) {
                    pedal[ch] = on;
                    const si = defs.findLastIndex(d => d.channels.includes(ch));
                    if (si >= 0)
                        markQueue.push({ si, t, kind: 'pedal', text: on ? 'Ped.' : '✳' });
                }
            }
            else if (k === 68) {
                const on = e[4] >= 64 ? 1 : 0;
                if (on !== legato[ch]) {
                    legato[ch] = on;
                    for (let si = 0; si < defs.length; si++)
                        if (defs[si].channels.includes(ch) && ch !== 9)
                            markQueue.push({ si, t, kind: 'expression', text: on ? 'legato' : 'non legato' });
                }
            }
            else if (k === 120 || k === 123) {
                for (const [id, p] of active)
                    if (((id % 2048) >> 7) === ch) {
                        held[p]--;
                        active.delete(id);
                    }
            }
        }
        else if ((e[5] === 1 || e[5] === 6 || e[5] === 7) && e[7] <= 96) {
            const raw = c.text(e).trim(), nav = raw.match(/^(?:D\.?\s*C\.?|D\.?\s*S\.?)(?:\s+al\s+(?:Fine|Coda))?$|^(?:Segno|Coda|To Coda|Fine|Repeat Start|Repeat End)$/i);
            if (nav)
                navigationQueue.push({ t, text: raw });
            const mark = (0, score_notation_js_1.parseNotationText)(raw);
            if (mark) {
                const targets = new Set();
                for (let ch = 0; ch < 16; ch++) {
                    const si = staffIndex.get(e[1] * 16 + ch);
                    if (si !== undefined)
                        targets.add(si);
                }
                if (!targets.size && defs.length)
                    targets.add(0);
                for (const si of targets)
                    markQueue.push({ si, t, ...mark });
            }
        }
        else if (e[5] === 81 && e[8])
            tempo = (60000000 / e[8]);
        else if (e[5] === 89 && e[7] >= 2) {
            const m = c.bytes(e);
            key = clamp((m[0] << 24) >> 24, -7, 7);
            minor = m[1] === 1;
        }
        else if (e[5] === 88 && e[7] >= 2) {
            const m = c.bytes(e);
            if (m[0] > 0 && m[0] <= 32 && m[1] <= 6) {
                num = m[0];
                den = 2 ** m[1];
            }
        }
        e = c.next();
        if ((++processed & 262143) === 0)
            progress(.40 + .59 * c.progress);
    }
    function annotations(start, end, step, units) { const marks = defs.map(() => []), ornaments = defs.map(() => []), stats = defs.map(() => []); for (let i = graceQueue.length - 1; i >= 0; i--) {
        const g = graceQueue[i];
        if (g.tick < end) {
            graceQueue.splice(i, 1);
            ornaments[g.si].push({ ...g, at: clamp(Math.round((g.tick - start) / step), 0, units - 1) });
        }
    } for (let i = markQueue.length - 1; i >= 0; i--) {
        const m = markQueue[i];
        if (m.t < end) {
            markQueue.splice(i, 1);
            if (marks[m.si].length < 96)
                marks[m.si].push({ ...m, at: clamp(Math.round((m.t - start) / step), 0, units - 1) });
            if (m.kind === 'dynamic')
                explicitDynamics[m.si] = 1;
        }
    } for (const [k, v] of velocityStats) {
        if (v.t < end) {
            velocityStats.delete(k);
            if(velocityRecord[v.si]===v)velocityRecord[v.si]=null;
            stats[v.si].push(v);
        }
    } for (let si = 0; si < defs.length; si++) {
        const v = stats[si].sort((a, b) => a.t - b.t);
        if (!explicitDynamics[si] && v.length) {
            const sum = v.reduce((a, b) => a + b.sum, 0), n = v.reduce((a, b) => a + b.n, 0), level = (0, score_notation_js_1.dynamicLevel)(sum / n, previousDynamics[si]);
            if (level !== previousDynamics[si]) {
                marks[si].push({ kind: 'dynamic', text: (0, score_notation_js_1.dynamicName)(level), at: clamp(Math.round((v[0].t - start) / step), 0, units - 1), inferred: true });
                previousDynamics[si] = level;
            }
            if (v.length >= 3) {
                const means = v.map(a => a.sum / a.n), delta = means.at(-1) - means[0];
                if (Math.abs(delta) >= 24 && means.every((x, i) => !i || (delta > 0 ? x >= means[i - 1] - 3 : x <= means[i - 1] + 3)))
                    marks[si].push({ kind: 'hairpin', text: delta > 0 ? 'cresc' : 'dim', at: clamp(Math.round((v[0].t - start) / step), 0, units - 1), end: clamp(Math.round((v.at(-1).t - start) / step), 0, units - 1), inferred: true });
            }
        }
        marks[si].sort((a, b) => a.at - b.at);
    } return { marks, ornaments }; }
    const at = () => e ? e[0] : Infinity;
    // Identical or invalid repeated time-signature metadata does not end a bar.
    const meterChange = () => { if (!e || e[5] !== 88 || e[7] < 2) return false; const m=c.bytes(e); return m[0]>0 && m[0]<=32 && m[1]<=6 && (m[0]!==num || 2**m[1]!==den); };
    const jobs=new Set(); let renderFailure=null;
    async function finishPage() { const measures = pending.splice(0,4), index=pages.length; const metadata={start:measures[0].start,end:measures.at(-1).end,measures:measures.map(({start,end,units,clock,inset})=>({start,end,units,clock,inset}))};
        if(exportList){for(const m of measures){if(m.dense)exportInfo.dense=true;else exportList.push(scoreExportMeasure(defs,m,exportStem.rows,exportStem.pos));}return;}
        if(raster&&options.renderPageAsync){pages.push(null);const job=Promise.resolve().then(()=>options.renderPageAsync(defs,measures,fixedLayout)).then(graphic=>{pages[index]={...metadata,...graphic};},e=>{renderFailure=e;}).finally(()=>jobs.delete(job));jobs.add(job);if(jobs.size>=options.renderConcurrency)await Promise.race(jobs);if(renderFailure)throw renderFailure;return;}
        if(raster&&typeof OffscreenCanvas==='undefined')throw Error('Score preparation requires OffscreenCanvas. Use a current Chromium or Firefox browser.');if(raster)await loadScoreFont();const rendered=renderPage(defs,measures,raster,fixedLayout);const graphic=raster?await pageImages(rendered):{svg:rendered.svg,layers:rendered.layers,height:rendered.height};pages.push({...metadata,...graphic}); }
    do {
        const startTick = tick, start = time;
        if (skim) { if (skim.chunk && e && (bar - 1) % CHUNK_BARS === 0) skim.chunk(checkpoint(bar - 1, startTick, start)); if (skim.stop && skim.stop(bar - 1, start)) break; }
        else if (win && bar - 1 >= win.retainTo) break;
        while (at() <= startTick) {
            consume();
        }
        const dense=!!denseAt(startTick), mn = num, md = den, mt = (fermataSpans.find(f => startTick >= f.a && startTick < f.b)?.base ?? tempo), mk = key, mi = minor, legatoStart = defs.map(d => !dense&&d.channels.some(ch=>!!legato[ch])), triplets = new Set();
        if (!smpte && md === 4)
            for (let b = 0; b < mn; b++)
                if (tripletBeats.has(startTick + b * ppq))
                    triplets.add(b);
        const scale = triplets.size ? 3 : 1, step = ppq / (16 * scale);
        let end = startTick + mn * 4 / md * ppq;
        const cells = [], attacks = [], clock = [[0, start]], chordCells=[], usedPitches=new Uint8Array(size);
        const originalIndex=bar-1,known=originalIndex<identities.length,display=known?plan.map[originalIndex]:plan.keep.length+originalIndex-identities.length,retained=win?(!skim&&originalIndex>=win.retainFrom):(!known||keep.has(originalIndex)||!!options.exportScore);
        let lastTempo = tempo;
        function advanceEvent() { move(at()); consume(); if (tempo !== lastTempo) {
            clock.push([(tick - startTick) / step, time, tempo]);
            lastTempo = tempo;
        } }
        for (let i = 0; i < Math.ceil(mn * 64 / md * scale); i++) {
            const boundary = startTick + i * step, cut = Math.min(end, boundary + step / 2);
            if (boundary >= end - 1e-7)
                break;
            while (at() < cut - 1e-7) {
                if (meterChange() && at() > startTick) {
                    end = at();
                    break;
                }
                advanceEvent();
            }
            if (boundary >= end - 1e-7)
                break;
            if(retained){const cell = new Uint8Array(size);
            for (let k = 0; k < size; k++){const v=held[k] > 0 || hits[k] > 0 ? 1 : 0;cell[k]=v;usedPitches[k]|=v;}
            if(chordEnabled){let low=-1;for(let k=0;k<128;k++)if(chordKeys[k]){low=k%12;break;}let pressedMask=0;for(const m of channelMasks)pressedMask|=m;chordCells.push([pressedMask,low,channelMasks.slice()]);}
            cells.push(cell);attacks.push(hits.slice());}else cells.push(null);
            hits.fill(0);
        }
        while (at() < end - 1e-7) {
            if (meterChange() && at() > startTick) {
                end = at();
                break;
            }
            advanceEvent();
        }
        move(end);
        clock.push([cells.length, time]);
        while (at() <= end + 1e-7)
            consume();
        const next = Uint8Array.from(held, (v, i) => v && !hits[i] ? 1 : 0);
        // Final bar: notes still held past the bar that holds the last attack end here (no tie chain);
        // a real overhang becomes a fermata and the bar's clock is stretched to the release.
        const finalHold = lastOn >= 0 && startTick <= lastOn && lastOn < end && next.some(v => v);
        let fermataHold = false;
        if (finalHold) {
            let release = end, releaseTime = time;
            while (e) {
                const tt = at();
                move(tt); // integrate with the tempo in effect BEFORE this event
                if (((e[2] >> 4) === 8 || ((e[2] >> 4) === 9 && !e[4])) && tt > release) {
                    release = tt; releaseTime = time;
                }
                consume();
            }
            next.fill(0);
            fermataHold = release - end > ppq / 4;
            time = releaseTime;
            clock[clock.length - 1] = [cells.length, time];
        }
        const beat = (md === 8 && mn % 3 === 0 ? 24 : Math.max(1, 64 / md)) * scale;
        const rows = retained ? defs.map((d, i) => { const r = segs(cells, attacks, prev, next, i, beat, scale, triplets,usedPitches,d.clef === 'perc'); return d.clef === 'perc' || dense || r.length > 512 ? r : (0, score_notation_js_1.refineRhythm)(r, cells.length, beat, scale, triplets, scoreDurations, !e || finalHold); }) : null;
        if (!dense && fermataHold && rows)
            rows.forEach((r, i) => { if (!r || defs[i].clef === 'perc')
                return; let last = -1; for (const s of r)
                if (s.k >= 0 && s.at + (s.len || 1) >= cells.length - 1 && s.at > last)
                    last = s.at; const top = r.filter(s => s.k >= 0 && s.at === last).sort((a, b) => b.k - a.k)[0]; if (top)
                top.fermata = true; });
        if (rows && !dense)
            for (const f of fermataSpans) {
                if (f.a < startTick || f.a >= end)
                    continue;
                const ca = Math.floor((f.a - startTick) / step + 1e-6);
                rows.forEach((r, i) => { if (!r || defs[i].clef === 'perc')
                    return; let at = -1; for (const x of r)
                    if (x.k >= 0 && x.at <= ca && ca < x.at + (x.len || 1) && x.at > at)
                        at = x.at; const top = r.filter(x => x.k >= 0 && x.at === at).sort((a, b) => b.k - a.k)[0]; if (top)
                    top.fermata = true; });
            }
        /* Dense bars keep ONLY velocity dynamics + pedal marks (measured: no CPU/RSS cost beyond noise on the 44 MB Touhou file; <=96 marks per staff per bar). Hairpins, expression/CC68 slurs, ornaments, graces, staccato, fermata stay skipped. */const decoration = annotations(startTick, end, step, cells.length);if(dense){decoration.marks=decoration.marks.map(l=>l.filter(m=>m.kind==='dynamic'||m.kind==='pedal'));decoration.ornaments=defs.map(()=>[]);}
        const nav = [];
        for (let ni = navigationQueue.length - 1; ni >= 0; ni--)
            if (navigationQueue[ni].t < end) {
                nav.unshift(navigationQueue[ni].text);
                navigationQueue.splice(ni, 1);
            }
        prev = next;
        const rmark = { ...(plan.marks[originalIndex] || {}) };
        if (retained && plan.keep.length === identities.length) {
            for (const label of nav) {
                if (/^repeat start$/i.test(label))
                    rmark.repeatStart = true;
                else if (/^repeat end$/i.test(label))
                    rmark.repeatEnd = true;
                else if (/^(segno|coda)$/i.test(label))
                    rmark.before = label;
                else
                    rmark.after = label;
            }
        }
        const keyChanged = !previousBar || previousBar.key !== mk || previousBar.minor !== mi, meterChanged = !previousBar || previousBar.num !== mn || previousBar.den !== md, tempoChanged = !previousBar || Math.abs(Math.round(previousBar.tempo) - Math.round(mt)) >= 2;
        const leadingGrace = Math.max(0, ...decoration.ornaments.flat().filter(g=>g.at===0).map(g=>g.count||1)); const inset = 18 + (leadingGrace ? 12*leadingGrace+8 : 0) + (keyChanged ? Math.abs(mk) * 10 + (previousBar && previousBar.key !== mk ? Math.abs(previousBar.key) * 10 : 0) : 0) + (meterChanged ? 30 : 0) + (rmark.repeatStart ? 12 : 0);
        let chords=null,chordCuts=null;if(chordEnabled){if(retained){if(options.chordLegacy){const mid=startTick+(end-startTick)/2,split=Math.ceil(chordCells.length/2),a=chordHalf(chordCells.slice(0,split),chordOnsets,startTick,mid),b=chordHalf(chordCells.slice(split),chordOnsets,mid,end);chords=chooseChords(rankChords(a.hist,a.bass,mk,mi,a.evidence),rankChords(b.hist,b.bass,mk,mi,b.evidence));}else{const cc=barChords(chordCells,chordOnsets,startTick,end,mn,md,mk,mi,chordState,options,start);chords=cc.names;chordCuts=cc.cuts;}}for(const t of chordOnsets.keys())if(t<end)chordOnsets.delete(t);if(onsetTick<end){onsetTick=NaN;onsetCounts=null;}}
        const measure = { originalIndex, dense, chords, chordCuts, ...decoration, legatoStart, number: display + 1, start, end: time, num: mn, den: md, tempo: mt, key: mk, minor: mi, keyChanged, meterChanged, tempoChanged, oldKey: previousBar?.key || 0, repeat: rmark, inset, units: Math.max(1, cells.length), beat, rows, clock };
        if (!win) timeline.push({ start, end: time, display, clock, units: measure.units });
        bar++;
        if (retained) {
            reconcileScoreTies(previousBar,measure);
            pending.push(measure);
            previousBar = measure;
            if (pending.length === 5)
                await finishPage();
        }
        if (bar % 16 === 0)
            progress(.18 + .8 * c.progress);
        if (finalHold)
            break;
    } while (e && time < Math.max(duration + 1, 1) || (!win && time < duration - 1e-6));
    reconcileScoreTies(previousBar,null);
    while (pending.length)
        await finishPage();
    await Promise.all(jobs); if(renderFailure)throw renderFailure;
    for (let i = 1; i < counts.length; i++)
        counts[i] += counts[i - 1];
    progress(1);
    return { defs, clefMode: options.clefMode === 'single' ? 'single' : 'split', pages, counts, denseMeasures, sourceLayout:fixedLayout, timeline: !win && timeline.some((m, i) => m.display !== i) ? timeline : null, staves: win ? { defs, mapping, pitchSplit, ranges } : undefined, exportScore: exportList ? { defs: defs.map(d => ({ ch: d.ch, clef: d.clef })), measures: exportList, dense: exportInfo.dense } : undefined };
}
const BLACK=Uint8Array.from({length:128},(_,k)=>[1,3,6,8,10].includes(k%12)?1:0);
const black=k=>k>=0&&k<128&&Number.isInteger(k)?!!BLACK[k]:[1,3,6,8,10].includes(k%12);
// Key-aware enharmonic spelling: E#/B# (sharp keys) and Cb/Fb (flat keys) for white-key pitches that the key signature names.
const enharmonicAlter = (k, key) => { if (!Number.isInteger(k) || k < 1 || k > 126 || black(k)) return 0; const pc = k % 12;
    if (key >= 6 && pc === 5) return 1; if (key >= 7 && pc === 0) return 1; if (key <= -6 && pc === 11) return -1; if (key === -7 && pc === 4) return -1; return 0; };
const spelledK = (k, key) => k - enharmonicAlter(k, key);
const spelling = (k, key) => { const a = enharmonicAlter(k, key); if (a) return { degree: diatonic(k - a), alter: a }; return { degree: diatonic(k) + (key < 0 && black(k) ? 1 : 0), alter: black(k) ? (key < 0 ? -1 : 1) : 0 }; };
const sharpOrder = [3, 0, 4, 1, 5, 2, 6], flatOrder = [6, 2, 5, 1, 4, 0, 3];
const keyAlter = (degree, key) => ((key < 0 ? flatOrder : sharpOrder).slice(0, Math.abs(key)).includes((degree % 7 + 7) % 7) ? Math.sign(key) : 0);
const keyName = (key, minor) => (minor ? ['A♭', 'E♭', 'B♭', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'C♯', 'G♯', 'D♯', 'A♯'] : ['C♭', 'G♭', 'D♭', 'A♭', 'E♭', 'B♭', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'C♯'])[key + 7] + (minor ? ' minor' : ' major');
function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c])); }
// A single vertical layout for the entire score keeps staves aligned when
// pre-rendered measures from different pages are displayed side by side.
function staffLayout(defs, ranges) {
    // One owned band per source staff. All vertical extents are in layout
    // coordinates BEFORE the optional chord band is added. Keep the entire
    // dynamics/pedal zone with its owner; never derive a cut from the next
    // staff's expression baseline.
    const offsets = [], markY = [], expressionY = [], staffBands = [];
    let top = 83;
    for (let i = 0; i < defs.length; i++) {
        let min = 0, max = 40;
        const d = defs[i];
        for (let k = 0; k < 128; k++) if (ranges[i][k]) {
            const p = d.clef === 'perc' ? 20 - ((k - 35) % 9 - 4) * 5 : 40 - (diatonic(k) - (d.clef === 'bass' ? diatonic(43) : diatonic(64))) * 5;
            // Include flat spelling, flags, slurs, tuplets and antialiasing.
            min = Math.min(min, p - 70);
            max = Math.max(max, p + 38);
        }
        const anchor = top + 36 - min;
        const marks = anchor + max + 13;
        // hairpin reaches marks+14; pedal baseline is marks+22.
        // Preserve descenders and raster stroke padding.
        const bottom = marks + 34;
        offsets.push(anchor);
        expressionY.push(top + 22);
        markY.push(marks);
        staffBands.push({top, bottom});
        top = bottom;
    }
    return { offsets, markY, expressionY, staffBands, height: Math.max(150, top + 18) };
}
// Keep each existing beam intact and give its stems a shared direction.
function scoreStemGroups(notes, beat) {
    const voices = [];
    for (const q of notes) {
        let voice = voices.find(v => v.end === q.at) || voices.find(v => v.end <= q.at);
        if (!voice) {
            voice = { end: -1, notes: [], totalY: 0 };
            voices.push(voice);
        }
        voice.notes.push(q);
        voice.end = q.at + q.len;
        voice.totalY += (q.top + q.bottom) / 2;
    }
    voices.sort((a, b) => a.totalY / a.notes.length - b.totalY / b.notes.length);
    const groups = [];
    for (const [lane, voice] of voices.entries()) {
        for (let i = 0; i < voice.notes.length;) {
            const first = voice.notes[i], metricalBeat = Math.floor(first.at / beat);
            let j = i + 1;
            if (flags(first.written) > 0) {
                while (j < voice.notes.length) {
                    const next = voice.notes[j], previous = voice.notes[j - 1];
                    // Beam by the displayed (quantised) notes: a rest or hole no longer than the shorter neighbour stays inside the beam.
                    const gap = next.at - (previous.at + previous.len);
                    if (!flags(next.written) || Math.floor(next.at / beat) !== metricalBeat || gap < 0 || gap > Math.min(previous.len, next.len))
                        break;
                    j++;
                }
            }
            const members = voice.notes.slice(i, j);
            // one voice: the note farthest from the middle line decides (middle-line rule; a beamed group is judged as a whole)
            const farUp = 20 - Math.min(...members.map(q => q.top)), farDown = Math.max(...members.map(q => q.bottom)) - 20;
            groups.push({ notes: members, lane, up: voices.length > 1 ? lane % 2 === 0 : farDown >= farUp });
            i = j;
        }
    }
    return groups;
}

// An inward pair costs 5, equal directions 2, and outward stems 0.
// The minimum cut solves all ordered pairs together, including conflicts linked by beams.
function resolveScoreStemDirections(pairs) {
    if (!pairs.length) return;
    const participants = new Map();
    for (const { upper, lower } of pairs) {
        if (!participants.has(upper)) participants.set(upper, participants.size + 2);
        if (!participants.has(lower)) participants.set(lower, participants.size + 2);
    }
    const source = 0, sink = 1, graph = Array.from({ length: participants.size + 2 }, () => []);
    const add = (from, to, capacity) => {
        const forward = { to, capacity, reverse: graph[to].length };
        graph[to].push({ to: from, capacity: 0, reverse: graph[from].length });
        graph[from].push(forward);
    };
    const interchannel = participants.size + 1;
    const intrachannel = interchannel * (1 + 5 * pairs.reduce((sum, pair) => sum + (pair.sameChannel ? 0 : pair.weight), 0));
    for (const [group, id] of participants) {
        if (group.up) add(source, id, 1);
        else add(id, sink, 1);
    }
    const preferences = new Map([...participants.keys()].map(group => [group, group.up]));
    for (const pair of pairs) {
        const { upper, lower, weight, sameChannel } = pair;
        const a = participants.get(upper), b = participants.get(lower);
        const cost = pair.cost = weight * (sameChannel ? intrachannel : interchannel);
        add(source, a, 2 * cost);
        add(b, sink, 2 * cost);
        add(b, a, cost);
    }
    const depths = new Int32Array(graph.length), cursor = new Int32Array(graph.length);
    function levels() {
        depths.fill(-1);
        depths[source] = 0;
        const queue = [source];
        for (let i = 0; i < queue.length; i++) {
            const from = queue[i];
            for (const edge of graph[from]) if (edge.capacity > 0 && depths[edge.to] < 0) {
                depths[edge.to] = depths[from] + 1;
                queue.push(edge.to);
            }
        }
        return depths[sink] >= 0;
    }
    function send(from, available) {
        if (from === sink) return available;
        for (; cursor[from] < graph[from].length; cursor[from]++) {
            const edge = graph[from][cursor[from]];
            if (!edge.capacity || depths[edge.to] !== depths[from] + 1) continue;
            const pushed = send(edge.to, Math.min(available, edge.capacity));
            if (pushed) {
                edge.capacity -= pushed;
                graph[edge.to][edge.reverse].capacity += pushed;
                return pushed;
            }
        }
        return 0;
    }
    while (levels()) {
        cursor.fill(0);
        while (send(source, Infinity)) { /* drain this level graph */ }
    }
    for (const [group, id] of participants) group.up = depths[id] >= 0;
    if (pairs.some(pair => pair.unison)) resolveScoreUnisons(pairs, preferences);
}

// Identical staff positions can use either opposing arrangement. In small connected
// groups, test those choices together with neighboring stems and their beam constraints.
function resolveScoreUnisons(pairs, preferences) {
    const neighbors = new Map([...preferences.keys()].map(group => [group, []]));
    for (const pair of pairs) {
        neighbors.get(pair.upper).push(pair);
        neighbors.get(pair.lower).push(pair);
    }
    const done = new Set();
    const pairCost = ({ upper, lower, cost, unison }) =>
        upper.up === lower.up ? 2 * cost : !unison && !upper.up ? 5 * cost : 0;
    for (const { upper, unison } of pairs) {
        if (!unison || done.has(upper)) continue;
        const component = [upper], edges = new Set();
        done.add(upper);
        for (let i = 0; i < component.length; i++) for (const edge of neighbors.get(component[i])) {
            edges.add(edge);
            const next = edge.upper === component[i] ? edge.lower : edge.upper;
            if (!done.has(next)) { done.add(next); component.push(next); }
        }
        const preferenceCost = group => Number(group.up !== preferences.get(group));
        if (component.length > 14) {
            let improved;
            do {
                improved = false;
                for (const group of component) {
                    const cost = () => neighbors.get(group).reduce((sum, edge) => sum + pairCost(edge), preferenceCost(group));
                    const before = cost();
                    group.up = !group.up;
                    if (cost() < before) improved = true;
                    else group.up = !group.up;
                }
            } while (improved);
            continue;
        }
        component.sort((a, b) => neighbors.get(b).length - neighbors.get(a).length);
        const index = new Map(component.map((group, i) => [group, i]));
        const earlier = component.map((group, i) => neighbors.get(group).filter(edge =>
            index.get(edge.upper === group ? edge.lower : edge.upper) < i));
        let best = [...edges].reduce((sum, edge) => sum + pairCost(edge), component.reduce((sum, group) => sum + preferenceCost(group), 0));
        let winner = component.map(group => group.up);
        function search(i, cost) {
            if (cost >= best) return;
            if (i === component.length) {
                best = cost;
                winner = component.map(group => group.up);
                return;
            }
            const group = component[i], preferred = preferences.get(group);
            for (const up of [preferred, !preferred]) {
                group.up = up;
                search(i + 1, earlier[i].reduce((sum, edge) => sum + pairCost(edge), cost + preferenceCost(group)));
            }
        }
        search(0, 0);
        component.forEach((group, i) => { group.up = winner[i]; });
    }
}

function scoreRowsForStems(defs) {
    const clefsByGroup = new Map();
    for (const def of defs) {
        const group = def.group ?? (def.ch === 9 ? 10 : 1);
        if (!clefsByGroup.has(group)) clefsByGroup.set(group, new Set());
        clefsByGroup.get(group).add(def.clef);
    }
    return defs.map(def => {
        const group = def.group ?? (def.ch === 9 ? 10 : 1);
        const clef = def.clef === 'perc' && clefsByGroup.get(group).size === 3 ? 'treble' : def.clef;
        return group + ':' + clef;
    });
}

function scoreMeasureStems(defs, measure, displayRows, positions) {
    const onsets = new Map(), key = measure.key || 0;
    const result = defs.map((def, staff) => {
        const chords = new Map();
        for (const note of measure.rows[staff]) {
            if (note.k < 0) continue;
            const id = note.at + ':' + note.len;
            const y = positions[staff][note.k] - (def.clef !== 'perc' && key < 0 && black(note.k) ? 5 : 0);
            const chord = chords.get(id);
            if (chord) {
                chord.top = Math.min(chord.top, y);
                chord.bottom = Math.max(chord.bottom, y);
            } else chords.set(id, { id, at: note.at, len: note.displayLen || note.len, written: note.written || note.len, top: y, bottom: y });
        }
        const notes = [...chords.values()].sort((a, b) => a.at - b.at || b.len - a.len);
        const groups = scoreStemGroups(notes, measure.beat);
        for (const group of groups) for (const q of group.notes) {
            if (q.written >= 64) continue;
            const onset = displayRows[staff] + ':' + q.at;
            if (!onsets.has(onset)) onsets.set(onset, []);
            onsets.get(onset).push({ group, channel: def.ch ?? staff, y: (q.top + q.bottom) / 2, length: q.len });
        }
        return groups;
    });
    const pairs = [];
    for (const simultaneous of onsets.values()) {
        if (simultaneous.length < 2) continue;
        simultaneous.sort((a, b) => a.y - b.y || b.length - a.length || a.channel - b.channel);
        for (let i = 0; i < simultaneous.length - 1; i++) for (let j = i + 1; j < simultaneous.length; j++) {
            const a = simultaneous[i], b = simultaneous[j], distance = b.y - a.y;
            const weight = distance <= 10 ? 3 : distance <= 25 ? 2 : 1;
            pairs.push({ upper: a.group, lower: b.group, weight, sameChannel: a.channel === b.channel, unison: distance === 0 });
        }
    }
    resolveScoreStemDirections(pairs);
    return result;
}
// Score export for Save As (exportScore option): the same measures, rhythm, voices, beam groups and stem directions the sheet draws,
// as compact plain data (positions in the measure's own grid units). The page code is not involved.
function scoreStemPositions(defs) {
    return defs.map(d => Float64Array.from({ length: 128 }, (_, k) => d.clef === 'perc'
        ? 20 - ((k - 35) % 9 - 4) * 5
        : 40 - (diatonic(k) - (d.clef === 'bass' ? diatonic(43) : diatonic(64))) * 5));
}
function scoreExportMeasure(defs, m, displayRows, positions) {
    const stems = scoreMeasureStems(defs, m, displayRows, positions);
    const staves = defs.map((def, si) => {
        const byId = new Map(), rests = [], dyn = [];
        for (const n of m.rows[si]) {
            if (n.k < 0) { rests.push({ at: n.at, len: n.len, w: n.written, tr: n.triplet ? 1 : 0, full: n.measureRest ? 1 : 0 }); continue; }
            const id = n.at + ':' + n.len;
            let c = byId.get(id);
            if (!c) byId.set(id, c = { at: n.at, len: n.displayLen || n.len, w: n.written || n.len, tr: n.triplet ? 1 : 0, ap: 0, ks: [], ti: [], to: [], art: null, fer: 0 });
            c.ks.push(n.k); c.ti.push(n.tieIn ? 1 : 0); c.to.push(n.tieOut ? 1 : 0);
            if (n.approx) c.ap = 1;
            if (n.articulation) c.art = n.articulation;
            if (n.fermata) c.fer = 1;
        }
        const chords = [];
        for (const g of stems[si]) {
            for (let i = 0; i < g.notes.length; i++) {
                const c = byId.get(g.notes[i].id);
                if (!c) continue;
                c.lane = g.lane; c.up = g.up ? 1 : 0;
                c.bs = g.notes.length < 2 ? 0 : i === 0 ? 's' : i === g.notes.length - 1 ? 'e' : 'm';
                chords.push(c);
            }
        }
        for (const mk of m.marks?.[si] || []) if (mk.kind === 'dynamic') dyn.push({ at: mk.at, text: mk.text });
        return { chords, rests, dyn };
    });
    return { num: m.num, den: m.den, tempo: m.tempo, key: m.key, minor: !!m.minor, units: m.units, scale: Math.max(1, Math.round(m.units * m.den / (64 * m.num))), dense: !!m.dense, staves };
}
const scoreGlyphs = Object.freeze({
    '𝄋': '\uE047', '𝄌': '\uE048', '𝄞': '\uE050', '𝄢': '\uE062', '♭': '\uE260', '♮': '\uE261', '♯': '\uE262',
    '𝄐': '\uE4C0', '𝄽': '\uE4E5', '𝄾': '\uE4E6', '𝄿': '\uE4E7', '𝅀': '\uE4E8', '𝅁': '\uE4E9',
});
let scoreFontLoad, scoreFontReady = false;
function loadScoreFont() {
    if (!scoreFontLoad) scoreFontLoad = (async () => {
        if (!globalThis.__hmpScoreFontURL || !globalThis.fonts || typeof FontFace === 'undefined') return;
        try {
            const font = await new FontFace('HMP Bravura', 'url(' + JSON.stringify(globalThis.__hmpScoreFontURL) + ')').load();
            globalThis.fonts.add(font);
            scoreFontReady = true;
        } catch (error) {
            console.warn('HMP score font unavailable', error);
        }
    })();
    return scoreFontLoad;
}
function scoreTripletAlignmentPlan(defs, measure, displayRows, stemPositions, offsets, expressionY) {
    const plans = defs.map(() => []);
    if (!measure) return plans;
    if (!measure.rows.some(row => row.some(s => s.triplet))) return plans;
    const key = measure.key || 0, grouped = new Map();
    // Visit each measure row once. A row without pitched notes remains ignored,
    // matching the renderer's existing triplet marker collection behavior.
    for (let si = 0; si < defs.length; si++) {
        const row = measure.rows[si], display = displayRows[si], def = defs[si];
        if (!row.some(s => s.k >= 0)) continue;
        for (const s of row) {
            const beat = Math.floor(s.at / measure.beat), id = display + ':' + beat;
            let item = grouped.get(id);
            if (!item) grouped.set(id, item = { display, beat, minY: Infinity, hasTriplet: false });
            if (s.triplet) item.hasTriplet = true;
            if (s.k < 0) continue;
            const relativeY = stemPositions[si][s.k]
                - (def.clef !== 'perc' && key < 0 && black(s.k) ? 5 : 0);
            item.minY = Math.min(item.minY, relativeY);
        }
    }
    for (const item of grouped.values()) {
        if (!item.hasTriplet) continue;
        // Any layer in the combined display staff can own the shared ink.
        let owner = -1, room = -Infinity;
        for (let si = 0; si < defs.length; si++) if (displayRows[si] === item.display) {
            const candidate = offsets[si] - (expressionY?.[si] ?? offsets[si] - 30);
            if (candidate > room) { owner = si; room = candidate; }
        }
        if (owner >= 0) plans[owner].push({ beat: item.beat, relativeY: Math.min(-31, item.minY - 43) });
    }
    return plans;
}
function renderPage(defs, bars, raster = false, layout = null) {
    const { offsets, height: baseHeight, markY, expressionY } = layout || staffLayout(defs, defs.map((_, i) => { const keys = new Uint8Array(128); for (const m of bars)
        for (const s of m.rows[i])
            if (s.k >= 0)
                keys[s.k] = 1; return keys; }));
    // Raster output = one HEADER image (chord symbols, measure numbers, repeats; HEAD_H tall) + one image PER STAFF, each sized from that staff's own drawn extent
    // (heads, ledger lines, stems, beams, flags, marks): nothing is ever cut by a band that was guessed from pitch range, and a staff can never draw into another one.
    // The SVG output stays one composite page (absolute coordinates, used by tests/diagnostics) and also carries the same per-staff slices in `layers`.
    const chordBand=26, height=baseHeight+chordBand;
    let o = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${exports.WIDTH} ${height}" width="100%" role="img" aria-label="Four-measure score"><rect width="100%" height="100%" fill="white"/>`];
    const initCtx = c => { c.fillStyle = '#fff'; c.fillRect(0, 0, c.canvas.width, c.canvas.height); c.strokeStyle = '#171717'; c.fillStyle = '#111'; return c; };
    let canvas = raster ? new OffscreenCanvas(exports.WIDTH, exports.HEAD_H) : null, ctx = canvas ? initCtx(canvas.getContext('2d', { alpha: false })) : null;
    let ext0 = Infinity, ext1 = -Infinity;   // vertical extent of what the current staff has drawn (layout coordinates)
    const tk = (a, b) => { if (a < ext0) ext0 = a; if (b > ext1) ext1 = b; };
    const lineWidths=new Map([['',1]]),fontCache=new Map();let currentWidth=1,currentFont='';
    const setWidth=w=>{if(currentWidth!==w){ctx.lineWidth=w;currentWidth=w;}};
    const setFont=f=>{if(currentFont!==f){ctx.font=f;currentFont=f;}};
    const line = (x1, y1, x2, y2, extra = '') => { tk(Math.min(y1, y2) - 2, Math.max(y1, y2) + 2); if (ctx) {
        let width=lineWidths.get(extra);if(width===undefined){width=Number(extra.match(/stroke-width="([\d.]+)"/)?.[1]||1);lineWidths.set(extra,width);}setWidth(width);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
    }
    else
        o.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#171717" ${extra}/>`); };
    const text = (x, y, t, size = 14, extra = '') => { tk(y - size * 1.1, y + size * .4); if (ctx) {
        const italic=extra.includes('font-style="italic"'),id=size*2+Number(italic);let font=fontCache.get(id);if(!font){font=`${italic?'italic bold ':''}${size}px "Noto Music", "Bravura", "Segoe UI Symbol", serif`;fontCache.set(id,font);}setFont(font);
        ctx.fillText(t, x, y);
    }
    else
        o.push(`<text x="${x}" y="${y}" font-size="${size}" font-family="Noto Music, Bravura, Segoe UI Symbol, serif" ${extra}>${esc(t)}</text>`); };
    const musicSymbol = (x, y, symbol, fallbackY, fallbackSize, extra = '', glyphSize = 40, glyphX = x) => {
        const glyph = scoreGlyphs[symbol];
        tk(y - glyphSize, y + glyphSize * .6);
        if (!scoreFontReady || !glyph) { text(x, fallbackY, symbol, fallbackSize, extra); return; }
        if (ctx) { setFont(glyphSize + 'px "HMP Bravura"'); ctx.fillText(glyph, glyphX, y); }
        else o.push(`<text x="${glyphX}" y="${y}" font-size="${glyphSize}" font-family="HMP Bravura" ${extra}>${glyph}</text>`);
    };
    // The vector notehead is about 8 px tall. Use a 32 px em for accidentals so
    // their height stays proportional to that head, and leave a gap to its left.
    const accidentalWidths = { '♭': .904, '♮': .672, '♯': .996 };
    const accidental = (x, y, glyph, size = 12) => {
        const glyphSize = size < 12 ? 26 : 32;
        const glyphX = size <= 12 ? x + (size < 12 ? 5 : 6) - accidentalWidths[glyph] * glyphSize / 4 : x;
        musicSymbol(x, y - 4, glyph, y, size, '', glyphSize, glyphX);
    };
    const repeatLabel = (x, y, label) => {
        const mark = label.trim();
        if (/^(segno\.?|𝄋)$/i.test(mark)) musicSymbol(x, y, '𝄋', y, 20, 'class="segno"', 32);
        else if (/^(coda\.?|𝄌)$/i.test(mark)) musicSymbol(x, y, '𝄌', y, 20, 'class="coda"', 32);
        else if (/^to\s+(coda\.?|𝄌)$/i.test(mark)) {
            text(x, y, 'To', 16, 'font-style="italic"');
            musicSymbol(x + 23, y, '𝄌', y, 20, 'class="coda"', 32);
        } else text(x, y, label, 16, 'font-style="italic"');
    };
    const expressionLabel = (x, y, t, kind) => { tk(y - 22, y + 8); if (ctx) {
        setFont(kind === 'dynamic' ? 'bold italic 19px serif' : 'italic 13px serif');
        ctx.fillText(t, x, y);
    }
    else
        o.push(`<text x="${x}" y="${y}" font-size="${kind === 'dynamic' ? 19 : 13}" font-family="serif" font-style="italic" class="${kind}" ${kind === 'dynamic' ? 'font-weight="bold"' : ''}>${esc(t)}</text>`); };
    // Bravura hollow noteheads use alphabetic-baseline alignment.
    const head = (x, y, hollow, whole = false) => {
        tk(y - 24, y + 10);
        if (hollow && scoreFontReady) {
            const glyph = String.fromCodePoint(whole ? 0xE0A2 : 0xE0A3);
            if (ctx) {
                const oldAlign = ctx.textAlign, oldBaseline = ctx.textBaseline;
                ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
                setFont('40px "HMP Bravura"'); ctx.fillStyle = '#111'; ctx.fillText(glyph, x, y);
                ctx.textAlign = oldAlign; ctx.textBaseline = oldBaseline;
            } else {
                o.push(`<text x="${x}" y="${y}" text-anchor="middle" font-size="40" font-family="HMP Bravura" fill="#111" class="notehead hollow ${whole ? 'whole' : 'half'}">${glyph}</text>`);
            }
            return;
        }
        if (ctx) {
            ctx.beginPath();
            const rx = hollow ? (whole ? 7.5 : 5.8) : 5.5;
            const ry = hollow ? 3.9 : 3.6;
            ctx.ellipse(x, y, rx, ry, -17 * Math.PI / 180, 0, 2 * Math.PI);
            ctx.fillStyle = hollow ? '#fff' : '#111'; ctx.fill();
            ctx.fillStyle = '#111'; setWidth(hollow ? 1.5 : 1); ctx.stroke();
        } else {
            const rx = hollow ? (whole ? 7.5 : 5.8) : 5.5;
            const ry = hollow ? 3.9 : 3.6;
            o.push(`<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" transform="rotate(-17 ${x} ${y})" fill="${hollow ? 'white' : '#111'}" stroke="#111"${hollow ? ' stroke-width="1.5"' : ''}/>`);
        }
    };
    const block = (x, y, w, h, extra = '') => { tk(y - 1, y + h + 1); if (ctx)
        ctx.fillRect(x, y, w, h);
    else
        o.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#111" ${extra}/>`); };
    const smallHead = (x, y) => { tk(y - 6, y + 6); if (ctx) {
        ctx.beginPath();
        ctx.ellipse(x, y, 3.7, 2.5, -.3, 0, Math.PI * 2);
        ctx.fill();
    }
    else
        o.push(`<ellipse cx="${x}" cy="${y}" rx="3.7" ry="2.5" transform="rotate(-17 ${x} ${y})" fill="#111" class="grace-head"/>`); };
    const dot = (x, y) => { tk(y - 3, y + 3); if (ctx) {
        ctx.beginPath();
        ctx.arc(x, y, 1.7, 0, Math.PI * 2);
        ctx.fill();
    }
    else
        o.push(`<circle cx="${x}" cy="${y}" r="1.7"/>`); };
    const curve = (x, y, cx, cy, ex, ey, w = 1) => { tk(Math.min(y, cy, ey) - 2, Math.max(y, cy, ey) + 2); if (ctx) {
        setWidth(w);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(cx, cy, ex, ey);
        ctx.stroke();
    }
    else
        o.push(`<path d="M${x} ${y} Q${cx} ${cy} ${ex} ${ey}" fill="none" stroke="#111" stroke-width="${w}"/>`); };
    if(chordBand){for(let b=0;b<bars.length;b++){const m=bars[b],left=exports.L+b*exports.W;for(let h=0;h<(m.chords?.length||0);h++){const nC=m.chords.length,span=exports.W-(m.inset||18)-18,c0=m.chordCuts?.[h]??h/Math.max(2,nC),c1=h+1<nC?(m.chordCuts?.[h+1]??(h+1)/Math.max(2,nC)):1,x=left+(m.inset||18)+c0*span,room=(c1-c0)*span-6,fs=Math.max(11,Math.min(19,Math.floor(19*room/Math.max(1,m.chords[h].length*11.5)))); if(ctx){setFont('bold '+fs+'px Arial, sans-serif');ctx.fillText(m.chords[h],x,19);}else o.push(`<text class="chord-symbol" x="${x}" y="19" font-size="${fs}" font-weight="bold">${esc(m.chords[h])}</text>`);}}if(ctx)ctx.translate(0,chordBand);else o.push(`<g transform="translate(0 ${chordBand})">`);}
    for (let b = 0; b < 4; b++) {
        const m = bars[b], left = exports.L + b * exports.W;
        line(left, 39, left, baseHeight - 18);
        if (m)
            text(left + 8, 21, `Measure ${m.number}${m.rows?.some(row=>row.some(s=>s.approx)) ? " (approx.)" : ""}${m.meterChanged === false ? '' : '   ' + m.num + '/' + m.den}${m.tempoChanged === false ? '' : '   ♩ = ' + Math.round(m.tempo)}${m.keyChanged === false ? '' : '   ' + keyName(m.key || 0, m.minor)}`, 15);
        if (m) {
            if (m.repeat?.before)
                repeatLabel(left + 12, 36, m.repeat.before);
            if (m.repeat?.after)
                repeatLabel(left + exports.W - 160, 36, m.repeat.after);
            if (m.repeat?.repeatCount > 2) text(left + exports.W - 55, 36, '×' + m.repeat.repeatCount, 15);
            // Repeat IDs disambiguate nested repeats that share an endpoint.
            if(m.repeat?.repeatOpen?.length) text(left+12,52,m.repeat.repeatOpen.map(x=>'R'+x+' start').join(' / '),11);
            if(m.repeat?.repeatClose?.length) text(left+exports.W-180,52,m.repeat.repeatClose.map(x=>'R'+x.label+' ×'+x.count).join(' / '),11);
            for(let vi=0;vi<(m.repeat?.voltas?.length||0);vi++){const v=m.repeat.voltas[vi],y=59+vi*12;line(left+4,y,left+exports.W-4,y,'class="volta-bracket"');if(v.start){line(left+4,y,left+4,y+9);text(left+10,y+10,v.label,12);}if(v.end)line(left+exports.W-4,y,left+exports.W-4,y+9);}
        }
    }
    const stemPositions = defs.map(d => Float64Array.from({ length: 128 }, (_, k) => d.clef === 'perc'
        ? 20 - ((k - 35) % 9 - 4) * 5
        : 40 - (diatonic(k) - (d.clef === 'bass' ? diatonic(43) : diatonic(64))) * 5));
    const displayRows = scoreRowsForStems(defs);
    const stemsByBar = bars.map(m => scoreMeasureStems(defs, m, displayRows, stemPositions));
    const tripletPlans = bars.map(m => scoreTripletAlignmentPlan(defs, m, displayRows, stemPositions, offsets, expressionY));
    const headerCanvas = canvas, layers = [];
    const kept = raster && renderPage.scratch;   // the scratch canvas (white between staves) is kept for the next page of this worker
    let scr = kept ? kept.c : null, scrH = kept ? kept.h : 0, scrOY = kept ? kept.oy : 0;   // raster: one reusable scratch canvas; each staff is drawn on it, then copied out into its own exact-size canvas
    for (let si = 0; si < defs.length; si++) for (let grow = 0; ; grow++) {
        const d = defs[si], y = offsets[si], svgFrom = o.length;
        ext0 = Infinity; ext1 = -Infinity;
        if (raster) {
            if (!scr) { scrH = 1000; scrOY = 450; scr = new OffscreenCanvas(exports.WIDTH, scrH); ctx = initCtx(scr.getContext('2d', { alpha: false })); }
            else ctx = scr.getContext('2d');
            ctx.setTransform(1, 0, 0, 1, 0, scrOY - y); currentWidth = -1; currentFont = '';
        }
        const bottom = y + 40;
        const noteY = k => y + stemPositions[si][k];
        text(4, y + 5, d.group!=null?`Group ${d.group}`:`CH ${d.ch + 1}`, 14);
        text(4, y + 22, d.clef === 'perc' ? 'Drums' : d.clef === 'bass' ? 'Bass' : 'Treble', 12);
        if (d.clef === 'perc') {
            line(61, y + 7, 61, bottom - 7, 'stroke-width="5" class="percussion-clef"');
            line(71, y + 7, 71, bottom - 7, 'stroke-width="5" class="percussion-clef"');
        }
        else
            musicSymbol(49, y + (d.clef === 'bass' ? 10 : 30), d.clef === 'bass' ? '𝄢' : '𝄞', bottom - 2, 46);
        for (let l = 0; l < 5; l++)
            line(44, y + l * 10, exports.L + 4 * exports.W, y + l * 10);
        for (let b = 0; b <= 4; b++)
            line(exports.L + b * exports.W, y, exports.L + b * exports.W, bottom, 'stroke-width="1.5"');
        for (let bi = 0; bi < bars.length; bi++) {
            const m = bars[bi], left = exports.L + bi * exports.W, inset = m.inset || 18, dx = (exports.W - inset - 18) / m.units, xpos = a => left + inset + a * dx, key = m.key || 0, accidentals = new Map();
            const written = s => s.written || s.len;
            if (m.keyChanged === true && d.clef !== 'perc') {
                const offsets = key > 0 ? (d.clef === 'bass' ? [10, 25, 5, 20, 35, 15, 30] : [0, 15, -5, 10, 25, 5, 20]) : (d.clef === 'bass' ? [30, 15, 35, 20, 40, 25, 45] : [20, 5, 25, 10, 30, 15, 35]);
                let cancel = 0;
                if (m.oldKey && m.oldKey !== key) {
                    const prev = m.oldKey, oldOffsets = prev > 0 ? (d.clef === 'bass' ? [10, 25, 5, 20, 35, 15, 30] : [0, 15, -5, 10, 25, 5, 20]) : (d.clef === 'bass' ? [30, 15, 35, 20, 40, 25, 45] : [20, 5, 25, 10, 30, 15, 35]);
                    for (let j = 0; j < Math.abs(prev); j++) {
                        accidental(left + 7 + (m.repeat?.repeatStart ? 12 : 0) + cancel * 10, y + oldOffsets[j] + 5, '♮', 17);
                        cancel++;
                    }
                }
                for (let j = 0; j < Math.abs(key); j++)
                    accidental(left + 7 + (m.repeat?.repeatStart ? 12 : 0) + (cancel + j) * 10, y + offsets[j] + 5, key > 0 ? '♯' : '♭', 17);
            }
            if ((m.keyChanged || m.meterChanged) && m.number > 1) {
                line(left - 4, y, left - 4, bottom, 'stroke-width="1.5" class="double-bar"');
            }
            if (m.repeat?.repeatStart) {
                line(left + 4, y, left + 4, bottom, 'stroke-width="3" class="repeat-start"');
                dot(left + 10, y + 15);
                dot(left + 10, y + 25);
            }
            if (m.repeat?.repeatEnd) {
                line(left + exports.W - 4, y, left + exports.W - 4, bottom, 'stroke-width="3" class="repeat-end"');
                dot(left + exports.W - 10, y + 15);
                dot(left + exports.W - 10, y + 25);
            }
            if (m.meterChanged === true) {
                const meterX = left + 7 + (m.repeat?.repeatStart ? 12 : 0) + (d.clef === 'perc' || m.keyChanged === false ? 0 : (Math.abs(key) + ((m.oldKey && m.oldKey !== key) ? Math.abs(m.oldKey) : 0)) * 10);
                text(meterX, y + 17, String(m.num), 18, 'class="time-signature"');
                text(meterX, y + 35, String(m.den), 18, 'class="time-signature"');
            }
            const groups = new Map();
            const emptyBar = !m.rows[si].some(s => s.k >= 0);
            if (emptyBar) {
                const rx = left + (inset + exports.W - 18) / 2;
                line(rx - 8, y + 10, rx + 8, y + 10, 'stroke-width="1"');
                tk(y + 9, y + 16);
                if (ctx) {
                    ctx.fillRect(rx - 6, y + 10, 12, 5);
                }
                else
                    o.push(`<rect class="measure-rest" x="${rx - 6}" y="${y + 10}" width="12" height="5" fill="#111"/>`);
            }
            for (const s of m.rows[si]) {
                if (s.k < 0) {
                    if (emptyBar)
                        continue;
                    const bl = baseLength(written(s)) || 1, sym = bl === 64 ? '𝄻' : bl === 32 ? '𝄼' : bl === 16 ? '𝄽' : bl === 8 ? '𝄾' : bl === 4 ? '𝄿' : bl === 2 ? '𝅀' : '𝅁';
                    const rx = s.measureRest ? left + exports.W / 2 : xpos(s.at);
                    if (s.measureRest || bl === 64)
                        block(rx - 6, y + 10, 12, 5, 'class="whole-rest"');
                    else if (bl === 32)
                        block(rx - 6, y + 15, 12, 5, 'class="half-rest"');
                    else
                        musicSymbol(rx - 4, y + 20, sym, y + 26, 24);
                    if (!s.measureRest && baseLength(written(s)) !== written(s))
                        dot(rx + 10, y + 15);
                    continue;
                }
                const id = s.at + ':' + s.len;
                if (!groups.has(id))
                    groups.set(id, { at: s.at, len: s.len, written: written(s), notes: [] });
                groups.get(id).notes.push(s);
            }
            const g = [...groups.values()].sort((a, b) => a.at - b.at || b.len - a.len);
            for (const q of g) {
                q.x = xpos(q.at);
                q.ys = q.notes.map(n => noteY(spelledK(n.k, key)) - (d.clef !== 'perc' && key < 0 && black(n.k) ? 5 : 0));
                q.top = Math.min(...q.ys);
                q.bottom = Math.max(...q.ys);
                q.up = (q.top + q.bottom) / 2 >= y + 20;
                let lastY = Infinity, lastShift = false;
                // seconds: stem up -> upper head goes right of the stem; stem down -> lower head goes left (O I O)
                const order = q.notes.map((s, i) => ({ s, ny: q.ys[i] })).sort((a, b) => q.up ? b.ny - a.ny : a.ny - b.ny);
                const shiftDx = q.up ? 10 : -10, shifts = order.map(({ ny }) => { const sh = Math.abs(lastY - ny) <= 5.01 && !lastShift; lastY = ny; lastShift = sh; return sh; });
                const anyShift = shifts.some(Boolean), leftDx = anyShift && !q.up ? shiftDx : 0, rightDx = anyShift && q.up ? shiftDx : 0;
                for (const [oi, { s, ny }] of order.entries()) {
                    const shift = shifts[oi];
                    const x = q.x + (shift ? shiftDx : 0);
                    for (let ly = bottom + 10; ly <= ny + .01; ly += 10)
                        line(x - 8, ly, x + 8, ly);
                    for (let ly = y - 10; ly >= ny - .01; ly -= 10)
                        line(x - 8, ly, x + 8, ly);
                    if (d.clef === 'perc') {
                        line(x - 5, ny - 4, x + 5, ny + 4, 'stroke-width="1.8" class="percussion-head"');
                        line(x - 5, ny + 4, x + 5, ny - 4, 'stroke-width="1.8" class="percussion-head"');
                    }
                    else
                        head(x, ny, q.written >= 32, q.written >= 64);
                    if (d.clef !== 'perc') {
                        const p = spelling(s.k, key), prior = accidentals.get(p.degree) ?? keyAlter(p.degree, key);
                        if (prior !== p.alter) {
                            accidental(q.x + leftDx - 13, ny + 4, p.alter === 1 ? '♯' : p.alter === -1 ? '♭' : '♮', 12);
                            accidentals.set(p.degree, p.alter);
                        }
                    }
                    if (baseLength(q.written) !== q.written)
                        dot(q.x + rightDx + 9, ny);
                    if (s.articulation === 'staccato' || s.articulation === 'portato') {
                        const ay = ny + (q.up ? 10 : -10);
                        tk(ay - 3, ay + 3);
                        if (ctx)
                            dot(x, ay);
                        else
                            o.push(`<circle class="staccato" cx="${x}" cy="${ay}" r="2"/>`);
                        if (s.articulation === 'portato')
                            line(x - 4, ay + (q.up ? 5 : -5), x + 4, ay + (q.up ? 5 : -5), 'class="portato"');
                    }
                    if (s.fermata)
                        musicSymbol(x - 7, Math.min(y - 10, ny - 18), '𝄐', Math.min(y - 10, ny - 18), 22, 'class="fermata inferred"');
                    if (d.clef !== 'perc' && s.tieOut) {
                        const tx = Math.min(left + exports.W - 2, xpos(q.at + q.len));
                        curve(x + 5, ny + 5, (x + tx) / 2, ny + 16, tx - 4, ny + 5);
                    }
                    if (d.clef !== 'perc' && s.tieIn && q.at === 0)
                        curve(left + 1, ny + 5, left + 8, ny + 12, x - 4, ny + 5);
                }
            }
            for (const mark of tripletPlans[bi]?.[si] || []) {
                const a = mark.beat * m.beat, z = Math.min(m.units, a + m.beat);
                const yy = y + mark.relativeY, x1 = xpos(a), x2 = xpos(z) - 5, mid = (x1 + x2) / 2;
                if (x2 - x1 > 25) {
                    line(x1, yy + 5, x1, yy);
                    line(x1, yy, mid - 9, yy);
                    line(mid + 9, yy, x2, yy);
                    line(x2, yy, x2, yy + 5);
                }
                text(mid - 4, yy + 4, '3', 15, 'class="triplet"');
            }
            // Explicit CC68: draw slurs for contiguous single-note phrases only. Do not invent phrasing in polyphonic passages.
            if (d.clef !== 'perc' && (m.legatoStart?.[si] || (m.marks?.[si] || []).some(a => a.kind === 'expression' && ['legato', 'non legato'].includes(a.text)))) {
                let state = !!m.legatoStart?.[si], j = 0, phrase = [];
                const switches = (m.marks?.[si] || []).filter(a => a.kind === 'expression' && ['legato', 'non legato'].includes(a.text));
                const flush = () => { if (phrase.length >= 2) {
                    const a = phrase[0], b = phrase.at(-1), yy = Math.min(...phrase.map(q => q.top)) - 38;
                    curve(a.x, yy, (a.x + b.x) / 2, yy - 16, b.x, yy, 1.5);
                    if (!ctx)
                        o.push('<g class="legato-slur"/>');
                } phrase = []; };
                for (const q of g) {
                    while (j < switches.length && switches[j].at <= q.at) {
                        flush();
                        state = switches[j++].text === 'legato';
                    }
                    if (!state || q.notes.length !== 1 || q.notes[0].tieIn || q.notes[0].tieOut) {
                        flush();
                        continue;
                    }
                    if (phrase.length && q.at !== phrase.at(-1).at + phrase.at(-1).len)
                        flush();
                    phrase.push(q);
                }
                flush();
            }
            for (const grace of m.ornaments?.[si] || []) {
                const px = xpos(grace.at), gx = Math.max(left + 2, px - 18 - 12 * ((grace.count || 1) - 1 - (grace.order || 0))), gy = noteY(spelledK(grace.k, key)) - (key < 0 && black(grace.k) ? 5 : 0), my = noteY(spelledK(grace.main, key)) - (key < 0 && black(grace.main) ? 5 : 0);
                for (let ly = bottom + 10; ly <= gy + .01; ly += 10)
                    line(gx - 6, ly, gx + 6, ly);
                for (let ly = y - 10; ly >= gy - .01; ly -= 10)
                    line(gx - 6, ly, gx + 6, ly);
                smallHead(gx, gy);
                line(gx + 3, gy, gx + 3, gy - 19, 'class="grace-stem"');
                if(grace.slash !== false) line(gx - 1, gy - 7, gx + 10, gy - 17, 'class="grace-slash"');
                curve(gx + 3, gy - 19, gx + 13, gy - 14, gx + 8, gy - 10);
                if (!grace.order) curve(gx, gy + 5, (gx + px) / 2, Math.max(gy, my) + 12, px - 4, my + 5);
                if (black(grace.k))
                    accidental(gx - 10, gy + 3, key < 0 ? '♭' : '♯', 10);
            }
            for (const mark of m.marks?.[si] || []) {
                const x = xpos(mark.at);
                if (mark.kind === 'dynamic')
                    text(x, markY?.[si] ?? bottom + 35, mark.text, 20, 'font-style="italic" font-weight="bold" class="dynamic"');
                else if (mark.kind === 'pedal')
                    text(x, (markY?.[si] ?? bottom + 35) + 22, mark.text, 15, 'font-style="italic" class="pedal"');
                else if (mark.kind === 'hairpin') {
                    const end = xpos(mark.end), yy = (markY?.[si] ?? bottom + 35) + 10;
                    if (end - x > 12) {
                        const open = mark.text === 'cresc';
                        line(x, yy - (open ? 0 : 4), end, yy - (open ? 4 : 0), 'class="hairpin"');
                        line(x, yy + (open ? 0 : 4), end, yy + (open ? 4 : 0), 'class="hairpin"');
                    }
                }
                else if (['trill','upper mordent','lower mordent','turn','inverted turn'].includes(mark.text)) {
                    const q=g.find(q=>Math.abs(q.at-mark.at)<=1&&(mark.pitch===undefined||q.notes.some(n=>n.k===mark.pitch)));
                    const ox=q?.x??x, oy=Math.min(y-17,(q?.top??y)-35), kind=mark.text;
                    // Draw ornaments as vectors, not font-dependent musical glyphs.
                    if(!ctx)o.push('<g class="ornament-symbol" data-kind="'+kind+'">');
                    if(kind==='trill'){text(ox-7,oy,'tr',18,'font-style="italic" font-weight="bold"');}
                    else if(kind.includes('mordent')){const pts=[[-11,1],[-7,-4],[-3,2],[1,-4],[5,2],[9,-3],[12,1]];for(let j=1;j<pts.length;j++)line(ox+pts[j-1][0],oy+pts[j-1][1],ox+pts[j][0],oy+pts[j][1],'stroke-width="1.7"');if(kind==='lower mordent')line(ox,oy-8,ox,oy+7,'stroke-width="1.5"');}
                    else {const sign=kind==='inverted turn'?-1:1;curve(ox-11,oy,ox-11,oy-7*sign,ox-5,oy-4*sign,1.7);curve(ox-5,oy-4*sign,ox,oy-1*sign,ox+4,oy+4*sign,1.7);curve(ox+4,oy+4*sign,ox+10,oy+7*sign,ox+11,oy,1.7);}
                    if(!ctx)o.push('</g>');
                }
                else {
                    const symbols = { accent: '>', tenuto: '—', marcato: '^', staccato: '•', portato: '𝆓', fermata: '𝄐', trill: 'tr' };
                    const sym = symbols[mark.text], q = sym && g.find(q => Math.abs(q.at - mark.at) <= 1);
                    if (q) {
                        const yy = Math.min(y - 9, q.top - 10);
                        text(q.x - 4, yy, sym, 18, 'class="articulation"');
                    }
                    else if (mark.text === 'fermata')
                        musicSymbol(x - 7, y - 10, '𝄐', y - 10, 22, 'class="fermata"');
                    else
                        text(x, expressionY?.[si] ?? y - 30, mark.text, 16, 'font-style="italic" class="expression"');
                }
            }
            for (const { notes, up } of stemsByBar[bi][si]) {
                const group = notes.map(note => groups.get(note.id));
                const q = group[0];
                if (group.length > 1) {
                    const sx = q => q.x + (up ? 5 : -5), first = group[0], last = group.at(-1), slope = clamp((up ? last.top - first.top : last.bottom - first.bottom) / Math.max(1, last.x - first.x), -.08, .08), yy = up ? Math.min(...group.map(q => Math.min(q.top - 26, y + 20) - (q.x - first.x) * slope)) : Math.max(...group.map(q => Math.max(q.bottom + 26, y + 20) - (q.x - first.x) * slope)), tip = q => yy + (q.x - first.x) * slope;
                    for (const v of group)
                        line(sx(v), up ? v.bottom : v.top, sx(v), tip(v));
                    for (let k = 1; k <= 4; k++) {
                        const off = (up ? 1 : -1) * (k - 1) * 5;
                        for (let n = 0; n < group.length; n++) {
                            const a = group[n], b = group[n + 1];
                            if (flags(a.written) < k)
                                continue;
                            if (b && flags(b.written) >= k)
                                line(sx(a), tip(a) + off, sx(b), tip(b) + off, 'stroke-width="3.5" class="beam"');
                            else if (n === 0 || flags(group[n - 1].written) < k) {
                                const dir = b ? 1 : -1;
                                line(sx(a), tip(a) + off, sx(a) + dir * Math.min(10, dx * .8), tip(a) + off + dir * Math.min(10, dx * .8) * slope, 'stroke-width="3.5" class="beam"');
                            }
                        }
                    }
                }
                else if (q.written < 64) {
                    const x = q.x + (up ? 5 : -5), yy = up ? Math.min(q.top - 26, y + 20) : Math.max(q.bottom + 26, y + 20);   // a stem always reaches the middle line
                    line(x, up ? q.bottom : q.top, x, yy);
                    for (let k = 0; k < flags(q.written); k++) {
                        const a = yy + (up ? 1 : -1) * k * 5;
                        curve(x, a, x + 12, a + (up ? 7 : -7), x + 7, a + (up ? 15 : -15), 1.7);
                    }
                }
            }
        }
        // ---- this staff is drawn: cut out exactly its own extent ----
        const pad = 4, top = Math.floor(ext0) - pad, bot = Math.ceil(ext1) + pad, h = bot - top;
        if (raster) {
            const cy = top + scrOY - y;   // layout y -> scratch y
            if (cy < 0 || cy + h > scrH) { scr = new OffscreenCanvas(exports.WIDTH, scrH = Math.max(scrH * 2, 2 * (h + 8))); scrOY = scrH / 2; ctx = initCtx(scr.getContext('2d', { alpha: false })); continue; }   // reaches past the scratch: redraw on a bigger one
            const out = new OffscreenCanvas(exports.WIDTH, h), oc = out.getContext('2d', { alpha: false });
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            oc.drawImage(scr, 0, cy, exports.WIDTH, h, 0, 0, exports.WIDTH, h);
            ctx.fillStyle = '#fff'; ctx.fillRect(0, cy, exports.WIDTH, h); ctx.fillStyle = '#111';
            layers.push({ i: si, canvas: out, above: y - top, below: bot - y });
        } else
            layers.push({ i: si, svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 ${top} ${exports.WIDTH} ${h}" width="100%" role="img" aria-label="Staff ${si + 1}"><rect x="0" y="${top}" width="${exports.WIDTH}" height="${h}" fill="white"/>` + o.slice(svgFrom).join('') + '</svg>', above: y - top, below: bot - y });
        break;
    }
    if (raster) {
        renderPage.scratch = { c: scr, h: scrH, oy: scrOY };
        return { canvas: headerCanvas, layers, height: exports.HEAD_H };
    }
    if(chordBand&&!ctx)o.push("</g>");
    o.push(`<line id="score-playhead" x1="${exports.L}" x2="${exports.L}" y1="30" y2="${height - 14}" stroke="#e00000" stroke-width="2.5" pointer-events="none"/></svg>`);
    return { svg: o.join(''), layers, height: exports.HEAD_H };
}
// Raster pieces -> blobs (header image + one image per staff).
async function pageImages(r) { const image = await r.canvas.convertToBlob({ type: 'image/png' }), layers = []; for (const l of r.layers) layers.push({ i: l.i, above: l.above, below: l.below, image: await l.canvas.convertToBlob({ type: 'image/png' }) }); return { image, layers, height: r.height }; }
exports.HEAD_H = 83 + 26;
function pageAt(pages, t) { let lo = 0, hi = pages.length - 1; while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (t >= pages[m].end)
        lo = m + 1;
    else
        hi = m;
} return lo; }
function playheadX(page, t) { let i = page.measures.findIndex(m => t < m.end); if (i < 0)
    i = page.measures.length - 1; const m = page.measures[i]; if (!m)
    return exports.L; const c = m.clock; let j = 0; while (j + 1 < c.length - 1 && t >= c[j + 1][1])
    j++; const a = c[j], b = c[j + 1] || a, frac = clamp((t - a[1]) / Math.max(1e-9, b[1] - a[1]), 0, 1), unit = a[0] + (b[0] - a[0]) * frac; const inset = m.inset || 18; return exports.L + i * exports.W + inset + clamp(unit / m.units, 0, 1) * (exports.W - inset - 18); }
function scoreCountAt(counts, time) { return counts?.length ? counts[Math.max(0, Math.min(counts.length - 1, Math.floor(time * 100 + 1e-8)))] : 0; }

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
    const cache=new Map();let loaded=0,highWater=0,reads=0,clock=0;
    // A page reference is invalidated on eviction, so track cursors cannot pin evicted bytes.
    function pageRef(i){let ref=cache.get(i);if(ref){ref.last=++clock;return ref;}const p=i*MIDI_PAGE_SIZE,end=Math.min(size,p+MIDI_PAGE_SIZE);if(p<0||p>=size)throw Error('MIDI read outside file');if(cache.size===pageCount){let oldest=Infinity,victim,entry;for(const [key,v] of cache)if(v.last<oldest){oldest=v.last;victim=key;entry=v;}loaded-=entry.data.length;entry.data=null;cache.delete(victim);}const raw=reader?reader.readAsArrayBuffer(file.slice(p,end)):file.readAt(p,end-p),data=raw instanceof Uint8Array?raw:new Uint8Array(raw);if(data.length!==end-p)throw Error('Truncated MIDI page');ref={data,last:++clock};cache.set(i,ref);loaded+=data.length;highWater=Math.max(highWater,loaded);reads++;return ref;}
    function page(i){return pageRef(i).data;}
    function byte(p){if(p<0||p>=size)throw Error('Truncated MIDI');const i=Math.floor(p/MIDI_PAGE_SIZE),b=page(i);return b[p-i*MIDI_PAGE_SIZE];}
    function be(p,n){let v=0;for(let i=0;i<n;i++)v=v*256+byte(p+i);return v;}
    function* chunks(p,n){if(p<0||n<0||p+n>size)throw Error('Truncated MIDI payload');while(n){const i=Math.floor(p/MIDI_PAGE_SIZE),b=page(i),at=p-i*MIDI_PAGE_SIZE,m=Math.min(n,b.length-at);yield b.subarray(at,at+m);p+=m;n-=m;}}
    function bytes(r,max=65536){const n=Math.min(r[7],max);if(!n)return new Uint8Array(0);const out=new Uint8Array(n);let at=0;for(const b of chunks(r[6],n)){out.set(b,at);at+=b.length;}return out;}
    if(be(0,4)!==0x4d546864)throw Error('Invalid MIDI header');const header=be(4,4),format=be(8,2),tracks=be(10,2),division=be(12,2),fps=256-(division>>8);
    if(header<6||header+8>size||format>1||!tracks||(format===0&&tracks!==1)||!division||(division&32768&&(![24,25,29,30].includes(fps)||!(division&255))))throw Error('Unsupported MIDI format');
    const heap=[];let total=0,consumed=0;const less=(a,b)=>a.tick<b.tick||a.tick===b.tick&&a.id<b.id;
    function push(t){let i=heap.length;heap.push(t);while(i){let p=(i-1)>>1;if(!less(t,heap[p]))break;heap[i]=heap[p];i=p;}heap[i]=t;}
    function down(){let i=0,t=heap[0];while(i*2+1<heap.length){let j=i*2+1;if(j+1<heap.length&&less(heap[j+1],heap[j]))j++;if(!less(heap[j],t))break;heap[i]=heap[j];i=j;}heap[i]=t;}
    function take(t){if(t.p>=t.end)throw Error('Truncated MIDI event');let ref=t.ref;if(!ref||!ref.data||t.p<t.pageStart||t.p>=t.pageEnd){const i=Math.floor(t.p/MIDI_PAGE_SIZE);ref=t.ref=pageRef(i);t.pageStart=i*MIDI_PAGE_SIZE;t.pageEnd=t.pageStart+ref.data.length;}return ref.data[t.p++-t.pageStart];}
    // A valid reference avoids Map lookups across interleaved tracks.
    function vl(t){let v=0;for(let i=0;i<4;i++){const b=take(t);v=v*128+(b&127);if(b<128)return v;}throw Error('Invalid MIDI VLQ');}
    function advance(t){try{return advanceEvent(t);}catch(e){if(t.clamped&&/^(Truncated MIDI|Invalid MIDI VLQ)/.test(e.message)){t.p=t.end;return false;}throw e;}}function advanceEvent(t){if(t.p>=t.end)return false;const before=t.p;t.q=before;t.k=t.tick;t.r=t.run;t.tick+=vl(t);let s=take(t);if(s<128){if(!t.run)throw Error('Invalid MIDI running status');t.p--;s=t.run;}else if(s<240)t.run=s;
        t.s=s;t.a=t.b=t.len=t.off=t.tempo=0;t.meta=256;
        if(s===255||s===240||s===247){if(s===255)t.meta=take(t);const len=vl(t);t.off=t.p;t.len=len;if(t.p+len>t.end)throw Error('Truncated MIDI payload');if(t.meta===81&&len===3)t.tempo=be(t.p,3);t.p+=len;}
        else if(s>=128&&s<240){t.a=take(t);if((s>>4)!==12&&(s>>4)!==13)t.b=take(t);if(t.a>127||t.b>127)throw Error('Invalid MIDI channel data');}
        else throw Error('Unsupported MIDI status '+s);
        consumed+=t.p-before;if(t.ref&&t.ref.data)t.ref.last=++clock;return true;}
    const rmap=resume?new Map(Array.from({length:resume.tr.length/4},(_,i)=>[resume.tr[i*4],i])):null;if(resume)consumed=resume.used;
    let pos=8+header;for(let id=0;id<tracks;id++){if(pos+8>size||be(pos,4)!==0x4d54726b){if(id)break;throw Error('Missing MIDI track');}let n=be(pos+4,4);pos+=8;const clamped=pos+n>size;if(clamped)n=size-pos;total+=n;const t={id,p:pos,end:pos+n,clamped,tick:0,run:0,ref:null,pageStart:-1,pageEnd:-1};if(rmap){const i=rmap.get(id);if(i===undefined){pos+=n;continue;}t.p=resume.tr[i*4+1];t.tick=resume.tr[i*4+2];t.run=resume.tr[i*4+3];}if(advance(t))push(t);pos+=n;}
    let last=0,next=0,sample=0,clockBase=0,period=rate*60/(division*120*speed),time=0;const record=new Float64Array(12),decoder=new TextDecoder();
    // Resume from a checkpoint: tick-domain position -> this cursor's own clock (same scheme as the MIDI player's seek index).
    if(resume){last=resume.last;if(division&32768){time=resume.secs;sample=Math.floor(time*rate/speed);}else{period=rate*resume.tempo/(division*1e6*speed);next=resume.secs*rate/speed;sample=Math.floor(next+1e-8);}}
    return {tracks,division,format,snapshot(){const tr=new Float64Array(heap.length*4);let pend=0;for(let i=0;i<heap.length;i++){const t=heap[i];tr[i*4]=t.id;tr[i*4+1]=t.q;tr[i*4+2]=t.k;tr[i*4+3]=t.r;pend+=t.p-t.q;}return {tr,last,used:consumed-pend};},get consumed(){return consumed;},get progress(){return heap.length?Math.min(1,consumed/Math.max(1,total)):1;},get duration(){return (sample+clockBase)/rate;},get pageStats(){return {capacity:MIDI_PAGE_SIZE*pageCount,highWater,reads,tracks};},bytes,byteChunks(r){return chunks(r[6],r[7]);},text(r){return decoder.decode(bytes(r));},next(){while(heap.length){const t=heap[0],s=t.s,tick=t.tick;record[0]=tick;record[1]=t.id;record[2]=s;record[3]=t.a;record[4]=t.b;record[5]=t.meta;record[6]=t.off;record[7]=t.len;record[8]=t.tempo;record[11]=t.meta===89&&t.len>=2?(byte(t.off)<<24)>>24:0;if(s===240||s===247){const mode=hmpResetMode(s,bytes(record,16));if(mode){record[5]=257;record[11]=mode;}}
        if(advance(t))down();else{const z=heap.pop();if(heap.length){heap[0]=z;down();}}
        if(s<240&&!(channelMask&(1<<(s&15))))continue;
        const gap=tick-last;if(division&32768){time+=gap/((fps===29?30000/1001:fps)*(division&255));sample=Math.floor(time*rate/speed);}else if(gap>0){next+=gap*period;sample=Math.floor(next+1e-8);}
        last=tick;record[9]=sample+clockBase;record[10]=record[9]/rate;if(record[5]===81&&record[8]>0)period=rate*60/(division*(60000000 / record[8])*speed);return record;
    }return null;}};
}

async function midiCursor(buffer, wasm, rate = 44100, speed = 1, channelMask = 65535, cacheBytes = configuredMidiCacheBytes(), resume = null) {
    if (typeof buffer?.size === "number" && (typeof FileReaderSync === "function" || typeof buffer.readAt === "function")) return pagedMidiCursor(buffer,rate,speed,channelMask,false,cacheBytes,resume);
    if (resume) throw Error('Windowed score needs a paged MIDI source');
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

},"./wasm-engine.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.engine = engine;
async function engine(bytes) { let x; const imports = { math: { pow: Math.pow, sin: Math.sin, log10: Math.log10 }, env: { memset: (p, v, n) => { new Uint8Array(x.memory.buffer, p, n).fill(v); return p; } } }; x = (await WebAssembly.instantiate(bytes, imports)).instance.exports; let end = x.heap_base(); return { x, alloc(n) { const p = Math.ceil(end / 8) * 8; end = p + n; const missing = end - x.memory.buffer.byteLength; if (missing > 0)
        x.memory.grow(Math.ceil(missing / 65536)); return p; }, f64(p, n) { return new Float64Array(x.memory.buffer, p, n); }, u32(p, n) { return new Uint32Array(x.memory.buffer, p, n); }, u8(p, n) { return new Uint8Array(x.memory.buffer, p, n); } }; }

},"./score-notation.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.dynamicName = exports.PerformanceScan = exports.graceId = void 0;
exports.parseNotationText = parseNotationText;
exports.dynamicLevel = dynamicLevel;
exports.refineRhythm = refineRhythm;
// Conservative notation inference. Only score data is modified; original MIDI stays untouched.
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const idOf = (track, ch) => track * 16 + ch;
const graceId = (track, ch, k, t) => `${track}:${ch}:${k}:${t}`;
exports.graceId = graceId;
class PerformanceScan {
    constructor(ppq, graceEnabled=true){this.ppq=ppq;this.graceEnabled=graceEnabled;this.states=new Map();this.tripletBeats=new Set();this.graces=new Map();this.candidates=[];this.ornamentOn=new Map();this.ornamentOff=new Map();}
    flush(s){if(s.bits===7&&!s.offGrid)this.tripletBeats.add(s.beat);}
    // Use raw note lengths, not the rounded notation cells. Onset groups let a
    // monophonic ornament lead into a chord and let other sustained voices ring.
    detect(s,main,track,ch){const p=this.ppq,idx=s.groups.indexOf(main);if(idx<1)return;const pitch=main.notes[0].k,mainLen=Math.max(...main.notes.map(n=>n.end===undefined?0:n.end-main.t));if(mainLen<p/4)return;
        const grid=t=>Math.abs(t/(p/4)-Math.round(t/(p/4)))<=Math.max(1/(p/4),.08);
        if(!grid(main.t))return;const short=[];let next=main.t,nextPitch=pitch;
        for(let j=idx-1;j>=0&&short.length<4;j--){const g=s.groups[j];if(g.notes.length!==1)break;const v=g.notes[0],len=v.end-g.t,ioi=next-g.t,interval=Math.abs(nextPitch-v.k);
            if(!Number.isFinite(len)||len<=0||len>p/8||ioi<=0||ioi>p/6||main.t-g.t>p/3||next-v.end>p/16||v.end-next>p/32||interval>7||interval===0||mainLen<Math.max(3*len,2*ioi))break;
            if(this.graces.has(graceId(track,ch,v.k,g.t)))break;short.unshift({g,v,len,ioi});next=g.t;nextPitch=v.k;}
        if(!short.length)return;const prior=s.groups[idx-short.length-1];
        // A metrically regular stream of fast notes ending on a longer note is
        // not sufficient evidence of ornamentation.
        if(prior&&prior.notes.length===1){const v=prior.notes[0],gap=short[0].g.t-prior.t,gate=v.end-prior.t;if(Number.isFinite(gate)&&gate>0&&gate<=p/8&&Math.abs(gap-short[0].ioi)<=Math.max(1,p/64))return;}
        if(short.length===1&&grid(short[0].g.t)&&short[0].ioi>=p/8)return;
        if(this.graces.size+short.length>100000)return;
        for(let j=0;j<short.length;j++){const {g,v,len}=short[j];this.graces.set(graceId(track,ch,v.k,g.t),{tick:main.t,k:v.k,main:pitch,order:j,count:short.length,slash:len<=p/12,inferred:true});}
    }
    // Infer ornaments from performed, unquantized note onsets and releases.
    // A neighboring semitone or whole tone is required; reject chords and gaps.
    scanOrnaments(s,main,track,ch){
        const p=this.ppq,idx=s.groups.indexOf(main);if(idx<2||main.notes.length!==1||this.candidates.length>=100000)return;
        const grid=t=>Math.abs(t-Math.round(t/(p/4))*(p/4))<=Math.max(1,p/64);
        const neighbor=(a,b)=>Math.abs(a-b)>=1&&Math.abs(a-b)<=2;
        const tail=main.notes[0],end=tail.end;
        if(!Number.isFinite(end)||end<=main.t)return;
        // Keep a short window; only complete, non-overlapping monophonic sequences.
        const q=[];for(let j=idx;j>=0&&q.length<32;j--){const g=s.groups[j],v=g.notes[0];if(g.notes.length!==1||v.ambiguous||!Number.isFinite(v.end)||v.end<=g.t)break;
            if(q.length){const next=q[0],d=next.t-g.t,gate=v.end-g.t;if(d<p/48||d>p/6||gate<d*.45||v.end>next.t+Math.max(1,p/96)||next.t-v.end>Math.max(2,d*.45))break;}
            q.unshift({t:g.t,k:v.k,end:v.end});}
        let best=null;
        for(let i=0;i<=q.length-3;i++){const seq=q.slice(i),first=seq[0],last=seq.at(-1),count=seq.length;if(!grid(first.t)||end-first.t>p*4)continue;
            const gaps=seq.slice(1).map((v,j)=>v.t-seq[j].t),d=gaps[0];if(!gaps.every(x=>Math.abs(x-d)<=Math.max(2,d*.22)))continue;
            const ks=seq.map(v=>v.k),sustained=end-last.t>=Math.max(d*1.8,p/8),total=end-first.t;
            // Short pattern ending on a sustained principal, or a compact complete ornament.
            let kind=null,principal=ks[0];const compact=total<=p/2&&grid(end);
            if(count>=5&&neighbor(ks[0],ks[1])&&ks.every((k,j)=>k===ks[j%2])&&total>=p/4){kind='trill';}
            else if(count===3&&ks[0]===ks[2]&&neighbor(ks[0],ks[1])&&(sustained||compact)){kind=ks[1]>ks[0]?'upper mordent':'lower mordent';}
            else if((count===4||count===5)&&(sustained||compact)){const k=count===5?ks.slice(1):ks;principal=k[1];if((count===4||ks[0]===principal)&&k[3]===principal&&neighbor(k[0],principal)&&neighbor(k[2],principal)&&(k[0]-principal)*(k[2]-principal)<0)kind=k[0]>principal?'turn':'inverted turn';}
            if(!kind)continue;
            const prior=s.groups[idx-count];if(prior&&prior.notes.length===1&&Number.isFinite(prior.notes[0].end)&&Math.abs(first.t-prior.t-d)<=Math.max(1,d*.22)&&prior.notes[0].end-prior.t<=d*1.1){if(kind!=='trill'||prior.notes[0].k===ks[1])continue;}
            const candidate={kind,track,ch,principal,start:first.t,end,seq};if(!best||seq.length>best.seq.length)best=candidate;
        }
        if(best)this.candidates.push(best);
    }
    finalizeOrnaments(){
        this.candidates.sort((a,b)=>b.seq.length-a.seq.length||(b.end-b.start)-(a.end-a.start)||a.start-b.start);
        for(const c of this.candidates){const keys=c.seq.map(v=>graceId(c.track,c.ch,v.k,v.t)),offs=c.seq.map(v=>graceId(c.track,c.ch,v.k,v.end));if(keys.some(k=>this.ornamentOn.has(k))||offs.some(k=>this.ornamentOff.has(k)))continue;
            c.seq.forEach((v,i)=>{this.ornamentOn.set(keys[i],{c,first:i===0});this.ornamentOff.set(offs[i],{c,last:i===c.seq.length-1});this.graces.delete(keys[i]);});
            // A grace tied to an absorbed principal must not be left pointing at a deleted onset.
            for(const [k,g] of this.graces){if(g.tick>=c.start&&g.tick<c.end&&k.startsWith(c.track+':'+c.ch+':'))this.graces.delete(k);}
        }
        this.candidates=[];
    }
    event(e,origin=0){const p=this.ppq;if(p&32768||p<24)return;const type=e[2]>>4,ch=e[2]&15,k=e[3],t=e[0],on=type===9&&e[4]>0;if(ch===9||(!on&&type!==8&&type!==9))return;const id=idOf(e[1],ch);let s=this.states.get(id);if(!s)this.states.set(id,s={beat:-1,bits:0,offGrid:false,groups:[],active:new Map()});
        if(on){const beat=origin+Math.floor((t-origin)/p)*p,phase=(t-beat)/p,tol=Math.max(1/p,.006);if(beat!==s.beat){this.flush(s);s.beat=beat;s.bits=0;s.offGrid=false;}const n=Math.round(phase*3);if(n<=2&&Math.abs(phase-n/3)<=tol)s.bits|=1<<n;else s.offGrid=true;if(!this.graceEnabled)return;
            let g=s.groups.at(-1);if(!g||g.t!==t){g={t,notes:[]};s.groups.push(g);if(s.groups.length>32)s.groups.shift();}const v={k,g};g.notes.push(v);const old=s.active.get(k);if(old){old.end=t;old.ambiguous=true;}s.active.set(k,v);
        }else if(this.graceEnabled){const v=s.active.get(k);if(!v)return;s.active.delete(k);v.end=t;if(!v.ambiguous&&v.g.notes.every(n=>n.end!==undefined&&!n.ambiguous)){this.detect(s,v.g,e[1],ch);this.scanOrnaments(s,v.g,e[1],ch);}}
    }
    finish(){for(const s of this.states.values())this.flush(s);this.finalizeOrnaments();return {tripletBeats:this.tripletBeats,graces:this.graces,ornamentOn:this.ornamentOn,ornamentOff:this.ornamentOff};}
}
exports.PerformanceScan = PerformanceScan;
function parseNotationText(text) { const raw = text.trim().replace(/^[\[({]+|[\])}]+$/g, '').trim(); const t = raw.toLowerCase().replace(/\.$/, ''); if (/^(ppp|pp|p|mp|mf|f|ff|fff|fp|sf|sfz|sffz|rfz)$/.test(t))
    return { kind: 'dynamic', text: t }; const aliases = { 'legato': 'legato', 'leg': 'legato', 'non legato': 'non legato', 'staccato': 'staccato', 'stacc': 'staccato', 'mezzo staccato': 'portato', 'mezzo-staccato': 'portato', 'portato': 'portato', 'hold': 'fermata', 'tenuto': 'tenuto', 'ten': 'tenuto', 'marcato': 'marcato', 'marc': 'marcato', 'accent': 'accent', 'cresc': 'cresc.', 'crescendo': 'cresc.', 'dim': 'dim.', 'diminuendo': 'dim.', 'decresc': 'dim.', 'decrescendo': 'dim.', 'rit': 'rit.', 'ritardando': 'rit.', 'accel': 'accel.', 'accelerando': 'accel.', 'a tempo': 'a tempo', 'dolce': 'dolce', 'espressivo': 'espressivo', 'pizz': 'pizz.', 'pizzicato': 'pizz.', 'arco': 'arco', 'sostenuto': 'sostenuto', 'fermata': 'fermata', 'trill': 'trill', 'tr': 'trill', 'mordent': 'lower mordent', 'lower mordent': 'lower mordent', 'upper mordent': 'upper mordent', 'inverted mordent': 'upper mordent', 'turn': 'turn', 'inverted turn': 'inverted turn', 'cantabile': 'cantabile', 'rallentando': 'rall.', 'rall': 'rall.' }; return aliases[t] ? { kind: 'expression', text: aliases[t] } : null; }
const names = ['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff'], edges = [24, 39, 54, 69, 84, 99, 114];
function dynamicLevel(velocity, previous = -1) { let n = edges.filter(x => velocity >= x).length; if (previous >= 0 && n !== previous) {
    const edge = edges[n > previous ? previous : previous - 1];
    if (n > previous && velocity < edge + 5 || n < previous && velocity > edge - 5)
        n = previous;
} return n; }
const dynamicName = n => names[clamp(n, 0, 7)];
exports.dynamicName = dynamicName;
// Avoid tiny rests caused by imperfect MIDI key releases; infer staccato only in repeated, simple monophonic pulses.
function refineRhythm(row, units, beat, scale, triplets, durations, finalBar = false) {
    const notes = row.filter(s => s.k >= 0), byKey = new Map(), spans = [];
    for (const s of notes) {
        let a = byKey.get(s.k);
        if (!a)
            byKey.set(s.k, a = []);
        a.push(s);
    }
    for (const a of byKey.values()) {
        let q;
        for (const s of a) {
            if (q && q.tieOut && s.tieIn && q.at + q.len === s.at) {
                q.len += s.len;
                q.tieOut = s.tieOut;
                q.parts.push(s);
            }
            else {
                q = { at: s.at, len: s.len, k: s.k, tieIn: s.tieIn, tieOut: s.tieOut, parts: [s] };
                spans.push(q);
            }
        }
    }
    spans.sort((a, b) => a.at - b.at || a.k - b.k);
    // Group simultaneous attacks (including chords), rather than requiring a monophonic staff.
    const groups = [];
    for (const s of spans) {
        let g = groups.at(-1);
        if (!g || g.at !== s.at) {
            g = { at: s.at, notes: [] };
            groups.push(g);
        }
        g.notes.push(s);
    }
    const remove = new Set(), extra = [], pulse = (i) => groups[i + 1]?.at - groups[i]?.at;
    const similar = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= Math.max(0, Math.floor(scale / 2));
    const candidate = (g, gap) => g && gap >= 2 * scale && gap <= 32 * scale && g.notes.every(a => !a.tieIn && !a.tieOut && a.len < gap && a.len / gap >= .12 && a.len / gap <= .88);
    for (let i = 0; i < groups.length; i++) {
        const g = groups[i], prev = pulse(i - 1), next = pulse(i), following = pulse(i + 1), earlier = pulse(i - 2);
        let gap = Number.isFinite(next) ? next : (units - g.at >= 2 * scale ? units - g.at : prev);
        if (!Number.isFinite(gap) || gap < 2 * scale || g.at + gap > units)
            continue;
        // Repeated attack spacing and consistently shortened gates are evidence of articulation.
        const regular = (similar(prev, gap) && candidate(groups[i - 1], gap)) || (similar(following, gap) && candidate(groups[i + 1], gap));
        const strong = similar(prev, gap) && similar(earlier, gap) && candidate(groups[i - 1], gap) && candidate(groups[i - 2], gap);
        const atGrid = (g.at % gap === 0) || triplets.has(Math.floor(g.at / beat));
        if (!atGrid)
            continue;
        const ds = durations(gap, g.at, beat, scale, triplets);
        if (ds.length !== 1 || ds[0].approx || g.notes.some(a=>a.parts.length!==1))
            continue;
        const short = candidate(g, gap) && regular && (Number.isFinite(next) || strong);
        const close = (Number.isFinite(next) || g.at + gap === units) && g.notes.every(a => !a.tieIn && !a.tieOut && a.len < gap && gap - a.len <= scale && a.len / gap >= .78);
        if (!short && !close)
            continue;
        for (const a of g.notes) {
            for (const s of a.parts)
                remove.add(s);
            extra.push({ ...a.parts[0], written:ds[0].written, triplet:ds[0].triplet, approx:a.len!==gap, displayLen:gap, tieIn: false, tieOut: false, articulation: short ? (a.len / gap > .62 ? 'portato' : 'staccato') : undefined });
        }
    }
    const result = notes.filter(s => !remove.has(s)).concat(extra);
    if (finalBar && groups.length >= 3) {
        const last = groups.at(-1), a = pulse(groups.length - 2), b = pulse(groups.length - 3);
        if (similar(a, b) && a >= 4 * scale && last.notes.every(n => !n.tieIn && !n.tieOut && n.len >= Math.max(2 * a, 16 * scale)) && last.at + Math.max(...last.notes.map(n => n.len)) >= units - scale) {
            const n = result.find(n => n.at === last.at && n.k === last.notes[0].k);
            if (n)
                n.fermata = true;
        }
    }
    const used = new Uint8Array(units);
    for (const s of result)
        used.fill(1, s.at, Math.min(units, s.at + (s.displayLen || s.len)));
    if (!result.length)
        return [{ at: 0, len: units, written: 64, k: -1, measureRest: true }];
    for (let i = 0; i < units;) {
        if (used[i]) {
            i++;
            continue;
        }
        let j = i + 1;
        while (j < units && !used[j])
            j++;
        let at = i;
        for (const d of durations(j - i, i, beat, scale, triplets)) {
            result.push({ at, ...d, k: -1 });
            at += d.len;
        }
        i = j;
    }
    return result.sort((a, b) => a.at - b.at || a.k - b.k);
}

},"./score-repeats.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.measureIdentities = measureIdentities;
exports.repeatPlan = repeatPlan;
const midi_cursor_js_1 = require("./midi-cursor.js");
// Exact canonical event comparison, relative to the measure boundary. Ignore only structural end-of-track/name metadata.
const relevant = e => e[2] !== 255 || ![3, 4, 47].includes(e[5]);
// MurmurHash3 x86_128, streamed as little-endian 32-bit words.
// Equality is hash equality; no exact strings, collision checks or density cutoff.
const rotl=(x,n)=>(x<<n)|(x>>>(32-n));
function fmix128(x){x^=x>>>16;x=Math.imul(x,0x85ebca6b);x^=x>>>13;x=Math.imul(x,0xc2b2ae35);return x^(x>>>16);}
class MeasureHash128 {
 constructor(){this.reset();}
 reset(){this.h1=this.h2=this.h3=this.h4=this.n=this.k1=this.k2=this.k3=0;}
 add(x){x|=0;switch(this.n++&3){
 case 0:this.k1=x;break;case 1:this.k2=x;break;case 2:this.k3=x;break;
 case 3:{let a=this.h1,b=this.h2,c=this.h3,d=this.h4;
 a^=Math.imul(rotl(Math.imul(this.k1,0x239b961b),15),0xab0e9789);a=(Math.imul(rotl(a,19)+b,5)+0x561ccd1b)|0;
 b^=Math.imul(rotl(Math.imul(this.k2,0xab0e9789),16),0x38b34ae5);b=(Math.imul(rotl(b,17)+c,5)+0x0bcaa747)|0;
 c^=Math.imul(rotl(Math.imul(this.k3,0x38b34ae5),17),0xa1e38b93);c=(Math.imul(rotl(c,15)+d,5)+0x96cd1c35)|0;
 d^=Math.imul(rotl(Math.imul(x,0xa1e38b93),18),0x239b961b);d=(Math.imul(rotl(d,13)+a,5)+0x32ac3b17)|0;
 this.h1=a;this.h2=b;this.h3=c;this.h4=d;break;}}
 }
 digest(){let a=this.h1,b=this.h2,c=this.h3,d=this.h4;switch(this.n&3){
 case 3:c^=Math.imul(rotl(Math.imul(this.k3,0x38b34ae5),17),0xa1e38b93);
 case 2:b^=Math.imul(rotl(Math.imul(this.k2,0xab0e9789),16),0x38b34ae5);
 case 1:a^=Math.imul(rotl(Math.imul(this.k1,0x239b961b),15),0xab0e9789);}
 const len=this.n*4;a^=len;b^=len;c^=len;d^=len;a=(a+b+c+d)|0;b=(b+a)|0;c=(c+a)|0;d=(d+a)|0;
 a=fmix128(a);b=fmix128(b);c=fmix128(c);d=fmix128(d);a=(a+b+c+d)|0;b=(b+a)|0;c=(c+a)|0;d=(d+a)|0;return [a,b,c,d];}
}
function createMeasureHasher(c, onMeasure=null, hashEnabled=true) {
 const division=c.division&32768?((256-(c.division>>8))===29?29.97:256-(c.division>>8))*(c.division&255)/2:c.division;hashEnabled=hashEnabled&&!(c.division&32768);let noteCount=0;
 const ids=[], intern=new Map(), held=new Map(), state=new Map();
 let start=0,end=0,num=4,den=4,tempo=500000,key=0,minor=0,active=false,sysex=null;
 let hash=new MeasureHash128();const add=x=>hash.add(x);
    function event(e, origin){
        // Tick offsets use 1/16 tick units to retain fractional meter boundaries.
        const t=(e[0]-origin)*16;add(t);add(Math.floor(t/4294967296));
        add(e[1]);add(e[2]);add(e[3]);add(e[4]);add(e[5]);add(e[8]);
        const len=e[7];add(len);
        if(len){if(c.byteChunks){for(const b of c.byteChunks(e))for(let i=0;i<b.length;i++)add(b[i]);}else{const b=c.bytes(e);for(let i=0;i<len;i++)add(b[i]);}}
    }
    function begin(){active=true;noteCount=0;hash.reset();
        end=start+num*4/den*division;if(!hashEnabled)return;
        add(num);add(den);add(tempo);add(key);add(minor);
        add(held.size);for(const [k,v] of [...held].sort((a,b)=>a[0]-b[0])){add(k);add(v);}
        add(state.size);for(const [k,v] of [...state].sort((a,b)=>a[0]-b[0])){add(k);add(v);}
        add(sysex?1:0);if(sysex)for(const v of sysex)add(v);
    }
    function finish(){if(hashEnabled){const digest=hash.digest().map(x=>(x>>>0).toString(16).padStart(8,'0')).join('');let id=intern.get(digest);if(id===undefined){id=ids.length;intern.set(digest,id);}ids.push(id);}if(onMeasure)onMeasure(start,end,noteCount);active=false;start=end;}
    function consume(e){const t=e[0],s=e[2],type=s>>4,meta=e[5];
        const sig=meta===88&&e[7]>=2?c.bytes(e):null;
        const valid=!!(sig&&sig[0]>0&&sig[0]<=32&&sig[1]<=6), changed=valid&&(sig[0]!==num||2**sig[1]!==den);
        while(active&&(t>=end||(changed&&t>start&&t<end))){if(changed&&t>start&&t<end)end=t;finish();}
        if(!active&&meta===47&&t<=start)return;
        if(!active)begin();
        while(t>=end){finish();if(meta===47&&t<=start)return;begin();}
        // A signature change after an empty measure still starts a new measure.
        if(changed&&t>start&&t<end){end=t;finish();begin();}
        if(type===9&&e[4])noteCount++;
        if(hashEnabled){if(relevant(e))event(e,start);
        const id=e[1]*2048+(s&15)*128+e[3];
        if(type===9&&e[4])held.set(id,(held.get(id)||0)+1);
        else if(type===8||type===9){const v=held.get(id)||0;if(v<=1)held.delete(id);else held.set(id,v-1);}
        if(type===11||type===12||type===13||type===14)state.set(s*128+(type===11?e[3]:0),e[3]*128+e[4]);
        if(s===240||s===247){const old=hash;hash=new MeasureHash128();event(e,0);sysex=hash.digest();hash=old;}}
        if(valid){num=sig[0];den=2**sig[1];if(t<=start)end=start+num*4/den*division;}
        if(meta===81&&e[8])tempo=e[8];if(meta===89&&e[7]>=2){const b=c.bytes(e);key=(b[0]<<24)>>24;minor=b[1];}
    }
    return {consume,get noteCount(){return noteCount;},finish(){if(active)finish();return ids;}};
}
exports.createMeasureHasher=createMeasureHasher;
async function measureIdentities(file,wasm,rate,duration,progress=()=>{}){const c=await (0,midi_cursor_js_1.midiCursor)(file,wasm,rate),scan=createMeasureHasher(c);let e,n=0;while(e=c.next()){scan.consume(e);if((++n&262143)===0)progress(c.progress);}const ids=scan.finish();progress(1);return ids;}
// Exact structural compression. Every accepted structure has a replayable tree.
function repeatPlan(ids) {
 const n=ids.length,positions=new Map(),prefixes=n>1000000?[]:ids.map((_,i)=>i+4<=n?ids.slice(i,i+4).join(':'):null);for(let i=0;i+4<=n;i++){const h=prefixes[i];if(!positions.has(h))positions.set(h,[]);positions.get(h).push(i);}const candidates=i=>positions.get(prefixes[i])||[];let hmpPairs=0;for(const a of positions.values())hmpPairs+=a.length*(a.length-1)/2;const hmpHuge=hmpPairs>1500000&&!(n>=8&&new Set(ids).size===1);if(hmpHuge)positions.clear();
 const empty=()=>({cost:0,complexity:0,nodes:[]}), memo=new Map();
 // Precompute longest exact common prefixes only where measures actually match.
 // Four-measure identity keys are exact (each individual measure has a 128-bit hash identity).
 const homogeneous=n>=8&&new Set(ids).size===1;
 const lcp=hmpHuge?[]:Array.from({length:n+1},()=>new Map());if(!homogeneous&&!hmpHuge)for(let i=n-4;i>=0;i--)for(const j of candidates(i))if(j>i)lcp[i].set(j,1+(lcp[i+1].get(j+1)||3));
 function solve(lo,hi,nav=true){
  if(lo>=hi)return empty();const key=lo+':'+hi+':'+(+nav);if(memo.has(key))return memo.get(key);
  // Avoid recursive calls for long literal-only stretches.
  const dp=Array(hi+1);dp[hi]=empty();
  for(let i=hi-1;i>=lo;i--){
   let next=dp[i+1],best={cost:1+next.cost,complexity:next.complexity,nodes:[{kind:'literal',i},...next.nodes]};
   const offer=(node,cost,complexity,end)=>{const suffix=dp[end],c=cost+suffix.cost,k=complexity+suffix.complexity;if(c<best.cost||(c===best.cost&&k<best.complexity))best={cost:c,complexity:k,nodes:[node,...suffix.nodes]};};
   for(const j of candidates(i)){if(j<=i)continue;if(j>=hi)break;const gap=j-i,match=Math.min(lcp[i].get(j)||0,hi-j);
    if(gap>=4&&match>=gap){const body=solve(i,j,false),max=1+Math.floor(match/gap);for(let count=2;count<=max;count++)offer({kind:'repeat',i,body:body.nodes,len:gap,count},body.cost,body.complexity+1,i+gap*count);}
    // Nonadjacent returns. Restrict the return target to a literal range so a D.S.
    // does not ambiguously replay an inner repeat. All independent returns compete.
    if(nav)for(let len=4;len<=Math.min(match,gap-1);len++){
     if(len>=8){const mid=solve(i+len,j,false);offer({kind:'jump',i,j,len,mid:mid.nodes},len+mid.cost,mid.complexity+4,j+len);}
     // Two endings: the first and second ending differ, after the shared body.
     // Try every legal second-ending length; ties prefer a short/parallel ending.
     if(j+len<hi&&gap-len<=4&&ids[i+len]!==ids[j+len]){
      const body=solve(i,i+len,false),e1=solve(i+len,j,false);
      for(let e=j+len+1;e<=Math.min(hi,j+len+4);e++){
       const e2=solve(j+len,e,false);const imbalance=Math.abs((gap-len)-(e-j-len));
       offer({kind:'volta',i,j,len,body:body.nodes,e1:e1.nodes,e2:e2.nodes,end:e},body.cost+e1.cost+e2.cost,body.complexity+e1.complexity+e2.complexity+2+imbalance/1000,e);
      }
     }
    }
   }
   dp[i]=best;
  }
  const result=dp[lo];memo.set(key,result);return result;
 }
 // Huge homogeneous runs have an exact closed form.
 let tree=hmpHuge?Array.from({length:n},(_,i)=>({kind:'literal',i})):homogeneous?[{kind:'repeat',i:0,body:Array.from({length:4},(_,i)=>({kind:'literal',i})),len:4,count:Math.floor(n/4)},...Array.from({length:n%4},(_,i)=>({kind:'literal',i:Math.floor(n/4)*4+i}))]:solve(0,n).nodes;
 const originalToRep=Array(n).fill(-1),marks=Array.from({length:n},()=>({})),keep=[];let serial=0,jumpSerial=0;
 const before=(i,s)=>{marks[i].before=marks[i].before?marks[i].before+' / '+s:s;},after=(i,s)=>{marks[i].after=marks[i].after?marks[i].after+' / '+s:s;};
 const retained=(a,b)=>keep.filter(i=>i>=a&&i<b);
 function repeatMarks(first,last,count){if(count<2)return;const label=++serial;marks[first].repeatStart=true;marks[last].repeatEnd=true;(marks[first].repeatOpen??=[]).push(label);(marks[last].repeatClose??=[]).push({label,count});marks[last].repeatCount=count;}
 function mapCopy(i,j,len){for(let k=0;k<len;k++){if(originalToRep[i+k]<0)throw Error('unmapped repeat body');originalToRep[j+k]=originalToRep[i+k];}}
 function ending(a,b,label){const ks=retained(a,b);for(let k=0;k<ks.length;k++)(marks[ks[k]].voltas??=[]).push({label,start:k===0,end:k===ks.length-1});}
 function emit(nodes){for(const node of nodes){const {i,kind}=node;if(kind==='literal'){originalToRep[i]=i;keep.push(i);continue;}
  if(kind==='repeat'){emit(node.body);const body=retained(i,i+node.len);repeatMarks(body[0],body.at(-1),node.count);for(let k=1;k<node.count;k++)mapCopy(i,i+node.len*k,node.len);continue;}
  if(kind==='volta'){emit(node.body);emit(node.e1);const body=retained(i,i+node.len),first=retained(i+node.len,node.j);repeatMarks(body[0],first.at(-1),2);ending(i+node.len,node.j,'1.');mapCopy(i,node.j,node.len);emit(node.e2);ending(node.j+node.len,node.end,'2.');continue;}
  if(kind==='jump'){const {j,len}=node;for(let k=0;k<len;k++){originalToRep[i+k]=i+k;keep.push(i+k);}emit(node.mid);mapCopy(i,j,len);const s=++jumpSerial,tail=j+len<n,mid=retained(i+len,j);const dc=i===0; if(!dc)before(i,'Segno '+s);after(mid.at(-1),(dc?'D.C.':'D.S. '+s)+(tail?' al Coda '+s:' al Fine '+s));after(i+len-1,tail?'To Coda '+s:'Fine '+s);if(tail)before(j+len,'Coda '+s);}
 }}
 emit(tree);
 // Replay structure independently, rather than only checking the map's identities.
 function expand(nodes){let out=[];for(const r of nodes){if(r.kind==='literal')out.push(r.i);else if(r.kind==='repeat'){const b=expand(r.body);for(let k=0;k<r.count;k++)out.push(...b);}else if(r.kind==='volta'){const b=expand(r.body);out.push(...b,...expand(r.e1),...b,...expand(r.e2));}else{const b=Array.from({length:r.len},(_,k)=>r.i+k);out.push(...b,...expand(r.mid),...b);}}return out;}
 const replay=expand(tree),display=new Map(keep.map((i,k)=>[i,k]));if(replay.length!==n||replay.some((v,i)=>ids[v]!==ids[i]||v!==originalToRep[i]))throw Error('repeat expansion mismatch');
 return {map:originalToRep.map(i=>display.get(i)),keep,marks,tree};
}

}};const cache={};function require(n){if(cache[n])return cache[n].exports;const m=cache[n]={exports:{}};modules[n](m,m.exports,require);return m.exports}return require("./sheet-worker.js")})()