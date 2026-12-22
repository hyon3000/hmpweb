import {DwgPages,blobSource,opfsScratch} from './dwg-paged-source.mjs';
import {decodePrimitive,entityData} from './dwg-direct-line.mjs';
import {GeometryDiskIndex} from './dwg-geometry-index.mjs';
import {AcDs,isSab} from './dwg-acds.mjs';
import {sabPrimitives} from './sab-wireframe.js?v=98cf285d';
import {parseDxf} from './cadview/cadview.js';
let scratch,reader,index,baseEntity,mode=2,closed=false,opening=false,pending=null,querying=false,paused=false,announced=false;
const template='0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n10\n0\n20\n0\n11\n1\n21\n1\n0\nENDSEC\n0\nEOF\n';
const tick=()=>new Promise(r=>setTimeout(r,0)),dv=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
async function cooperate(){await tick();while(paused&&!closed)await new Promise(r=>setTimeout(r,100));}
async function close(){closed=true;paused=false;if(!opening&&!querying){reader?.close();reader=null;await scratch?.close();scratch=null;postMessage({type:'closed'});}}
async function open(file){
 opening=true;let n=0,skipped=0,solids=0,decoded=0,faces=0,faceTotal=0,fittedFaces=0,fittedEdges=0,maxFitTolerance=0,unknownProfileFaces=0,approx=0,lineCount=0,failures=0,solidRefs=0,sorted=true,last=-1n,recordErrors=0;
 try{
  scratch=await opfsScratch(['geometry','spatial','solid-handles']);reader=new DwgPages(blobSource(file),scratch.get).open();
  index=new GeometryDiskIndex(scratch.get('geometry'),scratch.get('spatial'));const refs=scratch.get('solid-handles');refs.truncate(0);
  function remember(h){if(h<=last)sorted=false;last=h;const b=new Uint8Array(8);dv(b).setBigUint64(0,h,true);refs.write(solidRefs++*8,b);}
  function has(h){if(!sorted){for(let i=0;i<solidRefs;i++)if(dv(refs.read(i*8,8)).getBigUint64(0,true)===h)return true;return false;}
   let lo=0,hi=solidRefs-1;while(lo<=hi){const m=Math.floor((lo+hi)/2),a=dv(refs.read(m*8,8)).getBigUint64(0,true);if(a===h)return true;if(a<h)lo=m+1;else hi=m-1;}return false;}
  function publish(done){index.flush();if(!index.total)return;
   const doc=!announced&&mode===2?parseDxf(template):null;if(doc){baseEntity=doc.entities[0];doc.entities=[];}
   postMessage({type:announced?'indexed':'ready',mode,bounds:index.bounds.slice(),total:index.total,disk:true,partial:true,indexing:!done,unsupported:Math.max(0,n-lineCount-decoded),doc,solids,decoded,faces,faceTotal,fittedFaces,fittedEdges,maxFitTolerance,unknownProfileFaces,approx,skipped,failures,recordErrors,recordCount:n});announced=true;}
  postMessage({type:'progress',text:'DWG: indexing object handles and model-space geometry…'});
  for(const item of reader.handles()){
   if(closed)return;
   try{const h=reader.objectHeader(item.offset);
   if([37,38,39].includes(h.type)){if(entityData(reader,h)){mode=3;solids++;remember(item.handle);}else skipped++;}
   if([17,18,19,28].includes(h.type)){const ps=decodePrimitive(reader,h);if(ps){lineCount++;for(const p of ps){index.add(p);if(p.length===3||p.some(x=>Math.abs(x[2])>1e-8))mode=3;}}else skipped++;}
   }catch{recordErrors++;}
   if(++n%2048===0){postMessage({type:'progress',text:`DWG: ${n.toLocaleString()} object records indexed`});await cooperate();}
  }
  // Mode is now stable. First frame can appear before AcDs processing finishes.
  if(mode===3&&index.total+index.count)publish(false);
  if(solids){
   let ac;try{ac=new AcDs(reader);}catch{failures++;}
   if(ac?.size){let i=0;
    for(const rec of ac.records()){
     if(closed)return;
     if(rec.error){failures++;continue;}
     if(has(rec.handle)){
      try{const bytes=ac.body(rec);if(!isSab(bytes))throw Error('Not SAB');
       const r=sabPrimitives(bytes,p=>index.add(p));decoded++;faces+=r.faces;faceTotal+=r.faceTotal;approx+=r.approx;fittedFaces+=r.fittedFaces;fittedEdges+=r.fittedEdges;maxFitTolerance=Math.max(maxFitTolerance,r.maxFitTolerance);unknownProfileFaces+=r.unknownProfileFaces||0;
      }catch{failures++;}
      publish(false);await cooperate();
     }else if(++i%256===0)await cooperate();
    }
   }
  }
  if(!index.total&&!index.count)throw Error('DWG page index readable, but no supported model-space geometry could be decoded.');
  publish(true);
 }finally{opening=false;if(closed)await close();}
}
async function drain(){
 if(querying||!announced)return;querying=true;
 try{while(pending&&!closed){
  const q=pending;pending=null;const f=await index.query(q.view,mode,q.limit,()=>!!pending||closed,q.minPx);if(!f||pending||closed)continue;
  const frame={type:'frame',id:q.id,limited:f.limited,seen:f.seen,visited:f.visited,leaves:f.leaves,occluded:f.occluded,small:f.small,eligible:f.eligible,distanceDropped:f.distanceDropped,minPx:f.minPx,tilePx:f.tilePx};
  if(mode===3)frame.objects=f.objects;else frame.entities=f.objects.map(p=>({...baseEntity,type:'LINE',layer:'0',visible:true,color:256,start:{x:p[0][0],y:p[0][1],z:p[0][2]},end:{x:p[1][0],y:p[1][1],z:p[1][2]}}));
  postMessage(frame);
 }}finally{querying=false;if(closed)await close();}
}
self.onmessage=async({data:m})=>{try{if(m.type==='close'){await close();return;}if(m.type==='pause'){paused=true;return;}if(m.type==='resume'){paused=false;return;}if(m.type==='open'){await open(m.file);return;}if(m.type==='view'){pending=m;await drain();}}catch(e){postMessage({type:'error',error:e.message||String(e)});if(!opening&&!querying){reader?.close();reader=null;await scratch?.close();scratch=null;}}};
