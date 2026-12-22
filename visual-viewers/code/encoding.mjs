// All source ranges use original byte offsets. Encoding changes are explicit; no source bytes are uploaded.
import {detectEncodingBytes} from '../office-region/text-regions.mjs?v=222';
export const sourceEncodings=['auto','utf-8','utf-16le','utf-16be','euc-kr','windows-1252'];
function valid(b,enc){try{new TextDecoder(enc,{fatal:true}).decode(b,{stream:true});return true}catch{return false}}
export function sniffEncoding(b,requested='auto'){
 if(!sourceEncodings.includes(requested))throw Error('Unsupported source encoding');
 let bom=0,detected=null;
 if(b[0]===0xef&&b[1]===0xbb&&b[2]===0xbf){bom=3;detected='utf-8'}
 else if(b[0]===255&&b[1]===254){bom=2;detected='utf-16le'}
 else if(b[0]===254&&b[1]===255){bom=2;detected='utf-16be'}
 if(requested!=='auto')return {encoding:requested,bom:detected===requested?bom:0};
 if(detected)return {encoding:detected,bom};
 if(b.includes(0)){
  let even=0,odd=0;for(let i=0;i<b.length;i++)if(!b[i])i%2?odd++:even++;
  if(b.length>=4&&odd>b.length*.18&&even<b.length*.05)return {encoding:'utf-16le',bom:0};
  if(b.length>=4&&even>b.length*.18&&odd<b.length*.05)return {encoding:'utf-16be',bom:0};
  return {encoding:valid(b,'utf-8')?'utf-8':'windows-1252',bom:0}; // stray NUL bytes: still show the text
 }
 // The one app-wide detector, limited to what encodeSource can write back (a head cut inside a character is not an error).
 return {encoding:detectEncodingBytes(b,{total:b.length+1,allow:sourceEncodings.slice(1)}),bom:0};
}
let cp949,cp1252;
function getReverse(enc){
 if(enc==='euc-kr'&&cp949)return cp949;if(enc==='windows-1252'&&cp1252)return cp1252;
 const result=new Map(),d=new TextDecoder(enc,{fatal:true,ignoreBOM:true});
 const add=bytes=>{try{const s=d.decode(bytes);if(Array.from(s).length===1&&!result.has(s))result.set(s,bytes)}catch{}};
 for(let i=0;i<256;i++)add(Uint8Array.of(i));
 if(enc==='euc-kr')for(let a=0x81;a<=0xfe;a++)for(let b=0x41;b<=0xfe;b++)add(Uint8Array.of(a,b));
 if(enc==='euc-kr')cp949=result;else cp1252=result;return result;
}
export function encodeSource(text,encoding){
 if(encoding==='utf-8')return new TextEncoder().encode(text);
 if(encoding==='utf-16le'||encoding==='utf-16be'){const out=new Uint8Array(text.length*2),d=new DataView(out.buffer);for(let i=0;i<text.length;i++)d.setUint16(2*i,text.charCodeAt(i),encoding==='utf-16le');return out;}
 if(!['euc-kr','windows-1252'].includes(encoding))throw Error('Unsupported source encoding');
 const map=getReverse(encoding),out=new Uint8Array(text.length*(encoding==='euc-kr'?2:1));let n=0;
 for(const c of text){const b=map.get(c);if(!b)throw Error('Cannot represent '+JSON.stringify(c)+' in '+encoding+'; original bytes were not changed.');out.set(b,n);n+=b.length;}return out.subarray(0,n);
}
export function safeCut(b,p,q,encoding){
 if(encoding.startsWith('utf-16')){
  q-=((q-p)&1);if(q>p){const unit=encoding==='utf-16le'?(b[q-2]|b[q-1]<<8):(b[q-2]<<8|b[q-1]);if(unit>=0xd800&&unit<=0xdbff)q-=2;}return q;
 }
 if(encoding==='utf-8'){while(q>p&&(b[q]&0xc0)===0x80)q--;return q;}
 if(encoding==='euc-kr'){let i=p;while(i<q){const n=b[i]>=0x81&&b[i]<=0xfe?2:1;if(i+n>q)return i;i+=n;}return q;}
 return q;
}
