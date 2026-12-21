// Bounded C/C++ declaration recognizer (also Arduino .ino). Not a C++ compiler or preprocessor.
const id=/^[A-Za-z_$][\w$]*$/,qual=new Set('const volatile static extern inline constexpr consteval constinit mutable register thread_local virtual explicit friend typename public private protected internal abstract synchronized native final readonly sealed async override unsafe signed unsigned long short'.split(' '));
const builtin=new Set('void bool char char8_t char16_t char32_t wchar_t int short long signed unsigned float double auto _Bool byte word boolean size_t ssize_t uint8_t uint16_t uint32_t uint64_t int8_t int16_t int32_t int64_t string object decimal sbyte ushort uint ulong'.split(' '));
const banned=new Set('return if else while for switch case default throw new delete class struct union enum namespace using typedef import include break continue goto static_assert sizeof alignof assert do try catch public private protected template concept requires operator co_return co_await co_yield'.split(' '));
const storage=new Set('static extern inline constexpr consteval constinit mutable register thread_local virtual explicit friend public private protected internal abstract synchronized native sealed async override unsafe'.split(' '));
function tokens(s){const re=/[A-Za-z_$][\w$]*|::|&&|\.\.\.|->|[0-9]+(?:\.[0-9]+)?|[^\s]/g,out=[];let m;while((m=re.exec(s)))out.push({v:m[0],p:m.index,e:m.index+m[0].length});return out;}
const v=(t,i)=>t[i]?.v;
function balanced(t,i,a,b){if(v(t,i)!==a)return -1;let d=0;for(let j=i;j<t.length;j++){if(v(t,j)===a)d++;if(v(t,j)===b&&!--d)return j+1;}return -1;}
function typeName(s,t,i){
 const start=i;while(qual.has(v(t,i))&&!['signed','unsigned','long','short'].includes(v(t,i)))i++;
 if(v(t,i)==='struct'||v(t,i)==='class'||v(t,i)==='enum'||v(t,i)==='union')i++;
 let b=v(t,i);if(!id.test(b||'')||banned.has(b))return null;
 if(builtin.has(b)){i++;while(builtin.has(v(t,i))&&['signed','unsigned','long','short','int','double','char'].includes(v(t,i)))i++;}
 else{
  i++;for(;;){if(v(t,i)==='<'){const end=balanced(t,i,'<','>');if(end<0)return null;i=end;}
   if(v(t,i)==='::'&&id.test(v(t,i+1)||'')){i+=2;continue;}break;}
 }
 while(['const','volatile','?'].includes(v(t,i)))i++;while(v(t,i)==='['&&v(t,i+1)===']')i+=2;
 let type=s.slice(t[start].p,t[i-1].e).trim().replace(/\s+/g,' ');if(!type)return null;
 const typeOnly=type.split(' ').filter(x=>!storage.has(x)).join(' ')||type;
 return {end:i,type:typeOnly};
}
function fmt(base,suffix){return (base+(suffix?' '+suffix:'')).trim().replace(/\s+([\[\]])/g,'$1')}
function splitTop(t,start,end){let a=[],p=start,stack=[];for(let i=start;i<end;i++){let x=v(t,i);if(['(','[','{','<'].includes(x))stack.push(x);else if([')',']','}','>'].includes(x)){const opens={')':'(',']':'[','}':'{','>':'<'};if(stack.at(-1)===opens[x])stack.pop();}else if(x===','&&!stack.length){a.push([p,i]);p=i+1;}}a.push([p,end]);return a;}
function params(s,t,a,b,depth){
 if(depth>8)return null;if(a===b)return [];
 const out=[];for(const [start,end] of splitTop(t,a,b)){
  if(end===start)return null;if(end===start+1&&['void','...'].includes(v(t,start)))continue;
  const ty=typeName(s,t,start);if(!ty)return null;
  if(ty.end===end){ // unnamed builtin or qualified/custom type in a prototype; no declaration coloring
   if(builtin.has(v(t,start))||/^[A-Z_]/.test(v(t,start)||'')||ty.type.includes('::'))continue;
   return null; // a lone lower-case identifier may be a direct initializer
  }
  const d=declarator(s,t,ty.end,ty.type,end,depth+1,true);if(!d||d.next<end&&v(t,d.next)!=='=')return null;out.push({...d.decl,kind:'parameter',parameter:true});
 }return out;
}
function declarator(s,t,i,base,end,depth=0,param=false){
 if(depth>8||i>=end)return null;
 const prefix=i;while(['*','&','&&','const','volatile'].includes(v(t,i)))i++;
 let suffix=i>prefix?s.slice(t[prefix].p,t[i-1].e).trim():'';
 // Common function pointer/reference declarator, e.g. void (*callback)(int).
 if(v(t,i)==='('&&['*','&','&&'].includes(v(t,i+1))){const a=i;let j=i+2;while(['const','volatile'].includes(v(t,j)))j++;if(!id.test(v(t,j)||'')||v(t,j+1)!==')'||v(t,j+2)!=='(')return null;const close=balanced(t,j+2,'(',')');if(close<0||close>end)return null;
  const name=t[j],type=fmt(base,s.slice(t[a].p,name.p)+s.slice(name.e,t[close-1].e));return {decl:{name:name.v,col:name.p,type,kind:'variable'},params:[],next:close};}
 if(!id.test(v(t,i)||'')||banned.has(v(t,i))||builtin.has(v(t,i)))return null;
 let name=t[i++];while(v(t,i)==='::'&&id.test(v(t,i+1)||'')){name=t[i+1];i+=2;}
 let arrays='';while(v(t,i)==='['){const a=i,close=balanced(t,i,'[',']');if(close<0||close>end)return null;arrays+=s.slice(t[a].p,t[close-1].e).trim();i=close;}
 if(v(t,i)==='('&&!param){const a=i,close=balanced(t,i,'(',')');if(close<0||close>end)return null;const pp=params(s,t,a+1,close-1,depth+1);if(pp!==null){let j=close;while(['const','volatile','noexcept','override','final'].includes(v(t,j)))j++;
   if([';','{','=',':','->'].includes(v(t,j))||j===end){let returnType=fmt(base,suffix);if(v(t,j)==='->'){const tr=typeName(s,t,j+1);if(tr){returnType=tr.type;j=tr.end;}}return {decl:{name:name.v,col:name.p,type:returnType,kind:'function'},params:pp,next:j};}
  }
  // Direct initialization: Type x(42), Type x(otherVariable) rather than function.
  i=close;
 }
 return {decl:{name:name.v,col:name.p,type:fmt(base,suffix+arrays),kind:'variable'},params:[],next:i};
}
function skipInitializer(t,i,end){let stack=[];for(;i<end;i++){const x=v(t,i);if(['(','[','{'].includes(x))stack.push(x);else if([')',']','}'].includes(x)){if(stack.length)stack.pop();else break;}else if((x===','||x===';')&&!stack.length)break;}return i;}
export function cDeclarations(s){
 if(!s.trim())return [];
 const macro=/^\s*#\s*define\s+([A-Za-z_]\w*)/.exec(s);if(macro)return [{name:macro[1],col:macro.index+macro[0].lastIndexOf(macro[1]),type:'preprocessor macro',kind:'macro'}];
 if(/^\s*#/.test(s))return [];
 const t=tokens(s),out=[],claimed=new Set();
 const add=d=>{const k=d.col+':'+d.kind;if(!claimed.has(k)){claimed.add(k);out.push(d)}};
 // Type names, forward declarations, and aliases.
 for(let i=0;i<t.length-1;i++){let x=v(t,i);if(['class','struct','union','enum'].includes(x)){let j=i+1;if(x==='enum'&&['class','struct'].includes(v(t,j)))j++;if(id.test(v(t,j)||'')&&!banned.has(v(t,j)))add({name:v(t,j),col:t[j].p,type:x,kind:'type'});}
  if(x==='using'&&id.test(v(t,i+1)||'')&&v(t,i+2)==='='){let j=i+3;while(j<t.length&&v(t,j)!==';')j++;add({name:v(t,i+1),col:t[i+1].p,type:s.slice(t[i+3]?.p??s.length,t[j]?.p??s.length).trim()||'type alias',kind:'type'});}
 }
 for(let i=0;i<t.length;i++){
  const prev=v(t,i-1);if(i&& ![';','{','}',':','('].includes(prev))continue;
  if(prev==='('&&v(t,i-2)!=='for')continue;
  const alias=v(t,i)==='typedef',start=alias?i+1:i;
  const ty=typeName(s,t,start);if(!ty)continue;
  let pos=ty.end,detected=[];
  for(let limit=0;limit<128&&pos<t.length;limit++){
   const d=declarator(s,t,pos,ty.type,t.length);if(!d)break;let j=d.next,del=v(t,j);
   if(d.decl.kind==='function'){if(alias)d.decl.kind='type';detected.push(d.decl,...d.params);break;}
   if(del==='='||del==='{'){j=skipInitializer(t,j+(del==='='?1:0),t.length);del=v(t,j);}
   if(![';',',',')'].includes(del)&&j!==t.length)break;
   if(alias)d.decl.kind='type';detected.push(d.decl);
   if(del!==',')break;pos=j+1;
  }
  for(const d of detected)add(d);
 }
 return out.sort((a,b)=>a.col-b.col);
}
