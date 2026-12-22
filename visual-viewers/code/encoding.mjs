// All source ranges use original byte offsets. Encoding changes are explicit; no source bytes are uploaded.
import {detectEncodingBytes} from '../office-region/text-regions.mjs?v=ef3a1d94';
// Everything encodeSource can write back. 'shift_jis' / 'gbk' / 'big5' were added for the Notepad-style Save As (one encoder for the whole app).
export const sourceEncodings=['auto','utf-8','utf-16le','utf-16be','euc-kr','windows-1252','shift_jis','gbk','big5'];
// Friendly names (Notepad style) for the encoding menus. 'utf-8-bom' is utf-8 written with a byte-order mark.
export const encodingNames={'utf-8':'UTF-8','utf-8-bom':'UTF-8 with BOM','utf-16le':'UTF-16 LE','utf-16be':'UTF-16 BE','windows-1252':'ANSI (Western, Windows-1252)','euc-kr':'Korean (CP949)','shift_jis':'Japanese (Shift_JIS)','gbk':'Chinese Simplified (GBK)','big5':'Chinese Traditional (Big5)'};
export const unicodeEncodings=['utf-8','utf-16le','utf-16be'];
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
// Lead / trail byte ranges of the double-byte code pages (single bytes are always tried 0x00-0xff).
const dbcs={'euc-kr':{lead:[[0x81,0xfe]],trail:[0x41,0xfe]},shift_jis:{lead:[[0x81,0x9f],[0xe0,0xfc]],trail:[0x40,0xfc]},gbk:{lead:[[0x81,0xfe]],trail:[0x40,0xfe]},big5:{lead:[[0x81,0xfe]],trail:[0x40,0xfe]}};
const reverse=new Map();
function getReverse(enc){
 let result=reverse.get(enc);if(result)return result;
 result=new Map();const d=new TextDecoder(enc,{fatal:true,ignoreBOM:true});
 const add=bytes=>{try{const s=d.decode(bytes);if(Array.from(s).length===1&&!result.has(s))result.set(s,bytes)}catch{}};
 for(let i=0;i<256;i++)add(Uint8Array.of(i));
 const t=dbcs[enc];if(t)for(const [a0,a1] of t.lead)for(let a=a0;a<=a1;a++)for(let b=t.trail[0];b<=t.trail[1];b++)add(Uint8Array.of(a,b));
 reverse.set(enc,result);return result;
}
export function encodeSource(text,encoding){
 if(encoding==='utf-8')return new TextEncoder().encode(text);
 if(encoding==='utf-16le'||encoding==='utf-16be'){const out=new Uint8Array(text.length*2),d=new DataView(out.buffer);for(let i=0;i<text.length;i++)d.setUint16(2*i,text.charCodeAt(i),encoding==='utf-16le');return out;}
 if(encoding!=='windows-1252'&&!dbcs[encoding])throw Error('Unsupported source encoding');
 const map=getReverse(encoding),out=new Uint8Array(text.length*(encoding==='windows-1252'?1:2));let n=0;
 for(const c of text){const b=map.get(c);if(!b)throw Error('Cannot represent '+JSON.stringify(c)+' in '+encoding+'; original bytes were not changed.');out.set(b,n);n+=b.length;}return out.subarray(0,n);
}
export function safeCut(b,p,q,encoding){
 if(encoding.startsWith('utf-16')){
  q-=((q-p)&1);if(q>p){const unit=encoding==='utf-16le'?(b[q-2]|b[q-1]<<8):(b[q-2]<<8|b[q-1]);if(unit>=0xd800&&unit<=0xdbff)q-=2;}return q;
 }
 if(encoding==='utf-8'){while(q>p&&(b[q]&0xc0)===0x80)q--;return q;}
 if(dbcs[encoding]){const lead=encoding==='shift_jis'?x=>(x>=0x81&&x<=0x9f)||(x>=0xe0&&x<=0xfc):x=>x>=0x81&&x<=0xfe;let i=p;while(i<q){const n=lead(b[i])?2:1;if(i+n>q)return i;i+=n;}return q;}
 return q;
}

// ---- Notepad-style saving: BOM, unrepresentable characters, whole-text encoding ----
export function bomBytes(encoding,bom){return !bom?new Uint8Array(0):encoding==='utf-8'?Uint8Array.of(0xef,0xbb,0xbf):encoding==='utf-16le'?Uint8Array.of(0xff,0xfe):encoding==='utf-16be'?Uint8Array.of(0xfe,0xff):new Uint8Array(0)}
// The distinct characters of text that encoding cannot hold (at most max). UTF-8 / UTF-16 hold everything except lone surrogates.
export function unrepresentable(text,encoding,max=20){
 const bad=[],seen=new Set();
 const note=c=>{if(!seen.has(c)){seen.add(c);bad.push(c)}return bad.length>=max};
 if(encoding==='utf-8'||encoding==='utf-16le'||encoding==='utf-16be'){
  for(let i=0;i<text.length;i++){const u=text.charCodeAt(i);if(u>=0xd800&&u<=0xdbff&&(text.charCodeAt(i+1)&0xfc00)===0xdc00){i++;continue}if(u>=0xd800&&u<=0xdfff&&note(text[i]))break}
  return bad;
 }
 const map=getReverse(encoding);
 for(const c of text){if(c.charCodeAt(0)<128)continue;if(!map.has(c)&&note(c))break}
 return bad;
}
// Whole text -> bytes, with an optional byte-order mark (BOM only applies to the Unicode encodings). Throws for characters the code page cannot hold.
export function encodeText(text,{encoding='utf-8',bom=false}={}){
 const head=bomBytes(encoding,bom),body=encodeSource(text,encoding);
 if(!head.length)return body;const out=new Uint8Array(head.length+body.length);out.set(head);out.set(body,head.length);return out;
}
