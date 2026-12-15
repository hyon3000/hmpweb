// R2013+ indexed AcDs carrier reader. No full section load.
// Layout reference: ODA DWG 5.4.1 §24; fileformats.org/3d/cad/dwg/sections/
const NAME='AcDb:AcDsPrototype_1b', MAX_BODY=8*1024*1024;
const d=b=>new DataView(b.buffer,b.byteOffset,b.byteLength),u=(b,o=0)=>d(b).getUint32(o,true),q=(b,o=0)=>{const n=Number(d(b).getBigUint64(o,true));if(!Number.isSafeInteger(n))throw Error('AcDs offset overflow');return n;};
const str=b=>new TextDecoder().decode(b),ok=(x,m)=>{if(!x)throw Error(m);};
export class AcDs {
 constructor(reader){this.r=reader;this.size=reader.sections.get(NAME)?.size||0;if(!this.size)return;
 const h=this.read(0,64);ok(str(h.subarray(0,4))==='jard','Unsupported AcDs signature');this.map=q(h,24);this.count=u(h,32);
 const s=this.read(this.map,48);ok(str(s.subarray(2,8))==='segidx','Invalid AcDs segment index');
 this.mapEnd=this.map+u(s,16);ok(this.mapEnd<=this.size&&this.count*12+48<=u(s,16),'Invalid AcDs segment count');
 this.di=this.segment(u(h,40),'datidx');const a=this.read(this.di.at+48,8);this.entries=u(a);ok(this.entries*12+56<=this.di.size,'Invalid AcDs data index');}
 read(at,n){ok(Number.isSafeInteger(at)&&at>=0&&at+n<=this.size,'AcDs range outside section');return this.r.read(NAME,at,n);}
 segment(id,kind){ok(id>0&&id<this.count,'AcDs segment ID out of range');const x=this.read(this.map+48+id*12,12),at=q(x),size=u(x,8);ok(size>=48&&at+size<=this.size,'Invalid AcDs segment extent');const h=this.read(at,48);ok(d(h).getUint16(0,true)===0xd5ac&&str(h.subarray(2,8))===kind&&u(h,8)===id&&u(h,16)<=size,'Invalid AcDs segment header');return {at,size,h};}
 *records(){if(!this.size)return;for(let i=0;i<this.entries;i++){
 const e=this.read(this.di.at+56+i*12,12),id=u(e),schema=u(e,8);if(!id||!schema)continue;
 try{const s=this.segment(id,'_data_'),p=48+u(e,4);ok(p+20<=s.size,'Bad AcDs record offset');const r=this.read(s.at+p,20);ok(u(r)===20,'Bad AcDs record header');const handle=d(r).getBigUint64(8,true),off=u(s.h,36)*16+u(r,16);ok(off+4<=s.size,'Bad AcDs payload offset');const len=u(this.read(s.at+off,4));
 yield {handle,s,off,len};}catch(e){yield {error:e.message};}
 }}
 body(rec){const {s,off,len}=rec;if(len!==0xbb106bb1){ok(len>=15&&len<=MAX_BODY&&off+4+len<=s.size,'AcDs inline body exceeds limit or extent');return this.read(s.at+off+4,len);}
 ok(off+36<=s.size,'Truncated AcDs blob reference');const ref=this.read(s.at+off,36),total=q(ref,4),count=u(ref,12);ok(total>=15&&total<=MAX_BODY&&count>0&&count<=Math.ceil(MAX_BODY/1)+1&&u(ref,16)===32+8*count&&off+36+8*count<=s.size,'AcDs blob exceeds per-body limit or invalid reference');
 const out=new Uint8Array(total);let pos=0;
 for(let i=0;i<count;i++){const e=this.read(s.at+off+36+i*8,8),id=u(e),size=u(e,4),p=this.segment(id,'blob01');ok(size>0&&80+size<=p.size&&pos+size<=total,'Invalid AcDs blob page extent');const h=this.read(p.at+48,32);ok(q(h)===total&&q(h,8)===pos&&u(h,16)===i&&u(h,20)===count&&q(h,24)===size,'AcDs blob page mismatch');for(let j=0;j<size;j+=65536)out.set(this.read(p.at+80+j,Math.min(65536,size-j)),pos+j);pos+=size;}
 ok(pos===total,'Incomplete AcDs body');return out;
 }
}
export function isSab(b){return ['ASM BinaryFile4','ASM BinaryFile8','ACIS BinaryFile'].includes(str(b.subarray(0,15)));}
