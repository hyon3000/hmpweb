// mount-odg.mjs hmpPrintSource.render: concurrent renders each resolve; closing the viewer settles a pending render.
// Run: ELECTRON_RUN_AS_NODE=1 /usr/share/code/code visual-viewers/odg/tests/odg-print-render.test.mjs
import assert from 'node:assert/strict';
const tick=ms=>new Promise(r=>setTimeout(r,ms));
// Generic DOM stand-in: known members are real, anything else reads as 0 / no-op.
function fake(tag){const t={tagName:String(tag).toUpperCase(),style:{},dataset:{},children:[],classList:{add(){},remove(){},toggle(){}},
 append(...c){t.children.push(...c);},replaceChildren(...c){t.children=c;},remove(){},getContext:()=>({drawImage(){},transferFromImageBitmap(){},setTransform(){},clearRect(){}}),
 getBoundingClientRect:()=>({left:0,top:0,width:800,height:600}),querySelector:()=>null,querySelectorAll:()=>[],dispatchEvent:()=>true,clientWidth:800,clientHeight:600};
 return new Proxy(t,{get(o,k){if(k in o)return o[k];if(typeof k==='symbol')return undefined;if(/^(scroll|client|offset)/.test(k))return 0;return ()=>{};},set(o,k,v){o[k]=v;return true;}});}
globalThis.document={createElement:fake,head:fake('head')};
Object.assign(globalThis,{devicePixelRatio:1,requestAnimationFrame:f=>setTimeout(f,0),cancelAnimationFrame:clearTimeout,ResizeObserver:class{observe(){}disconnect(){}},CustomEvent:class{constructor(t,o){this.type=t;this.detail=o?.detail;}}});
const workers=[];let hold=[];
globalThis.Worker=class{constructor(u){this.url=String(u);workers.push(this);}terminate(){this.dead=true;}postMessage(m){const reply=d=>setTimeout(()=>this.onmessage?.({data:d}),0);
 if(m.type==='open')reply({type:'opened',pages:1,first:0});
 else if(m.type==='scan')reply({type:'done',offs:[0],count:1});
 else if(m.type==='render'&&m.id>1e6)hold.push(()=>{for(const p of [.5,1])this.onmessage?.({data:{type:'frame',id:m.id,done:p===1,progress:p,bitmap:{width:10,height:10,close(){}}}});});}};
const {mountOdg}=await import('../mount-odg.mjs');
async function open(){const c=fake('div'),cleanup=await mountOdg(new File(['x'],'a.odg'),c,{});await tick(20);const root=c.children[0];return {root,cleanup};}
// A: two concurrent renders, answered in request order (the old onmessage swap lost the second one).
{const {root,cleanup}=await open();const src=root.hmpPrintSource;assert.ok(src);
 const r1=src.render(1),r2=src.render(1);await tick(5);assert.equal(hold.length,2);hold.shift()();hold.shift()();
 const out=await Promise.race([Promise.all([r1,r2]),tick(1000).then(()=>'hang')]);assert.notEqual(out,'hang','both concurrent renders resolve');
 assert.ok(out.every(x=>x?.canvas),'both have a canvas');console.log('A concurrent print renders: both resolved: ok');
 // the viewer's own frames still reach the page handler after print jobs (no clobbered onmessage)
 assert.equal(typeof workers[0].onmessage,'function');cleanup();}
// B: close while a render is pending -> it resolves with null instead of hanging.
{hold=[];const {root,cleanup}=await open();const p=root.hmpPrintSource.render(1);await tick(5);cleanup();
 const out=await Promise.race([p,tick(1000).then(()=>'hang')]);assert.equal(out,null,'pending render settles with null on close');
 assert.equal(await root.hmpPrintSource.render(1),null);console.log('B close mid-render: settled with null: ok');}
console.log('PASS odg-print-render');process.exit(0);
