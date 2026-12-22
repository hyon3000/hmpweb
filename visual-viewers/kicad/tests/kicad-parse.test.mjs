// KiCad/Gerber/Excellon parser: fast chunk scanners equal the plain per-character reference; format fixes.
// Run: ELECTRON_RUN_AS_NODE=1 /usr/share/code/code visual-viewers/kicad/tests/kicad-parse.test.mjs
import assert from 'node:assert/strict';
import {parse,tokens,lines,commands,chunks} from '../parse.mjs';
const MAX=8*1048576;
// Reference scanners (one character at a time), kept to prove the run-based scanners give identical output.
async function* refTokens(file){let s='',quote=false,esc=false;for await(const chunk of chunks(file)){for(const c of chunk){if(quote){if(esc){s+=c==='n'?'\n':c==='t'?'\t':c;esc=false;}else if(c==='\\')esc=true;else if(c==='"'){yield {v:s};s='';quote=false;}else s+=c;}else if(c==='"'){if(s){yield {v:s};s='';}quote=true;}else if(c==='('||c===')'||/\s/.test(c)){if(s){yield {v:s};s='';}if(c==='('||c===')')yield c;}else s+=c;if(s.length>MAX)throw Error('KiCad token too large');}}if(quote||esc)throw Error('Unterminated string');if(s)yield {v:s};}
async function* refLines(file){let s='';for await(let c of chunks(file)){s+=c;let i;while((i=s.indexOf('\n'))>=0){yield s.slice(0,i).trim();s=s.slice(i+1);}}if(s)yield s.trim();}
async function* refCommands(file){let s='',ext=false;for await(const c of chunks(file))for(let ch of c){if(ch==='%'){if(ext){yield [true,s.trim()];s='';ext=false;}else{if(s.trim())throw Error('Unterminated Gerber command');ext=true;}}else if(ch==='*'&&!ext){if(s.trim())yield [false,s.trim()];s='';}else if(ch!=='\r'&&ch!=='\n')s+=ch;}if(ext||s.trim())throw Error('Truncated Gerber command');}
async function all(it){const out=[];try{for await(const x of it)out.push(x);}catch(e){return ['ERR:'+e.message];}return out;} // a failing input fails the same way (scanners report per 64 KB batch)
let seed=7;const r=n=>{seed=(seed*1103515245+12345)&0x7fffffff;return seed%n;};
const pieces=['(',')',' ','\t','\r\n','\n','"','\\','\\"','\\n','abc','12.5','%','*','é','한','X100Y-20D01','%ADD10C,1*%','G04 x*'];
for(let t=0;t<12;t++){let s='';const n=20000+r(60000);while(s.length<n)s+=pieces[r(pieces.length)];if(t%3===0)s=s.replace(/"/g,'');
 const f=new File([s],'x');assert.deepEqual(await all(tokens(f)),await all(refTokens(f)),'tokens case '+t);assert.deepEqual(await all(lines(f)),await all(refLines(f)),'lines case '+t);assert.deepEqual(await all(commands(f)),await all(refCommands(f)),'commands case '+t);}
console.log('scanners: 12 random inputs + error cases (20-80 KB, chunk-straddling quotes/escapes/CRLF) identical to reference: ok');
async function objs(text,name){const out=[],meta={warn:()=>{}};await parse(new File([text],name),o=>{out.push(o);},meta);return {out,meta};}
const near=(a,b,eps=1e-6)=>a.every((x,i)=>Math.abs(x-b[i])<eps);
// KiCad 5 arc: (start)=centre (end)=start point (angle)=sweep. Centre (0,0), start (1,0), 90 deg -> ends at (0,1) (KiCad RotatePoint(-90)).
{const {out}=await objs('(kicad_pcb (version 20171130) (gr_arc (start 0 0) (end 1 0) (angle 90) (layer Edge.Cuts) (width 0.1)))','a.kicad_pcb');
 const a=out[0];assert.equal(a.t,'arc');assert.ok(near(a.o,[0,0])&&Math.abs(a.r-1)<1e-9,'centre and radius');assert.ok(Math.abs(a.s-0)<1e-9&&Math.abs(a.e-Math.PI/2)<1e-9,'from 0 to +90 deg (screen y-down)');
 const {out:o6}=await objs('(kicad_pcb (version 20221018) (gr_arc (start 1 0) (mid 0.7071067811865476 0.7071067811865476) (end 0 1) (layer "Edge.Cuts") (width 0.1)))','b.kicad_pcb');
 assert.ok(near([o6[0].s,o6[0].e],[a.s,a.e],1e-9)&&o6[0].ccw===a.ccw,'same arc as the KiCad 6 start/mid/end form');console.log('KiCad 5 arc (centre/start/angle) matches KiCad 6 start/mid/end: ok');}
// Excellon zero suppression: LZ keeps leading zeros (trailing omitted), TZ keeps trailing zeros.
{const drl=z=>`M48\n; FILE_FORMAT=3:3\nMETRIC,${z}\nT1C0.5\n%\nT1\nX0125Y0125\nM30\n`;
 const lz=(await objs(drl('LZ'),'a.drl')).out[0].o,tz=(await objs(drl('TZ'),'a.drl')).out[0].o;
 assert.ok(near(lz,[12.5,-12.5]),'LZ X0125 (3:3) = 012500 -> 12.5 mm, got '+lz);assert.ok(near(tz,[0.125,-0.125]),'TZ X0125 -> 0.125 mm, got '+tz);console.log('Excellon LZ/TZ coordinates: ok');}
// Older Gerber: G70/G71 units and identity-valued deprecated commands no longer fail the whole layer.
{const g='G04 old*\n%FSLAX24Y24*%\n%IPPOS*%\n%OFA0B0*%\n%SFA1B1*%\n%LNTOP*%\nG70*\n%ADD10C,0.010*%\nD10*\nX0Y0D02*\nX10000Y0D01*\nM02*\n';
 const {out,meta}=await objs(g,'old.gtl');assert.equal(meta.unit,'inch');assert.ok(near(out[0].p[1],[25.4,-0]),'1 inch line');console.log('Gerber G70 + IPPOS/OFA0B0/SFA1B1/LN accepted: ok');
 await assert.rejects(objs(g.replace('%IPPOS*%','%IPNEG*%'),'neg.gtl'),/Unsupported Gerber extended command IPNEG/);}
// Aperture macros: thermal (7), moire (6) and the deprecated vector line (2) draw instead of failing the whole layer.
{const sh=async(x,n)=>(await objs(x,n)).out.flatMap(o=>o.t==='group'?o.shapes:[o]);const g=(prim)=>`%FSLAX24Y24*%\n%MOMM*%\n%AMM*\n${prim}*%\n%ADD10M*%\nD10*\nX0Y0D03*\nM02*\n`;
 const th=(await sh(g('7,0,0,4,2,0.5,0'),'t.gtl'));assert.equal(th.length,4,'thermal = four arcs');assert.ok(th.every(o=>o.t==='poly'&&o.fill&&o.p.length>8));
 const bb=th.flatMap(o=>o.p);assert.ok(Math.abs(Math.max(...bb.map(p=>Math.hypot(p[0],p[1])))-2)<.01,'outer radius 2 mm');
 const mo=(await sh(g('6,0,0,4,0.3,0.2,3,0.1,5,0'),'m.gtl'));assert.equal(mo.length,3+2,'3 rings + 2 cross lines');
 const vl=(await sh(g('2,1,0.2,0,0,3,0,0'),'v.gtl'));assert.equal(vl.length,1);assert.equal(vl[0].t,'line');
 await assert.rejects(objs(g('3,1,1,0,0'),'u.gtl'),/Unsupported aperture macro primitive 3/);console.log('Gerber macro primitives 2, 6, 7: ok');}
// Step and repeat (%SR%) repeats the block on the grid; Excellon tool lines may carry F/S before C.
{const g='%FSLAX24Y24*%\n%MOMM*%\n%ADD10C,1*%\nD10*\n%SRX3Y2I5.0J4.0*%\nX0Y0D03*\n%SR*%\nX0Y0D03*\nM02*\n';
 const {out}=await objs(g,'sr.gtl');assert.equal(out.length,7,'6 repeated + 1 after the block');
 const cs=out.slice(0,6).map(o=>o.o).sort((a,b)=>a[1]-b[1]||a[0]-b[0]);assert.ok(near(cs[0],[0,-4])&&near(cs[5],[10,0]),'grid corners: '+JSON.stringify(cs));
 const {out:d}=await objs('M48\nMETRIC,LZ\nT01F00S00C0.8\nT02C1.0F200S65\n%\nT01\nX1.0Y1.0\nT02\nX2.0Y2.0\nM30\n','t.drl');assert.equal(d.length,2);assert.ok(Math.abs(d[0].r-.4)<1e-9&&Math.abs(d[1].r-.5)<1e-9);console.log('Gerber %SR% and T01F00S00C0.8 drill tools: ok');}
// A huge step-and-repeat (4096 x 4096 copies of 3 objects) is capped: bounded work and memory, a friendly note, the first repeats kept; cancelling stops it.
{const {SR_MAX_OBJECTS}=await import('../parse.mjs');const g='%FSLAX24Y24*%\n%MOMM*%\n%ADD10C,1*%\nD10*\n%SRX4096Y4096I1.0J1.0*%\nX0Y0D03*\nX10Y0D03*\nX20Y0D03*\n%SR*%\nM02*\n',warns=[],out=[];
 const t0=Date.now();await parse(new File([g],'big.gtl'),o=>{if(out.length<5)out.push(o);out.n=(out.n||0)+1;},{warn:w=>warns.push(w)});
 assert.ok(out.n<=SR_MAX_OBJECTS+3&&out.n>=SR_MAX_OBJECTS-3,'objects emitted are capped: '+out.n);assert.ok(Date.now()-t0<20000,'capped run is fast');
 assert.ok(warns.some(w=>/^Showing the first 166,666 of 16,777,216 repeats/.test(w)),'friendly note: '+warns);assert.ok(!warns.some(w=>/limit|Error/i.test(w)),'no raw wording');
 let n=0,threw=false;try{await parse(new File([g],'big.gtl'),()=>{if(++n>1000)throw Error('Cancelled');},{warn:()=>{}});}catch(e){threw=e.message==='Cancelled';}assert.ok(threw&&n===1001,'cancel stops the repeat loop at once');
 console.log('huge step-and-repeat capped to '+SR_MAX_OBJECTS+' objects with a note, cancellable: ok');}
// Polygon outlines with (arc start mid end) entries are sampled, not skipped.
{const {out}=await objs('(kicad_pcb (version 20240108) (gr_poly (pts (xy -1 0) (arc (start -1 0) (mid 0 1) (end 1 0)) (xy 1 -1) (xy -1 -1)) (layer Edge.Cuts) (width 0.1) (fill solid)))','p.kicad_pcb');
 const pl=out[0];assert.equal(pl.t,'poly');assert.ok(pl.p.length>8,'arc sampled into segments: '+pl.p.length);assert.ok(pl.p.some(q=>Math.abs(q[1]-1)<.02&&Math.abs(q[0])<.2),'passes through the arc top (0,1) in KiCad y');
 assert.ok(near(pl.p[0],[-1,0])&&near(pl.p.at(-3),[1,0]),'starts and ends exactly at the arc ends');console.log('KiCad polygon pts with arcs: ok');}
console.log('PASS kicad-parse');
