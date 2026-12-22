import {insertTransforms} from './dxf-standard-geometry.mjs?v=3b5e30ab';
import {binaryInfo} from './binary-dxf.mjs';
// Disk-backed ASCII DXF path for large 3D mesh/LINE blocks. Unsupported
// constructs are rejected explicitly, so the normal DXF parser can be tried.
import {records} from './stream-dxf.js?v=70de21ff';
import {GeometryDiskIndex} from './dwg-geometry-index.mjs';
import {opfsScratch} from './dwg-paged-source.mjs';
export class UnsupportedMesh extends Error{}
const fail=m=>{throw new UnsupportedMesh(m);};
function fields(r){const a=r.text.split('\n'),m=new Map();for(let i=2;i+1<a.length;i+=2){const k=Number(a[i]);if(!m.has(k))m.set(k,a[i+1]);}return m;}
const number=(m,k,def=0)=>m.has(k)?Number(m.get(k)):def;
function point(m,i){return [number(m,10+i),number(m,20+i),number(m,30+i)];}
const S=80;
export async function openMeshDxf(file,progress=()=>{},abort=()=>false){
 const head=new TextDecoder().decode(await file.slice(0,65536).arrayBuffer());
 const bin=await binaryInfo(file),ver=bin?.ver||/\$ACADVER\s*\n\s*1\s*\n\s*(AC\d+)/.exec(head)?.[1],cp=bin?.cp||/\$DWGCODEPAGE\s*\n\s*3\s*\n\s*ANSI_(\d+)/.exec(head)?.[1];
 const encoding=ver&&ver<'AC1021'?(cp?({'932':'shift_jis','936':'gbk','949':'euc-kr','950':'big5','874':'windows-874'}[cp]||'windows-'+cp):'windows-1252'):'utf-8';
 // Require ASCII numeric geometry / ASCII block identifiers for this path.
 const scratch=await opfsScratch(['mesh-blocks','mesh-geometry','mesh-tree']);
 const store=scratch.get('mesh-blocks'),index=new GeometryDiskIndex(scratch.get('mesh-geometry'),scratch.get('mesh-tree'));
 const blocks=new Map(),offLayers=new Set();let section='',block=null,offset=0,used=0,n=0,three=false,eof=false,paper=0;
 const buf=new Uint8Array(1024*S),dv=new DataView(buf.buffer);
 function flush(){if(used){store.write(offset,buf.subarray(0,used));offset+=used;used=0;}}
 function append(p){if(!p.every(x=>x.every(Number.isFinite)))fail('Invalid mesh vertex');if(p.length===3||p.some(x=>Math.abs(x[2])>1e-8))three=true;if(!block){index.add(p);return;}
  dv.setUint8(used,p.length);for(let j=0;j<p.length;j++)for(let k=0;k<3;k++)dv.setFloat64(used+8+j*24+k*8,p[j][k],true);used+=S;block.count++;if(used===buf.length)flush();}
 async function insert(m){
  const b=blocks.get((m.get(2)||'').toUpperCase());if(!b)fail('Unresolved block');
  const xyz=p=>({x:p[0],y:p[1],z:p[2]});
  const e={insertionPoint:xyz(point(m,0)),scaleX:number(m,41,1),scaleY:number(m,42,1),scaleZ:number(m,43,1),rotation:number(m,50),columnCount:number(m,70,1),rowCount:number(m,71,1),columnSpacing:number(m,44),rowSpacing:number(m,45),extrusion:xyz([number(m,210),number(m,220),number(m,230,1)])};
  for(const transform of insertTransforms(e,xyz(b.base))){
   for(let i=0;i<b.count;i+=1024){if(abort())throw Error('DXF cancelled');const bytes=store.read(b.at+i*S,Math.min(1024,b.count-i)*S),d=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    for(let o=0;o<bytes.length;o+=S){const p=Array.from({length:d.getUint8(o)},(_,j)=>transform([0,1,2].map(k=>d.getFloat64(o+8+j*24+k*8,true))));if(p.some(x=>Math.abs(x[2])>1e-8))three=true;index.add(p);}
    if(i%16384===0)await new Promise(r=>setTimeout(r,0));
   }
  }
 }
 try{for await(const r of records(file,encoding)){
  if(abort())throw Error('DXF cancelled');
  if(r.type==='EOF'){eof=true;continue;}if(r.type==='SECTION'){section=fields(r).get(2);continue;}if(r.type==='ENDSEC'){section='';continue;}
  if(section==='TABLES'&&r.type==='LAYER'){const m=fields(r);if(number(m,62)<0||(number(m,70)&1))offLayers.add((m.get(2)||'0').toUpperCase());continue;}
  if(!['BLOCKS','ENTITIES'].includes(section))continue;
  if(r.type==='BLOCK'&&section==='BLOCKS'){if(block)fail('Nested definition');flush();const m=fields(r),name=(m.get(2)||'').toUpperCase();if(number(m,70)&12)fail('XREF block');if(!name||blocks.has(name)||blocks.size>=65536)fail('Invalid block directory');block={at:offset,count:0,base:point(m,0),name};continue;}
  if(r.type==='ENDBLK'&&section==='BLOCKS'){if(!block)fail('Invalid block end');flush();blocks.set(block.name,block);block=null;continue;}
  if(section==='BLOCKS'&&!block)fail('Geometry outside block');
  if(r.type==='LINE'||r.type==='3DFACE'){
   const m=fields(r);if(number(m,67)!==0){paper++;continue;}if(number(m,60)===1||number(m,62,256)<0||((!block||(m.get(8)||'0')!=='0')&&offLayers.has((m.get(8)||'0').toUpperCase())))continue;
   if(number(m,39)!==0)fail('LINE thickness requires full geometry path');const a=point(m,0),b=point(m,1);if(r.type==='LINE')append([a,b]);else{const c=point(m,2);append([a,b,c]);if(m.has(13)){const d=point(m,3);if(d.some((x,i)=>x!==c[i]))append([a,c,d]);}}
  }else if(r.type==='INSERT'&&section==='ENTITIES'){const m=fields(r);if(number(m,67)!==0){paper++;continue;}if(number(m,60)===1||number(m,62,256)<0||((!block||(m.get(8)||'0')!=='0')&&offLayers.has((m.get(8)||'0').toUpperCase())))continue;await insert(m);}
  else fail('Unsupported mesh-path entity: '+r.type);
  if(++n%50000===0){progress(n,index.total);await new Promise(r=>setTimeout(r,0));}
 }
 if(!eof)throw Error('DXF EOF record missing');if(block||!three)fail('Not a complete 3D mesh drawing');index.flush();if(!index.total)fail('No mesh geometry');return {index,scratch,paper};
 }catch(e){await scratch.close();throw e;}
}
