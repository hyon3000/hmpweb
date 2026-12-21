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
console.log('PASS kicad-parse');
