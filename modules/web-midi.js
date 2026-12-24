/* HMP app module "./web-midi.js" - moved out of the page unchanged; registered here, required by the page bundle. */
(globalThis.__hmpModules??={})["./web-midi.js"]=function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MidiOutput = void 0;
const hmp_rules_js_1 = require("./hmp-rules.js");
// Browser MIDI output adapter. Windows-specific drivers cannot be enumerated here.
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
class MidiOutput {
    constructor(ctx, output) { this.ctx = ctx; this.output = output; this.options = []; this.reset(); }
    reset() { this.output.clear?.(); for (let ch = 0; ch < 16; ch++) {
        for (const cc of [120, 121, 123])
            this.output.send([0xb0 | ch, cc, 0]);
        this.output.send([0xe0 | ch, 0, 64]);
        this.output.send([0xc0 | ch, 0]);
        this.output.send([0xb0 | ch, 0, 0]);
        this.output.send([0xb0 | ch, 32, 0]);
    } this.midiPitch = Array.from({length:16},()=>new HmpPitchState()); this.keys = new Map(); this.configured = new Set(); this.deviceRanges=Array(16).fill(null); }
    allNotesOff() { for (let ch = 0; ch < 16; ch++)
        this.output.send([0xb0 | ch, 123, 0]); this.keys.clear(); }
    event(e, t, pitch = 0, silent = false) { if (e.s >= 240)
        return; const type = e.s >> 4, o = this.options[e.ch] || {}, isNote = type === 8 || type === 9; if (isNote && silent)
        return; let a = e.a, b = e.b; const shift = e.ch === 9 ? 0 : (Number(pitch)||0)+(Number(o.pitch)||0), keyShift = Math.trunc(shift), bendOffset = shift-keyShift + (e.ch===9?0:12*Math.log2(Math.max(.01,(o.ratio||100)/100))), at = performance.now() + Math.max(0, t - this.ctx.currentTime) * 1000; const ch=e.ch, send=(msg)=>this.output.send(msg,at);
    const state=this.midiPitch[ch];
    const updateWheel=()=>{
        if(ch===9)return;
        const effective=state.bend+bendOffset;
        const wanted=Math.max(1,Math.min(127,Math.ceil(Math.max(state.range+Math.abs(bendOffset),Math.abs(effective)))));
        if(this.deviceRanges[ch]!==wanted){
            send([0xb0|ch,101,0]);send([0xb0|ch,100,0]);send([0xb0|ch,6,wanted]);send([0xb0|ch,38,0]);
            if(state.nrpn){send([0xb0|ch,99,state.nrpnMSB]);send([0xb0|ch,98,state.nrpnLSB]);}
            else {send([0xb0|ch,101,state.rpnMSB]);send([0xb0|ch,100,state.rpnLSB]);}this.deviceRanges[ch]=wanted;
        }
        const wheel=Math.max(0,Math.min(16383,8192+Math.round(effective*8192/wanted)));
        send([0xe0|ch,wheel&127,wheel>>7]);
    };
    if(type===11){
        const selected=state.selected;state.control(a,b);
        if(ch!==9 && selected && [6,38,96,97].includes(a)){updateWheel();return;}
        if(a===121){this.deviceRanges[ch]=null;send([e.s,a,b]);updateWheel();return;}
    }
    if(type===14&&ch!==9){state.wheelEvent(a,b);updateWheel();return;}
    if (isNote) {
        const id = e.ch * 128 + a;
        const on = type === 9 && b;
        if (on) {
            if (!this.configured.has(e.ch)) {
                this.configured.add(e.ch);
                const at = performance.now() + Math.max(0, t - this.ctx.currentTime) * 1000;
                if (o.bank >= 0) {
                    this.output.send([0xb0 | e.ch, 0, Math.min(127, o.bank >> 7)], at);
                    this.output.send([0xb0 | e.ch, 32, o.bank & 127], at);
                }
                if (o.program >= 0 && o.program < 128)
                    this.output.send([0xc0 | e.ch, o.program], at);
            }
            if (e.ch !== 9) {
                a += keyShift;
                updateWheel();
            }
            if (e.ch === 9)
                a = e.a;
            if (a < 0 || a > 127 || o.mute)
                return;
            const q = this.keys.get(id) || [];
            q.push(a);
            this.keys.set(id, q);
            b = Math.min(127, Math.max(0, Math.trunc(Math.trunc(b * (o.volume ?? 100) / 100) * (0, hmp_rules_js_1.keyGain)(a, o))));
        }
        else {
            const q = this.keys.get(id);
            if (!q?.length)
                return;
            a = q.shift();
        }
    } if (type === 12 && o.program !== undefined && o.program < 128)
        a = o.program; if (type === 11 && a === 0 && o.bank >= 0)
        b = Math.min(127, o.bank >> 7); if (type === 11 && a === 32 && o.bank >= 0)
        b = o.bank & 127; const msg = type === 12 || type === 13 ? [e.s, a] : [e.s, a, b]; this.output.send(msg, performance.now() + Math.max(0, t - this.ctx.currentTime) * 1000); }
}
exports.MidiOutput = MidiOutput;

};
