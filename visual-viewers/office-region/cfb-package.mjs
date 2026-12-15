// Bounded CFB v3 writer for derived documents. Output is written to disk by caller.
// Not a general compound-file editor. No source stream is read as a whole.
const FREE=0xffffffff,END=0xfffffffe,FAT=0xfffffffd,DIF=0xfffffffc,S=512;
const ok=(x,m)=>{if(!x)throw Error(m)};
const ceil=(x,y)=>Math.ceil(x/y),dv=b=>new DataView(b.buffer,b.byteOffset,b.byteLength),put=(b,p,x)=>dv(b).setUint32(p,x,true);
export const memoryPart=b=>({size:b.length,async read(p,n){return b.slice(p,p+n)}});
export const rangePart=(s,p,n)=>({size:n,read:(o,k)=>s.read(p+o,k)});
export function concatParts(parts){const offsets=[];let size=0;for(const p of parts){offsets.push(size);size+=p.size;ok(Number.isSafeInteger(size),'Part size');}return {size,async read(o,n){ok(o>=0&&n>=0&&o+n<=size&&n<=65536,'Part range');const b=new Uint8Array(n);let i=0;while(i<parts.length&&offsets[i]+parts[i].size<=o)i++;let at=0;while(at<n){const p=parts[i],rel=o+at-offsets[i],k=Math.min(n-at,p.size-rel);if(k){const x=await p.read(rel,k);ok(x.length===k,'Short part read');b.set(x,at);at+=k;}i++;}return b}}}
export async function writeCfb(entries,sink,{maxBytes=8*1024*1024,signal}={}){
 // entries: {name,parent,part?}; parents precede children. Bounded metadata.
 ok(entries.length<=2048&&entries.length>0&&entries[0].name==='Root Entry','CFB package directory budget');
 const a=entries.map((x,i)=>({...x,i,left:FREE,right:FREE,child:FREE,color:1,start:END,children:[]}));let pos=0,mini=0;const chains=[],minichains=[];
 function allocate(size){const n=ceil(size,S);if(!n)return END;const start=pos;pos+=n;chains.push({start,n});return start}
 for(let i=1;i<a.length;i++){const x=a[i];ok(x.parent>=0&&x.parent<i&&!a[x.parent].part&&x.name.length>0&&x.name.length<=31,'CFB package entry');a[x.parent].children.push(x);if(x.part){ok(Number.isSafeInteger(x.part.size)&&x.part.size>=0&&x.part.size<=maxBytes,'CFB part budget');if(x.part.size&&x.part.size<4096){x.start=mini;const n=ceil(x.part.size,64);mini+=n;minichains.push({start:x.start,n});}else x.start=allocate(x.part.size);}}
 for(const x of a){const ids=x.children.sort((a,b)=>a.name.length-b.name.length||(a.name.toUpperCase()<b.name.toUpperCase()?-1:a.name.toUpperCase()>b.name.toUpperCase()?1:0));for(let i=1;i<ids.length;i++)ok(ids[i-1].name.toUpperCase()!==ids[i].name.toUpperCase(),'Duplicate CFB name');const deep=Math.floor(Math.log2(ids.length||1));function tree(lo,hi,d){if(lo>=hi)return FREE;const mid=(lo+hi)>>1,r=ids[mid];r.color=d===deep&&d>0?0:1;r.left=tree(lo,mid,d+1);r.right=tree(mid+1,hi,d+1);return r.i}x.child=tree(0,ids.length,0);}
 a[0].start=allocate(mini*64);const mf=allocate(mini*4),dir=allocate(a.length*128);let nf=0,nd=0;while(true){const f=ceil(pos+nf+nd,128),d=Math.max(0,ceil(f-109,127));if(f===nf&&d===nd)break;nf=f;nd=d;}const total=(pos+nf+nd+1)*S;ok(total<=maxBytes,'Derived CFB exceeds layout budget');
 const write=async(at,b)=>{signal?.throwIfAborted();await sink.write(at,b)};await sink.resize(total);
 // Sink starts empty; padding is zero (OPFS truncate on fresh file).
 for(const x of a)if(x.part?.size){const base=x.part.size<4096?(a[0].start+1)*S+x.start*64:(x.start+1)*S;for(let p=0;p<x.part.size;p+=65536){const n=Math.min(65536,x.part.size-p),b=await x.part.read(p,n);ok(b.length===n,'Short CFB input');await write(base+p,b);}}
 function table(list,count,first,extra){let ci=0;return async()=>{for(let k=0;k<count;k++){const b=new Uint8Array(S);for(let j=0;j<128;j++){const i=k*128+j;while(ci<list.length&&i>=list[ci].start+list[ci].n)ci++;const c=list[ci];put(b,j*4,c&&i>=c.start?(i===c.start+c.n-1?END:i+1):extra(i));}await write((first+k+1)*S,b);}}}
 if(mini)await table(minichains,ceil(mini*4,S),mf,()=>FREE)();
 for(let k=0;k<ceil(a.length,4);k++){const b=new Uint8Array(S);for(let j=0;j<4;j++){const x=a[k*4+j];if(!x)continue;const p=j*128;for(let i=0;i<x.name.length;i++)dv(b).setUint16(p+i*2,x.name.charCodeAt(i),true);dv(b).setUint16(p+64,(x.name.length+1)*2,true);b[p+66]=x.i===0?5:x.part?2:1;b[p+67]=x.color;put(b,p+68,x.left);put(b,p+72,x.right);put(b,p+76,x.child);if(x.metadata)b.set(x.metadata.subarray(80,116),p+80);put(b,p+116,x.i!==0&&!x.part?0:x.start);dv(b).setBigUint64(p+120,BigInt(x.i===0?mini*64:x.part?.size??0),true);}await write((dir+k+1)*S,b);}
 await table(chains,nf,pos,i=>i>=pos&&i<pos+nf?FAT:i>=pos+nf&&i<pos+nf+nd?DIF:FREE)();
 for(let k=0;k<nd;k++){const b=new Uint8Array(S);for(let j=0;j<127;j++){const i=109+k*127+j;put(b,j*4,i<nf?pos+i:FREE);}put(b,508,k+1<nd?pos+nf+k+1:END);await write((pos+nf+k+1)*S,b);}
 const h=new Uint8Array(S);h.set([208,207,17,224,161,177,26,225]);dv(h).setUint16(24,0x3e,true);dv(h).setUint16(26,3,true);dv(h).setUint16(28,0xfffe,true);dv(h).setUint16(30,9,true);dv(h).setUint16(32,6,true);put(h,44,nf);put(h,48,dir);put(h,56,4096);put(h,60,mf);put(h,64,ceil(mini*4,S));put(h,68,nd?pos+nf:END);put(h,72,nd);for(let i=0;i<109;i++)put(h,76+i*4,i<nf?pos+i:FREE);await write(0,h);return {bytes:total,entries:a.length};
}
