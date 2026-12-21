import {binaryInfo,binaryPairs} from './binary-dxf.mjs';

// ASCII DXF record iterator: bounded byte reads, preserves empty value lines and
// legacy POLYLINE/VERTEX and INSERT/ATTRIB sequences. No whole-file decode.
const SUP=new Set(['LINE','CIRCLE','ARC','LWPOLYLINE','ELLIPSE','SPLINE','TEXT','MTEXT','INSERT','ATTRIB','ATTDEF','DIMENSION','HATCH','POINT','POLYLINE','VERTEX','SEQEND','3DFACE','SOLID','TRACE']);
const SOLIDS=new Set(['3DSOLID','BODY','REGION','MESH','SURFACE','EXTRUDEDSURFACE','LOFTEDSURFACE','REVOLVEDSURFACE','SWEPTSURFACE']);
const OCS_ENTITIES=new Set(['CIRCLE','ARC','LWPOLYLINE','POLYLINE','SOLID','TRACE','INSERT','TEXT','MTEXT','HATCH','ELLIPSE','ATTRIB','ATTDEF']);
const RECORD_LIMIT=8*1024*1024, METADATA_LIMIT=32*1024*1024;
async function hasUtf8Bom(file){const b=new Uint8Array(await file.slice(0,3).arrayBuffer());return b.length===3&&b[0]===0xef&&b[1]===0xbb&&b[2]===0xbf;}
export async function* records(file,encoding='utf-8'){for await(const batch of recordBatches(file,encoding))yield* batch;}
// Records in arrays, one per decoded stream chunk: far fewer async-generator steps than one per record (same records, same order).
export async function* recordBatches(file,encoding='utf-8'){
 const binary=await binaryInfo(file),reader=binary?null:((await hasUtf8Bom(file))?file.slice(3):file).stream().getReader(),decoder=new TextDecoder(encoding);let tail='',code=null,rec=null,lines=[],length=0,section='',keep=false;
 function feed(line){
  if(line.charCodeAt(line.length-1)===13)line=line.slice(0,-1);
  if(code===null){if(!line.trim())return; if(!/^\s*[+-]?\d+\s*$/.test(line))throw Error('This is not a readable DXF file: a group-code line is malformed.');code=+line;return;}
  const c=code;code=null;let result;
  if(c===0){if(rec){rec.text=lines.join('');result=rec;}rec={type:line.trim(),z:false,solid:SOLIDS.has(line.trim())};if(rec.type==='ENDSEC')section='';lines=['0\n'+line.trim()+'\n'];length=lines[0].length;
   // Whether this record's lines are kept depends only on its type and section; the section changes only inside SECTION records, which are always kept.
   keep=!rec.solid&&(rec.type==='SECTION'||section==='HEADER'||section==='TABLES'||(section==='BLOCKS'&&(SUP.has(rec.type)||rec.type==='BLOCK'||rec.type==='ENDBLK'))||(section==='ENTITIES'&&SUP.has(rec.type)));}
  else if(rec){
   if(rec.type==='SECTION'&&c===2)section=line.trim();
   if(((c>=30&&c<=39)||(OCS_ENTITIES.has(rec.type)&&(c===210||c===220)))&&Number.isFinite(+line)&&Math.abs(+line)>1e-8)rec.z=true;
   if(OCS_ENTITIES.has(rec.type)&&c===230&&+line!==1)rec.z=true;
   if(c===70&&rec.type==='POLYLINE'&&(+line&120))rec.z=true;
   if(c===67&&+line===1)rec.paper=true;
   // Unsupported solid blobs are processed separately by the DWG converter.
   if(keep){length+=line.length+8;if(length>RECORD_LIMIT)throw Error('This DXF contains an entity larger than 8 MB, which this viewer cannot read. Export that geometry in smaller pieces and open again.');lines.push(c+'\n'+line+'\n');}
  }
  return result;
 }
 try{if(binary){for await(const [c,v] of binaryPairs(file,encoding,binary)){feed(String(c));const r=feed(v);if(r)yield [r];}}else for(;;){const {value,done}=await reader.read();const text=tail+(done?decoder.decode():decoder.decode(value,{stream:true}));let start=0;const out=[];
  for(;;){const end=text.indexOf('\n',start);if(end<0)break;const r=feed(text.slice(start,end));if(r)out.push(r);start=end+1;}
  tail=text.slice(start);if(tail.length>RECORD_LIMIT)throw Error('This DXF file has a line longer than 8 MB and cannot be read.');if(done){if(tail.length){const r=feed(tail);if(r)out.push(r);}if(out.length)yield out;break;}if(out.length)yield out;
 }if(code!==null)throw Error('This DXF file ends in the middle of a record, so it may be incomplete.');if(rec){rec.text=lines.join('');yield [rec];}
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
 for await(const batch of recordBatches(file,enc))for(const r of batch){
  if(r.type==='SECTION')section=sectionName(r);
  if(['HEADER','TABLES','BLOCKS'].includes(section)){size+=r.text.length;if(size>METADATA_LIMIT)throw Error('This DXF has more than 32 MB of block and table definitions, which this viewer cannot read yet.');meta.push(r.text);}
  if(section==='ENTITIES'&&r.paper)paper++;
  if((section==='ENTITIES'||section==='BLOCKS')&&!r.paper){if(r.solid)solids++;else if(!SUP.has(r.type)&&!['SECTION','ENDSEC','BLOCK','ENDBLK'].includes(r.type))unsupported++;if(r.type==='3DFACE'||r.solid||(SUP.has(r.type)&&r.z))three=true;}
  if(r.type==='EOF')eof=true;
  if(r.type==='ENDSEC')section='';
  if(++n%50000===0)progress(n);
 }
 if(!n)throw Error('This DXF file is empty.');return {encoding:enc,metadata:meta.join('')+'0\nEOF\n',three,solids,unsupported,paper,records:n};
}
export async function* entityBatches(file,encoding,limit=1024){
 let section='',a=[],size=0,compound=false;
 const wrap=()=> '0\nSECTION\n2\nENTITIES\n'+a.join('')+'0\nENDSEC\n0\nEOF\n';
 for await(const batch of recordBatches(file,encoding))for(const r of batch){
  if(r.type==='SECTION'){section=sectionName(r);continue;}if(r.type==='ENDSEC'){if(section==='ENTITIES'&&a.length){yield wrap();a=[];size=0;}section='';continue;}
  if(section!=='ENTITIES'||r.paper||!SUP.has(r.type))continue;
  const continuation=['VERTEX','ATTRIB','SEQEND'].includes(r.type);
  if(!continuation&&(a.length>=limit||size+r.text.length>RECORD_LIMIT)){yield wrap();a=[];size=0;}
  if(size+r.text.length>RECORD_LIMIT)throw Error('This DXF contains a polyline or block larger than 8 MB, which this viewer cannot read in one piece.');
  a.push(r.text);size+=r.text.length;
 }
 if(a.length)yield wrap();
}
