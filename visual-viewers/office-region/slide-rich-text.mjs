import {layoutOfficeMath} from './office-math.mjs';
// Bounded visible-shape DrawingML text runs. Not a full layout engine: theme,
// autofit, bullets, bidi/vertical text and complex-script metrics remain partial.
import {is,attr} from './ooxml-parts.mjs?v=328752b0';
import {EMU_PER_PX,HUNDREDTH_PT_PER_PX} from './office-units.mjs?v=effa3dc7';
import {hexColor} from './colors.mjs?v=7596fc6e';
import {EAST_ASIAN,CJK_SANS_TAIL} from './font-fallback.mjs?v=67bf10ea';
const K=EMU_PER_PX,N=(t,k)=>{const v=attr(t,null,k);return v==null?undefined:Number(v)},valid=n=>Number.isFinite(n),flag=v=>v==='1'||v==='true';
function runProps(t){const s={};for(const [k,p] of [['b','bold'],['i','italic']]){const v=attr(t,null,k);if(v!==undefined)s[p]=flag(v)}const sz=N(t,'sz');if(valid(sz)&&sz>0)s.fontSize=Math.min(200,sz/HUNDREDTH_PT_PER_PX);const u=attr(t,null,'u');if(u!==undefined)s.underline=u!=='none';const strike=attr(t,null,'strike');if(strike!==undefined)s.strike=strike!=='noStrike';const base=N(t,'baseline');if(valid(base))s.baseline=Math.max(-1,Math.min(1,base/100000));return s}
export async function readRichSlideText(pkg,part,wanted){const out=new Map();let sh=null,p=null,r=null,prop=null,text=false,space=null,group=0,chars=0,runs=0;
 await pkg.scanPart(part,t=>{
 if(t.type==='text'){if(r&&text){chars+=t.text.length;if(chars>1048576)throw Error('Visible rich text budget');r.text+=t.text}return}
 const start=t.type==='start';if(is(t,'p','grpSp')){group+=start?1:-1;return}if(group)return;
 if(is(t,'p','sp')){if(start)sh={depth:t.depth,id:null,paragraphs:[]};else if(sh&&t.depth===sh.depth){if(wanted.has(sh.id))out.set(sh.id,sh.paragraphs);sh=null;p=r=prop=null;text=false}return}
 if(!sh)return;if(start&&is(t,'p','cNvPr'))sh.id=attr(t,null,'id');if(!wanted.has(sh.id))return;
 if(is(t,'a','p')){if(start){p={depth:t.depth,runs:[],defaults:{}}}else if(p&&t.depth===p.depth){if(sh.paragraphs.length>=2048)throw Error('Visible paragraph budget');sh.paragraphs.push(p);p=r=prop=null;text=false}return}
 if(!p)return;
 if(start&&is(t,'a','pPr')){p.align=attr(t,null,'algn');for(const [k,a] of [['left','marL'],['right','marR'],['indent','indent']]){const v=N(t,a);if(valid(v))p[k]=Math.max(-2000,Math.min(2000,v/K))}}
 if(is(t,'a','lnSpc')||is(t,'a','spcBef')||is(t,'a','spcAft')){space=start?t.local:null;return}
 if(start&&space&&(is(t,'a','spcPts')||is(t,'a','spcPct'))){const v=N(t,'val');if(valid(v)){p[space]={unit:t.local==='spcPts'?'px':'ratio',value:t.local==='spcPts'?Math.max(0,v/HUNDREDTH_PT_PER_PX):Math.max(0,v/100000)}}}
 if(is(t,'a','r')||is(t,'a','fld')||is(t,'a','br')){if(start){r={depth:t.depth,text:is(t,'a','br')?'\n':'',style:{}}}else if(r&&r.depth===t.depth){if(++runs>8192)throw Error('Visible rich run budget');p.runs.push(r);r=prop=null;text=false}return}
 if(is(t,'a','defRPr')||is(t,'a','rPr')){if(start){const st=is(t,'a','defRPr')?p.defaults:r?.style;if(st){Object.assign(st,runProps(t));prop={depth:t.depth,st}}}else if(prop?.depth===t.depth)prop=null;return}
 if(start&&prop){if(is(t,'a','srgbClr')){const val=attr(t,null,'val');const h=hexColor(val);if(h)prop.st.color=h}if(is(t,'a','latin')||is(t,'a','ea')){const face=attr(t,null,'typeface');if(face&&!face.startsWith('+')){if(is(t,'a','ea'))prop.st.eastAsian=face.slice(0,128);else prop.st.family=face.slice(0,128)}}}
 if(is(t,'a','t'))text=start;
 });return out;
}
function font(ctx,s,text){const fs=Math.max(1,Math.min(200,s.fontSize??24)),family=s.eastAsian&&EAST_ASIAN.test(text)?s.eastAsian:s.family;ctx.font=`${s.italic?'italic ':''}${s.bold?'bold ':''}${fs}px ${JSON.stringify(family??'sans-serif')}, ${CJK_SANS_TAIL}`;if('letterSpacing' in ctx)ctx.letterSpacing=(Number.isFinite(s.spacing)?Math.max(-20,Math.min(50,s.spacing)):0)+'px';return fs}
const spacing=(x,fs,fallback=0)=>x?Math.min(2000,x.unit==='px'?x.value:x.value*fs):fallback;
export function layoutRichText(ctx,paragraphs,base,width){let lines=[],height=0,tokens=0,items=0;const max=Math.max(1,width);for(const p of paragraphs){const ds={...base,...p.defaults},fs=Math.max(1,Math.min(200,ds.fontSize??24)),left=p.left??0,right=p.right??0,indent=p.indent??0;let line={items:[],width:0,h:0,left:Math.max(0,left+indent),right,align:p.align??base.align};let first=true;const before=spacing(p.spcBef,fs),after=spacing(p.spcAft,fs);if(lines.length)height+=before;
 const finish=()=>{const nat=line.items.length?line.h:fs*1.18,h=spacing(p.lnSpc,nat,nat);lines.push({...line,h,nat,y:height});height+=h;first=false;line={items:[],width:0,h:0,left,right,align:p.align??base.align};if(lines.length>2048)throw Error('Visible rich layout line budget')};
 for(const r of p.runs){const st={...ds,...r.style};if(r.math){const m=layoutOfficeMath(ctx,r.math,st.fontSize??fs,st.color);if(base.wrap!==false&&line.items.length&&line.width+m.w>max-line.left-line.right)finish();line.items.push({math:m,w:m.w,fs:st.fontSize??fs,style:st});line.width+=m.w;line.h=Math.max(line.h,m.up+m.down);continue}for(const [word] of r.text.matchAll(/\n|[^\S\n]+|[^\s]+/gu)){if(++tokens>32768)throw Error('Visible rich text token budget');if(word==='\n'){finish();continue}const f=font(ctx,st,word),available=()=>Math.max(1,max-line.left-line.right);let w=ctx.measureText(word).width;
 const push=(text,w)=>{if(++items>32768)throw Error('Visible rich text item budget');line.items.push({text,w,style:st,fs:f});line.width+=w;line.h=Math.max(line.h,f*1.18)};
 if(base.wrap!==false&&line.items.length&&line.width+w>available()&&!/^\s+$/.test(word))finish();if(base.wrap!==false&&w>available()){for(const c of word){font(ctx,st,c);const cw=ctx.measureText(c).width;if(line.items.length&&line.width+cw>available())finish();push(c,cw)}}else if(!(line.items.length===0&&/^\s+$/.test(word)&&!first))push(word,w)
 }}finish();height+=after;}return {lines,height}}
