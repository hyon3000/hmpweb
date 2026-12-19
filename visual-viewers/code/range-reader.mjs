import {semanticLine,initialScope,annotatePage} from './semantic.mjs?v=206';
import {lexLine,initialState} from './lexer.mjs?v=206';
import {sniffEncoding,safeCut} from './encoding.mjs';
const CHUNK=256*1024,SEG=16*1024,MAX_MARKS=8192,MAX_PAGE=64;
export class CodeReader {
 constructor(file,lang,requested='auto'){this.file=file;this.lang=lang;this.requested=requested;this.marks=[{row:1,physical:1,segment:0,offset:0,state:initialState(),scope:initialScope()}];this.stride=128;this.ready=null;this.total=null;this.bytesRead=0;this.encoding='utf-8';this.symbols=new Map();this.symbolCount=0}
 async init(){if(!this.ready)this.ready=(async()=>{const b=new Uint8Array(await this.file.slice(0,Math.min(65536,this.file.size)).arrayBuffer());this.bytesRead+=b.length;const {encoding,bom}=sniffEncoding(b,this.requested);this.encoding=encoding;this.marks[0].offset=bom;if(encoding.startsWith('utf-16')&&(this.file.size-bom)%2)throw Error('Odd byte length for UTF-16 source');})();return this.ready;}
 find(row){let l=0,r=this.marks.length-1;while(l<r){const m=Math.ceil((l+r)/2);if(this.marks[m].row<=row)l=m;else r=m-1;}return this.marks[l]}
 remember(mark){if((mark.row-1)%this.stride||mark.row<=this.marks.at(-1).row)return;this.marks.push({...mark,state:{...mark.state}});if(this.marks.length>MAX_MARKS){this.stride*=2;this.marks=this.marks.filter(m=>(m.row-1)%this.stride===0);}}
 rememberSymbols(ds,physical){for(const d of ds){const name=d.name;let list=this.symbols.get(name)||[];if(list.some(x=>x.row===d.row&&x.col===d.col))continue;if(list.length>=16){list.shift();this.symbolCount--;}list.push({...d,line:d.line??physical});this.symbols.delete(name);this.symbols.set(name,list);this.symbolCount++;while(this.symbolCount>4096){const k=this.symbols.keys().next().value;this.symbolCount-=this.symbols.get(k).length;this.symbols.delete(k);}}}
 async *records(mark,signal){
  let offset=mark.offset,row=mark.row,physical=mark.physical,segment=mark.segment,state={...mark.state},scope=mark.scope??initialScope(),tail=new Uint8Array(0),base=offset;
  const enc=this.encoding,step=enc.startsWith('utf-16')?2:1,dec=new TextDecoder(enc,{fatal:true,ignoreBOM:true}),alt=new TextDecoder('euc-kr',{fatal:true,ignoreBOM:true}),loose=new TextDecoder(enc==='utf-8'?'windows-1252':enc,{fatal:false,ignoreBOM:true});
  while(offset<this.file.size||tail.length){signal?.throwIfAborted();const n=Math.min(CHUNK,this.file.size-offset);let b;if(n){const part=new Uint8Array(await this.file.slice(offset,offset+n).arrayBuffer());this.bytesRead+=part.length;if(!part.length)throw Error('Short source file read');if(tail.length){b=new Uint8Array(tail.length+part.length);b.set(tail);b.set(part,tail.length)}else b=part;offset+=part.length}else b=tail;
   let p=0;const eof=offset===this.file.size;
   const unit=step===1?i=>b[i]:enc==='utf-16le'?i=>i+1<b.length?(b[i]|b[i+1]<<8):-1:i=>i+1<b.length?(b[i]<<8|b[i+1]):-1;
   while(p<b.length){
    signal?.throwIfAborted();const limit=Math.min(p+SEG,b.length);let q=p;while(q<limit&&unit(q)!==10&&unit(q)!==13)q+=step;
    let e=q,eol='',cont=false;
    const c=unit(q);
    if(c===10||c===13){if(c===13&&q+step===b.length&&!eof)break;e=q+step;if(c===13&&unit(e)===10)e+=step;eol=c===13?(e===q+2*step?'\r\n':'\r'):'\n';}
    else if(q===b.length){if(!eof)break;e=q;}
    else{q=safeCut(b,p,q,enc);if(q<=p)throw Error('Invalid encoded source split');e=q;cont=true;}
    let lossy=false,text;try{text=dec.decode(b.subarray(p,q))}catch{lossy=true;text=null;if(enc==='utf-8'){try{text=alt.decode(b.subarray(p,q))}catch{}}if(text===null)text=loose.decode(b.subarray(p,q))}
    this.remember({row,physical,segment,offset:base+p,state,scope});const stateIn=state,li=lexLine(text,this.lang,state,cont);state=li.state;const sem=semanticLine(text,li.tokens,this.lang,scope,cont,row,physical);scope=sem.state;this.rememberSymbols(sem.declarations,physical);
    yield {stateIn,row,physical,segment,start:base+p,end:base+e,text,eol,lossy,continuation:cont,tokens:li.tokens,declarations:sem.declarations,scopePath:sem.scopePath};
    row++;if(cont)segment++;else{physical++;segment=0;}p=e;
   }
   tail=b.slice(p);base+=p;if(eof&&tail.length&&p===0)throw Error('Invalid source range');
  }
  this.total=row-1;
 }
 async stateAtPhysical(p,{signal}={}){await this.init();let m=this.marks[0];for(const x of this.marks){if(x.physical<=p)m=x;else break}for await(const r of this.records(m,signal)){if(r.physical===p&&r.segment===0)return r.stateIn;if(r.physical>p)break}return null}
 async tail(count=64,{signal}={}){await this.init();if(this.total==null){for await(const r of this.records(this.marks.at(-1),signal));}let c=count,r;for(;;){r=await this.range(Math.max(1,this.total-c+1),c,{signal});if(!r.rows.length||r.rows.at(-1).row>=this.total||c<=1)return r;c=Math.max(1,c>>1)}}
 async range(first,count=64,{signal}={}){await this.init();if(!Number.isSafeInteger(first)||first<1||!Number.isInteger(count)||count<1||count>MAX_PAGE)throw Error('Invalid source range');const before=this.bytesRead,rows=[];let tokenCount=0,textBytes=0;for await(const r of this.records(this.find(first),signal)){if(r.row<first)continue;if(rows.length&&(tokenCount+r.tokens.length>20000||textBytes+r.end-r.start>256*1024))break;rows.push(r);tokenCount+=r.tokens.length;textBytes+=r.end-r.start;if(rows.length===count)break;}return {rows:annotatePage(rows,this.symbols),first,total:this.total,readBytes:this.bytesRead-before,checkpoints:this.marks.length,encoding:this.encoding,start:rows[0]?.start??this.file.size,end:rows.at(-1)?.end??this.file.size};}
}
