// step-split.mjs with a fake Open CASCADE kernel (synthetic data only): index pass, assembly placement, closure, batching, big-part skip, disk index.
import assert from 'node:assert/strict';
import {EntityIndex,indexStep,planInstances,buildStyleMap,splitStepToStl,StlOut,refsOf} from '../step-split.mjs';
const head="ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN'));\nENDSEC;\nDATA;\n";
// Two parts (A: id 100 solid, B: id 200 solid, B huge via filler entities), top assembly places A at (10,0,0) in a sub-assembly that sits at (0,5,0).
const E=[
 "#1 = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) )",
 "#2 = ( GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNIT_ASSIGNED_CONTEXT((#1)) REPRESENTATION_CONTEXT('c;x','3D') )",
 "#10 = CARTESIAN_POINT('has # and ; inside',(0.,0.,0.))","#11 = DIRECTION('',(0.,0.,1.))","#12 = DIRECTION('',(1.,0.,0.))","#13 = AXIS2_PLACEMENT_3D('',#10,#11,#12)",
 "#14 = CARTESIAN_POINT('',(10.,0.,0.))","#15 = AXIS2_PLACEMENT_3D('',#14,#11,#12)","#16 = CARTESIAN_POINT('',(0.,5.,0.))","#17 = AXIS2_PLACEMENT_3D('',#16,#11,#12)",
 "#20 = PRODUCT_DEFINITION('d','',#21,#22)","#30 = PRODUCT_DEFINITION('d','',#21,#22)","#40 = PRODUCT_DEFINITION('d','',#21,#22)",
 "#100 = MANIFOLD_SOLID_BREP('a',#101)","#101 = CLOSED_SHELL('',(#102))","#102 = ADVANCED_FACE('',(),#10,.T.)",
 "#200 = MANIFOLD_SOLID_BREP('b',#201)","#201 = CLOSED_SHELL('',(#202))","#202 = ADVANCED_FACE('',(),#10,.T.)",
 "#110 = ADVANCED_BREP_SHAPE_REPRESENTATION('',(#13,#100),#2)","#210 = ADVANCED_BREP_SHAPE_REPRESENTATION('',(#13,#200),#2)",
 "#310 = ADVANCED_BREP_SHAPE_REPRESENTATION('',(#13),#2)","#410 = ADVANCED_BREP_SHAPE_REPRESENTATION('',(#13),#2)",
 "#111 = PRODUCT_DEFINITION_SHAPE('','',#20)","#112 = SHAPE_DEFINITION_REPRESENTATION(#111,#110)",
 "#211 = PRODUCT_DEFINITION_SHAPE('','',#30)","#212 = SHAPE_DEFINITION_REPRESENTATION(#211,#210)",
 "#311 = PRODUCT_DEFINITION_SHAPE('','',#40)","#312 = SHAPE_DEFINITION_REPRESENTATION(#311,#310)",
 // sub (pd 30? no): top = #40 (rep 410), sub = #30 holds B and A? keep simple: top #40 contains #20 (A) at (10,0,0) through nauo 500; top contains #30 (B) at (0,5,0) through nauo 600
 "#500 = NEXT_ASSEMBLY_USAGE_OCCURRENCE('','','',#40,#20,$)","#501 = PRODUCT_DEFINITION_SHAPE('','',#500)",
 "#502 = ITEM_DEFINED_TRANSFORMATION('','',#13,#15)","#503 = ( REPRESENTATION_RELATIONSHIP('','',#110,#410) REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(#502) SHAPE_REPRESENTATION_RELATIONSHIP() )","#504 = CONTEXT_DEPENDENT_SHAPE_REPRESENTATION(#503,#501)",
 "#600 = NEXT_ASSEMBLY_USAGE_OCCURRENCE('','','',#40,#30,$)","#601 = PRODUCT_DEFINITION_SHAPE('','',#600)",
 "#602 = ITEM_DEFINED_TRANSFORMATION('','',#13,#17)","#603 = ( REPRESENTATION_RELATIONSHIP('','',#210,#410) REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(#602) SHAPE_REPRESENTATION_RELATIONSHIP() )","#604 = CONTEXT_DEPENDENT_SHAPE_REPRESENTATION(#603,#601)",
 "#700 = COLOUR_RGB('',1.,0.,0.)","#701 = STYLED_ITEM('c',(#700),#100)",
];
const filler=n=>Array.from({length:n},(_,i)=>`#${1000+i} = CARTESIAN_POINT('${'x'.repeat(200)}',(0.,0.,0.))`);
const build=(extraB=0)=>{const lines=[...E];if(extraB){lines[lines.findIndex(l=>l.startsWith('#202 '))]="#202 = ADVANCED_FACE('',("+Array.from({length:extraB},(_,i)=>'#'+(1000+i)).join(',')+"),#10,.T.)";lines.push(...filler(extraB));}return new Blob([head+lines.map(l=>l+';').join('\n')+'\nENDSEC;\nEND-ISO-10303-21;\n']);};
const tri=(x)=>({name:'',attributes:{position:{array:Float32Array.from([x,0,0,x+1,0,0,x,1,0])}},index:{array:Uint32Array.from([0,1,2])},brep_faces:[{first:0,last:0,color:null}],color:null});
function fakeKernel(log){return {openKernel:async()=>({}),meshStep:(o,bytes)=>{const t=new TextDecoder().decode(bytes);log.push(t);const names=[...t.matchAll(/PRODUCT\('(hmp\d+)'/g)].map(m=>m[1]);
  return {success:true,meshes:names.map(n=>({...tri(0),name:n,color:/COLOUR_RGB/.test(t)&&n==='hmp100'?[1,0,0]:null}))};}};}
// index
const file=build();let ix=await indexStep(file);
assert.deepEqual([...ix.lists.roots],[100,200]);assert.equal(ix.lists.cdsr.length,2);assert.equal(ix.lists.styled.length,1);assert.ok(ix.index.get(10)&&ix.index.len>20,'string with # and ; does not split an entity');
assert.equal(refsOf("#9 = X('#5 ;',(#1,#2))").join(),'1,2');
// disk index (mock sync access handle) gives the same answers
{const mem=new Uint8Array(1<<20);const acc={write(b,{at}){mem.set(b,at);return b.length},read(b,{at}){b.set(mem.subarray(at,at+b.length));return b.length}};const d=await indexStep(file,{access:acc});assert.equal(d.count,ix.count);for(const id of [1,10,100,504,701]){ix.index.get(id);const a=[ix.index.off,ix.index.len];d.index.get(id);assert.deepEqual([d.index.off,d.index.len],a,'disk index id '+id);}}
// plan: A at (10,0,0), B at (0,5,0); child->parent frame transform is P(item2)*inv(P(item1))
const plan=await planInstances(file,ix);assert.ok(plan.assembly);
assert.equal(plan.instances.get(100)[3],10);assert.equal(plan.instances.get(200)[7],5);
// split: both parts meshed, A moved by 10, colour of A kept, closure contains the style but not the other part
{const log=[],k=fakeKernel(log),out=new StlOut(()=>{}),sm=await buildStyleMap(file,ix);
 const r=await splitStepToStl({file,indexed:ix,plan,styleMap:sm,params:{},partBudget:1e6,sink:(m,M)=>out.add(m,M),...k});out.flushPage();
 assert.equal(r.skipped,0);assert.equal(r.parts,2);assert.equal(out.count,2);assert.equal(out.min[0],0+0);assert.equal(out.max[0],11,'A shifted by 10 (x=1+10)');assert.equal(out.max[1],6,'B shifted by 5 in y');assert.ok(out.coloured);
 assert.equal(log.length,2,'one probe run plus one batch that holds both parts');
 assert.ok(log.every(t=>t.includes("#100 = MANIFOLD")&&!t.includes('NEXT_ASSEMBLY')),'mini STEP has no assembly links');assert.ok(log[0].includes('STYLED_ITEM'));}
// a part bigger than the budget is left out, the rest shows
{const big=build(600),ixb=await indexStep(big),pl=await planInstances(big,ixb),log=[],k=fakeKernel(log),out=new StlOut(()=>{}),sm=await buildStyleMap(big,ixb);
 const r=await splitStepToStl({file:big,indexed:ixb,plan:pl,styleMap:sm,params:{},partBudget:50000,sink:(m,M)=>out.add(m,M),...k});out.flushPage();
 assert.equal(r.tooBig,1);assert.equal(r.skipped,1);assert.equal(out.count,1,'the small part still shows');}
// small batches: one OCCT call per batch
{const log=[],k=fakeKernel(log),out=new StlOut(()=>{}),sm=await buildStyleMap(file,ix);await splitStepToStl({file,indexed:ix,plan,styleMap:sm,params:{},partBudget:1e6,batchRoots:1,sink:(m,M)=>out.add(m,M),...k});out.flushPage();assert.equal(out.count,2);assert.ok(log.length>=3);}
console.log('step-split: ok');
