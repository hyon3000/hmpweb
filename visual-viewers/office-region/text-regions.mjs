const CHUNK=65536,MAX_LINE=8192;
const check=(x,m)=>{if(!x)throw Error(m)};
export async function* textLines(file,{signal,start=0,encoding='utf-8'}={}){
 const dec=new TextDecoder(encoding);let buf='',lineStart=start,skip=false;
 for(let p=start;p<file.size;){signal?.throwIfAborted();const b=new Uint8Array(await file.slice(p,Math.min(p+CHUNK,file.size)).arrayBuffer());p+=b.length;const s=dec.decode(b,{stream:p<file.size});for(const c of s){if(skip){skip=false;if(c==='\n')continue;}if(c==='\r'||c==='\n'){yield {text:buf,end:true};buf='';skip=c==='\r';}else{if(buf.length+c.length>MAX_LINE){yield {text:buf,end:false};buf='';}buf+=c;}}}
 if(buf)yield {text:buf,end:true};
}
// The head of a big file may be plain ASCII while later parts hold CP949 text: sample the middle and the end as well.
async function laterEucKr(file,headLen){
 for(const at of [Math.max(headLen,Math.floor(file.size/2)),Math.max(headLen,file.size-65536)]){
  let w=new Uint8Array(await file.slice(at,Math.min(file.size,at+65536)).arrayBuffer()),i=0;
  while(i<3&&(w[i]&0xc0)===0x80)i++;w=w.subarray(i);
  try{new TextDecoder('utf-8',{fatal:true}).decode(w,{stream:true});continue}catch{}
  const t=new TextDecoder('euc-kr').decode(w.subarray(0,Math.max(0,w.length-3))),all=(t.match(/[^\x00-\x7f]/g)||[]).length,hg=(t.match(/[\uac00-\ud7a3]/g)||[]).length;
  if(all&&hg>=all*.8)return 'euc-kr';
 }
 return 'utf-8';
}
// BOM, then NUL pattern (UTF-16 without BOM), then valid UTF-8; otherwise the legacy code page whose decoded text looks most like real writing.
// ONE detector for every text path (viewer, Ctrl+F, CSV, Markdown, HTML, code editor). detectEncodingBytes works on a head sample:
//   total  size of the whole file (a head cut in the middle of a character is not an error when total > b.length)
//   allow  null = every candidate, or an array of the labels the caller can handle (e.g. the code editor cannot write Shift_JIS back)
export function detectEncodingBytes(b,{total=b.length,allow=null}={}){
 const can=e=>!allow||allow.includes(e);
 if(b[0]===255&&b[1]===254&&can('utf-16le'))return 'utf-16le';if(b[0]===254&&b[1]===255&&can('utf-16be'))return 'utf-16be';
 if(b.length>=4&&b.includes(0)){let even=0,odd=0;for(let i=0;i<b.length;i++)if(!b[i])i%2?odd++:even++;if(odd>b.length*.18&&even<b.length*.05&&can('utf-16le'))return 'utf-16le';if(even>b.length*.18&&odd<b.length*.05&&can('utf-16be'))return 'utf-16be';}
 const ok=e=>{if(!can(e))return false;try{new TextDecoder(e,{fatal:true}).decode(b,{stream:total>b.length});return true}catch{return false}};
 if(ok('utf-8'))return 'utf-8';
 let high=0,paired=0,run=0;for(let i=0;i<=b.length;i++){if(i<b.length&&b[i]>127){high++;run++}else{if(run>1)paired+=run;run=0}}
 const cjk=high>b.length*.12&&paired>=high*.6; // real CJK text has runs of high bytes; Latin accents are isolated
 const sample=b.subarray(0,Math.max(0,b.length-3)),count=(e,re)=>{const s=new TextDecoder(e).decode(sample),m=s.match(re);return {n:m?m.length:0,all:(s.match(/[^\x00-\x7f]/g)||[]).length}};
 const euc=ok('euc-kr'),hg=euc?count('euc-kr',/[가-힣]/g):null;
 // Shift_JIS kana bytes also decode as (mostly) valid Hangul, so test full-width kana first; Korean text read as Shift_JIS yields only half-width katakana.
 if(cjk&&ok('shift_jis')){const k=count('shift_jis',/[぀-ヿ]/g);if(k.n>0&&k.n>=k.all*.2)return 'shift_jis';}
 if(euc&&hg.n>=hg.all*.8)return 'euc-kr';
 // GB2312 bytes decode as half-width katakana + kanji too: this fallback needs a full-width kana (GB text has none).
 if(cjk&&ok('shift_jis')){const k=count('shift_jis',/[぀-ヿ｡-ﾟ]/g),h=count('shift_jis',/[一-鿿]/g),f=count('shift_jis',/[぀-ヿ]/g);if(f.n>0&&k.n+h.n>=k.all*.8)return 'shift_jis';}
 if(cjk){
  // Almost every Big5 byte pair is also a valid GBK pair, so "decodes cleanly" cannot tell them apart. GB2312 text never has a trail
  // byte below 0xA1; Big5 puts roughly a third of its trail bytes in 0x40-0x7E. Test the likelier of the two first.
  let pairs=0,low=0;for(let i=0;i+1<b.length;i++){const a=b[i];if(a>=0x81&&a<=0xfe){const t=b[i+1];if(t>=0x40&&t<=0xfe&&t!==0x7f){pairs++;if(t<0x7f)low++;i++}}}
  for(const e of pairs&&low/pairs>=.12?['big5','gbk']:['gbk','big5'])if(ok(e)){const h=count(e,/[一-鿿　-〿＀-￯]/g);if(h.n>=h.all*.8&&h.n>0)return e}
 }
 if(euc)return 'euc-kr';
 if(high>b.length*.25&&can('windows-1251')){const c=count('windows-1251',/[Ѐ-ӿ]/g);if(c.n>=c.all*.7)return 'windows-1251';}
 return can('windows-1252')?'windows-1252':'utf-8';
}
export async function detectEncoding(file){
 const b=new Uint8Array(await file.slice(0,65536).arrayBuffer()),e=detectEncodingBytes(b,{total:file.size});
 return e==='utf-8'&&file.size>b.length?await laterEucKr(file,b.length):e; // ASCII-only head, legacy Korean later (typical for logs)
}
// Each visible block retains at most 64 * 8192 UTF-16 chars. Long physical lines continue as blocks.
export async function readTextRange(file,first,count=64,{signal,markdown=false}={}){
 check(Number.isSafeInteger(first)&&first>=1&&Number.isSafeInteger(count)&&count>=1&&count<=64,'Text range');const encoding=await detectEncoding(file);let n=0,fence=null;const rows=[];
 for await(const x of textLines(file,{signal,encoding})){n++;let kind='text',text=x.text;const fenceBefore=fence;if(markdown){const f=/^\s{0,3}(`{3,}|~{3,})/.exec(text);if(f){const marker=f[1];if(!fence)fence=marker;else if(marker[0]===fence[0]&&marker.length>=fence.length&&/^\s{0,3}(`{3,}|~{3,})\s*$/.test(text))fence=null;kind='fence';}else if(fence)kind='code';else{const h=/^\s{0,3}(#{1,6})\s+(.+)$/.exec(text);if(h){kind='h'+h[1].length;text=h[2]}else if(/^\s*[-*+]\s+/.test(text)){kind='li';text=text.replace(/^\s*[-*+]\s+/,'')}else if(/^\s*>\s?/.test(text)){kind='quote';text=text.replace(/^\s*>\s?/,'')}}}if(n>=first)rows.push({number:n,text,kind,continuation:!x.end,...(markdown?{raw:x.text,fenceBefore}: {})});if(rows.length>=count)break;}
 return {rows,first,count:rows.length,complete:false};
}
// Streaming RTF control-word reader. Bounded state stack; no binary object execution or external content.
export async function readRtfRange(file,first,count=64,{signal}={}){
 check(Number.isSafeInteger(first)&&first>=1&&count>=1&&count<=64,'RTF range');let state={skip:false,uc:1,b:false,i:false,u:false,strike:false,script:0,fs:24,align:'left',cp:1252},stack=[],word='',mode=0,num='',hex='',fallback=0,binary=0,n=1,runs=[],size=0,rows=[],seen=false,done=false,bytesRead=0;
 const decoders=new Map();
 const dest=new Set(['fonttbl','colortbl','stylesheet','info','pict','object','objdata','header','footer','headerl','headerr','footerl','footerr','filetbl','listtable','listoverridetable','generator','fldinst','datastore','themedata','xmlnstbl']);
 function finish(){if(n>=first)rows.push({number:n,runs,align:state.align});n++;runs=[];size=0;if(rows.length>=count)done=true;}
 function add(t){if(state.skip||done)return;if(fallback){fallback--;return;}if(size+t.length>MAX_LINE){finish();if(done)return;}size+=t.length;if(n<first)return;const r=runs.at(-1),style={b:state.b,i:state.i,u:state.u,strike:state.strike,script:state.script,fs:state.fs};if(r&&Object.keys(style).every(k=>r[k]===style[k]))r.text+=t;else if(runs.length<2048)runs.push({text:t,...style});else throw Error('RTF run budget');}
 function control(w,v){if(w==='rtf')seen=true;if(dest.has(w)){state.skip=true;return}if(w==='bin'){check(Number.isSafeInteger(v)&&v>=0,'Invalid RTF binary length');binary=v;return}if(state.skip)return;if(w==='par'||w==='line'||w==='page'){if(fallback)fallback=0;finish()}else if(w==='tab')add('\t');else if(w==='emdash')add('—');else if(w==='endash')add('–');else if(w==='bullet')add('•');else if(w==='lquote')add('‘');else if(w==='rquote')add('’');else if(w==='ldblquote')add('“');else if(w==='rdblquote')add('”');else if(w==='b')state.b=v!==0;else if(w==='i')state.i=v!==0;else if(w==='ul')state.u=v!==0;else if(w==='ulnone')state.u=false;else if(w==='strike')state.strike=v!==0;else if(w==='super')state.script=1;else if(w==='sub')state.script=-1;else if(w==='nosupersub')state.script=0;else if(w==='fs'&&Number.isInteger(v))state.fs=Math.max(2,Math.min(400,v));else if(['ql','qc','qr','qj'].includes(w))state.align={ql:'left',qc:'center',qr:'right',qj:'justify'}[w];else if(w==='pard')state.align='left';else if(w==='cell')add('\t');else if(w==='row')finish();else if(w==='plain'){state.b=state.i=state.u=state.strike=false;state.script=0;state.fs=24}else if(w==='uc'){state.uc=Math.max(0,Math.min(32,v??1));}else if(w==='ansicpg'){state.cp=v??1252}else if(w==='u'){fallback=0;add(String.fromCharCode((v??0)&65535));fallback=state.uc;}}
 function decode(b){check(state.cp>=1250&&state.cp<=1258,'RTF multibyte or unsupported legacy code page; Unicode RTF is supported');let d=decoders.get(state.cp);if(!d){d=new TextDecoder('windows-'+state.cp);decoders.set(state.cp,d)}return d.decode(Uint8Array.of(b));}
 function consume(c){if(binary){binary--;return}if(mode===4){hex+=c;if(hex.length===2){check(/^[0-9a-f]{2}$/i.test(hex),'Bad RTF hex');add(decode(parseInt(hex,16)));mode=0;}return;}if(mode===1){if(/[a-z]/i.test(c)){word=c;num='';mode=2;return}mode=0;if(c==="'"){hex='';mode=4;return}if(c==='*'){state.skip=true;return}if(c==='~'){add('\u00a0');return}if(c==='-'||c==='_'){add(c==='_'?'\u2011':'\u00ad');return}if('\\{}'.includes(c))add(c);return;}
 if(mode===2||mode===3){if(mode===2&&/[a-z]/i.test(c)){check(word.length<64,'RTF word budget');word+=c;return}if(/[0-9]/.test(c)||mode===2&&c==='-'){check(num.length<16,'RTF number budget');mode=3;num+=c;return}control(word,num?Number(num):undefined);mode=0;if(c===' ')return;if(binary){binary--;return}}
 if(c==='{'){check(stack.length<128,'RTF group depth');stack.push(state);state={...state}}else if(c==='}'){check(stack.length>0,'RTF group underflow');state=stack.pop()}else if(c==='\\')mode=1;else if(c!=='\r'&&c!=='\n')add(c.charCodeAt(0)>127?decode(c.charCodeAt(0)):c);}
 for(let p=0;p<file.size&&!done;p+=CHUNK){signal?.throwIfAborted();const b=new Uint8Array(await file.slice(p,p+CHUNK).arrayBuffer());bytesRead+=b.length;for(const v of b){consume(String.fromCharCode(v));if(done)break;}}
 check(seen,'Not an RTF document');if(!done&&size)finish();return {rows,first,count:rows.length,bytesRead,complete:false};
}
