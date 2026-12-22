// hmp-gerber-pcb.js (Save As Gerber -> KiCad): a huge step-and-repeat is capped (memory stays bounded) with a friendly note.
// Run: ELECTRON_RUN_AS_NODE=1 /usr/share/code/code visual-viewers/kicad/tests/gerber-pcb-sr.test.mjs
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
(0,eval)(readFileSync(new URL('../../../hmp-gerber-pcb.js',import.meta.url),'utf8'));
const G=globalThis.HMPGerberPcb;
const gtl=(sr,body)=>new File([`%FSLAX24Y24*%\n%MOMM*%\n%ADD10C,0.2*%\nD10*\n${sr}\n${body}\n%SR*%\nM02*\n`],'a.gtl');
const small=await G.readGerber(gtl('%SRX3Y2I5.0J4.0*%','X0Y0D03*'));
assert.equal(small.objs.length,6,'a small grid is fully repeated');assert.equal(small.notes.length,0,'no note for a small grid');
const t0=Date.now(),big=await G.readGerber(gtl('%SRX4096Y4096I1.0J1.0*%','X0Y0D03*\nX10Y0D03*'));
assert.equal(big.objs.length,200000,'capped to 200000 objects (got '+big.objs.length+')');assert.ok(Date.now()-t0<10000,'fast');
assert.ok(big.notes.some(w=>/^Only the first 100,000 of 16,777,216 repeats/.test(w)),'friendly note: '+big.notes);
console.log('PASS gerber-pcb step-and-repeat cap');
