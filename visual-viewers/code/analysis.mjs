import {cDeclarations} from './c-declarations.mjs?v=3b970699';
import {codeOnly} from './lexer.mjs?v=54b47f9b';
// Explicit, file-local declaration candidates. Deliberately do not promise compiler-grade scope/type inference.
export function declarations(line,tokens,lang){
 const s=codeOnly(line,tokens),out=[];
 if(['c','cpp','csharp','java'].includes(lang))return cDeclarations(s);
 const add=(name,type,kind='variable')=>{if(name&&type){const token=tokens.find(t=>t.kind==='identifier'&&t.text===name);if(token)out.push({name,type:type.trim(),kind,col:token.start});}};
 const all=(re,fn)=>{for(const m of s.matchAll(re))fn(m)};
 const at=(name,type,kind,col)=>{if(tokens.some(t=>t.kind==='identifier'&&t.start===col&&t.text===name))out.push({name,type:type.trim(),kind,col})};
 function parameterList(start,end,style){if(start<0||end<=start)return;const part=s.slice(start+1,end);let pieces=[],p=0,depth=0;for(let i=0;i<part.length;i++){if('([{<'.includes(part[i]))depth++;else if(')]}>'.includes(part[i]))depth=Math.max(0,depth-1);else if(part[i]===','&&!depth){pieces.push([p,part.slice(p,i)]);p=i+1}}pieces.push([p,part.slice(p)]);
  for(const [offset,v] of pieces){let m;if(style==='go'){m=/^\s*([A-Za-z_]\w*)\s+([^=]+?)\s*$/.exec(v);if(m)at(m[1],m[2],'parameter',start+1+offset+v.indexOf(m[1]));}
   else {m=/^\s*(?:\*\*?|\.\.\.|mut\s+|var\s+|val\s+)?([A-Za-z_$][\w$]*)\s*(?::\s*([^=]+?))?\s*(?:=|$)/.exec(v);if(m)at(m[1],m[2]||'type not declared','parameter',start+1+offset+v.indexOf(m[1]));}
  }
 }

 // Typed C-family declarations (including common generics/pointers/references).
 if(['csharp','java'].includes(lang)){
  all(/(?:^|[;{}(,])\s*((?:(?:public|private|protected|static|extern|inline|virtual|override|final|readonly|volatile|constexpr|const|unsigned|signed|long|short)\s+)*)([A-Za-z_]\w*(?:(?:::|\.)[A-Za-z_]\w*)*(?:\s*<[^;{}()<>]+>)?(?:\s*\[\])?\s*[*&]*?)\s*([*&]*\s*)\b([A-Za-z_]\w*)\s*(?=[=(;,)\[>{]|$)/g,m=>{
   const type=(m[1]+m[2]+m[3]).trim();if(!/^(return|if|else|while|for|switch|case|throw|new|class|struct|namespace|using|import|public|private|protected|break|continue)$/.test(type))add(m[4],type,s.slice(m.index+m[0].length).trimStart().startsWith('(')?'function':'variable');
  });
 }
 if(['python','typescript','kotlin','swift','rust'].includes(lang)){
  all(/\b(?:let\s+(?:mut\s+)?|var\s+|val\s+|const\s+)?([A-Za-z_]\w*)\s*:\s*([&?\w.\[\]<> ,|:*]+?)(?=\s*(?:[=;,){]|$))/g,m=>add(m[1],m[2]));
 }
 if(lang==='python'){all(/^\s*([A-Za-z_]\w*)\s*=(?!=)/g,m=>add(m[1],'type not declared'));all(/\b(?:async\s+)?def\s+(\w+)\s*\([^)]*\)\s*(?:->\s*([^:]+))?:/g,m=>add(m[1],m[2]||'return type not declared','function'));}
 if(['javascript','typescript','php'].includes(lang)){
  all(/\bfunction\s+(&?\s*[A-Za-z_]\w*)\s*\([^)]*\)\s*(?::\s*([?\w|&.<>\[\]]+))?/g,m=>add(m[1].replace(/[&\s]/g,''),m[2]||'return type not declared','function'));
  all(/\b(let|const|var)\s+([A-Za-z_$][\w$]*)\s*(?=[=;])/g,m=>add(m[2],m[1]+' (type not declared)'));if(lang==='php')all(/\b(?:(int|string|float|bool|array|object|mixed)\s+)(\$\w+)/g,m=>add(m[2],m[1]));
 }
 if(lang==='go'){all(/\b(\w+)\s*:=/g,m=>add(m[1],'type inferred by Go (not resolved)'));all(/\bvar\s+(\w+)\s+([\w.\[\]*]+)\b/g,m=>add(m[1],m[2]));all(/\bfunc\s+(\w+)\s*\([^)]*\)\s*(?:([\w.\[\]*]+))?/g,m=>add(m[1],m[2]||'return type not declared','function'));}
 if(['rust','kotlin','swift'].includes(lang))all(/\b(?:let\s+(?:mut\s+)?|var\s+|val\s+)(\w+)\s*=/g,m=>add(m[1],'type inferred (not resolved)'));
 if(['rust','kotlin','swift'].includes(lang))all(/\b(?:fn|fun|func)\s+(\w+)\s*\([^)]*\)\s*(?:(?:->|:)\s*([^={;]+))?/g,m=>add(m[1],m[2]||'return type not declared','function'));
 if(lang==='ruby')all(/\bdef\s+(\w+[!?=]?)/g,m=>add(m[1],'return type not declared','function'));
 if(lang==='r')all(/\b(\w+)\s*(?:<-|=)\s*function\s*\(/g,m=>add(m[1],'return type not declared','function'));
 if(lang==='bash')all(/(?:^|\s)(?:local\s+|declare\s+|export\s+)?(\w+)=(?!=)/g,m=>add(m[1],'shell variable (type not declared)'));
 if(lang==='assembly'){all(/^\s*([A-Za-z_.$]\w*)\s*:?\s*(db|dw|dd|dq|dt|resb|resw|resd|resq|\.byte|\.word|\.long|\.quad)\b/gi,m=>add(m[1],m[2]));all(/^\s*([A-Za-z_.$]\w*)\s+proc\b/gi,m=>add(m[1],'procedure','function'));}
 for(const f of [...out].filter(d=>d.kind==='function')){const start=s.indexOf('(',f.col+f.name.length),end=start<0?-1:s.indexOf(')',start+1);if(start>=0&&end>=0&&['python','javascript','typescript','go','rust','kotlin','swift','php','r'].includes(lang))parameterList(start,end,lang==='go'?'go':'typed');}
 if(['javascript','typescript'].includes(lang)){all(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?\([^)]*\)\s*(?::\s*([^=]+))?=>/g,m=>{const col=m.index+m[0].indexOf(m[1]);at(m[1],m[2]||'return type not declared','function',col);const start=s.indexOf('(',col+m[1].length);parameterList(start,s.indexOf(')',start),'typed');});}
 if(lang==='r')all(/^\s*([A-Za-z_.][\w.]*)\s*(?:<-|=)\s*(?!function\b)/g,m=>add(m[1],'type not declared'));
 if(lang==='ruby')all(/^\s*([A-Za-z_]\w*)\s*=(?!=)/g,m=>add(m[1],'type not declared'));
 if(lang==='bash'){all(/(?:^|[;}])\s*(?:function\s+)?([A-Za-z_]\w*)\s*\(\s*\)\s*\{/g,m=>add(m[1],'shell function','function'));all(/^\s*local\s+([A-Za-z_]\w*)\s*(?:=|$)/g,m=>add(m[1],'shell local variable','variable'));}
 all(/\b(class|struct|interface|enum|trait|protocol|typealias)\s+([A-Za-z_]\w*)/g,m=>add(m[2],m[1],'type'));
 const selected=new Map();for(const d of out){const k=d.col+':'+d.name,old=selected.get(k);if(!old||d.kind==='function'||d.kind==='parameter'&&old.kind==='variable'||old.type.includes('not declared')&&!d.type.includes('not declared'))selected.set(k,d)}return [...selected.values()].sort((a,b)=>a.col-b.col);
}
const open='([{',close=')]}';
export async function findPair(reader,row,col,signal){
 await reader.init();let target=null,stack=[];
 const selected=(await reader.range(row,1,{signal})).rows[0]?.tokens.find(t=>t.kind==='bracket'&&t.start===col);
 if(!selected)return null;const forward=open.includes(selected.text);
 // Opening bracket can start at its nearest lexical checkpoint; closing bracket scans earlier nesting.
 for await(const r of reader.records(reader.find(forward?row:1),signal)){
  for(const t of r.tokens){if(t.kind!=='bracket'||forward&&(r.row<row||r.row===row&&t.start<col))continue;const ch=t.text,loc={row:r.row,col:t.start,ch};const hit=r.row===row&&t.start===col;
   if(open.includes(ch)){if(stack.length>=8192)throw Error('Bracket nesting exceeds preview budget');stack.push(loc);if(hit)target=loc;}
   else{const top=stack.at(-1);if(top?.ch===open[close.indexOf(ch)]){stack.pop();if(hit||target===top)return {start:top,end:loc};}
    else{if(hit||target)throw Error('Unmatched or mismatched bracket');stack=[];}
   }
  }
  if(r.row>row&&!target)break;
 }
 return null;
}
export function candidateVisible(candidates,row,col,path=[]){
 const visible=candidates.filter(d=>Array.isArray(d.scopePath)&&d.scopePath.length<=path.length&&d.scopePath.every((v,i)=>v===path[i])&&(d.row<row||d.row===row&&d.col<=col));
 if(!visible.length)return null;const depth=Math.max(...visible.map(d=>d.scopePath.length));const nearest=visible.filter(d=>d.scopePath.length===depth);
 // A function overload with distinct types at the same lexical scope is ambiguous.
 if(nearest.some(d=>d.kind==='function')&&new Set(nearest.map(d=>d.type)).size>1)return null;
 nearest.sort((a,b)=>b.row-a.row||b.col-a.col);return nearest[0];
}
export async function findDeclaration(reader,name,signal,context=null){
 if(!/^[\w$\u0080-\uffff]+$/.test(name))return [];
 await reader.init();const matches=[];
 for await(const r of reader.records(reader.find(1),signal)){
  // Do not retain all declarations for huge files; retain at most 64 for the queried name.
  if(!r.text.includes(name)&&!r.declarations?.some(d=>d.name===name))continue;
  for(const d of r.declarations||declarations(r.text,r.tokens,reader.lang))if(d.name===name){matches.push({...d,row:d.row??r.row,line:d.line??r.physical});if(matches.length>=64)break;}
  if(matches.length>=64)break;
 }
 if(context){const selected=candidateVisible(matches,context.row,context.col,context.path??[]);if(selected){selected.selected=true;matches.sort((a,b)=>Number(!!b.selected)-Number(!!a.selected));}}return matches;
}
