import {binaryInfo,binaryPairs} from './binary-dxf.mjs';

// ASCII DXF record iterator: bounded byte reads, preserves empty value lines and
// legacy POLYLINE/VERTEX and INSERT/ATTRIB sequences. No whole-file decode.
const SUP=new Set(['LINE','CIRCLE','ARC','LWPOLYLINE','ELLIPSE','SPLINE','TEXT','MTEXT','INSERT','ATTRIB','ATTDEF','DIMENSION','HATCH','POINT','POLYLINE','VERTEX','SEQEND','3DFACE','SOLID','TRACE']);
const SOLIDS=new Set(['3DSOLID','BODY','REGION','MESH','SURFACE','EXTRUDEDSURFACE','LOFTEDSURFACE','REVOLVEDSURFACE','SWEPTSURFACE']);
const OCS_ENTITIES=new Set(['CIRCLE','ARC','LWPOLYLINE','POLYLINE','SOLID','TRACE','INSERT','TEXT','MTEXT','HATCH','ELLIPSE','ATTRIB','ATTDEF']);
const RECORD_LIMIT=8*1024*1024, METADATA_LIMIT=32*1024*1024;
export async function* records(file,encoding='utf-8'){
 const binary=await binaryInfo(file),reader=binary?null:file.stream().getReader(),decoder=new TextDecoder(encoding);let tail='',code=null,rec=null,lines=[],length=0,section='';
 function feed(line){
  line=line.replace(/\r$/,'');
  if(code===null){if(!line.trim())return; if(!/^\s*[+-]?\d+\s*$/.test(line))throw Error('Invalid DXF group code');code=+line;return;}
  const c=code;code=null;let result;
  if(c===0){if(rec){rec.text=lines.join('');result=rec;}rec={type:line.trim(),z:false,solid:SOLIDS.has(line.trim())};if(rec.type==='ENDSEC')section='';lines=['0\n'+line.trim()+'\n'];length=lines[0].length;}
  else if(rec){
   if(rec.type==='SECTION'&&c===2)section=line.trim();
   if(((c>=30&&c<=39)||(OCS_ENTITIES.has(rec.type)&&(c===210||c===220)))&&Number.isFinite(+line)&&Math.abs(+line)>1e-8)rec.z=true;
   if(OCS_ENTITIES.has(rec.type)&&c===230&&+line!==1)rec.z=true;
   if(c===70&&rec.type==='POLYLINE'&&(+line&120))rec.z=true;
   if(c===67&&+line===1)rec.paper=true;
   // Unsupported solid blobs are processed separately by the DWG converter.
   if(!rec.solid&&(rec.type==='SECTION'||['HEADER','TABLES'].includes(section)||(section==='BLOCKS'&&(SUP.has(rec.type)||['BLOCK','ENDBLK'].includes(rec.type)))||(section==='ENTITIES'&&SUP.has(rec.type)))){length+=line.length+8;if(length>RECORD_LIMIT)throw Error('DXF entity exceeds 8 MiB record budget; split this entity or export tiled geometry.');lines.push(c+'\n'+line+'\n');}
  }
  return result;
 }
 try{if(binary){for await(const [c,v] of binaryPairs(file,encoding,binary)){feed(String(c));const r=feed(v);if(r)yield r;}}else for(;;){const {value,done}=await reader.read();const text=tail+(done?decoder.decode():decoder.decode(value,{stream:true}));let start=0;
  for(;;){const end=text.indexOf('\n',start);if(end<0)break;const r=feed(text.slice(start,end));if(r)yield r;start=end+1;}
  tail=text.slice(start);if(tail.length>RECORD_LIMIT)throw Error('DXF line too large');if(done){if(tail.length){const r=feed(tail);if(r)yield r;}break;}
 }if(code!==null)throw Error('Truncated DXF group pair');if(rec){rec.text=lines.join('');yield rec;}
 }finally{if(reader){await reader.cancel().catch(()=>{});reader.releaseLock();}}
}
function sectionName(r){return /^0\nSECTION\n2\n([^\n]+)/.exec(r.text)?.[1]?.trim()||'';}
export async function inspectDxf(file, progress=()=>{}){
 const head=new TextDecoder().decode(await file.slice(0,65536).arrayBuffer());
 const bin=await binaryInfo(file);
 const ver=bin?.ver||/\$ACADVER\s*\n\s*1\s*\n\s*(AC\d+)/.exec(head)?.[1];
 const cp=bin?.cp||/\$DWGCODEPAGE\s*\n\s*3\s*\n\s*ANSI_(\d+)/.exec(head)?.[1];
 const enc=ver&&ver<'AC1021'?(cp?({'932':'shift_jis','936':'gbk','949':'euc-kr','950':'big5','874':'windows-874'}[cp]||'windows-'+cp):'windows-1252'):'utf-8';
 let section='',meta=[],size=0,three=false,solids=0,n=0,unsupported=0,eof=false,paper=0;
 for await(const r of records(file,enc)){
  if(r.type==='SECTION')section=sectionName(r);
  if(['HEADER','TABLES','BLOCKS'].includes(section)){size+=r.text.length;if(size>METADATA_LIMIT)throw Error('DXF block/table metadata exceeds 32 MiB budget; external block paging is required.');meta.push(r.text);}
  if(section==='ENTITIES'&&r.paper)paper++;
  if((section==='ENTITIES'||section==='BLOCKS')&&!r.paper){if(r.solid)solids++;else if(!SUP.has(r.type)&&!['SECTION','ENDSEC','BLOCK','ENDBLK'].includes(r.type))unsupported++;if(r.type==='3DFACE'||r.solid||(SUP.has(r.type)&&r.z))three=true;}
  if(r.type==='EOF')eof=true;
  if(r.type==='ENDSEC')section='';
  if(++n%50000===0)progress(n);
 }
 if(!eof)throw Error('DXF EOF record missing');return {encoding:enc,metadata:meta.join('')+'0\nEOF\n',three,solids,unsupported,paper,records:n};
}
export async function* entityBatches(file,encoding,limit=1024){
 let section='',a=[],size=0,compound=false;
 const wrap=()=> '0\nSECTION\n2\nENTITIES\n'+a.join('')+'0\nENDSEC\n0\nEOF\n';
 for await(const r of records(file,encoding)){
  if(r.type==='SECTION'){section=sectionName(r);continue;}if(r.type==='ENDSEC'){if(section==='ENTITIES'&&a.length){yield wrap();a=[];size=0;}section='';continue;}
  if(section!=='ENTITIES'||r.paper||!SUP.has(r.type))continue;
  const continuation=['VERTEX','ATTRIB','SEQEND'].includes(r.type);
  if(!continuation&&(a.length>=limit||size+r.text.length>RECORD_LIMIT)){yield wrap();a=[];size=0;}
  if(size+r.text.length>RECORD_LIMIT)throw Error('DXF compound entity exceeds bounded parser budget.');
  a.push(r.text);size+=r.text.length;
 }
 if(a.length)yield wrap();
}
