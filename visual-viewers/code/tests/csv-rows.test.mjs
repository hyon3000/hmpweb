// node visual-viewers/code/tests/csv-rows.test.mjs — office-region/csv-rows.mjs: the CSV/TSV grid reader (CsvRows) and the Ctrl+F text
// (csvSearchText) give the same cells for every encoding detectEncoding returns, every line ending, BOMs, quotes and embedded newlines.
import {detectEncoding} from '../../office-region/text-regions.mjs';
import {CsvRows,csvSearchText} from '../../office-region/csv-rows.mjs';
let bad=0,n=0;const ok=(c,m)=>{n++;if(!c){bad++;console.log('FAIL '+m)}};
let seed=7;const rnd=()=>{seed=(seed*1103515245+12345)&0x7fffffff;return seed/0x80000000},pick=a=>a[Math.floor(rnd()*a.length)];
const trim=a=>{a=a.slice();while(a.length&&a.at(-1)==='')a.pop();return a};
async function gridRows(file,sep){const g=new CsvRows(file,{sep:sep.charCodeAt(0)});await g.init();await g.count();const out=[];
 for(let r=1;r<=g.rows;r+=200){const x=await g.read(r,Math.min(g.rows,r+199),1,g.cols),m=new Map();for(const [rr,cc,t] of x.cells)(m.get(rr)||m.set(rr,[]).get(rr))[cc-1]=t;for(let rr=r;rr<=Math.min(g.rows,r+199);rr++)out.push(trim(Array.from(m.get(rr)||[],v=>v??'')))}
 return {g,out}}
async function searchRows(file,sep,chunk){let t='';for await(const u of csvSearchText(file,{sep,chunk}))t+=u.text;const r=t.split('\u0003');if(r.at(-1)==='')r.pop();return r.map(x=>trim(x.split('\u0001')))}
// reference: per-character parse of the decoded text with the documented rules
function ref(s,sep){const out=[];let row=[],f='',st=0;for(let i=0;i<s.length;i++){const c=s[i];if(st===2){if(c==='"'){if(s[i+1]==='"'){f+='"';i++}else st=4}else f+=c;continue}
 if(c===sep){row.push(f);f='';st=0}else if(c==='\n'||c==='\r'){if(c==='\r'&&s[i+1]==='\n')i++;row.push(f);out.push(trim(row));row=[];f='';st=0}else if(st===4){f+=c}else if(c==='"'&&st===0)st=2;else{st=1;f+=c}}
 if(f||row.length||st)row.push(f),out.push(trim(row));return out}
