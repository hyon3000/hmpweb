// node visual-viewers/code/tests/sheet-date1904.test.mjs — sheet-worker.mjs dates: a Mac (date1904) workbook shows its own serials as 1904-based
// dates, and a date TYPED into a cell of such a workbook is shown (and saved) as that same date, not 1462 days (4 years) later.
// Also the 1900 system: serials before 1900-03-01 (Excel counts the non-existent 1900-02-29) and a typed early date agree.
import {zipBlob} from '../../rebuild/common/zip-writer.mjs';
let bad=0,n=0;const ok=(c,m)=>{n++;console.log((c?'ok   ':'FAIL ')+m);if(!c)bad++};
const ws=(date1904,cells)=>[
 {name:'[Content_Types].xml',data:new TextEncoder().encode('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>')},
 {name:'_rels/.rels',data:new TextEncoder().encode('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>')},
 {name:'xl/workbook.xml',data:new TextEncoder().encode(`<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr${date1904?' date1904="1"':''}/><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`)},
 {name:'xl/_rels/workbook.xml.rels',data:new TextEncoder().encode('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>')},
 {name:'xl/styles.xml',data:new TextEncoder().encode('<?xml version="1.0"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font/></fonts><fills count="1"><fill/></fills><borders count="1"><border/></borders><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14" applyNumberFormat="1"/></cellXfs></styleSheet>')},
 {name:'xl/worksheets/sheet1.xml',data:new TextEncoder().encode(`<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${cells.map((v,i)=>`<row r="${i+1}"><c r="A${i+1}" s="1"><v>${v}</v></c></row>`).join('')}</sheetData></worksheet>`)}];
// The worker module talks to `self`; run it in this process with a fake self and drive it with the same messages sheet-client sends.
const replies=new Map();globalThis.self={postMessage:m=>{if(m.id!==undefined)replies.get(m.id)?.(m)},close(){}};
await import('../../sheet-worker.mjs');
let id=0;const call=msg=>new Promise((res,rej)=>{const k=++id;replies.set(k,m=>{replies.delete(k);m.error?rej(new Error(m.error+' '+(m.detail||''))):res(m.result)});self.onmessage({data:{...msg,id:k}})});
const text=(cells,r,c)=>cells.find(x=>x[0]===r&&x[1]===c)?.[2];
for(const [d1904,serials,want] of [[true,[0,43830],['1904-01-01','2024-01-01']],[false,[1,59,61,45292],['1900-01-01','1900-02-28','1900-03-01','2024-01-01']]]){
 const file=new File([await zipBlob(ws(d1904,serials))],'t.xlsx'),label=d1904?'date1904':'1900';
 await call({t:'open',kind:'xlsx',file});await call({t:'sheet',index:0});
 let r=await call({t:'read',sheet:0,r1:1,r2:serials.length,c1:1,c2:1});
 ok(want.every((w,i)=>text(r.cells,i+1,1)===w),`${label}: stored serials show as ${want} (got ${serials.map((_,i)=>text(r.cells,i+1,1))})`);
 await call({t:'edit',changes:[[0,1,2,'2024-01-15'],[0,2,2,'1900-01-15']]});
 r=await call({t:'read',sheet:0,r1:1,r2:2,c1:2,c2:2});
 ok(text(r.cells,1,2)==='2024-01-15',`${label}: a typed date shows as typed (got ${text(r.cells,1,2)})`);
 if(!d1904)ok(text(r.cells,2,2)==='1900-01-15',`${label}: a typed early-1900 date shows as typed (got ${text(r.cells,2,2)})`);
 await call({t:'edit',clear:true});
 // TODAY() / NOW() are computed in the workbook's own date system (a 1904 workbook must not show them four years off)
 const ld=new Date(),pad=x=>String(x).padStart(2,'0'),day=ld.getFullYear()+'-'+pad(ld.getMonth()+1)+'-'+pad(ld.getDate());
 await call({t:'edit',changes:[[0,1,3,'=TODAY()'],[0,2,3,'=NOW()'],[0,3,3,'=IF(TODAY()=INT(NOW()),"same","differ")']]});
 r=await call({t:'read',sheet:0,r1:1,r2:3,c1:3,c2:3});
 ok(text(r.cells,1,3)===day,`${label}: TODAY() shows today (${day}; got ${text(r.cells,1,3)})`);
 ok(String(text(r.cells,2,3)).startsWith(day),`${label}: NOW() shows today (got ${text(r.cells,2,3)})`);
 ok(text(r.cells,3,3)==='same',`${label}: TODAY() and INT(NOW()) are the same serial (got ${text(r.cells,3,3)})`);
 await call({t:'edit',clear:true});
}
console.log(bad?bad+' of '+n+' failed':'sheet date tests ok ('+n+')');process.exit(bad?1:0);
