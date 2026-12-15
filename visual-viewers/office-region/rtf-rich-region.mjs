// Streaming RTF rich-text subset. Original bytes are read in 64 KiB blocks.
// Tables and pagination are NOT a complete RTF layout engine.
const CHUNK=65536,MAX_TEXT=8192,MAX_FONTS=1024,MAX_COLORS=4096;
const ok=(v,m)=>{if(!v)throw Error(m)};
const codepages=new Map([[437,'ibm437'],[850,'ibm850'],[874,'windows-874'],[932,'shift_jis'],[936,'gbk'],[949,'euc-kr'],[950,'big5'],[65001,'utf-8'],[10000,'macintosh'],...Array.from({length:9},(_,i)=>[1250+i,'windows-'+(1250+i)])]);
const charsetCP={77:10000,128:932,129:949,134:936,136:950,161:1253,162:1254,163:1258,177:1255,178:1256,186:1257,204:1251,222:874,238:1250};
const ignored=new Set(['stylesheet','info','pict','object','objdata','header','footer','headerl','headerr','footerl','footerr','filetbl','listtable','listoverridetable','generator','fldinst','datastore','themedata','xmlnstbl','annotation','shp','nonshppict','shppict','footnote','aftnsep','aftnsepc','pntext','listtext']);
export async function readRichRtfRange(file,first,count=64,{signal}={}){
 ok(Number.isSafeInteger(first)&&first>=1&&Number.isSafeInteger(count)&&count>=1&&count<=64,'RTF range');
 const fonts=new Map(),colors=[],warnings=new Set(),stack=[],rows=[],decoders=new Map();
 let cp=1252,defaultFont=0,state={dest:'body',font:0,cf:0,highlight:0,b:false,i:false,u:false,strike:false,script:0,fs:24,align:'left',li:0,ri:0,fi:0,sb:0,sa:0,uc:1},n=1,size=0,runs=[],seen=false,done=false,readBytes=0,mode=0,word='',num='',hex='',binary=0,fallback=0,fd=null,rgb=[null,null,null],fontName='',fontId=null,fontCP=null,fontCharset=null;
 const buf=new Uint8Array(4096);let used=0;
 const warn=s=>{if(warnings.size<32)warnings.add(s)};
 const actualCP=()=>state.dest==='font'?(fontCP??charsetCP[fontCharset]??cp):(fonts.get(state.font)?.cp??cp);
 function decoder(code){if(decoders.has(code))return decoders.get(code);if(!codepages.has(code)){warn('Unsupported code page '+code+'; Windows-1252 fallback');code=1252;if(decoders.has(code))return decoders.get(code)}let d;try{d=new TextDecoder(codepages.get(code))}catch{warn('Unavailable code page '+code+'; Windows-1252 fallback');d=new TextDecoder('windows-1252')}decoders.set(code,d);return d}
 function style(){return {b:state.b,i:state.i,u:state.u,strike:state.strike,script:state.script,fs:state.fs,font:fonts.get(state.font)?.name??'',color:colors[state.cf]??null,background:colors[state.highlight]??null}}
 function finish(kind='paragraph'){if(n>=first){rows.push({number:n,runs,align:state.align,li:state.li,ri:state.ri,fi:state.fi,sb:state.sb,sa:state.sa,kind});if(rows.length>=count)done=true}n++;runs=[];size=0}
 function add(t){if(state.dest==='skip'||done)return;if(state.dest==='font'){for(const c of t){if(c===';'){if(fontId!==null){if(!fonts.has(fontId))ok(fonts.size<MAX_FONTS,'RTF font table budget');fonts.set(fontId,{name:fontName.trim().slice(0,128),cp:fontCP??charsetCP[fontCharset]??(fontCharset===0?cp:null)});}fontName='';fontId=null;fontCP=null;fontCharset=null;}else if(fontName.length<128)fontName+=c}return}if(state.dest==='color'){for(const c of t)if(c===';'){ok(colors.length<MAX_COLORS,'RTF color table budget');colors.push(rgb.every(x=>x===null)?null:'#'+rgb.map(x=>(x??0).toString(16).padStart(2,'0')).join(''));rgb=[null,null,null]}return}if(state.dest!=='body')return;
  for(let i=0;i<t.length&&!done;){let take=Math.min(t.length-i,MAX_TEXT-size);if(!take){finish('continuation');continue}if(i+take<t.length&&/^[\uD800-\uDBFF]$/.test(t[i+take-1]))take--;if(!take){finish('continuation');continue}const chunk=t.slice(i,i+take);i+=take;size+=chunk.length;if(n<first)continue;const st=style(),r=runs.at(-1);if(r&&Object.keys(st).every(k=>r[k]===st[k]))r.text+=chunk;else{ok(runs.length<2048,'RTF run budget');runs.push({text:chunk,...st})}}
 }
 function flush(){if(used){if(state.dest!=='skip')add(decoder(actualCP()).decode(buf.subarray(0,used)));used=0}}
 function byte(b){if(fallback){fallback--;return}if(state.dest==='skip'||done)return;buf[used++]=b;if(used===buf.length){ // Leave possible trailing DBCS/UTF-8 sequence in decoder by splitting at safe boundaries.
  // Most RTF text uses ASCII; a streaming decoder handles multi-byte sequences at the block boundary.
  if(!fd)fd=decoder(actualCP());add(fd.decode(buf,{stream:true}));used=0;
 }}
 function flushAll(){if(fd){add(fd.decode(buf.subarray(0,used),{stream:false}));used=0;fd=null}else flush()}
 function symbol(t){if(fallback){fallback--;return}flushAll();add(t)}
 function control(w,v){
  if(w==='rtf')seen=true;
  if(w==='bin'){flushAll();ok(Number.isSafeInteger(v)&&v>=0,'RTF binary length');binary=v;return}
  // Group destinations are inherited. Never allow an inner ignored group to reactivate content.
  if(state.dest==='skip')return;
  if(ignored.has(w)){flushAll();state.dest='skip';if(['pict','object','shp','footnote'].includes(w))warn(w+' layout omitted');return}
  if(w==='fonttbl'||w==='colortbl'){flushAll();state.dest=w==='fonttbl'?'font':'color';return}
  flushAll();if(state.dest==='font'){if(w==='f'&&Number.isInteger(v)){fontId=v;fontName='';fontCP=null;fontCharset=null}else if(w==='fcharset')fontCharset=v;else if(w==='cpg')fontCP=v;return}
  if(state.dest==='color'){const idx=['red','green','blue'].indexOf(w);if(idx>=0&&Number.isInteger(v))rgb[idx]=Math.max(0,Math.min(255,v));return}
  if(state.dest!=='body')return;
  if(w==='ansi')cp=1252;else if(w==='mac')cp=10000;else if(w==='pc')cp=437;else if(w==='pca')cp=850;else if(w==='ansicpg')cp=v??1252;else if(w==='deff'){defaultFont=v??0;state.font=defaultFont}else if(w==='f'&&Number.isInteger(v))state.font=v;else if(w==='cf'&&Number.isInteger(v))state.cf=v;else if(w==='highlight'&&Number.isInteger(v))state.highlight=v;
  else if(w==='par'||w==='page'||w==='row'){fallback=0;finish(w==='page'?'pageBreak':w==='row'?'tableRow':'paragraph');if(w==='row')warn('Table geometry omitted')}
  else if(w==='line')add('\n');else if(w==='tab'||w==='cell')add('\t');
  else if(Object.hasOwn({emdash:'—',endash:'–',bullet:'•',lquote:'‘',rquote:'’',ldblquote:'“',rdblquote:'”'},w))symbol({emdash:'—',endash:'–',bullet:'•',lquote:'‘',rquote:'’',ldblquote:'“',rdblquote:'”'}[w]);
  else if(['b','i','ul','strike'].includes(w))state[w==='ul'?'u':w]=v!==0;else if(w==='ulnone')state.u=false;else if(w==='super')state.script=1;else if(w==='sub')state.script=-1;else if(w==='nosupersub')state.script=0;else if(w==='fs'&&Number.isInteger(v))state.fs=Math.max(2,Math.min(400,v));
  else if(['ql','qc','qr','qj'].includes(w))state.align={ql:'left',qc:'center',qr:'right',qj:'justify'}[w];else if(['li','ri','fi','sb','sa'].includes(w)&&Number.isInteger(v))state[w]=Math.max(-14400,Math.min(14400,v));
  else if(w==='pard')Object.assign(state,{align:'left',li:0,ri:0,fi:0,sb:0,sa:0});else if(w==='plain')Object.assign(state,{font:defaultFont,cf:0,highlight:0,b:false,i:false,u:false,strike:false,script:0,fs:24});
  else if(w==='uc')state.uc=Math.max(0,Math.min(32,v??1));else if(w==='u'){fallback=0;add(String.fromCharCode((v??0)&65535));fallback=state.uc}
 }
 function consume(c){if(binary){binary--;return}if(mode===4){hex+=c;if(hex.length===2){ok(/^[0-9a-f]{2}$/i.test(hex),'RTF hex');byte(parseInt(hex,16));mode=0}return}
  if(mode===1){if(/[a-z]/i.test(c)){word=c;num='';mode=2;return}mode=0;if(c==="'"){hex='';mode=4;return}if(c==='*'){flushAll();state.dest='skip';return}if(c==='~'){symbol('\u00a0');return}if(c==='-'||c==='_'){symbol(c==='_'?'\u2011':'\u00ad');return}if('\\{}'.includes(c))byte(c.charCodeAt(0));return}
  if(mode===2||mode===3){if(mode===2&&/[a-z]/i.test(c)){ok(word.length<64,'RTF control length');word+=c;return}if(/[0-9]/.test(c)||mode===2&&c==='-'){ok(num.length<16,'RTF numeric length');mode=3;num+=c;return}control(word,num?Number(num):undefined);mode=0;if(c===' ')return;if(binary){binary--;return}}
  if(c==='{'){flushAll();ok(stack.length<128,'RTF group depth');stack.push(state);state={...state}}
  else if(c==='}'){flushAll();ok(stack.length>0,'RTF group underflow');if(fallback)fallback=0;if(stack.length===1&&size&&state.dest==='body')finish();state=stack.pop()}
  else if(c==='\\')mode=1;else if(c!=='\r'&&c!=='\n')byte(c.charCodeAt(0));
 }
 for(let p=0;p<file.size&&!done;p+=CHUNK){signal?.throwIfAborted();const b=new Uint8Array(await file.slice(p,Math.min(file.size,p+CHUNK)).arrayBuffer());readBytes+=b.length;for(const v of b){consume(String.fromCharCode(v));if(done)break}}
 if(!done){if(mode===2||mode===3)control(word,num?Number(num):undefined);flushAll();ok(!binary&&!stack.length&&mode!==4&&mode!==1,'Truncated RTF');if(size)finish()}
 ok(seen,'Not an RTF document');return {rows,first,count:rows.length,bytesRead:readBytes,complete:false,warnings:[...warnings]};
}
