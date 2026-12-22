import {languages} from './languages.mjs?v=0a77eda3';
export const initialState=()=>({block:0,quote:'',raw:'',rawTail:'',escape:false,lineComment:false,blockTail:'',regexAllowed:true,tpl:'',verb:false,gb:'',here:'',depth:0});
// Esoteric lexers for huge single-line files: runs of the same class become one token (no per-character tokens).
function lexSpecial(line,cfg,state){const tokens=[],n=line.length;let i=0;
 if(cfg.ws){while(i<n){const a=i,sp=line[i]===' '||line[i]==='\t';if(sp){while(i<n&&(line[i]===' '||line[i]==='\t'))i++;tokens.push({start:a,end:i,kind:'keyword',text:line.slice(a,i).replace(/ /g,'\u00b7').replace(/\t/g,'\u2192')})}else{while(i<n&&line[i]!==' '&&line[i]!=='\t')i++;tokens.push({start:a,end:i,kind:'comment',text:line.slice(a,i)})}}return tokens}
 // Brainfuck: every [ and ] is its own token carrying its nesting depth (state.depth survives segments/rows, so depth
 // colouring is exact and O(1) per bracket); a ] with no open [ is flagged unbalanced. Pair lookup is findPair (click).
 const set=cfg.codeChars,kindOf=c=>set.includes(c)?(c==='['||c===']'?'bracket':'keyword'):'comment';
 while(i<n){const a=i,k=kindOf(line[i]);if(k==='bracket'){i++;const t={start:a,end:i,kind:'bracket',text:line[a]};if(cfg.bfDepth){if(t.text==='['){t.depth=state.depth++}else if(state.depth>0){t.depth=--state.depth}else{t.depth=0;t.unbalanced=true}}tokens.push(t);continue}i++;while(i<n&&kindOf(line[i])===k)i++;tokens.push({start:a,end:i,kind:k,text:line.slice(a,i)})}return tokens}
