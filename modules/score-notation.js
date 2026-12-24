/* HMP app module "./score-notation.js" - moved out of the page unchanged; registered here, required by the page bundle. */
(globalThis.__hmpModules??={})["./score-notation.js"]=function(module,exports,require){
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

};
