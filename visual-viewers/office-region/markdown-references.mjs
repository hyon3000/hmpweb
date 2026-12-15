// Bounded on-demand top-level Markdown reference definitions, not a full global block parser.
import './marked-vendor.mjs';
import {textLines,detectEncoding} from './text-regions.mjs';
const norm=s=>s.toLowerCase().trim().replace(/\s+/g,' ');
export function wantedReferences(rows){const out=new Set();for(const r of rows){const s=r.raw??r.text;if(r.kind==='code'||r.kind==='fence')continue;for(const m of s.matchAll(/\[([^\[\]\n]{1,999})\]/g)){out.add(norm(m[1]));if(out.size>=128)return out}}return out;}
const files=new WeakMap();
export async function resolveMarkdownReferences(file,rows,{signal}={}){
 const wanted=wantedReferences(rows);const result=Object.create(null);if(!wanted.size)return result;
 let cache=files.get(file);if(!cache){cache=new Map();files.set(file,cache)}
 function save(k,v){if(cache.has(k))cache.delete(k);while(cache.size>=128)cache.delete(cache.keys().next().value);cache.set(k,v)}
 for(const k of wanted)if(cache.has(k)){const v=cache.get(k);if(v)result[k]=v;wanted.delete(k)}
 if(!wanted.size)return result;
 const lexer=new globalThis.marked.Lexer({...globalThis.marked.defaults,gfm:true,breaks:false});
 let fence=null,canDefine=true,html=false;
 for await(const row of textLines(file,{signal,encoding:await detectEncoding(file)})){
  signal?.throwIfAborted();const line=row.text;if(!row.end){canDefine=false;continue}
  const f=/^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if(fence){if(f&&f[1][0]===fence[0]&&f[1].length>=fence.length&&!f[2].trim()){fence=null;canDefine=true}continue}
  if(html){if(!line.trim())html=false;else continue}
  if(f){fence=f[1];canDefine=false;continue}
  if(/^ {0,3}</.test(line)){html=true;canDefine=false;continue}
  if(!line.trim()){canDefine=true;continue}
  if(canDefine&&/^ {0,3}\[/.test(line)){
   const t=lexer.tokenizer.def(line+'\n');if(t&&t.raw.trim()===line.trim()){
    const k=norm(t.tag);if(wanted.has(k)&&t.href.length<=4096&&(t.title?.length??0)<=4096){const v={href:t.href,title:t.title};result[k]=v;save(k,v);wanted.delete(k);if(!wanted.size)break}continue;
   }
  }
  canDefine=false;
 }
 for(const k of wanted)save(k,null);return result;
}
