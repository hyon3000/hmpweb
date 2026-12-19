import {languages} from './languages.mjs?v=206';
export const initialState=()=>({block:0,quote:'',raw:'',rawTail:'',escape:false,lineComment:false,blockTail:'',regexAllowed:true});
const identStart=c=>/[A-Za-z_$\u0080-\uffff]/.test(c||' '),identChar=c=>/[\w$\u0080-\uffff]/.test(c||' ');
const cFamily=new Set(['c','cpp']);
export function lexLine(line,lang,prior=initialState(),continuation=false){
 const cfg=languages[lang],state={...prior},tokens=[];let i=0;
 const slash=['slash','both'].includes(cfg.comment),hash=['hash','both'].includes(cfg.comment),asm=cfg.comment==='asm',js=lang==='javascript'||lang==='typescript',cpp=lang==='cpp';
 function add(start,end,kind){if(end>start)tokens.push({start,end,kind,text:line.slice(start,end)})}
 function block(start){
  if(state.blockTail==='*'&&line[i]==='/'){i++;state.block--;state.blockTail='';if(!state.block){add(start,i,'comment');return}}
  else if(state.blockTail==='/'&&cfg.nested&&line[i]==='*'){i++;state.block++;}state.blockTail='';
  while(i<line.length){if(line.startsWith('*/',i)){i+=2;if(--state.block===0)break;}else if(cfg.nested&&line.startsWith('/*',i)){state.block++;i+=2}else{if(i===line.length-1&&continuation&&['*','/'].includes(line[i]))state.blockTail=line[i];i++;}}add(start,i,'comment')
 }
 function quoted(start){const q=state.quote;if(state.escape&&i<line.length){i++;state.escape=false}while(i<line.length){if(line[i]==='\\'){if(i+1===line.length&&continuation)state.escape=true;i=Math.min(line.length,i+2);continue}if(line.startsWith(q,i)){i+=q.length;state.quote='';break}i++;}add(start,i,'string')}
 function raw(start){const prev=state.rawTail||'',joined=prev+line.slice(i),end=joined.indexOf(state.raw);if(end>=0){i+=Math.max(0,end+state.raw.length-prev.length);state.raw='';state.rawTail=''}else{i=line.length;state.rawTail=continuation?joined.slice(-(state.raw.length-1)||joined.length):''}add(start,i,'string')}
 function regex(start){let j=i+1,inClass=false,escape=false;for(;j<line.length;j++){const c=line[j];if(escape){escape=false;continue}if(c==='\\'){escape=true;continue}if(c==='[')inClass=true;else if(c===']')inClass=false;else if(c==='/'&&!inClass){j++;while(/[a-z]/i.test(line[j]||' '))j++;i=j;add(start,i,'string');state.regexAllowed=false;return true}}return false}
 while(i<line.length){let a=i,c=line[i];
  if(state.lineComment){add(a,line.length,'comment');i=line.length;break}
  if(state.block){block(a);continue}if(state.raw){raw(a);continue}if(state.quote){quoted(a);continue}
  if(cfg.paren&&c==='('){const e=line.indexOf(')',i),end=e<0?line.length:e+1;add(a,end,'comment');i=end;continue}
  if((slash&&line.startsWith('//',i))||(hash&&c==='#')||(asm&&(c===';'||c==='#'))){add(a,line.length,'comment');i=line.length;state.lineComment=continuation;break}
  if(slash&&line.startsWith('/*',i)){state.block=1;i+=2;block(a);continue}
  if(cFamily.has(lang)&&c==='#'&&!line.slice(0,i).trim()){const m=/^#\s*[A-Za-z_]\w*/.exec(line.slice(i));if(m){i+=m[0].length;add(a,i,'keyword');continue}}
  // C++ raw string prefix and Rust raw string prefix (common lexical forms).
  const rawCpp=cpp&&/^(?:u8|u|U|L)?R"([^ ()\\\t\r\n]{0,16})\(/.exec(line.slice(i));
  const rawRust=lang==='rust'&&/^(?:br|r)(#{0,32})"/.exec(line.slice(i));
  if(rawCpp||rawRust){const m=rawCpp||rawRust;state.raw=rawCpp?')'+m[1]+'"':'"'+m[1];state.rawTail='';i+=m[0].length;raw(a);continue}
  if(js&&c==='/'&&state.regexAllowed&&regex(a))continue;
  if(lang==='rust'&&c==="'"&&identStart(line[i+1])&&line[i+2]!=="'"){i++;while(identChar(line[i]))i++;add(a,i,'identifier');continue;}
  if(c==='"'||c==="'"||(cfg.backtick&&c==='\x60')){const q=cfg.triple&&line.startsWith(c.repeat(3),i)?c.repeat(3):c;state.quote=q;i+=q.length;quoted(a);state.regexAllowed=false;continue}
  if(identStart(c)||(asm&&c==='.'&&identStart(line[i+1]))){i++;while(i<line.length&&identChar(line[i]))i++;const w=line.slice(a,i),key=cfg.ignoreCase?w.toLowerCase():w;add(a,i,cfg.keywords.has(key)?'keyword':'identifier');state.regexAllowed=js&&/^(return|throw|case|delete|typeof|void|yield|await|new|in|of)$/.test(w);continue}
  if(/[0-9]/.test(c)){i++;while(i<line.length&&(/[\w.]/.test(line[i])||cpp&&line[i]==="'"&&/[0-9a-fA-F]/.test(line[i+1]||' ')))i++;add(a,i,'number');state.regexAllowed=false;continue}
  if('()[]{}'.includes(c)){i++;add(a,i,'bracket');state.regexAllowed='([{'.includes(c);continue}
  i++;while(i<line.length&&!identStart(line[i])&&!/[0-9"'\x60()\[\]{}\/#;]/.test(line[i]))i++;const plain=line.slice(a,i);add(a,i,'plain');const last=plain.trim().at(-1);if(last)state.regexAllowed=/[=,:;!?&|+*%~^<>-]/.test(last);
 }
 if(!continuation){state.lineComment=false;state.blockTail='';state.rawTail='';state.escape=false;if(state.quote.length===1&&state.quote!=='\x60'&&!/\\$/.test(line))state.quote='';}
 return {tokens,state};
}
export function codeOnly(line,tokens){let out='',p=0;for(const t of tokens)if(t.kind==='comment'||t.kind==='string'){out+=line.slice(p,t.start)+' '.repeat(t.end-t.start);p=t.end}return out+line.slice(p)}