const mkStops=cfg=>{const s=new Set();for(const x of cfg.lc||[])s.add(x[0]);if(cfg.bc)s.add(cfg.bc[0][0]);for(const x of cfg.extraStops||'')s.add(x);return s.size?s:null};
// Same sets as /[A-Za-z_$\u0080-\uffff]/ and /[\w$\u0080-\uffff]/ on one UTF-16 unit, without a regex call per character.
const identStart=c=>{if(!c)return false;const x=c.charCodeAt(0);return x>=97&&x<=122||x>=65&&x<=90||x===95||x===36||x>=128},identChar=c=>{if(!c)return false;const x=c.charCodeAt(0);return x>=97&&x<=122||x>=65&&x<=90||x>=48&&x<=57||x===95||x===36||x>=128};
const cFamily=new Set(['c','cpp']);
export function lexLine(line,lang,prior=initialState(),continuation=false){
 const cfg=languages[lang],state={...prior},tokens=[];let i=0;
 if(cfg.codeChars||cfg.ws)return {tokens:lexSpecial(line,cfg,state),state};
 const stops=cfg.stops===undefined?(cfg.stops=mkStops(cfg)):cfg.stops;
 const slash=['slash','both'].includes(cfg.comment),hash=['hash','both'].includes(cfg.comment),asm=cfg.comment==='asm',js=lang==='javascript'||lang==='typescript',cpp=lang==='cpp';
 function add(start,end,kind){if(end>start)tokens.push({start,end,kind,text:line.slice(start,end)})}
 function block(start){
  if(state.blockTail==='*'&&line[i]==='/'){i++;state.block--;state.blockTail='';if(!state.block){add(start,i,'comment');return}}
  else if(state.blockTail==='/'&&cfg.nested&&line[i]==='*'){i++;state.block++;}state.blockTail='';
  while(i<line.length){if(line.startsWith('*/',i)){i+=2;if(--state.block===0)break;}else if(cfg.nested&&line.startsWith('/*',i)){state.block++;i+=2}else{if(i===line.length-1&&continuation&&['*','/'].includes(line[i]))state.blockTail=line[i];i++;}}add(start,i,'comment')
 }
 function quoted(start){const q=state.quote,noEsc=lang==='go'&&q==='\x60'||lang==='bash'&&q==="'",tpl=js&&q==='\x60';if(state.escape&&i<line.length){i++;state.escape=false}while(i<line.length){if(line[i]==='\\'&&!noEsc){if(i+1===line.length&&continuation)state.escape=true;i=Math.min(line.length,i+2);continue}if(tpl&&line[i]==='$'&&line[i+1]==='{'&&state.tpl.length<256){i+=2;state.quote='';state.tpl+='|';state.regexAllowed=true;add(start,i,'string');return true}if(line.startsWith(q,i)){i+=q.length;state.quote='';break}i++;}add(start,i,'string');return false}
 function verbatim(start){while(i<line.length){if(line[i]==='"'){if(line[i+1]==='"'){i+=2;continue}i++;state.verb=false;break}i++}add(start,i,'string')}
 function raw(start){const prev=state.rawTail||'',joined=prev+line.slice(i),end=joined.indexOf(state.raw);if(end>=0){i+=Math.max(0,end+state.raw.length-prev.length);state.raw='';state.rawTail=''}else{i=line.length;state.rawTail=continuation?joined.slice(-(state.raw.length-1)||joined.length):''}add(start,i,'string')}
 function regex(start){let j=i+1,inClass=false,escape=false;for(const lim=Math.min(line.length,i+1025);j<lim;j++){const c=line[j];if(escape){escape=false;continue}if(c==='\\'){escape=true;continue}if(c==='[')inClass=true;else if(c===']')inClass=false;else if(c==='/'&&!inClass){j++;while(/[a-z]/i.test(line[j]||' '))j++;i=j;add(start,i,'string');state.regexAllowed=false;return true}}return false}
 while(i<line.length){let a=i,c=line[i];
  if(state.lineComment){add(a,line.length,'comment');i=line.length;break}
  if(state.here){if(i===0&&line.startsWith(state.here+'@')){i=2;state.here='';add(0,2,'string')}else{add(0,line.length,'string');i=line.length}continue}
  if(state.block){block(a);continue}if(state.raw){raw(a);continue}if(state.verb){verbatim(a);continue}if(state.quote){if(!quoted(a)&&!state.quote&&state.tpl==='')state.regexAllowed=false;continue}
  if(state.gb){const e=line.indexOf(state.gb,i);if(e<0){add(a,line.length,'comment');i=line.length;break}i=e+state.gb.length;state.gb='';add(a,i,'comment');continue}
  if(cfg.bc&&line.startsWith(cfg.bc[0],i)){state.gb=cfg.bc[1];i+=cfg.bc[0].length;add(a,i,'comment');continue}
  if(cfg.lc&&cfg.lc.some(x=>line.startsWith(x,i))){add(a,line.length,'comment');i=line.length;break}
  if(cfg.paren&&c==='('){const e=line.indexOf(')',i),end=e<0?line.length:e+1;add(a,end,'comment');i=end;continue}
  if((slash&&line.startsWith('//',i))||(hash&&c==='#'&&!(lang==='bash'&&i>0&&!/[\s;&|()<>]/.test(line[i-1])||lang==='php'&&line[i+1]==='['||cfg.hashWs&&i>0&&!/\s/.test(line[i-1])))||(asm&&(c===';'||c==='#'&&lang!=='gcode'))||(js&&i===0&&line.startsWith('#!'))){add(a,line.length,'comment');i=line.length;state.lineComment=continuation||cFamily.has(lang)&&/\\$/.test(line);break}
  if(lang==='powershell'&&c==='@'&&(line[i+1]==='"'||line[i+1]==="'")&&!line.slice(i+2).trim()){state.here=line[i+1];i=line.length;add(a,i,'string');continue}
  if(lang==='batch'){let m;
   if(c==='%'&&(m=/^%(?:%[A-Za-z]|~[A-Za-z]*[0-9]|[0-9*]|[^%\s"]+%)/.exec(line.slice(i,i+130)))||c==='!'&&(m=/^![^!\s"]+!/.exec(line.slice(i,i+130)))){i+=m[0].length;add(a,i,'variable');continue}
   if(c===':'&&line[i+1]!==':'&&!line.slice(0,i).trim()&&/^:[^\s:]/.test(line.slice(i,i+2))){i++;while(i<line.length&&!/\s/.test(line[i]))i++;add(a,i,'function');continue}}
  if(slash&&line.startsWith('/*',i)){state.block=1;i+=2;block(a);continue}
  if(cFamily.has(lang)&&c==='#'&&!line.slice(0,i).trim()){const m=/^#\s*[A-Za-z_]\w*/.exec(line.slice(i));if(m){i+=m[0].length;add(a,i,'keyword');continue}}
  // C++ raw string prefix and Rust raw string prefix (common lexical forms).
  const rawCpp=cpp&&/^(?:u8|u|U|L)?R"([^ ()\\\t\r\n]{0,16})\(/.exec(line.slice(i));
  const rawRust=lang==='rust'&&/^(?:br|r)(#{0,32})"/.exec(line.slice(i));
  if(rawCpp||rawRust){const m=rawCpp||rawRust;state.raw=rawCpp?')'+m[1]+'"':'"'+m[1];state.rawTail='';i+=m[0].length;raw(a);continue}
  if(js&&c==='/'&&state.regexAllowed&&regex(a))continue;
  if(lang==='csharp'){const m=/^(?:\$@|@\$|@)"/.exec(line.slice(i,i+3));if(m){i+=m[0].length;state.verb=true;verbatim(a);state.regexAllowed=false;continue}}
  if(js&&state.tpl&&(c==='{'||c==='}')){if(c==='{')state.tpl+='{';else if(state.tpl.endsWith('{'))state.tpl=state.tpl.slice(0,-1);else{state.tpl=state.tpl.slice(0,-1);state.quote='\x60';i++;if(!quoted(a))state.regexAllowed=false;continue}}
  if(lang==='rust'&&c==="'"&&identStart(line[i+1])&&line[i+2]!=="'"&&!(/[\ud800-\udbff]/.test(line[i+1])&&line[i+3]==="'")){i++;while(identChar(line[i]))i++;add(a,i,'identifier');continue;}
  if(c==='"'||(c==="'"&&!cfg.noApos)||(cfg.backtick&&c==='\x60')){const q=cfg.triple&&line.startsWith(c.repeat(3),i)?c.repeat(3):c;state.quote=q;i+=q.length;if(!quoted(a))state.regexAllowed=false;continue}
  if(identStart(c)||(asm&&c==='.'&&identStart(line[i+1]))){i++;while(i<line.length&&identChar(line[i]))i++;const w=line.slice(a,i),key=cfg.ignoreCase?w.toLowerCase():w;add(a,i,cfg.keywords.has(key)?'keyword':'identifier');state.regexAllowed=js&&/^(return|throw|case|delete|typeof|void|yield|await|new|in|of)$/.test(w);continue}
  if(/[0-9]/.test(c)){i++;while(i<line.length){const d=line[i];if(d==='.'&&line[i+1]==='.')break;if(/[\w.]/.test(d)||cpp&&d==="'"&&/[0-9a-fA-F]/.test(line[i+1]||' ')){i++;continue}if((d==='+'||d==='-')&&/[0-9]/.test(line[i+1]||' ')&&/^[0-9_.]+[eE]$/.test(line.slice(a,i))){i++;continue}break}add(a,i,'number');state.regexAllowed=false;continue}
  if('()[]{}'.includes(c)){i++;add(a,i,'bracket');state.regexAllowed='([{'.includes(c);continue}
  i++;while(i<line.length&&!identStart(line[i])&&!/[0-9"'\x60()\[\]{}\/#;@]/.test(line[i])&&!(stops&&stops.has(line[i])))i++;const plain=line.slice(a,i);add(a,i,'plain');const last=plain.trim().at(-1);if(last)state.regexAllowed=/[=,:;!?&|+*%~^<>-]/.test(last);
 }
 if(!continuation){state.lineComment=state.lineComment&&cFamily.has(lang)&&/\\$/.test(line);state.blockTail='';state.rawTail='';state.escape=false;if(state.quote.length===1&&state.quote!=='\x60'&&!/\\$/.test(line))state.quote='';}
 return {tokens,state};
}
export function codeOnly(line,tokens){let out='',p=0;for(const t of tokens)if(t.kind==='comment'||t.kind==='string'){out+=line.slice(p,t.start)+' '.repeat(t.end-t.start);p=t.end}return out+line.slice(p)}
