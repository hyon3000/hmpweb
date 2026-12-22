(()=>{const modules={"./singing-worker.js":function(module,exports,require){const s=require('./singing.js');let pendingAligned=null;self.onmessage=async({data:d})=>{try{if(d.type==='voice-test'){const report=progress=>self.postMessage({id:d.id,progress});const bank=await s.loadBank(d.files);const lang=d.language==='auto'?'ko':d.language;const lyric=lang==='ko'?'아':lang==='ja'?'あ':lang==='zh'?'啊':'ah';const notes=[{start:.15,end:.65,pitch:60,lyric,lang},{start:.65,end:1.15,pitch:64,lyric:'+',lang},{start:1.15,end:1.65,pitch:67,lyric:'+',lang}];const result=await s.renderSinging(d.files,notes,{duration:2,speed:1,pitch:0,language:lang},report,d.ortFiles);self.postMessage({id:d.id,result},[result.samples.buffer]);return;}if(d.type==='sing-render'){const prepared=pendingAligned;pendingAligned=null;if(!prepared)throw Error('No prepared vocal alignment');const report=progress=>self.postMessage({id:d.id,progress});const result=await s.renderSinging(d.files,prepared.notes,d.options,report,d.ortFiles);self.postMessage({id:d.id,result:{...result,alignment:prepared.summary}},[result.samples.buffer]);return;}if(!['sing','align','sing-prepare'].includes(d.type))throw Error('Unknown singing request');const report=progress=>self.postMessage({id:d.id,progress});report('Aligning vocal notes…');const aligned=await s.vocalScore(d.file,d.wasm,d.lyrics,d.channel,report);const {notes,...stats}=aligned;const summary={...stats,noteCount:notes.length,preview:notes.slice(0,40)};self.postMessage({id:d.id,progress:`${stats.source}: ${stats.matched}/${stats.cueCount} cues, ${stats.mappedUnits}/${stats.totalUnits} lyric units, channel ${stats.channel}, ${notes.length} vocal segments`,alignment:summary});if(d.type==='align'||d.type==='sing-prepare'){if(d.type==='sing-prepare')pendingAligned={notes,summary};self.postMessage({id:d.id,result:summary});return;}const result=await s.renderSinging(d.files,notes,d.options,report,d.ortFiles);self.postMessage({id:d.id,result:{...result,alignment:summary}},[result.samples.buffer]);}catch(e){self.postMessage({id:d.id,error:String(e.message||e)});}};},"./singing.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MODEL_URL = void 0;
exports.lyricUnits = lyricUnits;
exports.language = language;
exports.vocalScore = vocalScore;
exports.alignCueNotes = alignCueNotes;
exports.parseDictionary = parseDictionary;
exports.makeFrames = makeFrames;
exports.loadBank = loadBank;
exports.bankYaml = bankYaml;
exports.renderSinging = renderSinging;
exports.mixVocal = mixVocal;
const midi_cursor_js_1 = require("./midi-cursor.js");
exports.MODEL_URL = 'https://huggingface.co/chiakic/chiaki-diffsinger';
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lower = s => String(s).normalize('NFC').toLowerCase();
const clean = s => String(s).replace(/^[\\/]+/, '').trim();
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
function lyricUnits(text) { return clean(text).match(/[\p{Script=Hangul}\p{Script=Han}ー]|[\p{Script=Hiragana}\p{Script=Katakana}][ゃゅょぁぃぅぇぉゎャュョァィゥェォヮ]?|\p{Script=Latin}+(?:['’]\p{Script=Latin}+)*/gu) || []; }
function language(s, defaultLang = 'auto') { if (defaultLang !== 'auto')
    return defaultLang; if (/\p{Script=Hangul}/u.test(s))
    return 'ko'; if (/[\p{Script=Hiragana}\p{Script=Katakana}ー]/u.test(s))
    return 'ja'; if (/\p{Script=Han}/u.test(s))
    return 'zh'; return 'en'; }
// Align external lyric cues first, then embedded FF05/FF01 lyrics.
// Duration-aware, monotone assignment. LRC timing is a constraint, not a phoneme ground truth.
function alignCueNotes(cues, mono, duration) {
    const out=[]; let p=0, matched=0,totalUnits=0,mappedUnits=0,approximateCues=0;
    // Partition a sequence into nonempty contiguous groups with bounded dynamic programming.
    function partition(count,groups,cost,weights) {
        if(count===groups)return Array.from({length:groups},(_,i)=>[i,i+1]);
        if(count>256||groups>256){
            approximateCues++;
            const sum=weights.reduce((a,b)=>a+b,0);let prev=0,acc=0;
            return weights.map((w,i)=>{acc+=w;const end=i===groups-1?count:Math.max(prev+1,Math.min(count-groups+i+1,Math.round(count*acc/sum)));const v=[prev,end];prev=end;return v;});
        }
        let prev=new Float64Array(count+1).fill(Infinity);prev[0]=0;
        const back=Array.from({length:groups+1},()=>new Int16Array(count+1).fill(-1));
        for(let g=1;g<=groups;g++){
            const curr=new Float64Array(count+1).fill(Infinity);
            for(let b=g;b<=count-(groups-g);b++)for(let a=g-1;a<b;a++){
                if(!Number.isFinite(prev[a]))continue;
                const v=prev[a]+cost(g-1,a,b);
                if(v<curr[b]){curr[b]=v;back[g][b]=a;}
            }
            prev=curr;
        }
        const result=[];let b=count;
        for(let g=groups;g>0;g--){const a=back[g][b];if(a<0)throw Error('Vocal assignment failed');result.push([a,b]);b=a;}
        return result.reverse();
    }
    for(let i=0;i<cues.length;i++){
        const cue=cues[i],units=lyricUnits(cue.text);totalUnits+=units.length;
        if(!units.length)continue;
        const start=Math.max(0,cue.time),next=cues[i+1]?.time??Infinity;
        const end=Math.min(cue.end??(Number.isFinite(next)?next:Math.min(duration,start+8)),next,duration);
        if(!(end>start))continue;
        while(p<mono.length&&mono[p].end<=start)p++;
        const available=[];
        for(let j=p;j<mono.length&&mono[j].start<end;j++){
            const n=mono[j],a=Math.max(start,n.start),b=Math.min(end,n.end);
            if(b-a>=.005)available.push({...n,start:a,end:b});
        }
        if(!available.length)continue;
        const N=available.length,U=units.length,ds=available.map(n=>n.end-n.start);
        const total=ds.reduce((a,b)=>a+b,0);
        const prefix=[0],gap=[0],jumps=[0];
        for(let j=0;j<N;j++){
            prefix.push(prefix[j]+ds[j]);
            gap.push(gap[j]+(j?Math.max(0,available[j].start-available[j-1].end):0));
            jumps.push(jumps[j]+(j?Math.max(0,Math.abs(available[j].pitch-available[j-1].pitch)-5):0));
        }
        const weight=units.map(u=>/^[a-z]/i.test(u)?Math.min(3,Math.max(1,u.length/4)):1);
        const ws=weight.reduce((a,b)=>a+b,0);
        const hanLang=/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(cue.text)?'ja':'zh';
        const emit=(n,u,lyric,extra={})=>out.push({...n,lyric,lang:/^\p{Script=Han}$/u.test(u)?hanLang:language(u),cue:i,...extra});
        if(N>=U){
            const ranges=partition(N,U,(g,a,b)=>{
                const d=prefix[b]-prefix[a],ideal=total*weight[g]/ws;
                const ratio=Math.log(Math.max(.01,d/Math.max(.025,ideal)));
                const pause=gap[b]-gap[a+1],jump=jumps[b]-jumps[a+1];
                return ratio*ratio+8*pause+.07*jump+.10*(b-a-1)+Math.max(0,.075-d)*12;
            },weight);
            ranges.forEach(([a,b],g)=>{
                for(let j=a;j<b;j++)emit(available[j],units[g],j===a?units[g]:'+',{continuation:units[g],continues:j+1<b});
            });
        }else{
            const uw=[0];for(const w of weight)uw.push(uw.at(-1)+w);
            const ranges=partition(U,N,(g,a,b)=>{
                const d=ds[g],ideal=total*(uw[b]-uw[a])/ws;
                const ratio=Math.log(Math.max(.01,d/Math.max(.025,ideal)));
                return ratio*ratio+15*Math.max(0,.065*(b-a)-d);
            },ds);
            ranges.forEach(([a,b],j)=>{
                const n=available[j],d=ds[j],w=uw[b]-uw[a];
                for(let k=a;k<b;k++)emit({...n,start:n.start+d*(uw[k]-uw[a])/w,end:k===b-1?n.end:n.start+d*(uw[k+1]-uw[a])/w},units[k],units[k],{continues:false});
            });
        }
        matched++;mappedUnits+=U;
    }
    return {notes:out,matched,totalUnits,mappedUnits,approximateCues};
}
async function vocalScore(file, wasm, external = [], channel = -1, report=()=>{}) {
    const embedded=[],rawText=[];
    if(!external.some(x=>lyricUnits(x.text).length)){
        const c=await (0,midi_cursor_js_1.midiCursor)(file,wasm); let e;
        while(e=c.next()){
            if(e[5]!==5&&e[5]!==1)continue;
            if(c.bytes)rawText.push({time:e[10],track:e[1],kind:e[5],b:Uint8Array.from(c.bytes(e))});else{let text=clean(c.text(e));if(text&&!/^@/.test(text))embedded.push({time:e[10],text,track:e[1],kind:e[5]});}
        }
        {const decoded=decodeLyricBatch(rawText.map(x=>x.b));rawText.forEach((x,k)=>{const text=clean(decoded[k]);if(text&&!/^@/.test(text))embedded.push({time:x.time,text,track:x.track,kind:x.kind});});}
        if(!embedded.some(x=>x.kind===5)){const per=new Map();for(const x of embedded)per.set(x.track,(per.get(x.track)||0)+1);const keep=embedded.filter(x=>per.get(x.track)>=4);if(keep.length)embedded.splice(0,embedded.length,...keep);}
    }
    const ff05=embedded.filter(x=>x.kind===5), useExternal=external.some(x=>lyricUnits(x.text).length);
    const raw=useExternal?external:(ff05.length?ff05:embedded);
    const cues=raw.filter(x=>Number.isFinite(x.time)&&!/^[+\-_~—]+$/.test(String(x.text||'').trim())).map(x=>({...x,text:clean(x.text||'')})).sort((a,b)=>a.time-b.time);
    // Multiple lyric events at identical timestamps form one cue, not zero-length windows.
    const sorted=[];
    for(const cue of cues){const prev=sorted.at(-1);if(prev&&Math.abs(cue.time-prev.time)<1e-6){prev.text=[prev.text,cue.text].filter(Boolean).join(' ');if(Number.isFinite(cue.end))prev.end=Math.max(prev.end??cue.end,cue.end);}else sorted.push(cue);}
    for(const x of sorted)x.units=lyricUnits(x.text).length;
    const targetCount=sorted.reduce((n,x)=>n+x.units,0), cueCount=sorted.filter(x=>x.units).length;
    if(!targetCount)throw Error('No timed lyrics. Attach an LRC, SRT, SMI, VTT, ASS or SSA file, or use MIDI lyrics.');
    report('Selecting melody for '+cueCount+' lyric cues…');
    const c2=await (0,midi_cursor_js_1.midiCursor)(file,wasm), groups=new Map();let e,ci=-1;
    while(e=c2.next()){
        const ch=e[2]&15,type=e[2]>>4,t=e[10];
        if(ch===9||(channel>=0&&ch!==channel)||type!==9||!e[4])continue;
        while(ci+1<sorted.length&&sorted[ci+1].time<=t+.09)ci++;
        const cue=sorted[ci], next=sorted[ci+1]?.time??Infinity;
        const inside=!!cue&&!!cue.units&&t<Math.min(cue.end??(Number.isFinite(next)?next:cue.time+8),next);
        const id=e[1]*16+ch;let g=groups.get(id);
        if(!g)groups.set(id,g={id,n:0,attacks:0,inside:0,covered:0,last:-Infinity,lastCue:-1,near:0});
        g.n++;
        if(t-g.last<.001)continue;
        g.attacks++;g.last=t;
        if(inside){g.inside++;if(g.lastCue!==ci){g.covered++;g.lastCue=ci;}if(Math.abs(t-cue.time)<.15)g.near++;}
    }
    const lyricTracks=new Set(embedded.map(x=>x.track));
    function score(g){const coverage=g.covered/cueCount, mono=g.attacks/Math.max(1,g.n), fit=1/(1+Math.abs(Math.log(Math.max(.01,g.inside/targetCount))));return 5*coverage+2*mono+2*fit+g.near/Math.max(1,cueCount)+g.inside/Math.max(1,g.attacks)+(lyricTracks.has(Math.floor(g.id/16))?2:0);}
    const candidates=[...groups.values()].filter(g=>g.inside>0).sort((a,b)=>score(b)-score(a)||a.id-b.id);
    if(!candidates.length)throw Error('No melody attacks overlap the lyric times. Check subtitle timing or select another melody channel.');
    const id=candidates[0].id,c3=await (0,midi_cursor_js_1.midiCursor)(file,wasm),held=new Map(),notes=[];
    report('Melody: MIDI channel '+(id%16+1)+', track '+(Math.floor(id/16)+1));
    while(e=c3.next()){
        if(e[1]*16+(e[2]&15)!==id)continue;
        const t=e[2]>>4,k=e[3];
        if(t===9&&e[4]){const old=held.get(k);if(old){old.end=e[10];notes.push(old);}held.set(k,{start:e[10],end:e[10],pitch:k,velocity:e[4]});}
        else if(t===8||t===9){const n=held.get(k);if(n){n.end=e[10];notes.push(n);held.delete(k);}}
        if(notes.length>200000)throw Error('Selected vocal melody exceeds 200,000 notes; select a monophonic melody channel.');
    }
    for(const n of held.values()){n.end=c3.duration;notes.push(n);}
    notes.sort((a,b)=>a.start-b.start||b.pitch-a.pitch);
    const mono=[];
    for(const n of notes){if(n.end<=n.start)continue;const last=mono.at(-1);if(last&&Math.abs(n.start-last.start)<.001)continue;if(last)last.end=Math.min(last.end,n.start);mono.push(n);}
    const aligned=alignCueNotes(sorted,mono,c3.duration);
    if(!aligned.notes.length)throw Error('Lyrics loaded, but no notes could be aligned. Check melody channel and subtitle times.');
    return {...aligned,source:useExternal?'External subtitle':'Embedded MIDI lyrics',channel:id%16+1,track:Math.floor(id/16)+1,cueCount};
}
// Local voicebank directory: no copyrighted weights bundled. DiffSinger exported ONNX interface.
// Restricted, data-only YAML parser for DiffSinger's configuration and dictionary schema.
// Supports mappings, block/flow sequences, quoted scalars and comments. No tags or anchors.
function bankYaml(raw) {
 const rows=raw.replace(/^\uFEFF/,'').split(/\r?\n/).map(line=>{
  let q='',cut=line.length;for(let i=0;i<line.length;i++){const c=line[i];if(q){if(c==='\\'&&q==='"'){i++;continue;}if(c===q){if(q==="'"&&line[i+1]==="'"){i++;continue;}q='';}}else if((c==='"'||c==="'")&&(i===0||/[\s:[,{\-]/.test(line[i-1])))q=c;else if(c==='#'&&(i===0||/\s/.test(line[i-1]))){cut=i;break;}}
  const t=line.slice(0,cut).trimEnd();return {n:t.match(/^ */)[0].length,s:t.trimStart()};
 }).filter(r=>r.s&&!['---','...'].includes(r.s));
 let pos=0;
 function split(s){let q='',depth=0,start=0,out=[];for(let i=0;i<s.length;i++){const c=s[i];if(q){if(c==='\\'&&q==='"'){i++;continue;}if(c===q){if(q==="'"&&s[i+1]==="'"){i++;continue;}q='';}}else if(c==='"'||c==="'")q=c;else if(c==='['||c==='{')depth++;else if(c===']'||c==='}')depth--;else if(c===','&&!depth){out.push(s.slice(start,i).trim());start=i+1;}}if(s.slice(start).trim())out.push(s.slice(start).trim());return out;}
 function pair(s){let q='';for(let i=0;i<s.length;i++){let c=s[i];if(q){if(c==='\\'&&q==='"'){i++;continue;}if(c===q)q='';}else if(c==='"'||c==="'")q=c;else if(c===':'&&(i===s.length-1||/\s/.test(s[i+1])))return [s.slice(0,i).trim(),s.slice(i+1).trim()];}return null;}
 function scalar(s){s=s.trim();if(!s||s==='null'||s==='~')return null;if(s.startsWith('[')&&s.endsWith(']'))return split(s.slice(1,-1)).map(scalar);if(s.startsWith('{')&&s.endsWith('}')){const o=Object.create(null);for(const p of split(s.slice(1,-1))){const a=pair(p);if(!a)throw Error('Unsupported flow mapping: '+p);o[String(scalar(a[0]))]=scalar(a[1]);}return o;}if(s.startsWith('"')&&s.endsWith('"'))return JSON.parse(s);if(s.startsWith("'")&&s.endsWith("'"))return s.slice(1,-1).replace(/''/g,"'");if(/^(true|false)$/i.test(s))return s.toLowerCase()==='true';if(/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(s))return Number(s);if(/^[&*!]/.test(s))throw Error('Unsupported YAML anchor/tag: '+s);return s;}
 const seq=s=>/^-(?:\s|$)/.test(s);
 function block(indent){const arr=seq(rows[pos]?.s||'');const out=arr?[]:Object.create(null);while(pos<rows.length&&rows[pos].n===indent&&seq(rows[pos].s)===arr){const line=rows[pos++].s;if(arr){const item=line.slice(1).trim(),p=/^[\[{]/.test(item)?null:pair(item);if(p){const obj=Object.create(null);obj[String(scalar(p[0]))]=p[1]?scalar(p[1]):(pos<rows.length&&rows[pos].n>indent+2?block(rows[pos].n):null);if(pos<rows.length&&rows[pos].n>indent){const more=block(rows[pos].n);if(Array.isArray(more))throw Error('Invalid sequence mapping');Object.assign(obj,more);}out.push(obj);}else out.push(item?scalar(item):(pos<rows.length&&rows[pos].n>indent?block(rows[pos].n):null));}else{const p=pair(line);if(!p)throw Error('Invalid voicebank YAML: '+line);let value=p[1];if(value==='|'||value==='>'){let parts=[];while(pos<rows.length&&rows[pos].n>indent)parts.push(rows[pos++].s);out[String(scalar(p[0]))]=parts.join(value==='|'?'\n':' ');}else if(value)out[String(scalar(p[0]))]=scalar(value);else if(pos<rows.length&&(rows[pos].n>indent||(rows[pos].n===indent&&seq(rows[pos].s))))out[String(scalar(p[0]))]=block(rows[pos].n);else out[String(scalar(p[0]))]=null;}}return out;}
 if(!rows.length)return {};const result=block(rows[0].n);if(pos!==rows.length)throw Error('Unsupported voicebank YAML structure near '+rows[pos].s);return result;
}
const pathOf=f=>String(f.webkitRelativePath||f.name).replace(/\\/g,'/');
const dirOf=f=>pathOf(f).split('/').slice(0,-1).join('/');
function locate(files,name,base='',optional=false){const n=String(name||'').replace(/\\/g,'/').replace(/^\.\//,'');const full=(base?base+'/':'')+n;const all=Array.from(files);let f=all.find(f=>pathOf(f)===full);if(!f&&!base){const matches=all.filter(f=>pathOf(f)===n||pathOf(f).endsWith('/'+n));matches.sort((a,b)=>pathOf(a).split('/').length-pathOf(b).split('/').length);if(matches.length>1&&pathOf(matches[0]).split('/').length===pathOf(matches[1]).split('/').length)throw Error('Ambiguous voicebank path: '+n);f=matches[0];}if(!f&&!optional)throw Error('Missing voicebank file: '+full);return f;}
function parseDictionary(text){const out=Object.create(null);for(const line of text.split(/\r?\n/)){const p=line.trim().split(/\s+/);if(p.length>1&&!/^#|^;/.test(p[0]))out[lower(p[0].replace(/\(\d+\)$/,''))]=p.slice(1);}return out;}
function dictYaml(doc){const result=Object.create(null);for(const e of doc?.entries||[]){if(e.grapheme&&e.phonemes)result[lower(e.grapheme)]=Array.isArray(e.phonemes)?e.phonemes.map(String):String(e.phonemes).split(/\s+/);}return result;}
async function loadBank(files,{metadataOnly=false}={}){
 const cf=locate(files,'dsconfig.yaml'), root=dirOf(cf), cfg=bankYaml(await cf.text());
 const vdir=typeof cfg.vocoder==='string'?cfg.vocoder.replace(/\\/g,'/').replace(/\/$/,''):'dsvocoder';
 const vf=locate(files,vdir+'/vocoder.yaml',root,true)||locate(files,'dsvocoder/vocoder.yaml',root,true)||locate(files,'vocoder.yaml',root,true)||locate(files,vdir+'/vocoder.yaml','',true)||locate(files,'vocoder.yaml');
 const voc=bankYaml(await vf.text()), phFile=locate(files,cfg.phonemes||'phonemes.txt',root), raw=await phFile.text();let tokens;
 if(/\.json$/i.test(phFile.name)){const x=JSON.parse(raw);tokens=Array.isArray(x)?Object.fromEntries(x.map((v,i)=>[v,i])):x;}else tokens=Object.fromEntries(raw.replace(/^\uFEFF/,'').replace(/\r?\n$/,'').split(/\r?\n/).map((v,i)=>[v.trim(),i]));
 if(!Object.keys(tokens).length||Object.values(tokens).some(x=>!Number.isSafeInteger(x)||x<0))throw Error('Invalid phoneme token table');
 const dictionaries={},replacements={},vowels={};
 const generic=locate(files,'dsdict.yaml',root,true);const langs=['ko','zh','ja','en'];
 for(const lang of langs){const f=['dsdur/dsdict-'+lang+'.yaml','dsdict-'+lang+'.yaml','dsdict-'+lang+'.yml','dsdict_'+lang+'.yaml','dictionary-'+lang+'.txt','dsdict-'+lang+'.txt','dictionary_'+lang+'.txt'].map(n=>locate(files,n,root,true)).find(Boolean)||generic;if(!f)continue;if(/\.txt$/i.test(f.name)){dictionaries[lang]=parseDictionary(await f.text());continue;}const doc=bankYaml(await f.text());dictionaries[lang]=dictYaml(doc);replacements[lang]=Object.fromEntries((doc.replacements||[]).filter(e=>e.from&&e.to).map(e=>[String(e.from),String(e.to)]));vowels[lang]=new Set((doc.symbols||[]).filter(e=>String(e.type).toLowerCase()==='vowel').map(e=>String(e.symbol)));}
 const langIds=typeof cfg.languages==='string'?JSON.parse(await locate(files,cfg.languages,root).text()):cfg.languages||{};const languages=Array.isArray(langIds)?Object.fromEntries(langIds.map((v,i)=>[v,i+1])):langIds;
 const acoustic=locate(files,cfg.acoustic||'acoustic.onnx',root,metadataOnly),vocoder=locate(files,voc.model||voc.vocoder||'vocoder.onnx',dirOf(vf),metadataOnly);let speaker=null;
 if(Array.isArray(cfg.speakers)&&cfg.speakers.length){const n=String(cfg.speakers[0]);speaker=new Float32Array(await locate(files,n.endsWith('.emb')?n:n+'.emb',root).arrayBuffer());if(!speaker.length)throw Error('Empty speaker embedding');}
 for(const k of ['sample_rate','hop_size','num_mel_bins','mel_scale'])if(cfg[k]!=null&&voc[k]!=null&&String(cfg[k])!==String(voc[k]))throw Error('Incompatible acoustic/vocoder '+k+': '+cfg[k]+' / '+voc[k]);
 return {cfg,voc,tokens,dictionaries,replacements,vowels,languages,acoustic,vocoder,speaker};
}
// For Korean banks with a replacement dictionary rather than 11,172 grapheme entries.
function koreanPhones(w){const ini=['g','kk','n','d','tt','r','m','b','pp','s','ss','','j','jj','ch','k','t','p','h'],med=['a','e','ya','ye','eo','e','yeo','ye','o','wa','we','we','yo','u','weo','we','wi','yu','eu','eui','i'],fin=['','K','K','K','N','N','N','T','L','K','M','L','L','L','P','L','M','P','P','T','T','NG','T','T','K','T','P','T'];const out=[];for(const c of w){const k=c.codePointAt(0)-0xAC00;if(k<0||k>=11172)return null;let a=ini[Math.floor(k/588)],v=med[Math.floor(k%588/28)],b=fin[k%28];if(a)out.push(a);if(v==='eui')out.push('eu','i');else if(v.length>1&&/^[yw]/.test(v))out.push(v[0],v.slice(1));else out.push(v);if(b)out.push(b);}return out;}
function resolvePhone(bank,lang,ph){const r=bank.replacements[lang]?.[ph]||ph;for(const key of [r.includes('/')?r:lang+'/'+r,r])if(Object.hasOwn(bank.tokens,key))return key;return null;}
// ---- Robust pronunciation: dictionary -> romanisation (ja/ko/zh) -> English letter-to-sound -> hum. Never throws. ----
const LYRIC_EXC={the:'dh ax',a:'ax',an:'ae n',and:'ae n d',to:'t uw',of:'ah v',in:'ih n',on:'aa n',is:'ih z',it:'ih t',i:'ay',you:'y uw',your:'y ao r',me:'m iy',my:'m ay',we:'w iy',he:'hh iy',she:'sh iy',they:'dh ey',them:'dh eh m',this:'dh ih s',that:'dh ae t',with:'w ih th',for:'f ao r',are:'aa r',was:'w ah z',be:'b iy',do:'d uw',no:'n ow',so:'s ow',go:'g ow',oh:'ow',ah:'aa',yeah:'y eh',hey:'hh ey',hello:'hh eh l ow',love:'l ah v',heart:'hh aa r t',one:'w ah n',two:'t uw',three:'th r iy',four:'f ao r',five:'f ay v',night:'n ay t',light:'l ay t',day:'d ey',time:'t ay m',life:'l ay f',world:'w er l d',sky:'s k ay',dream:'d r iy m',baby:'b ey b iy',eyes:'ay z',eye:'ay',all:'ao l',up:'ah p',down:'d aw n',but:'b ah t',not:'n aa t',what:'w ah t',when:'w eh n',where:'w eh r',who:'hh uw',how:'hh aw',why:'w ay',now:'n aw',know:'n ow',see:'s iy',come:'k ah m',away:'ax w ey',give:'g ih v',take:'t ey k',make:'m ey k',have:'hh ae v',has:'hh ae z',had:'hh ae d',will:'w ih l',can:'k ae n',could:'k uh d',would:'w uh d',should:'sh uh d',there:'dh eh r',here:'hh ih r',our:'aw er',us:'ah s',his:'hh ih z',her:'hh er',him:'hh ih m',their:'dh eh r',or:'ao r',if:'ih f',as:'ae z',at:'ae t',by:'b ay',from:'f r ah m',out:'aw t',about:'ax b aw t',people:'p iy p ax l',some:'s ah m',people:'p iy p ax l',once:'w ah n s',again:'ax g eh n',only:'ow n l iy',every:'eh v r iy',through:'th r uw',though:'dh ow',thought:'th ao t',because:'b ih k ao z',beautiful:'b y uw t ax f ax l',forever:'f er eh v er',together:'t ax g eh dh er',tonight:'t ax n ay t',tomorrow:'t ax m aa r ow',yesterday:'y eh s t er d ey',mine:'m ay n',more:'m ao r',home:'hh ow m',old:'ow l d',cry:'k r ay',try:'t r ay',fly:'f l ay',goodbye:'g uh d b ay',okay:'ow k ey',la:'l aa',na:'n aa',ooh:'uw',woah:'w ow',whoa:'w ow'};
const ROM_KO=/eo|eu|ui|kk|jj|ng|oe|wi|we/;
const ROM_ALIAS={si:'shi',ti:'chi',tu:'tsu',hu:'fu',zi:'ji',sya:'sha',syu:'shu',syo:'sho',tya:'cha',tyu:'chu',tyo:'cho',zya:'ja',zyu:'ju',zyo:'jo',jya:'ja',jyu:'ju',jyo:'jo',cya:'cha',cyu:'chu',cyo:'cho',wo:'o',nn:'n'};
const KO_CODA={ng:'ko/NG',n:'ko/N',m:'ko/M',l:'ko/L',k:'ko/K',t:'ko/T',p:'ko/P'};
function isVowelPhone(bank,p,lang){
    const short=p.split('/').at(-1),sets=bank.vowels||{},own=sets[lang];
    if(own?.size)return own.has(p)||own.has(short);
    for(const s of Object.values(sets))if(s?.size)return s.has(p)||s.has(short);
    return /^(?:a|e|i|o|u|eo|eu|aa|ee|oo|ah|eh|ih|iy|ow|uh|uw|ae|oe|er|ax|ay|aw|oy|ey)$/i.test(short);
}
function resolveList(bank,lang,list){const out=[];for(const ph of list){const key=resolvePhone(bank,lang,String(ph));if(key)out.push(key);}return out;}
function tagPhones(ph,lang){ph.lang=lang;return ph;}
function humPhones(bank,lang){
    for(const k of [lang+'/a',lang+'/aa','ja/a','en/aa','ko/a','zh/a'])if(Object.hasOwn(bank.tokens,k))return tagPhones([k],k.split('/')[0]);
    const any=Object.keys(bank.tokens).find(k=>k.includes('/')&&isVowelPhone(bank,k,lang));
    return tagPhones(any?[any]:[],any?any.split('/')[0]:lang);
}
// Simple English letter-to-sound rules (approximation), ARPAbet-like symbols that exist in the bank's en set.
function enLetterToSound(w){
    const isV=c=>!!c&&'aeiouy'.includes(c),n=w.length,out=[];
    const T=[['tch',['ch']],['dge',['jh']],['igh',['ay']],['tion',['sh','ah','n']],['sion',['zh','ah','n']],['ture',['ch','er']],['augh',['ao']],['eigh',['ey']],['ough',['ow']],['sch',['s','k']],['ch',['ch']],['sh',['sh']],['th',['th']],['ph',['f']],['wh',['w']],['ck',['k']],['ng',['ng']],['nk',['ng','k']],['qu',['k','w']],['ear',['ih','r']],['air',['eh','r']],['oor',['ao','r']],['ee',['iy']],['ea',['iy']],['oo',['uw']],['ou',['aw']],['oi',['oy']],['oy',['oy']],['ai',['ey']],['ay',['ey']],['au',['ao']],['aw',['ao']],['ei',['ey']],['oa',['ow']],['ue',['uw']],['ew',['uw']],['ui',['uw']],['ie',['iy']],['ow',['aw']],['ar',['aa','r']],['or',['ao','r']],['er',['er']],['ir',['er']],['ur',['er']]];
    let i=0;
    outer:while(i<n){
        const c=w[i],r=w.slice(i),next=w[i+1];
        if(i===0){
            for(const [p,ph] of [['kn',['n']],['wr',['r']],['gn',['n']],['ps',['s']],['gh',['g']]])if(r.startsWith(p)){out.push(...ph);i+=2;continue outer;}
        }
        if(i>0&&c===w[i-1]&&!isV(c)&&c!=='c'){i++;continue;}
        if(r==='ed'&&i>1){out.push(/[td]$/.test(w.slice(0,i))?'ih':'',/(?:[kpsfx]|ch|sh)$/.test(w.slice(0,i))?'t':'d');i+=2;continue;}
        if(r==='ow'){out.push('ow');i+=2;continue;}
        if(r.startsWith('gh')){i+=2;continue;}
        if(r==='mb'){out.push('m');i+=2;continue;}
        if(isV(c)&&!isV(next)&&next&&w[i+2]==='e'&&i+3===n&&c!=='y'){out.push({a:'ey',e:'iy',i:'ay',o:'ow',u:'uw'}[c]);i+=1;continue;}
        for(const [p,ph] of T)if(r.startsWith(p)){out.push(...ph);i+=p.length;continue outer;}
        switch(c){
            case 'a':out.push(i===n-1&&n>1?'ah':'ae');break;
            case 'e':if(i===n-1&&n>2&&!isV(w[i-1]))break;out.push(i===n-1&&n<=3?'iy':'eh');break;
            case 'i':out.push(i===n-1?(n===2?'ay':'iy'):'ih');break;
            case 'o':out.push(i===n-1?'ow':'aa');break;
            case 'u':out.push('ah');break;
            case 'y':out.push(i===0||isV(next)?'y':i===n-1?(n<=3?'ay':'iy'):'ih');break;
            case 'c':out.push('eiy'.includes(next||'-')?'s':'k');break;
            case 'g':out.push('eiy'.includes(next||'-')&&i>0?'jh':'g');break;
            case 'h':if(i>0&&isV(w[i-1])&&i===n-1)break;out.push('hh');break;
            case 'j':out.push('jh');break;
            case 'q':out.push('k');break;
            case 'x':out.push('k','s');break;
            case 's':out.push(i>0&&i===n-1&&isV(w[i-1])&&w[i-1]!=='u'?'z':isV(w[i-1])&&isV(next)?'z':'s');break;
            default:if(/[bdfklmnprtvwz]/.test(c))out.push(c);
        }
        i++;
    }
    return out.filter(Boolean);
}
// Greedy-free (DP) segmentation of a romanised word into the bank dictionary's syllables.
function romanParse(w,lang,bank,codaAll=false){
    const dict=bank.dictionaries[lang];if(!dict)return null;
    const ck='_rom_'+lang;let set=bank[ck];
    if(!set){set=new Map();bank[ck]=set;for(const [g,ph] of Object.entries(dict)){if(!/^[a-z]+$/.test(g))continue;const keys=resolveList(bank,lang,ph);if(keys.length===ph.length&&keys.some(p=>isVowelPhone(bank,p,lang)))set.set(g,keys);else if(lang==='ja'&&g==='nn'&&keys.length)set.set(g,keys);}}
    const n=w.length,memo=new Array(n+1);
    const cl=Object.hasOwn(bank.tokens,'cl')?['cl']:[];
    function go(i){
        if(i===n)return [];
        if(memo[i]!==undefined)return memo[i];
        let best=null;
        if(lang==='ja'){
            if(w[i]==='n'&&(i+1===n||!'aiueoy'.includes(w[i+1]))&&set.get('nn')){const rest=go(i+1);if(rest)best=[...set.get('nn'),...rest];}
            if(!best&&i+1<n&&w[i]===w[i+1]&&'kstpgdzbjfhcmrw'.includes(w[i])){const rest=go(i+1);if(rest)best=[...cl,...rest];}
        }
        for(let L=Math.min(5,n-i);L>=1&&!best;L--){
            const sub=w.slice(i,i+L),ph=set.get(sub)||(lang==='ja'&&ROM_ALIAS[sub]&&set.get(ROM_ALIAS[sub]));
            if(!ph)continue;
            const codas=lang==='ko'?['',...(codaAll?Object.keys(KO_CODA):['ng','n','m'])]:[''];
            for(const co of codas){
                if(co&&!w.startsWith(co,i+L))continue;
                if(co&&!Object.hasOwn(bank.tokens,KO_CODA[co]))continue;
                const rest=go(i+L+co.length);
                if(rest){best=[...ph,...(co?[KO_CODA[co]]:[]),...rest];break;}
            }
        }
        return memo[i]=best;
    }
    return go(0);
}
function latinPronounce(raw,lang,bank,stat){
    const w=lower(raw).normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[^a-z]/g,'');
    if(!w)return null;
    if(Object.hasOwn(LYRIC_EXC,w)){const p=resolveList(bank,'en',LYRIC_EXC[w].split(' '));if(p.length)return tagPhones(p,'en');}
    const flat=w.replace(/ch/g,'');
    const englishy=/[lvcqx]|th|ck|ph|wh|ee|oo|ou/.test(flat)||/['’]/.test(raw);
    let order=ROM_KO.test(w)?['ko','ja','zh']:['ja','ko','zh'];
    if(['ko','ja','zh'].includes(lang))order=[lang,...order.filter(x=>x!==lang)];
    if(lang==='en'?!englishy:true){
        for(const lg of order){const p=romanParse(w,lg,bank,lang==='ko');if(p?.length)return tagPhones(p,lg);}
    }
    let rules=enLetterToSound(w);
    if(rules.length&&!rules.some(x=>/^(?:aa|ae|ah|ao|aw|ax|ay|eh|er|ey|ih|iy|ow|oy|uh|uw)$/.test(x)))rules=[...rules,'ax'];
    const ph=resolveList(bank,'en',rules);
    if(ph.some(p=>isVowelPhone(bank,p,'en'))){stat.approx++;return tagPhones(ph,'en');}
    // Last resort: one sustained vowel per vowel letter group, else one hum.
    const groups=w.match(/[aeiouy]+/g)||[];
    const map={a:'ja/a',e:'ja/e',i:'ja/i',o:'ja/o',u:'ja/u',y:'ja/i'};
    const v=resolveList(bank,'ja',groups.map(g=>map[g[0]]));
    stat.approx++;
    return v.length?tagPhones(v,'ja'):humPhones(bank,lang);
}
function pronounce(w,lang,bank,stat={approx:0}){
    try{
        const k=lower(w),dicts=bank.dictionaries||{},own=dicts[lang]||Object.create(null);
        let raw=own[k]||own[k.replace(/[’']/g,'')];
        if(raw){const p=resolveList(bank,lang,raw);if(p.length)return tagPhones(p,lang);}
        if(!Object.hasOwn(LYRIC_EXC,k)){const key=resolvePhone(bank,lang,w);if(key)return tagPhones([key],key.includes('/')?key.split('/')[0]:lang);}
        if(/^[\p{Script=Latin}'’]+$/u.test(w)){const p=latinPronounce(w,lang,bank,stat);if(p?.length)return p;}
        else{
            for(const lg of [...new Set([lang,'ko','ja','zh','en'])]){const d=dicts[lg],r=d&&d[k];if(r){const p=resolveList(bank,lg,r);if(p.length)return tagPhones(p,lg);}}
            const kp=/\p{Script=Hangul}/u.test(w)?koreanPhones(w):null;
            if(kp){const p=resolveList(bank,'ko',kp);if(p.length)return tagPhones(p,'ko');}
        }
    }catch(e){}
    stat.approx++;
    return humPhones(bank,lang);
}
function makeFrames(notes,bank,frameSec,pitch=0,speed=1,langOverride='auto',stats={approx:0}){
    if(!(Number.isFinite(frameSec)&&frameSec>0&&Number.isFinite(speed)&&speed>0))throw Error('Invalid vocal frame clock');
    const ids=[],langs=[],dur=[],f0=[],sil=bank.tokens.SP??bank.tokens.AP??bank.tokens['<SP>'];
    if(sil===undefined)throw Error('Voicebank has no SP/AP silence token');
    let cursor=0,previous=null;
    // Real CHiAKi classifies glides (ko/y, ko/w) as consonants. Trust its symbols.
    const vowel=(p,lang)=>isVowelPhone(bank,p,lang);
    const append=(id,lang,n,hz,merge=false)=>{
        if(!(n>0))return;
        if(merge&&ids.at(-1)===id&&langs.at(-1)===lang)dur[dur.length-1]+=n;
        else{ids.push(id);langs.push(lang);dur.push(n);}
        for(let k=0;k<n;k++)f0.push(hz);
        cursor+=n;
    };
    const quantize=t=>Math.round(t/speed/frameSec);
    const langOf=n=>langOverride==='auto'?n.lang:langOverride;
    const isMelisma=n=>n.lyric==='+'||/^[ー〜~]$/.test(n.lyric||'');
    const connected=(a,b)=>!!b&&isMelisma(b)&&b.cue===a.cue&&langOf(a)===langOf(b)&&a.continues!==false&&(!b.continuation||b.continuation===(a.continuation||a.lyric));
    // A syllable owns one phoneme timeline, but every MIDI note owns its F0 timeline.
    // A short final melisma note can therefore receive the tail of an already-started coda.
    // Nothing here throws for lyric content: unknown words are approximated, too-short notes squeeze their phonemes.
    for(let index=0;index<notes.length;){
        const first=notes[index],lang=langOf(first)||'en';
        let stop=index+1;while(stop<notes.length&&connected(notes[stop-1],notes[stop]))stop++;
        const lastNote=notes[stop-1],continues=lastNote.continues??connected(lastNote,notes[stop]);
        const melisma=isMelisma(first);
        let text=melisma?(/^[ー〜~]$/.test(first.lyric)?previous:(first.continuation||previous)):first.lyric;
        if(!melisma&&text)previous=text;
        let phones=text?String(text).split(/\s+/).filter(Boolean).flatMap(w=>pronounce(w,lang,bank,stats)):[];
        if(!phones.length){stats.approx++;phones=humPhones(bank,lang);}
        const wl=phones.lang||lang;
        if(!phones.length){index=stop;continue;}
        let lastVowel=phones.findLastIndex(p=>vowel(p,wl));
        if(lastVowel<0)lastVowel=phones.length-1;
        let selected=phones.slice(melisma?lastVowel:0,continues?lastVowel+1:phones.length);
        // Allocate over voiced frames only; internal pauses remain SP, never become sustained vowels.
        const spans=[];let edge=cursor,voiced=0;
        for(let j=index;j<stop;j++){
            const n=notes[j],start=Math.max(edge,quantize(n.start)),end=quantize(n.end);
            if(!Number.isFinite(start)||!Number.isFinite(end)||!Number.isFinite(n.pitch))continue;
            if(end<=start)continue;
            spans.push({start,end,hz:440*2**((n.pitch+pitch-69)/12)});
            voiced+=end-start;edge=end;
        }
        if(!(voiced>0)){index=stop;continue;}
        if(voiced<selected.length){
            // Note shorter than its phonemes: drop consonants first (earliest first), then everything but the last phone.
            stats.approx++;
            const keep=selected.slice();
            while(keep.length>voiced){
                let k=keep.findIndex((p,j)=>j<keep.length-1&&!vowel(p,wl));
                if(k<0)k=0;
                keep.splice(k,1);
            }
            selected=keep;
        }
        const lens=selected.map(()=>1),vowels=selected.map((p,j)=>vowel(p,wl)?j:-1).filter(j=>j>=0);
        let remaining=voiced-selected.length;
        const target=Math.max(1,Math.round(.045/frameSec));
        if(vowels.length){
            for(let j=0;j<selected.length&&remaining;j++){
                if(vowel(selected[j],wl))continue;
                const give=Math.min(remaining,Math.max(0,Math.min(target,Math.floor(voiced/(selected.length+2)))-1));
                lens[j]+=give;remaining-=give;
            }
            for(let j=0;j<vowels.length;j++){const give=Math.floor(remaining/(vowels.length-j));lens[vowels[j]]+=give;remaining-=give;}
        }else lens[lens.length-1]+=remaining;
        let phone=0,left=lens[0],started=false;
        for(const span of spans){
            const gap=span.start-cursor;
            if(gap>0){append(sil,0,gap,0);started=false;}
            let n=span.end-span.start;
            while(n>0){
                const key=selected[phone],id=key===undefined?undefined:bank.tokens[key],take=Math.min(n,left);
                if(id===undefined||!(take>0)){append(sil,0,n,0);n=0;break;}
                append(id,bank.languages[key.includes('/')?key.split('/')[0]:wl]??0,take,span.hz,started);
                left-=take;n-=take;started=true;
                if(left===0){phone++;left=lens[phone];started=false;}
            }
        }
        index=stop;
    }
    append(sil,0,Math.max(1,Math.round(.1/frameSec)),0);
    return {ids,langs,dur,f0};
}
async function renderSinging(files, notes, opts, report = () => { }, ortFiles) { if (!notes.length)
    throw Error('No vocal notes mapped'); report('Loading local DiffSinger voicebank…'); const bank = await loadBank(files), runtime=await require('./ort-worker-local.js').loadLocalOrt(ortFiles,report),ort=runtime.ort; try{ const rate = +(bank.voc.sample_rate || bank.cfg.sample_rate || 44100), hop = +(bank.voc.hop_size || bank.cfg.hop_size || 512), frame = hop / rate; if (!Number.isFinite(frame) || frame <= 0)
    throw Error('Invalid voicebank sample rate / hop size'); let acoustic=null,voc=null;try {acoustic=await runtime.create(await bank.acoustic.arrayBuffer(),'DiffSinger acoustic');voc=await runtime.create(await bank.vocoder.arrayBuffer(),'DiffSinger vocoder');report('Acoustic inputs: '+acoustic.inputNames.join(', ')+' | vocoder: '+voc.inputNames.join(', '));
    const length = Math.ceil(opts.duration / opts.speed * rate);
    if (length * 4 > 256 * 1024 * 1024)
        throw Error('Singing PCM exceeds 256 MiB');
    const out = new Float32Array(length), chunks = [], stats = {approx:0};
    let group = [], previousLyric = null;
    for (const raw of notes) {
        const n = raw.lyric === '+' ? {...raw,continuation:raw.continuation||previousLyric} : raw;
        if(raw.lyric!=='+')previousLyric=raw.lyric;
        if (group.length && (n.start - group.at(-1).end > .35 || (n.start - group[0].start > 10 && n.lyric !== '+' || n.start - group[0].start > 20))) {
            chunks.push(group);
            group = [];
        }
        group.push(n);
    }
    if (group.length)
        chunks.push(group);
    for (let k = 0; k < chunks.length; k++) {
        const g = chunks[k], base = g[0].start, local = g.map(n => ({ ...n, start: n.start - base + .08, end: n.end - base + .08 }));
        const f = makeFrames(local, bank, frame, opts.pitch, opts.speed, opts.language, stats), T = f.f0.length, N = f.ids.length;
        if (!T)
            continue;
        const i64 = (a, d) => new ort.Tensor('int64', BigInt64Array.from(a, BigInt), d), flt = (a, d) => new ort.Tensor('float32', Float32Array.from(a), d), f0 = flt(f.f0, [1, T]);
        const scalarShape=name=>{const m=acoustic.inputMetadata?.find?.(v=>v.name===name);return m?.shape?.length===0?[]:[1];};
        const feeds = { tokens: i64(f.ids, [1, N]), durations: i64(f.dur, [1, N]), f0, languages: i64(f.langs, [1, N]), steps: i64([20], scalarShape('steps')), speedup: i64([50], scalarShape('speedup')), gender: flt(new Float32Array(T), [1, T]), velocity: flt(new Float32Array(T).fill(1), [1, T]) };
        if (bank.speaker) {
            const v = new Float32Array(T * bank.speaker.length);
            for (let i = 0; i < T; i++)
                v.set(bank.speaker, i * bank.speaker.length);
            feeds.spk_embed = flt(v, [1, T, bank.speaker.length]);
        }
        if (acoustic.inputNames.includes('depth')) {
            const depth=Math.max(.01,Math.min(1,Number(bank.cfg.max_depth??1)));
            if(bank.cfg.use_continuous_acceleration)feeds.depth=flt([depth],scalarShape('depth'));
            else {const d=Math.max(1,Math.round(depth*1000)),skip=Math.max(1,Math.floor(d/20));feeds.speedup=i64([skip],scalarShape('speedup'));feeds.depth=i64([Math.max(skip,Math.floor(d/skip)*skip)],scalarShape('depth'));}
        }
        // Basic fixed expression mode; no learned variance/pitch predictor. Expose this explicitly.
        const defaults={energy:-20,breathiness:-35,voicing:-10,tension:0};
        const approximate=Object.keys(defaults).filter(n=>acoustic.inputNames.includes(n));
        if(approximate.length&&k===0)report('Basic singing: fixed '+approximate.join(', ')+' contours (variance predictor not used)');
        for(const name of approximate)feeds[name]=flt(new Float32Array(T).fill(defaults[name]),[1,T]);
        const missing = acoustic.inputNames.filter(n => !feeds[n]);
        if (missing.length)
            throw Error('Voicebank needs unsupported predictor inputs: ' + missing.join(', '));
        const result = await acoustic.run(Object.fromEntries(acoustic.inputNames.map(n => [n, feeds[n]])));
        let mel=result.mel||result[acoustic.outputNames[0]];
        if(mel.dims.length!==3||mel.dims[0]!==1||mel.dims[1]!==T)throw Error('Unexpected acoustic mel shape: '+mel.dims.join('×')+'; expected [1,'+T+',mel_bins]');
        const from=String(bank.cfg.mel_base||'e'),to=String(bank.voc.mel_base||from);
        if(from!==to){const factor=from==='10'&&to==='e'?Math.LN10:from==='e'&&to==='10'?Math.LOG10E:NaN;if(!Number.isFinite(factor))throw Error('Unsupported mel base: '+from+' → '+to);mel=flt(Float32Array.from(await mel.getData(),x=>x*factor),mel.dims);}
        const vf={mel,f0};
        if (voc.inputNames.some(n => !vf[n]))
            throw Error('Unsupported vocoder inputs: ' + voc.inputNames.join(', '));
        const audio = await voc.run(Object.fromEntries(voc.inputNames.map(n => [n, vf[n]]))), wave = await (audio.waveform||audio[voc.outputNames[0]]).getData(), offset = Math.round((base - .08) / opts.speed * rate);
        for (let i = 0; i < wave.length; i++) {
            const at = offset + i;
            if (at >= 0 && at < out.length)
                out[at] += wave[i] * Math.min(1, i / 128, (wave.length - i) / 128);
        }
        for(const tensor of [...Object.values(result),...Object.values(audio),...Object.values(feeds)])tensor.dispose?.();if(!Object.values(result).includes(mel))mel.dispose?.();report(`Singing synthesis ${k + 1}/${chunks.length}`);
    }
    let peak=0,sum=0;for(const v of out){if(!Number.isFinite(v))throw Error('Vocoder produced non-finite PCM');peak=Math.max(peak,Math.abs(v));sum+=v*v;}if(peak<1e-7)throw Error('Vocoder generated silence. Check pronunciation, F0 and voicebank model settings.');return {rate,samples:out,peak,rms:Math.sqrt(sum/out.length),approx:stats.approx};
}
finally {
    await acoustic?.release();
    await voc?.release();
} }finally{runtime.dispose();} }
function mixVocal(pcm, voice, offset, rate, reverse = false) { if (!voice?.samples?.length)
    return pcm; const out = new Float32Array(pcm.length), ratio = voice.rate / rate; for (let i = 0; i < out.length; i++) {
    const t = (offset + i) * ratio, x = reverse ? voice.samples.length - 1 - t : t, j = Math.floor(x), f = x - j, v = j >= 0 && j < voice.samples.length ? (voice.samples[j] * (1 - f) + (voice.samples[j + 1] || 0) * f) : 0;
    out[i] = Math.max(-1, Math.min(1, pcm[i] + v * .6));
} return out; }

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

},"./wasm-engine.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.engine = engine;
async function engine(bytes) { let x; const imports = { math: { pow: Math.pow, sin: Math.sin, log10: Math.log10 }, env: { memset: (p, v, n) => { new Uint8Array(x.memory.buffer, p, n).fill(v); return p; } } }; x = (await WebAssembly.instantiate(bytes, imports)).instance.exports; let end = x.heap_base(); return { x, alloc(n) { const p = Math.ceil(end / 8) * 8; end = p + n; const missing = end - x.memory.buffer.byteLength; if (missing > 0)
        x.memory.grow(Math.ceil(missing / 65536)); return p; }, f64(p, n) { return new Float64Array(x.memory.buffer, p, n); }, u32(p, n) { return new Uint32Array(x.memory.buffer, p, n); }, u8(p, n) { return new Uint8Array(x.memory.buffer, p, n); } }; }

},"./ort-worker-local.js":function(module,exports,require){async function loadLocalOrt(files, report=()=>{}){
 const names=["ort.webgpu.min.mjs","ort-wasm-simd-threaded.asyncify.mjs","ort-wasm-simd-threaded.asyncify.wasm"];
 if(!files||names.some(n=>!(files[n] instanceof Blob)))throw Error('Missing ONNX Runtime Web 1.23.2 files.');
 const magic=await files[names[2]].slice(0,4).arrayBuffer();if(new DataView(magic).getUint32(0,true)!==0x6d736100)throw Error('Invalid local WASM runtime');
 const urls=[];const url=(file,type)=>{const u=URL.createObjectURL(new Blob([file],{type}));urls.push(u);return u;};
 try{
  const ort=await import(url(files[names[0]],'text/javascript'));
  if(!ort.env?.wasm||!ort.InferenceSession)throw Error('Invalid ONNX Runtime Web module');
  const version=ort.env.versions?.web;if(version&&version!=='1.23.2')throw Error('ONNX Runtime Web version mismatch: '+version);
  ort.env.logLevel='warning';ort.env.wasm.numThreads=globalThis.crossOriginIsolated?Math.max(1,Math.min(4,Math.floor((navigator.hardwareConcurrency||2)/2))):1;ort.env.wasm.proxy=false;
  ort.env.wasm.wasmPaths={mjs:url(files[names[1]],'text/javascript'),wasm:url(files[names[2]],'application/wasm')};
  let adapter=null,gpu=false;try{adapter=await navigator.gpu?.requestAdapter({powerPreference:'high-performance'});gpu=!!adapter;}catch(e){report('WebGPU unavailable: '+e.message);}
  if(gpu){ort.env.webgpu.adapter=adapter;ort.env.webgpu.powerPreference='high-performance';report('WebGPU available — trying GPU with CPU operator fallback');}else report('WebGPU unavailable — WASM CPU ('+ort.env.wasm.numThreads+' thread(s))');
  const create=async(bytes,label)=>{
   let useGPU=gpu, session;const open=async()=>ort.InferenceSession.create(new Uint8Array(bytes),{executionProviders:useGPU?['webgpu']:['wasm'],graphOptimizationLevel:'all',logSeverityLevel:2});
   try{report('Initializing '+label+' ('+(useGPU?'WebGPU + WASM fallback':'WASM CPU')+')…');session=await open();if(useGPU&&!ort.env.webgpu.device){await session.release();throw Error('No GPUDevice was initialized');}}catch(e){if(!useGPU)throw e;report(label+': GPU initialization failed — retrying WASM CPU ('+e.message+')');useGPU=false;session=await open();}
   report(label+': '+(useGPU?'WebGPU device initialized (some operators may execute on CPU)':'WASM CPU session'));
   let ran=false;
   return {get inputNames(){return session.inputNames;},get outputNames(){return session.outputNames;},get inputMetadata(){return session.inputMetadata;},get outputMetadata(){return session.outputMetadata;},async run(...args){try{const output=await session.run(...args);if(!ran){ran=true;report(label+': first inference completed ('+(useGPU?'WebGPU session, GPU device initialized':'WASM CPU')+')');}return output;}catch(e){if(!useGPU)throw e;report(label+': GPU inference failed — retrying WASM CPU ('+e.message+')');await session.release().catch(()=>{});useGPU=false;session=await open();const output=await session.run(...args);report(label+': WASM CPU inference completed');return output;}},async release(){await session.release();}};
  };
  return {ort,create,dispose:()=>urls.forEach(u=>URL.revokeObjectURL(u))};
 }catch(e){urls.forEach(u=>URL.revokeObjectURL(u));throw e;}
};exports.loadLocalOrt=loadLocalOrt;}};const cache={};function require(n){if(cache[n])return cache[n].exports;const m=cache[n]={exports:{}};modules[n](m,m.exports,require);return m.exports}return require('./singing-worker.js')})()