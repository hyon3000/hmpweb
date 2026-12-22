import {declarations,candidateVisible} from './analysis.mjs?v=8194f6b6';
import {codeOnly} from './lexer.mjs?v=54b47f9b';
import {cDeclarations} from './c-declarations.mjs?v=3b970699';
export const initialScope=()=>({blocks:[],ids:[],pending:'',pendingId:'',indent:[],pyDirectives:[],uncertain:false,carry:null});
const braceLang=new Set(['c','cpp','csharp','java','javascript','typescript','go','rust','php','kotlin','swift','r']);
const typeScope=new Set(['class','struct','union','enum','interface','trait','protocol']);
const pathOf=(st,py)=>py?st.indent.map(x=>x.id):[...st.ids];
function roleOf(st,py,lang){if(st.uncertain)return 'variable';if(py)return st.indent.some(x=>x.kind==='function')?'local':st.indent.some(x=>x.kind==='type')?'member':'global';if(!braceLang.has(lang))return 'variable';return st.blocks.includes('function')?'local':st.blocks.includes('type')?'member':st.blocks.every(x=>x==='namespace')?'global':'variable';}
function mayCarry(code){
 const t=code.trim();return t&&t.length<8192&&!/^#|^(?:if|else|while|for|switch|return|throw|case|break|continue|do|namespace)\b/.test(t)&&!/[;{}]\s*$/.test(t)&&/^(?:(?:const|volatile|static|extern|inline|constexpr|virtual|unsigned|signed|long|short|auto|void|bool|char|int|float|double|struct|class|enum|[A-Z]\w*|\w+_t|\w+::)\b)/.test(t);
}
function cCombined(st,code,row,lang,physical){
 const old=st.carry;
 if(!old&&!mayCarry(code))return declarations(code,[],lang); // C recognizer uses code directly
 const chunks=old?[...old.chunks,{code,row,physical}]:[{code,row,physical}],all=chunks.map(x=>x.code).join('\n');
 if(all.length>8192||chunks.length>16){st.carry=null;return cDeclarations(code);}
 let depth=0;for(const c of all){if(c==='(')depth++;else if(c===')')depth--;}
 // Hold a split signature/declaration only until a clear statement/body boundary. No unbounded carry.
 if(depth>0||mayCarry(all)&&!/[;{}]\s*$/.test(all)){st.carry={chunks};return [];}
 st.carry=null;const ds=cDeclarations(all);for(const d of ds){let p=0;for(const x of chunks){if(d.col<p+x.code.length){d.row=x.row;d.line=x.physical;d.col-=p;break;}p+=x.code.length+1;}}
 return ds;
}
export function semanticLine(text,tokens,lang,prior,continuation=false,row=0,physical=row){
 const st={blocks:[...prior.blocks],ids:[...prior.ids],pending:prior.pending,pendingId:prior.pendingId,indent:prior.indent.map(x=>({...x})),pyDirectives:(prior.pyDirectives||[]).filter(x=>prior.indent.some(i=>i.id===x.id)).map(x=>({...x,names:[...x.names]})),uncertain:prior.uncertain,carry:prior.carry??null};
 const code=codeOnly(text,tokens),py=lang==='python',isC=lang==='c'||lang==='cpp';
 if(py&&!continuation&&code.trim()){const n=(code.match(/^\s*/)?.[0]||'').replace(/\t/g,'    ').length;while(st.indent.length&&n<=st.indent.at(-1).n)st.indent.pop();}
 // Preserve declaration positions for split C/C++ signatures. A completed declaration may point to a previous indexed row.
 const ds=isC?cCombined(st,code,row,lang,physical):declarations(text,tokens,lang);
 if(py){st.pyDirectives=st.pyDirectives.filter(x=>st.indent.some(i=>i.id===x.id));const f=st.indent.filter(x=>x.kind==='function').at(-1),m=/^\s*(global|nonlocal)\s+([\w, ]+)\s*$/.exec(code);if(f&&m&&st.pyDirectives.length<128){const names=m[2].split(',').map(x=>x.trim()).filter(Boolean).slice(0,64);st.pyDirectives.push({id:f.id,kind:m[1],names});}}
 const scopePath=pathOf(st,py),fn=ds.find(d=>d.kind==='function'),type=ds.find(d=>d.kind==='type'&&typeScope.has(d.type));
 const signatureId=fn?'f'+(fn.row??row)+':'+fn.col:'';
 if(braceLang.has(lang)&&fn){st.pending='function';st.pendingId=signatureId}
 else if(braceLang.has(lang)&&type){st.pending='type';st.pendingId='t'+(type.row??row)+':'+type.col}
 else if(isC&&/^\s*namespace\b/.test(code)){st.pending='namespace';st.pendingId='n'+row}
 // Correctly classify declarations inside same-line bodies, then attach the active lexical path to references.
 const event=[];for(const d of ds){d.row??=row;d.line??=physical;event.push({col:d.row===row?d.col:-1,order:0,d})}for(const t of tokens)event.push({col:t.start,order:1,t});event.sort((a,b)=>a.col-b.col||a.order-b.order);
 for(const e of event){
  if(e.d){const d=e.d;const p=pathOf(st,py);
   if(d.kind==='macro')d.role='macro';
   else if(d.kind==='function')d.role='function';
   else if(d.kind==='type')d.role='type';
   else if(d.kind==='parameter'||d.parameter||fn&&d.row===(fn.row??row)&&d.col>fn.col&&code.indexOf('(',fn.col)<d.col&&code.indexOf(')',d.col)>=0)d.role='parameter';
   else if(/\b(?:const|constexpr|final|readonly)\b/.test(d.type)||!isC&&/\b(?:const|constexpr|final|readonly)\b/.test(code.slice(Math.max(0,code.lastIndexOf(';',d.col-1)+1),d.col)))d.role='constant';
   else d.role=roleOf(st,py,lang);
   d.scopePath=d.role==='parameter'&&signatureId?[...scopePath,signatureId]:p;
   if(lang==='bash'&&d.type==='shell local variable')d.role='local';
   if(py&&d.kind==='variable'){const f=st.indent.filter(x=>x.kind==='function').at(-1),directive=st.pyDirectives.find(x=>x.id===f?.id&&x.names.includes(d.name));if(directive?.kind==='global'){d.role='global';d.scopePath=[];}else if(directive?.kind==='nonlocal')d.role='variable';}
   continue;
  }
  const t=e.t;if(t.kind==='identifier')t.scopePath=pathOf(st,py);
  if(braceLang.has(lang)&&t.kind==='bracket'&&t.text==='{'){
   if(st.blocks.length>=128){st.uncertain=true;st.blocks=[];st.ids=[]}else{st.blocks.push(st.pending||'block');st.ids.push(st.pendingId||'b'+row+':'+t.start)}
   st.pending='';st.pendingId='';
  }else if(braceLang.has(lang)&&t.kind==='bracket'&&t.text==='}'){if(st.blocks.length){st.blocks.pop();st.ids.pop();}else st.uncertain=true;}
 }
 if(py&&!continuation){const n=(code.match(/^\s*/)?.[0]||'').replace(/\t/g,'    ').length;if(/:\s*$/.test(code)&&(fn||type))st.indent.push({n,kind:fn?'function':'type',id:fn?signatureId:'t'+row+':'+type.col});if(st.indent.length>128){st.indent=[];st.uncertain=true}}
 if(braceLang.has(lang)&&/;\s*$/.test(code)&&!code.includes('{')){st.pending='';st.pendingId='';}
 return {declarations:ds,state:st,scopePath};
}
export function annotatePage(rows,known=new Map()){
 const table=new Map(),exact=new Map();
 function add(d){const list=table.get(d.name)||[];if(!list.some(x=>x.row===d.row&&x.col===d.col&&x.kind===d.kind))list.push(d);table.set(d.name,list);exact.set(d.row+':'+d.col,d)}
 // Only pull cached candidates for identifiers on the displayed page.
 for(const r of rows)for(const t of r.tokens)if(t.kind==='identifier'&&!table.has(t.text)){for(const d of known.get(t.text)||[])add(d);}
 for(const r of rows)for(const d of r.declarations||[])add({...d,row:d.row??r.row,line:d.line??r.physical});
 for(const r of rows)for(const t of r.tokens){if(t.kind!=='identifier')continue;const d=exact.get(r.row+':'+t.start);if(d&&d.name===t.text){t.role=d.role;t.binding=d;continue;}
  const candidates=table.get(t.text);if(!candidates?.length)continue;
  // Do not guess object-member or namespace-qualified references without receiver type resolution.
  if(/(?:\.|->|::)\s*$/.test(r.text.slice(0,t.start)))continue;
  const chosen=candidateVisible(candidates,r.row,t.start,t.scopePath??r.scopePath);
  if(chosen?.role&&chosen.role!=='variable'){t.role=chosen.role;t.binding=chosen;}
 }
 return rows;
}