export function paintRichText(ctx,paragraphs,base,x,y,w,h){const [l,t,r,b]=base.margin??[9.6,4.8,9.6,4.8],layout=layoutRichText(ctx,paragraphs,base,Math.max(1,w-l-r));let yy=y+t;if(base.anchor==='ctr')yy+=Math.max(0,(h-t-b-layout.height)/2);else if(base.anchor==='b')yy=y+h-b-layout.height;ctx.textAlign='left';ctx.textBaseline='top';for(const line of layout.lines){const top=yy+line.y+Math.max(0,line.h-(line.nat??line.h));if(top>y+h-b)break;const avail=w-l-r-line.left-line.right;let xx=x+l+line.left+(line.align==='ctr'?(avail-line.width)/2:line.align==='r'?avail-line.width:0);for(const run of line.items){if(run.math){run.math.paint(xx,top+run.math.up);ctx.textBaseline='top';xx+=run.w;continue}font(ctx,run.style,run.text);ctx.fillStyle=run.style.color??'#111';const sy=top-(run.style.baseline??0)*run.fs;ctx.fillText(run.text,xx,sy);if(run.style.underline||run.style.strike){const p=sy+run.fs*(run.style.underline ? .94 : .5);ctx.fillRect(xx,p,run.w,Math.max(1,run.fs/16))}xx+=run.w}}}
