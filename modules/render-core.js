/* HMP app module "./render-core.js" - moved out of index_dev.html unchanged; registered here, required by the page bundle. */
(globalThis.__hmpModules??={})["./render-core.js"]=function(module,exports,require){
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
    let cursor = 0;
    const scratch = new Float64Array(0);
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
        } for (const state of states) { const part=partByState.get(state); state.process(empty, end, part, cursor); if(!separate)for(let j=0;j<length*stride;j++)result[j]+=part[j]; } cursor = end; return separate ? parts : result; }, restorePrefix(events, final = true) { if (cursor !== 0)
            throw Error("Restore requires a fresh stream"); for (const state of states) {
            state.process(events.map(e => ({ ...e, sample: 0 })), 0, new Float64Array(0), 0);
            if (final)
                state.discardRestoredReleases();
        } }, render(events, length) { if (!Number.isSafeInteger(length) || length < 0)
            throw Error("Invalid render length"); const result = new Float64Array(length*stride); for (const state of states)
            state.process(events, cursor + length, result, cursor); cursor += length; return result; }, get cursor() { return cursor; } };
}
async function renderChannels(opts, progress = () => { }) { const stream = await createChannelStream(opts); const result = stream.render(opts.events, opts.length); progress(1); return result; }

};
