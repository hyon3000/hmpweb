import {getOrdinalIndex} from './ordinal-index.mjs';
import {createBlockPool} from './parallel-blocks.mjs';
// UTF-8 TXT: sparse checkpoints at physical line starts. Very long lines remain bounded logical blocks.
// WASM classifier also flags quotes/NUL (ignored); CR/LF processing stays ordered.
export async function readIndexedTxt(file,first,count,{signal,pool}={}){
 if(!Number.isSafeInteger(first)||first<1||!Number.isSafeInteger(count)||count<1||count>64)throw Error('TXT range');
 const own=!pool;pool??=createBlockPool();const index=await getOrdinalIndex(file,'txt-utf8',{stride:128}),mark=index.find(first-1);let n=mark?.key??0,p=mark?.value??0,buf='',skipLF=false,rows=[],done=false,readBytes=0,carry=false; // lines before `first` are only counted (no decoding, no strings): a far jump must not allocate per scanned line
 const dec=new TextDecoder('utf-8',{ignoreBOM:true});
 if(!p){const b=new Uint8Array(await file.slice(0,3).arrayBuffer());if(b[0]===239&&b[1]===187&&b[2]===191)p=3;index.add(0,p)}
 function emit(end){n++;if(n>=first)rows.push({number:n,text:buf,kind:'text',continuation:!end});buf='';if(rows.length===count)done=true;}
 function text(s){for(const c of s){if(buf.length+c.length>8192){emit(false);if(done)return}buf+=c;}}
 function feed(b,stream){text(dec.decode(b,{stream}));}
 function boundary(pos){index.add(n,pos);}
 try{while(p<file.size&&!done){signal?.throwIfAborted();const len=Math.min(pool.capacity,file.size-p),batch=await pool.batch(file,p,len,0,{signal,parallel:false});readBytes+=len;for(const {b,mask} of batch){let start=0;
  // If previous block ended with CR, consume a leading LF without a second line.
  if(skipLF&&b.length){skipLF=false;if(b[0]===10)start=1;boundary(p+start)}
  for(let wi=0;wi<mask.length&&!done;wi++){let bits=mask[wi]>>>0;while(bits&&!done){const bit=31-Math.clz32(bits&-bits),i=wi*32+bit;bits=(bits&(bits-1))>>>0;if(i<start||i>=b.length||(b[i]!==10&&b[i]!==13))continue;if(!carry&&!buf&&n+1<first&&i-start<=8192)n++;else{feed(b.subarray(start,i),false);if(done)break;emit(true);carry=false}start=i+1;if(b[i]===13){if(start<b.length&&b[start]===10)start++;else if(start===b.length)skipLF=true;}if(!skipLF)boundary(p+start);}}
  if(!done&&start<b.length){feed(b.subarray(start),true);carry=true}p+=b.length;try{b.buffer.transfer?.(0)}catch{}if(done)break;
 }}if(!done){feed(new Uint8Array(),false);if(buf&&!done)emit(true)}return {rows,first,count:rows.length,complete:false,readBytes,index:index.stats()};}finally{if(own)pool.close()}
}