const same=(a,b)=>a.length===b.length&&a.every((x,i)=>JSON.stringify(x)===JSON.stringify(b[i]));
// 1. legacy encodings: a separator / quote / CR / LF byte is never the trail byte of a multibyte character
for(const e of ['euc-kr','shift_jis','gbk','big5','windows-1250','windows-1251','windows-1252','windows-1253','windows-1254','windows-1255','windows-1256','windows-1257','windows-1258']){
 const d=new TextDecoder(e);for(let lead=0x80;lead<=0xff;lead++)for(const t of [9,10,13,34,44]){const s=d.decode(Uint8Array.of(lead,t));ok(s.charCodeAt(s.length-1)===t,`${e} lead ${lead} swallows ${t}`)}
 if(e==='gbk')for(const t of [9,10,13,34,44])for(let b1=0x81;b1<=0xfe;b1+=5){const s=d.decode(Uint8Array.of(b1,0x30,0x81,t));ok(s.charCodeAt(s.length-1)===t,`gb18030 4-byte swallows ${t}`)}
}
// 2. legacy text end to end (label from detectEncoding)
function dbl(e,re){const d=new TextDecoder(e,{fatal:true}),m=[];for(let a=0x81;a<=0xfe;a++)for(let b=0x40;b<=0xfe;b++){try{const s=d.decode(Uint8Array.of(a,b));if(s.length===1&&re.test(s))m.push([a,b])}catch{}}return m}
function one(e,re){const d=new TextDecoder(e),m=[];for(let a=0x80;a<=0xff;a++)if(re.test(d.decode(Uint8Array.of(a))))m.push([a]);return m}
for(const [e,chars,want] of [['euc-kr',dbl('euc-kr',/[가-힣]/),'euc-kr'],['shift_jis',dbl('shift_jis',/[぀-ヿ]/),'shift_jis'],['gbk',dbl('gbk',/[一-鿿]/),'gbk'],['big5',dbl('big5',/[一-鿿]/),null],
 ['windows-1251',one('windows-1251',/[А-я]/),'windows-1251'],['windows-1252',[...one('windows-1252',/[À-ÿ]/),...Array.from({length:150},(_,i)=>[97+i%26])],'windows-1252']]){
 const b=[],word=()=>{for(let i=1+Math.floor(rnd()*4);i--;)b.push(...pick(chars))};
 for(let r=0;r<1500;r++){for(let c=0;c<5;c++){if(c)b.push(44);const k=rnd();if(k<.3){b.push(34);word();b.push(44);word();if(rnd()<.3)b.push(34,34);if(rnd()<.3)b.push(13,10);word();b.push(34)}else if(k<.9)word()}b.push(...(r%3?[13,10]:[10]))}
 const bytes=Uint8Array.from(b),file=new File([bytes],'x.csv'),label=await detectEncoding(file);
 if(want)ok(label===want,`${e}: detected ${label}`);
 const R=ref(new TextDecoder(label).decode(bytes),','),{out}=await gridRows(file,',');
 ok(same(out,R),`${e}: grid == reference`);ok(same(await searchRows(file,',',4096),R),`${e}: search == reference`);
}
// 3. UTF-8 / UTF-16 (BOM or not), every line ending, CSV and TSV: grid == search == reference, search independent of the chunk size
const W=['alpha','12.5','한글','日本語','😀','café','',' x '];
function gen(sep,eol){let s='';for(let r=0;r<1200;r++){const cs=[];for(let c=1+Math.floor(rnd()*5);c--;){const k=rnd();cs.push(k<.6?pick(W):k<.85?'"'+pick(W)+sep+pick(W)+(rnd()<.5?'""q""':'')+(rnd()<.3?pick(['\n','\r\n','\r']):'')+pick(W)+'"'+(rnd()<.05?'junk':''):k<.93?'mid"quote':'')}s+=cs.join(sep)+(eol==='mix'?pick(['\n','\r\n','\r']):eol)}return s+(rnd()<.5?'last'+sep+'row':'')}
const encs={'utf-8':s=>Buffer.from(s),'utf-8 BOM':s=>Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),Buffer.from(s)]),'utf-16le BOM':s=>Buffer.concat([Buffer.from([0xff,0xfe]),Buffer.from(s,'utf16le')]),
 'utf-16be BOM':s=>{const b=Buffer.from(s,'utf16le');for(let i=0;i<b.length;i+=2){const x=b[i];b[i]=b[i+1];b[i+1]=x}return Buffer.concat([Buffer.from([0xfe,0xff]),b])},'utf-16le no BOM':s=>Buffer.from(s,'utf16le')};
for(const [en,f] of Object.entries(encs))for(const sep of [',','\t'])for(const eol of ['\n','\r\n','\r','mix']){
 const s=gen(sep,eol),file=new File([f(s)],sep===','?'x.csv':'x.tsv'),R=ref(s,sep),{out}=await gridRows(file,sep),name=`${en} ${JSON.stringify(sep)} ${JSON.stringify(eol)}`;
 ok(same(out,R),name+': grid == reference');for(const ch of [7,4096,1<<20])ok(same(await searchRows(file,sep,ch),R),name+`: search (chunk ${ch}) == reference`);
}
// 4. a cell that starts with U+FEFF keeps it (only the file's own BOM is skipped)
{const file=new File([Buffer.from('﻿a,﻿b\n')],'x.csv'),{out}=await gridRows(file,',');ok(JSON.stringify(out)===JSON.stringify([['a','﻿b']]),'U+FEFF at the start of a cell: '+JSON.stringify(out))}
// 4b. text after a closing quote is kept (Excel / LibreOffice: "abc"def -> abcdef), grid and search agree, also across tiny chunks
{const src='"abc"def,"x""y"z,""q,"a"\n"m"n"o,k\r\n"p"""tail\r\nlast""';const want=[['abcdef','x"yz','q','a'],['mn"o','k'],['p"tail'],['last""']],file=new File([src],'x.csv');
 const {out}=await gridRows(file,',');ok(same(out,want),'grid keeps text after a closing quote: '+JSON.stringify(out));for(const ch of [1,2,3,7,1<<20])ok(same(await searchRows(file,',',ch),want),'search keeps text after a closing quote (chunk '+ch+')');
 ok(same(ref(src,','),want),'reference agrees');
 let t='';for await(const u of csvSearchText(file,{sep:','}))t+=u.text;ok(t.includes('def')&&t.includes('abcdef'),'search finds def')}
// 5. row ends split across read chunks, empty file, no final newline
{const file=new File(['a\r\n"b\r\nc"\r\nd'],'x.csv');ok(same(await searchRows(file,',',2),[['a'],['b\r\nc'],['d']]),'CRLF / quoted CRLF across 2-byte chunks');
 const e=new File([],'x.csv');ok(same(await searchRows(e,','),[]),'empty file: no rows');}
console.log(bad?`${bad} of ${n} checks FAILED`:`ok csv-rows (${n} checks)`);process.exit(bad?1:0);
