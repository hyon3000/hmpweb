// Markdown reader tests: CommonMark 0.30 style cases (subset renderer), depth fallback, XSS invariants.
// Run: node visual-viewers/code/tests/md.test.mjs   (no browser needed: a tiny DOM stub serialises the reader's DOM)
import {render} from './md-harness.mjs';
import {C} from './md-cases.mjs';
let fails=0;const ok=(c,m)=>{if(!c){fails++;console.error('FAIL',m)}};
const strip=s=>s.replace(/<\/?a( [^>]*)?>/g,'').replace(/<img[^>]*\/>/g,'').replace(/<br \/>\n?/g,'<br />').replace(/&nbsp;|\u00a0/g,' ').replace(/\n+(?=<)/g,'').replace(/<\/?div>/g,'').replace(/<\/?p>/g,'').replace(/<\/?li>/g,'<li>').replace(/>\s+</g,'><').trim();
const C2=C.filter(([m])=>!m.includes('![')&&!m.includes('&'));let pass=0;
for(const [md,exp] of C2){let got;try{got=render(md)}catch(e){got='EXC '+e.message}if(strip(got)===strip(exp))pass++}
console.log('CommonMark-style cases',C2.length,'pass',pass,(100*pass/C2.length).toFixed(1)+'%');
ok(pass>=C2.length-35,'CommonMark pass rate dropped below the recorded baseline');
for(const n of [17,100,3000])ok(render('> '.repeat(n)+'x\n').includes('x'),'deep blockquote '+n);
const bad=['[x](javascript:alert(1))','[x](java\tscript:alert(1))','[x](&#106;avascript:alert(1))','<a href="javascript:alert(1)">x</a>','<img src=x onerror=alert(1)>','<script>alert(1)</script>','![x](javascript:alert(1))','[x]: javascript:alert(1)\n\n[x]'];
for(const i of bad){const h=render(i);ok(!/<script|<iframe|<svg|<img src="x/i.test(h),'tag survives: '+i);for(const m of h.matchAll(/(?:href|src)="([^"]*)"/g))ok(/^(https?:|mailto:|tel:|#)/i.test(m[1].replace(/[\u0000-\u0020]/g,'')),'unsafe url: '+m[1])}
if(fails){console.error(fails+' failed');process.exit(1)}console.log('md tests ok');
