// Regression tests for the code viewer lexer / range reader. Run: node visual-viewers/code/tests/lexer.test.mjs
import {lexLine,initialState} from '../lexer.mjs?v=226';
import {CodeReader} from '../range-reader.mjs?v=226';
let fails=0;const ok=(c,m)=>{if(!c){fails++;console.error('FAIL',m)}};
// kinds string for a line: S=string C=comment N=number B=bracket K=keyword I=identifier .=plain
const KM={string:'S',comment:'C',number:'N',bracket:'B',keyword:'K',identifier:'I',plain:'.'};
function lex(lang,text,cont=false){let st=initialState();const out=[];for(const l of text.split('\n')){const r=lexLine(l,lang,st,cont);st=r.state;out.push(r.tokens.map(t=>KM[t.kind]||'?').join(''))}return {out,st}}
const cls=(lang,line,st=initialState())=>{const r=lexLine(line,lang,st);let s='';for(const t of r.tokens)s+=(KM[t.kind]||'?').repeat(t.end-t.start);return {s,st:r.state}};
// 1. JS nested template literals keep colouring and balance
{const a=cls('javascript','x=`a ${b?`x`:\'y\'} c`;');ok(a.s==='I.SSSSSI.SSS.SSSSSSS.'.replace(/I/,'I'),'tpl nested: '+a.s);ok(a.st.quote===''&&a.st.tpl==='','tpl closed');}
{const a=cls('javascript','`a${ {k:1}.k }b`+1');ok(a.st.quote===''&&a.st.tpl==='','braces in ${}');ok(a.s.endsWith('SS.N')||a.s.endsWith('S.N'),'after tpl: '+a.s);}
{let st=initialState();let r=lexLine('const s=`line ${x +','javascript',st);st=r.state;ok(st.tpl==='|','tpl open across lines');r=lexLine('y} tail`;','javascript',st);ok(r.state.tpl===''&&r.state.quote==='','tpl resumes');ok(r.tokens.some(t=>t.kind==='string'&&t.text.includes('tail')),'tail is string');}
// 2. Go raw string: backslash is literal
{const a=cls('go','x:=`C:\\`;y:=1');ok(a.st.quote==='','go raw backslash closes');}
// 3. bash: ${#a} and $# are not comments; single quotes have no escapes
{const a=cls('bash','echo ${#a} $# \'a\\\' b');ok(!a.s.includes('C'),'bash # not comment: '+a.s);ok(cls('bash','echo hi # c').s.endsWith('CCC'),'bash real comment');}
// 4. gcode: # is a parameter, not a comment
ok(!cls('gcode','G1 X#100 Y10').s.includes('C'),'gcode # param');
// 5. C: line comment continued by backslash-newline
{const a=lex('c','// a \\\nint x;\nint y;');ok(a.out[1]==='C'&&a.out[2].startsWith('K'),'c comment continuation: '+a.out.join('|'));}
// 6. numbers: exponent sign, ranges
ok(cls('c','1e-5').s==='NNNN','1e-5 single number: '+cls('c','1e-5').s);ok(cls('rust','0..n').s==='N..I'||cls('rust','0..n').s==='N..I'.replace('..','..'),'range');
ok(cls('c','0x1e-5').s==='NNNN.N','hex not exponent: '+cls('c','0x1e-5').s);
// 7. rust astral char literal
ok(cls('rust',"let c='😀';let d=1;").st.quote==='','rust astral char');
// 8. C# verbatim strings
{const a=lex('csharp','var s=@"C:\\dir\\";\nvar t=@"a""b\nc";x=1;');ok(a.out[0].endsWith('S.')||a.out[0].includes('S'),'verbatim line1');ok(a.st.verb===false,'verbatim closed');ok(a.out[2]==='SS.I.N.'||a.out[2].startsWith('S')&&a.out[2].endsWith('N.'),'after verbatim: '+a.out[2]);}
// 9. Java text block spanning lines
{const a=lex('java','String s = """\n  don\'t // x\n  """;\nint y;');ok(a.out[1]==='S'.repeat(0)||a.out[1]==='S','text block body is string: '+a.out[1]);ok(a.out[3].startsWith('K'),'after block');}
// 10. JS shebang; PHP attribute
ok(cls('javascript','#!/usr/bin/env node').s==='C'.repeat(19),'shebang');ok(!cls('php','#[Attr]').s.includes('C'),'php attribute');
// 11. regex scan stays fast on pathological line
{const t=performance.now();lexLine('/['.repeat(60000),'javascript');ok(performance.now()-t<500,'regex scan bounded');}
// 12. range reader: odd UTF-16 length, long runs of continuation bytes
const rd=async(bytes,enc='auto')=>{const r=new CodeReader(new File([bytes],'x.c'),'c',enc);const rows=[];let f=1;for(;;){const p=await r.range(f,64);if(!p.rows.length)break;rows.push(...p.rows);f=p.rows.at(-1).row+1}return rows};
{const b=Uint8Array.of(0xff,0xfe,104,0,105,0,0x41);const rows=await rd(b);ok(rows.length===1&&rows[0].text.startsWith('hi'),'odd utf-16 shows text');ok(rows.at(-1).end<=b.length,'row end clamped');}
{const b=new Uint8Array(70000+40000);b.fill(0x61,0,70000);b.fill(0x80,70000);const rows=await rd(b);ok(rows.reduce((n,r)=>n+r.text.length,0)>=100000-1,'continuation bytes do not throw');}
// 13. scripts, esoteric and extra languages
{const k=(l,t,st)=>lexLine(t,l,st||initialState()).tokens;
 ok(k('batch','rem hello')[0].kind==='comment'&&k('batch','  :: x').at(-1).kind==='comment','batch REM and :: comments');
 ok(k('powershell','$a = 1 # c').at(-1).kind==='comment','powershell # comment');
 {const s1=lexLine('<# start','powershell',initialState());ok(s1.state.gb==='#>'&&lexLine('end #> x','powershell',s1.state).state.gb==='','powershell <# #> block spans lines');}
 ok(k('vbscript',"Dim x ' note").at(-1).kind==='comment'&&k('vbscript','dim y')[0].kind==='keyword','vbscript apostrophe comment, case-insensitive keywords');
 ok(k('haskell','f x -- c').at(-1).kind==='comment','haskell -- comment');
 ok(k('yaml','a: b#c').every(t=>t.kind!=='comment')&&k('yaml','a: b #c').at(-1).kind==='comment','yaml # needs a space before it');
 const bf=k('brainfuck','abc ++[>-<] note');ok(bf.some(t=>t.kind==='bracket')&&bf[0].kind==='comment'&&bf.at(-1).kind==='comment','brainfuck: only +-<>[].,');
 ok(k('whitespace',' \tx')[0].text==='\u00b7\u2192','whitespace shows spaces and tabs');
 const big='+[->]'.repeat(2e6);const t0=Date.now();const r=lexLine(big,'brainfuck',initialState(),true);ok(r.tokens.length>1&&Date.now()-t0<3000,'10 MB brainfuck line lexes fast');}
