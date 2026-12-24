/* HMP app module "./mev-cursor.js" - moved out of the page unchanged; registered here, required by the page bundle. */
(globalThis.__hmpModules??={})["./mev-cursor.js"]=function(module,exports,require){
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
                drain();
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

};
