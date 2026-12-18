// Assembly line parsing shared by the viewer and the index worker. MIT, original code (no disassembler sources used).
export const fnv=s=>{let h=0x811c9dc5;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)}return h>>>0};
export const mixScope=(scope,h)=>(Math.imul((scope^h)>>>0,0x9e3779b1)^(h>>>15))>>>0;
const isHex=c=>(c>=48&&c<=57)||(c>=65&&c<=70)||(c>=97&&c<=102);
const set=s=>new Set(s.split(' '));
const RE_OBJ_LABEL=/^([0-9a-fA-F]{4,16}) <([^>\s][^>]*)>:\s*$/;
const RE_OBJ_INS=/^\s*([0-9a-fA-F]{1,16}):[ \t](?:[0-9a-fA-F]{2}(?: [0-9a-fA-F]{2})*|[0-9a-fA-F]{4,16}(?: [0-9a-fA-F]{4,16})*)(?:[ ]*\t|[ ]*$)/;
const RE_IDA=/^\.?[A-Za-z_][\w.]*:([0-9A-F]{4,16})(?:[ \t]+|$)(?:(?:[0-9A-F]{2}[ \t])+[ \t]*)?/;
const RE_LST=/^\s*\d+[ \t]+([0-9A-F]{8})[ \t]+(?:[0-9A-Fa-f\[\]()\-]+(?:<\d+>)?[ \t]+)?/;
const RE_LABEL=/^([A-Za-z_.$?@][\w.$?@]*|\d+)[ \t]*:(?!:)/;
const PREFIX=set('lock rep repe repne repz repnz bnd notrack data16 addr32 xacquire xrelease cs ds es fs gs ss');
export const DATA=set('db dw dd dq dt do dy dz resb resw resd resq rest reso resy resz equ ds dc dcb fcb fdb fcc rmb defb defw defs defm byte word long quad ascii asciz string space zero skip int8 int16 int32 int64 hword octa float double short');
export const DIRS=set('section segment global globl extern extrn public default bits org align alignb incbin include macro endm endmacro struc endstruc istruc iend assume end ends title page name model stack data code const cpu absolute common group label proto local if else elif endif ifdef ifndef rept irp set sect xdef xref even cnop use16 use32 equ times incdir entry bss text');
const BRANCH_ONLY=set('jmp jmpq jmpl jmpw ljmp ljmpq j jr jp b bra brl beq bne bcs bhs bcc blo bmi bpl bvs bvc bhi bls bge blt bgt ble bal bgtu bleu bltu bgeu beqz bnez blez bgez bltz bgtz bz bnz bc bnc bdnz bdz bc1t bc1f beql bnel cbz cbnz tbz tbnz dbra dbf dbt dbeq dbne dbcc dbcs dbhi dbls dbge dblt dbgt dble dbmi dbpl dbvc dbvs djnz tail xbegin bbr bbs jcxz jecxz jrcxz loop loope loopne loopz loopnz jo jno jb jnae jc jnb jae jnc je jz jne jnz jbe jna ja jnbe js jns jpe jnp jpo jl jnge jnl jng jg jnle jge jle');
const CALLS=set('call callq calll callw lcall lcallq bl blx bla bsr jsr jal bal jalr callr');
const RETS=set('ret retq retl retw retn retf lret iret iretd iretq rts rtd rte rti reti eret mret sret uret retfq sysret sysretq retaa retab');
const UNCOND=set('jmp jmpq jmpl jmpw ljmp ljmpq j jr jp b bra brl br tail');
const MNEM_ALL=set('mov lea push pop add sub mul imul div idiv inc dec xor or and not neg cmp test shl shr sar sal rol ror nop int syscall leave cld std cli sti hlt xchg movzx movsx cdq cqo cwd movsb movsw movsd movsq stosb stosd stosq lodsb lodsd scasb cmpsb sete setne cmove cmovne adc sbc bt bts btr cpuid rdtsc ud2 int3 fld fst fstp fadd fsub fmul fdiv move movea moveq clr tst addq addi subq subi cmpi cmpa lsl lsr asl asr eor ext swap pea link unlk trap exg divu divs mulu muls abcd lda ldx ldy sta stx sty tax tay txa tya txs tsx pha pla php plp inx iny dex dey ora clc sec sei clv sed brk cpx cpy bit ld ex exx ldi ldir ldd lddr cpi cpir cp cpl ccf scf halt di ei im rlca rla rrca rra rlc rl rrc rr sla sra srl res rst out mv li la lw sw lb sb lh sh lbu lhu addiu addu subu slt sltu sll srl lui ori andi xori nor mflo mfhi ldr str ldp stp ldrb strb mvn orr eon mrs msr cmn ldm stm stmfd ldmfd svc sev wfi dmb dsb isb csel cset')
;for(const s of [BRANCH_ONLY,CALLS,RETS])for(const w of s)MNEM_ALL.add(w);
const baseOf=m=>{const i=m.indexOf('.');return i>0?m.slice(0,i):m};
function codeEnd(s){
 for(let i=0;i<s.length;i++){const c=s.charCodeAt(i);
  if(c===34||c===39){const j=s.indexOf(s[i],i+1);if(j>0){i=j;continue}continue}
  if(c===59)return i;
  if(c===47&&s.charCodeAt(i+1)===47)return i;
  if(c===35&&(i===0||/\s/.test(s[i-1]))&&(i+1>=s.length||/\s/.test(s[i+1])||i===0))return i;
  if(c===64&&(i===0||/\s/.test(s[i-1]))&&(i+1>=s.length||/\s/.test(s[i+1])))return i;
  if(c===42&&i===0)return 0;
 }
 return s.length;
}
export function parseAsmLine(text){
 const r={addr:null,listing:false,labels:null,mnem:'',mAt:0,ops:'',oAt:0,proc:null,code:false,obj:false};
 if(!text)return r;
 let off=0,m;const c0=text.charCodeAt(0);
 if(isHex(c0)&&text.includes(' <')&&(m=RE_OBJ_LABEL.exec(text))){r.addr=m[1].toLowerCase();r.labels=[m[2]];r.obj=true;r.code=true;r.listing=true;r.proc={t:'obj',name:m[2]};return r}
 const ci=text.indexOf(':');
 if(ci>0&&ci<40){
  const nx=text.charCodeAt(ci+1);
  if((nx===32||nx===9)&&(m=RE_OBJ_INS.exec(text))){r.addr=m[1].toLowerCase();off=m[0].length;r.listing=true}
  else if((m=RE_IDA.exec(text))){r.addr=m[1].toLowerCase();off=m[0].length;r.listing=true}
  else if(c0<=57&&(m=RE_LST.exec(text))){r.addr=m[1].toLowerCase();off=m[0].length;r.listing=true}
 }else if(c0<=57&&ci<0&&(m=RE_LST.exec(text))){r.addr=m[1].toLowerCase();off=m[0].length;r.listing=true}
 const s=off?text.slice(off):text,ce=codeEnd(s);
 let t=ce===s.length?s:s.slice(0,ce),lead=0;
 while(lead<t.length&&(t.charCodeAt(lead)===32||t.charCodeAt(lead)===9))lead++;
 t=t.slice(lead).trimEnd();if(!t)return r;
 let base=off+lead;r.code=true;
 for(let k=0;k<4&&(m=RE_LABEL.exec(t));k++){(r.labels||(r.labels=[])).push(m[1]);const n=m[0].length;let j=n;while(j<t.length&&(t.charCodeAt(j)===32||t.charCodeAt(j)===9))j++;t=t.slice(j);base+=j;if(!t)return r}
 if(!r.labels&&off===0&&lead===0&&(m=/^([A-Za-z_][\w$.]*)(?:[ \t]+(\S.*))?$/.exec(t))){
  const w=m[1].toLowerCase(),bw=baseOf(w),n2=m[2]?baseOf(/^[\w.]*/.exec(m[2])[0].toLowerCase()):'';
  const known2=MNEM_ALL.has(n2)||DIRS.has(n2)||DATA.has(n2),flow=(BRANCH_ONLY.has(bw)||CALLS.has(bw)||RETS.has(bw)||PREFIX.has(bw))&&bw!=='loop';
  if(!DIRS.has(bw)&&!DATA.has(bw)&&!flow&&!w.startsWith('.')&&(MNEM_ALL.has(bw)?(m[2]&&known2):(!m[2]||known2))&&!/^proc$|^endp$/.test(n2)){
   r.labels=[m[1]];const j=m[1].length;let k=j;while(k<t.length&&(t.charCodeAt(k)===32||t.charCodeAt(k)===9))k++;t=t.slice(k);base+=k;if(!t)return r}
 }
 if((m=/^([A-Za-z_.$?@][\w.$?@]*)[ \t]+(proc|endp)\b/i.exec(t))){const st=m[2].toLowerCase()==='proc';r.proc={t:st?'start':'end',name:m[1]};if(st&&!(r.labels||[]).includes(m[1]))(r.labels||(r.labels=[])).push(m[1]);r.mnem=st?'proc':'endp';return r}
 if((m=/^\.?proc[ \t]+([A-Za-z_]\w*)/i.exec(t))){r.proc={t:'start',name:m[1]};r.mnem='.proc';return r}
 if(/^\.?(endproc|endfunc|cfi_endproc)\b/i.test(t)){r.proc={t:'end',name:''};r.proc.t=/cfi_endproc/i.test(t)?'cfiEnd':'end';r.mnem='.end';return r}
 if(/^\.cfi_startproc\b/.test(t)){r.proc={t:'cfiStart',name:''};r.mnem='.cfi_startproc';return r}
 if((m=/^\.type[ \t]+([^\s,]+)[ \t]*,[ \t]*[@%]?(?:function|STT_FUNC)/i.exec(t))){r.proc={t:'type',name:m[1]};r.mnem='.type';return r}
 if((m=/^\.func[ \t]+([^\s,]+)/.exec(t))){r.proc={t:'type',name:m[1]};r.mnem='.func';return r}
 if((m=/^\.size[ \t]+([^\s,]+)/.exec(t))){r.proc={t:'size',name:m[1]};r.mnem='.size';return r}
 let i=0;
 for(;;){m=/^[A-Za-z.][\w.]*/.exec(t.slice(i));if(!m)break;const w=m[0].toLowerCase();let j=i+w.length;const restIdx=t.slice(j).search(/\S/);if(PREFIX.has(w)&&restIdx>=0&&/^[A-Za-z.]/.test(t.slice(j+restIdx))&&!RE_REGLIKE.test(t.slice(j+restIdx).split(/[\s,]/)[0])){i=j+restIdx;continue}break}
 m=/^[A-Za-z.][\w.]*/.exec(t.slice(i));
 if(!m)return r;
 r.mnem=m[0].toLowerCase();r.mAt=base+i;
 const j=i+m[0].length;let k=j;while(k<t.length&&(t.charCodeAt(k)===32||t.charCodeAt(k)===9))k++;
 r.ops=t.slice(k);r.oAt=base+k;
 return r;
}
const RE_REGLIKE=/^(?:[re]?[abcd]x|[abcd][lh]|[re]?(?:si|di|bp|sp))$/i;
export const isDirective=r=>!r.mnem||r.mnem.startsWith('.')||r.mnem.startsWith('%')||DIRS.has(baseOf(r.mnem))||DATA.has(baseOf(r.mnem))||r.proc;
export const isInstruction=r=>!!r.mnem&&!isDirective(r);
const REG=/^(?:[re]?[abcd]x|[abcd][lh]|[re]?(?:si|di|bp|sp|ip)|[sd]il|[sb]pl|r(?:[89]|1[0-5])[dwb]?|[xyz]mm\d+|st\(?\d*\)?|[cdefgs]s|[xw](?:[0-9]|[12][0-9]|30|zr|sp)|sp|lr|pc|fp|ip|r(?:[0-9]|1[0-5])|a[0-7]|t[0-9]|s(?:[0-9]|1[01])|zero|ra|gp|tp|v[01]|k[01]|at|d[0-7]|hl|de|bc|af|ix|iy|cr[0-7]|ctr|lr)$/i;
export const looksLikeRegister=s=>REG.test(s);
function splitOps(ops){
 const out=[];let d=0,st=0;
 for(let i=0;i<ops.length;i++){const c=ops[i];if(c==='('||c==='['||c==='{')d++;else if(c===')'||c===']'||c==='}')d--;else if(c===','&&d===0){out.push([st,i]);st=i+1}}
 out.push([st,ops.length]);return out;
}
const TYPEWORD=/^(?:short|near|far|ptr|offset|dword|word|qword|byte|tword|flat:|\.l|\.s)[ \t]+/i;
// Describes the branch on one parsed line: {kind:'call'|'jump'|'ret', term, tgt?}. tgt.form: sym | addr | local | dyn.
export function branchOf(r){
 if(!r.mnem||r.proc)return null;
 let m=r.mnem;const base=m.replace(/\.(?:n|w|s|b|l)$/,'');
 let kind=null;
 if(RETS.has(base))kind='ret';
 else if(CALLS.has(base))kind='call';
 else if(BRANCH_ONLY.has(base))kind='jump';
 else if(/^b\.[a-z]{2,3}$/.test(base))kind='jump';
 else if(/^bl(?:eq|ne|cs|hs|cc|lo|mi|pl|vs|vc|hi|ls|ge|lt|gt|le|al)$/.test(base))kind='call';
 else if(/^(?:bne|beq)\.[a-z]$/.test(base))kind='jump';
 if(!kind)return null;
 const ops=r.ops;
 if(kind==='ret')return {kind,term:true,tgt:null};
 if(!ops)return {kind,term:false,tgt:null};
 const parts=splitOps(ops),[a0,b0]=parts[parts.length-1];
 let a=a0,b=b0;while(a<b&&/\s/.test(ops[a]))a++;while(b>a&&/\s/.test(ops[b-1]))b--;
 let piece=ops.slice(a,b);
 if(/^(?:jr|bx|br)$/.test(base)&&/^[$%]?(?:ra|lr|r31|x1|x30)$/i.test(piece))return {kind:'ret',term:true,tgt:null};
 const term=kind==='jump'&&UNCOND.has(base)&&parts.length===1;
 let strip;while((strip=TYPEWORD.exec(piece))){piece=piece.slice(strip[0].length);a+=strip[0].length}
 const mk=(form,extra)=>({kind,term:term||false,tgt:{start:r.oAt+a,end:r.oAt+a+piece.length,text:piece,form,...extra}});
 if(!piece)return {kind,term,tgt:null};
 if(piece[0]==='*'||piece[0]==='%'||piece[0]==='#'||piece.includes('[')||(piece.includes('(')&&!/^[A-Za-z_.$][\w.$@?]*\(pc\)$/i.test(piece))||/^\$[A-Za-z_]/.test(piece)&&!/^\$[0-9a-fA-F]+$/.test(piece))return mk('dyn');
 const am=/^([0-9a-fA-F]+)[ \t]*(<[^>]*>)?$/.exec(piece),lit=/^(?:0x([0-9a-fA-F]+)|\$([0-9a-fA-F]+)|([0-9][0-9a-fA-F]*)h)$/i.exec(piece);
 if(am&&(r.listing||am[2])&&(am[2]||(/\d/.test(am[1])&&(/^\d/.test(am[1])||am[1].length>=3))))return mk('addr',{hex:am[1].toLowerCase().replace(/^0+(?=.)/,''),ann:am[2]?am[2].slice(1,-1):null});
 if(lit)return mk('addr',{hex:(lit[1]||lit[2]||lit[3]).toLowerCase().replace(/^0+(?=.)/,''),ann:null});
 if((m=/^(\d+)([bfBF])$/.exec(piece)))return mk('local',{name:m[1],dir:m[2].toLowerCase()});
 if(/^@[BbFf]$/.test(piece))return mk('local',{name:'@@',dir:piece[1].toLowerCase()});
 if((m=/^([A-Za-z_.$?@][\w.$@?]*)(?:[ \t]*[+-][ \t]*[\w]+)?(?:\(pc\))?$/i.exec(piece))){
  let name=m[1];
  return {kind,term,tgt:{start:r.oAt+a,end:r.oAt+a+m[1].length,text:name,form:'sym',name}};
 }
 return mk('dyn');
}
export const stripPlt=n=>n.replace(/@(?:plt|PLT|got|GOT|gotpcrel|GOTPCREL|PLT)$/,'');
export function procIdentity(text){
 const r=parseAsmLine(text);
 return {name:(r.labels&&r.labels[0])||'',addr:r.addr};
}
export const ASM_EXTS='asm s inc nasm masm a51 lst lss disasm nas a65 z80 sx dis objdump'.split(' ');
