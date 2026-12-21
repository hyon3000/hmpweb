// Loads md-reader.mjs in node with a tiny DOM stub so its renderer can be tested without a browser.
import fs from 'fs';import os from 'os';import path from 'path';import {fileURLToPath,pathToFileURL} from 'url';
const VV=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
let src=fs.readFileSync(path.join(VV,'md-reader.mjs'),'utf8');
src=src.replace(/from '(\.\/[^']+)'/g,(_,p)=>"from '"+pathToFileURL(path.join(VV,p.replace(/\?.*$/,''))).href+"'");
src+="\nexport {blocks,inl,toLines,renderBlocks,addRef,linkKind,renderInl};\n";
const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'hmp-md-'));const COPY=path.join(TMP,'md-copy.mjs');fs.writeFileSync(COPY,src);
process.on('exit',()=>{try{fs.rmSync(TMP,{recursive:true,force:true})}catch{}});
// DOM stub
const esc=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
class N{constructor(t){this.tag=t;this.ch=[];this.attrs={};this.style={};this.dataset={};this.nodeType=1;this.className='';this.listeners={}}
 append(...a){for(const x of a){if(typeof x==='string')this.ch.push(new T(x));else if(x.tag==='#frag'){this.ch.push(...x.ch);}else this.ch.push(x)}}
 replaceChildren(...a){this.ch=[];this.append(...a)}
 set textContent(v){this.ch=[new T(v)]} get textContent(){return this.ch.map(c=>c.textContent??c.data).join('')}
 setAttribute(k,v){this.attrs[k]=v} addEventListener(){} get isConnected(){return true} replaceWith(){} remove(){}
 get lastChild(){return this.ch.at(-1)||null}
 html(){if(this.tag==='#frag')return this.ch.map(c=>c.html()).join('');let a='';for(const k of['href','src','alt','title','start','width','height'])if(this[k]!==undefined&&this[k]!=='')a+=` ${k}="${esc(String(this[k]))}"`;if(this.className&&!/^md-|language/.test(this.className))a+=` class="${this.className}"`;if(this.style.textAlign)a+=` align="${this.style.textAlign}"`;
  const inner=this.ch.map(c=>c.html()).join('');if(this.tag==='img'||this.tag==='hr'||this.tag==='br'||this.tag==='input')return `<${this.tag}${a}${this.tag==='input'?' type="checkbox"'+(this.checked?' checked':'')+' disabled':''} />`;return `<${this.tag}${a}>${inner}</${this.tag}>`}}
class T{constructor(d){this.data=d;this.nodeType=3}html(){return esc(this.data)} remove(){}}
globalThis.document={createElement:t=>new N(t),createTextNode:d=>new T(d),createDocumentFragment:()=>new N('#frag')};
globalThis.self=globalThis;
const m=await import(pathToFileURL(COPY).href);
export function render(md){const L=m.toLines(md);const refs=new Map();for(const l of L)if(/^ {0,3}\[/.test(l))m.addRef(refs,l.trim());
 const root=new N('div');const cx={refs,plain:false,slugFor:()=>'s',headEl:null,local:null};
 m.renderBlocks(m.blocks(L,refs,0),root,cx,false);return root.html().replace(/<\/?span[^>]*>/g,'').replace(/ class="[^"]*"/g,'')}
export {m};