// 14. script highlighting: brainfuck bracket depth, PowerShell block comments / here-strings, batch variables
{const T=(l,t,st)=>lexLine(t,l,st||initialState());
 // brainfuck: one token per bracket, depth carried, unbalanced ] flagged
 {const r=T('brainfuck','+[>[-]<]]');const b=r.tokens.filter(t=>t.kind==='bracket');
  ok(b.length===5&&b.map(t=>t.depth).join()==='0,1,1,0,0'&&b.every(t=>t.text.length===1),'bf bracket depth: '+b.map(t=>t.depth));
  ok(b[4].unbalanced&&!b[3].unbalanced&&r.state.depth===0,'bf unbalanced ]');
  const r2=T('brainfuck','[[');ok(r2.state.depth===2,'bf open depth in state');const r3=T('brainfuck','-]',r2.state);ok(r3.tokens.at(-1).depth===1&&r3.state.depth===1,'bf depth survives next row/segment');
  ok(T('brainfuck','[[]]').tokens.length===4,'adjacent brackets are separate tokens');}
 // brainfuck pair lookup (findPair) works on single bracket tokens, also in a segmented single line
 {const {findPair}=await import('../analysis.mjs');const src='+[>+[-]<-]'+'x'.repeat(40000)+'[+]';const rd=new CodeReader(new Blob([src]),'brainfuck');
  const p=await findPair(rd,1,1);ok(p&&p.start.col===1&&p.end.row===1&&p.end.col===9,'bf findPair outer: '+JSON.stringify(p));
  const q=await findPair(rd,1,4);ok(q&&q.start.col===4&&q.end.col===6,'bf findPair inner');
  ok((await findPair(rd,1,9))?.start.col===1,'bf findPair from ]');}
 // huge single-line brainfuck stays fast and bounded: 50 MB read in 16 KB segments through the reader
 {const unit='+[->]-[<+>]';const seg=unit.repeat(Math.ceil(16384/unit.length)).slice(0,16384);let st=initialState(),mx=0,n=0;const t0=Date.now();
  for(let i=0;i<3200;i++){const r=lexLine(seg,'brainfuck',st,true);st=r.state;mx=Math.max(mx,r.tokens.length);n++}
  ok(Date.now()-t0<20000&&mx<=16384,'50 MB bf in 16 KB segments: '+(Date.now()-t0)+' ms, max tokens '+mx);ok(Number.isInteger(st.depth),'bf depth state is one integer');}
 // PowerShell
 {let r=T('powershell','a <# c1');ok(r.state.gb==='#>','ps <# opens');r=T('powershell','still comment',r.state);ok(r.tokens.length===1&&r.tokens[0].kind==='comment'&&r.state.gb==='#>','ps comment spans lines');
  r=T('powershell','end #> $x = 1',r.state);ok(r.tokens[0].kind==='comment'&&r.state.gb===''&&r.tokens.some(t=>t.text==='$x'||t.text==='x'),'ps comment ends, code resumes');
  let h=T('powershell','$s = @"');ok(h.state.here==='"'&&h.tokens.at(-1).kind==='string','here-string opens');
  h=T('powershell','# not a comment $x <# nor this',h.state);ok(h.tokens.length===1&&h.tokens[0].kind==='string'&&h.state.here==='"'&&h.state.gb==='','here-string body is string');
  h=T('powershell','"@ | Out-Null',h.state);ok(h.state.here===''&&h.tokens[0].kind==='string'&&h.tokens[0].text==='"@'&&h.tokens.length>1,'here-string closes at line start');
  let g=T('powershell',"@'");g=T('powershell',"it's \"@ inside",g.state);ok(g.state.here==="'",'single-quote here-string ignores "@');g=T('powershell',"'@",g.state);ok(g.state.here==='','single-quote here-string closes');
  ok(T('powershell','$h = @{a=1}').state.here==='','@{ is not a here-string');
  ok(T('powershell','x = @"text').state.here==='','@" followed by text on the same line is not a here-string');}
 // batch
 {const v=t=>T('batch',t).tokens.filter(x=>x.kind==='variable').map(x=>x.text);
  ok(v('echo %NAME% and %1 %~dp0 %* %%i').join('|')==='%NAME%|%1|%~dp0|%*|%%i','batch %var% %1 %~dp0 %* %%i: '+v('echo %NAME% and %1 %~dp0 %* %%i'));
  ok(v('echo !count! !a:~0,1!').join('|')==='!count!|!a:~0,1!','batch !var!');
  ok(v('echo 100% done').length===0&&v('echo hi!').length===0,'batch lone % / ! are plain');
  ok(v('rem %X%').length===0&&v(':: %X%').length===0,'batch REM / :: stay comments');
  const l=T('batch','  :loop').tokens;ok(l.some(t=>t.kind==='function'&&t.text===':loop'),'batch :label');ok(T('batch',':: c').tokens.every(t=>t.kind==='comment'),':: not a label');
  ok(T('batch','set /a n=5').tokens.some(t=>t.kind==='keyword'&&t.text==='set')&&T('batch','goto :eof').tokens.some(t=>t.text==='goto'&&t.kind==='keyword'),'batch keywords still work');}
}
if(fails){console.error(fails+' failed');process.exit(1)}console.log('lexer tests ok');
