// Spreadsheet pictures: Save As writes PNG / JPEG pictures (with cell edits) into xlsx, ods, fods and (through .xlsx) xls, csv, tsv,
// and the app's own readers find the cells and pictures again. Synthetic workbooks only. Run: node test-sheet-pictures.mjs
import {deflateRawSync} from 'node:zlib';
import {deflateSync} from 'node:zlib';
import {spawnSync} from 'node:child_process';
import {mkdirSync,writeFileSync,readFileSync,existsSync,readdirSync,rmSync} from 'node:fs';
import {saveSheetFile,readSheetPictures,savePlan} from './visual-viewers/sheet-pictures.mjs?v=6f0f93f9';
import {readDirectory,readEntry} from './visual-viewers/doc-edit-zip.mjs?v=677f8fd7';
import {discoverSheets,readRegion} from './visual-viewers/office-region/xlsx-region.mjs?v=328752b0';
import {discoverOdfSheets,readOdfCells} from './visual-viewers/office-region/odf-region.mjs?v=0f4b2987';
import {crc32} from './visual-viewers/office-region/zip-build.mjs?v=36bc7e2a';

let bad=0,good=0;const check=(c,m)=>{console.log((c?'ok   ':'FAIL ')+m);if(c)good++;else bad++};
const enc=new TextEncoder(),dec=new TextDecoder();
function makeZip(files){   // [name, string|Uint8Array, store?]
 const parts=[],cds=[];let pos=0;
 for(const [name,body,store] of files){
  const data=typeof body==='string'?enc.encode(body):body,z=store?data:new Uint8Array(deflateRawSync(data)),nb=enc.encode(name),crc=crc32(data);
  const h=new Uint8Array(30+nb.length),v=new DataView(h.buffer);
  v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(8,store?0:8,true);v.setUint32(14,crc,true);v.setUint32(18,z.length,true);v.setUint32(22,data.length,true);v.setUint16(26,nb.length,true);h.set(nb,30);
  const c=new Uint8Array(46+nb.length),w=new DataView(c.buffer);
  w.setUint32(0,0x02014b50,true);w.setUint16(4,20,true);w.setUint16(6,20,true);w.setUint16(10,store?0:8,true);w.setUint32(16,crc,true);w.setUint32(20,z.length,true);w.setUint32(24,data.length,true);w.setUint16(28,nb.length,true);w.setUint32(42,pos,true);c.set(nb,46);
  parts.push(h,z);cds.push(c);pos+=h.length+z.length;
 }
 const cl=cds.reduce((n,c)=>n+c.length,0),e=new Uint8Array(22),ev=new DataView(e.buffer);
 ev.setUint32(0,0x06054b50,true);ev.setUint16(8,files.length,true);ev.setUint16(10,files.length,true);ev.setUint32(12,cl,true);ev.setUint32(16,pos,true);
 return new Blob([...parts,...cds,e]);
}
function png(w,h,[r,g,b]){
 const raw=Buffer.concat(Array.from({length:h},()=>Buffer.concat([Buffer.from([0]),Buffer.from(Array.from({length:w},()=>[r,g,b]).flat())])));
 const ch=(t,d)=>{const len=Buffer.alloc(4);len.writeUInt32BE(d.length);const td=Buffer.concat([Buffer.from(t),d]),c=Buffer.alloc(4);c.writeUInt32BE(crc32(new Uint8Array(td)));return Buffer.concat([len,td,c])};
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(w,0);ihdr.writeUInt32BE(h,4);ihdr[8]=8;ihdr[9]=2;
 return new Uint8Array(Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),ch('IHDR',ihdr),ch('IDAT',deflateSync(raw)),ch('IEND',Buffer.alloc(0))]));
}
const JPG=new Uint8Array(Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAQABgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD896KKK/1TPhwooooA/9k=','base64'));
const RED=png(40,20,[255,0,0]),GREEN=png(30,30,[0,160,0]);
const pic=(bytes,mime,w,h,at,name)=>({image:{bytes,mime,pxWidth:w,pxHeight:h,name},width:w*0.75,height:h*0.75,at:{kind:'cell',...at}});

// ---- base data: two sheets, A1:D6 text/numbers
const base=[new Map(),new Map()];
for(let r=1;r<=6;r++)for(let c=1;c<=4;c++){base[0].set(`${r}:${c}`,c===1?`s1r${r}`:String(r*10+c));base[1].set(`${r}:${c}`,c===1?`t2r${r}`:String(r*100+c))}
const L=n=>String.fromCharCode(64+n);
const xSheet=(s,extra='')=>`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><dimension ref="A1:D6"/><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="1" width="14" customWidth="1"/></cols><sheetData>`+
 Array.from({length:6},(_,i)=>`<row r="${i+1}" spans="1:4">`+Array.from({length:4},(_,j)=>{const v=base[s].get(`${i+1}:${j+1}`);return j===0?`<c r="${L(1)}${i+1}" t="inlineStr"><is><t>${v}</t></is></c>`:`<c r="${L(j+1)}${i+1}"><v>${v}</v></c>`}).join('')+`</row>`).join('')+
 `</sheetData><mergeCells count="1"><mergeCell ref="C5:D5"/></mergeCells>${extra}</worksheet>`;
const CT=(extra='')=>`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/calcChain.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml"/>${extra}</Types>`;
const REL='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rels=(list)=>`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id,t,tg])=>`<Relationship Id="${id}" Type="${REL}/${t}" Target="${tg}"/>`).join('')}</Relationships>`;
const STYLES=`<?xml version="1.0"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs></styleSheet>`;
function mkXlsx({withDrawing}){
 const files=[['[Content_Types].xml',CT(withDrawing?'<Default Extension="png" ContentType="image/png"/><Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>':'')],
  ['_rels/.rels',rels([['rId1','officeDocument','xl/workbook.xml']])],
  ['xl/workbook.xml','<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="'+REL+'"><sheets><sheet name="First" sheetId="1" r:id="rId1"/><sheet name="Second" sheetId="2" r:id="rId2"/></sheets><definedNames><definedName name="x">First!$A$1</definedName></definedNames><calcPr calcId="1"/></workbook>'],
  ['xl/_rels/workbook.xml.rels',rels([['rId1','worksheet','worksheets/sheet1.xml'],['rId2','worksheet','worksheets/sheet2.xml'],['rId3','styles','styles.xml'],['rId4','calcChain','calcChain.xml']])],
  ['xl/styles.xml',STYLES],['xl/calcChain.xml','<calcChain xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><c r="B2"/></calcChain>'],
  ['xl/worksheets/sheet1.xml',xSheet(0,'<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><pageSetup orientation="portrait"/><headerFooter><oddHeader>h</oddHeader></headerFooter>'+(withDrawing?'<drawing r:id="rId1"/>':'')+'<extLst/>')],
  ['xl/worksheets/sheet2.xml',xSheet(1,'<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>')]];
 if(withDrawing){
  files.push(['xl/worksheets/_rels/sheet1.xml.rels',rels([['rId1','drawing','../drawings/drawing1.xml']])]);
  files.push(['xl/drawings/drawing1.xml',`<?xml version="1.0"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${REL}"><xdr:oneCellAnchor><xdr:from><xdr:col>3</xdr:col><xdr:colOff>63500</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>127000</xdr:rowOff></xdr:from><xdr:ext cx="508000" cy="254000"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Old"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`]);
  files.push(['xl/drawings/_rels/drawing1.xml.rels',rels([['rId1','image','../media/image1.png']])]);
  files.push(['xl/media/image1.png',GREEN,true]);
 }
 return makeZip(files);
}
const ODF=`xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink"`;
const odsTable=(s,name,extraFrame='')=>`<table:table table:name="${name}"><table:table-column table:number-columns-repeated="4"/>`+Array.from({length:6},(_,i)=>`<table:table-row>`+Array.from({length:4},(_,j)=>{const v=base[s].get(`${i+1}:${j+1}`);const f=(i===1&&j===1&&extraFrame)?extraFrame:'';return j===0?`<table:table-cell office:value-type="string">${f}<text:p>${v}</text:p></table:table-cell>`:`<table:table-cell office:value-type="float" office:value="${v}">${f}<text:p>${v}</text:p></table:table-cell>`}).join('')+`</table:table-row>`).join('')+`<table:table-row table:number-rows-repeated="3"><table:table-cell table:number-columns-repeated="4"/></table:table-row></table:table>`;
const odsBody=(withFrame)=>odsTable(0,'First',withFrame?'<draw:frame draw:name="Old" svg:width="33pt" svg:height="17pt" svg:x="4pt" svg:y="2pt"><draw:image xlink:href="Pictures/old.png" xlink:type="simple"/></draw:frame>':'')+odsTable(1,'Second');
function mkOds(withFrame,flat){
 if(flat)return new Blob([`<?xml version="1.0"?><office:document ${ODF} office:version="1.2" office:mimetype="application/vnd.oasis.opendocument.spreadsheet"><office:body><office:spreadsheet>${odsBody(withFrame).replace(/<draw:image xlink:href="[^"]*"[^>]*\/>/,`<draw:image><office:binary-data>${Buffer.from(GREEN).toString('base64')}</office:binary-data></draw:image>`)}</office:spreadsheet></office:body></office:document>`]);
 const files=[['mimetype','application/vnd.oasis.opendocument.spreadsheet',true],['content.xml',`<?xml version="1.0"?><office:document-content ${ODF} office:version="1.2"><office:body><office:spreadsheet>${odsBody(withFrame)}</office:spreadsheet></office:body></office:document-content>`],
  ['META-INF/manifest.xml','<?xml version="1.0"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>']];
 if(withFrame){files.push(['Pictures/old.png',GREEN,true]);files[2][1]=files[2][1].replace('</manifest:manifest>','<manifest:file-entry manifest:full-path="Pictures/old.png" manifest:media-type="image/png"/></manifest:manifest>')}
 return makeZip(files);
}
const named=(blob,name)=>Object.assign(blob,{name});
async function run(file,ext,pictures,overlay,extra={}){
 const parts=[];const r=await saveSheetFile({file,ext,pictures,overlay,write:async b=>parts.push(b instanceof Blob?new Uint8Array(await b.arrayBuffer()):b),...extra});
 const out=new Blob(parts);check(out.size===r.bytes,`${ext}: bytes written (${r.bytes}) equal the size of the result`);return {out,...r};
}

// ---- readers (the app's own)
async function xlsxCells(blob){
 const list=await discoverSheets(blob),res=[];
 for(let i=0;i<list.length;i++){const m=new Map();for(const c of await readRegion(blob,{r1:1,r2:12,c1:1,c2:6},{sheetPart:list[i].sheetPart,sharedPart:list[i].sharedPart}))m.set(`${c.row}:${c.col}`,String(c.value));res.push(m)}
 return {res,list};
}
async function odsCells(blob,n){const res=[];for(let s=1;s<=n;s++){const m=new Map();for(const c of await readOdfCells(blob,s,{r1:1,r2:12,c1:1,c2:6}))m.set(`${c.row}:${c.col}`,String(c.value));res.push(m)}return res}
const near=(a,b,t=1)=>Math.abs(a-b)<=t;
function sameCells(got,want,label){let ok=true;const keys=new Set([...got.keys(),...want.keys()]);for(const k of keys)if(got.get(k)!==want.get(k)){ok=false;console.log('   differs at',k,JSON.stringify(got.get(k)),JSON.stringify(want.get(k)))}check(ok,label)}
const expected=(s,edits,odf)=>{const m=new Map(base[s]);for(const e of edits)if(e.s===s)m.set(`${e.r}:${e.c}`,odf&&e.kind==='b'?'TRUE':e.want);return m};
const EDITS=[{s:0,r:2,c:2,kind:'s',v:'Edited',want:'Edited'},{s:0,r:3,c:3,kind:'n',v:42.5,want:'42.5'},{s:0,r:9,c:2,kind:'s',v:'tail <&> "x"',want:'tail <&> "x"'},
 {s:0,r:1,c:4,kind:'f',f:'SUM(1,2)',cached:3,text:'3',want:'3'},{s:1,r:1,c:1,kind:'s',v:'second',want:'second'},{s:1,r:8,c:6,kind:'b',v:true,text:'TRUE',want:'1'}];
const PICS=[pic(RED,'image/png',40,20,{sheet:0,row:2,col:1,dx:10,dy:4},'red.png'),pic(JPG,'image/jpeg',24,16,{sheet:0,row:4,col:2,dx:0,dy:0},'blue.jpg'),pic(RED,'image/png',40,20,{sheet:1,row:1,col:3,dx:7.5,dy:3.25},'second.png')];
function checkPics(list,want,label,tol=1){
 let ok=list.length===want.length;const lines=[];
 for(const w of want){const f=list.find(p=>p.from.col===w.at.col&&p.from.row===w.at.row);const g=f&&near(f.from.dx,w.at.dx,tol)&&near(f.from.dy,w.at.dy,tol)&&near(f.width,w.width,tol)&&near(f.height,w.height,tol)&&f.mime===w.image.mime;if(!g){ok=false;lines.push(`missing/different ${JSON.stringify(w.at)} -> ${JSON.stringify(f&&{...f.from,w:f.width,h:f.height})}`)}}
 if(!ok)console.log('   ',lines.join('; '),'found',JSON.stringify(list.map(p=>[p.from,p.width,p.height])));check(ok,label)
}
// ---- structure checks
function wellFormed(xml){const st=[];for(const m of xml.matchAll(/<(\/?)([\w:.-]+)((?:\s+[\w:.-]+="[^"]*")*)\s*(\/?)>|<\?[\s\S]*?\?>|<!--[\s\S]*?-->/g)){if(!m[2])continue;if(m[4])continue;if(m[1]){if(st.pop()!==m[2])return false}else st.push(m[2])}return st.length===0}
const WS_ORDER=['sheetPr','dimension','sheetViews','sheetFormatPr','cols','sheetData','sheetCalcPr','sheetProtection','protectedRanges','scenarios','autoFilter','sortState','dataConsolidate','customSheetViews','mergeCells','phoneticPr','conditionalFormatting','dataValidations','hyperlinks','printOptions','pageMargins','pageSetup','headerFooter','rowBreaks','colBreaks','customProperties','cellWatches','ignoredErrors','smartTags','drawing','legacyDrawing','legacyDrawingHF','drawingHF','picture','oleObjects','controls','webPublishItems','tableParts','extLst'];
function topChildren(xml){const root=/<worksheet\b[^>]*>/.exec(xml);let i=root.index+root[0].length,depth=0;const out=[];for(const m of xml.slice(i).matchAll(/<(\/?)([\w:]+)[^>]*?(\/?)>/g)){if(m[1]){depth--;continue}if(depth===0)out.push(m[2].replace(/^.*:/,''));if(!m[3])depth++}return out}
async function checkXlsxPackage(blob,label){
 const d=await readDirectory(blob),get=async n=>dec.decode(await readEntry(d,n));let ok=true;const why=[];
 const ct=await get('[Content_Types].xml'),defs=new Set([...ct.matchAll(/<Default\b[^>]*Extension="([^"]+)"/g)].map(m=>m[1].toLowerCase())),ovs=new Set([...ct.matchAll(/<Override\b[^>]*PartName="([^"]+)"/g)].map(m=>m[1]));
 for(const e of d.entries){if(e.name==='[Content_Types].xml')continue;const ext=e.name.split('.').pop().toLowerCase();if(!ovs.has('/'+e.name)&&!defs.has(ext)){ok=false;why.push('no content type for '+e.name)}}
 for(const o of ovs)if(!d.byName.has(o.slice(1))){ok=false;why.push('override without part '+o)}
 for(const e of d.entries){
  if(/\.(xml|rels)$/.test(e.name)&&!/^xl\/media/.test(e.name)){const x=await get(e.name);if(!wellFormed(x)){ok=false;why.push('not well-formed '+e.name)}}
  if(!e.name.endsWith('.rels'))continue;
  const base=e.name.replace(/_rels\/([^/]*)\.rels$/,'$1'),dir=base.includes('/')?base.slice(0,base.lastIndexOf('/')+1):'';
  const x=await get(e.name),ids=new Set();
  for(const m of x.matchAll(/<Relationship\b([^>]*)>/g)){const id=/Id="([^"]+)"/.exec(m[1])[1],tg=/Target="([^"]+)"/.exec(m[1])[1];if(ids.has(id)){ok=false;why.push('duplicate '+id)}ids.add(id);if(/TargetMode="External"/.test(m[1]))continue;
   const parts=(tg.startsWith('/')?tg.slice(1):dir+tg).split('/'),st=[];for(const p of parts){if(p==='..')st.pop();else if(p&&p!=='.')st.push(p)}if(!d.byName.has(st.join('/'))){ok=false;why.push(`${e.name}: ${tg} does not resolve`)}}
 }
 for(const n of d.entries.map(e=>e.name).filter(n=>/^xl\/worksheets\/sheet\d+\.xml$/.test(n))){
  const x=await get(n),kids=topChildren(x),idx=kids.map(k=>WS_ORDER.indexOf(k));
  if(idx.some(i=>i<0)||idx.some((v,i)=>i&&v<idx[i-1])){ok=false;why.push(n+' order '+kids.join(','))}
  const dr=[...x.matchAll(/<drawing\b/g)].length;if(dr>1){ok=false;why.push(n+' has two <drawing>')}
  // every r:id used in a sheet is in its rels
  const rp=n.replace(/worksheets\//,'worksheets/_rels/')+'.rels',rx=d.byName.has(rp)?await get(rp):'';
  for(const m of x.matchAll(/\br:id="([^"]+)"/g))if(!rx.includes(`Id="${m[1]}"`)){ok=false;why.push(n+' r:id '+m[1]+' not in rels')}
 }
 for(const n of d.entries.map(e=>e.name).filter(n=>/^xl\/drawings\/drawing\d+\.xml$/.test(n))){
  const x=await get(n),ids=[...x.matchAll(/<xdr:cNvPr\b[^>]*\bid="(\d+)"/g)].map(m=>m[1]);if(new Set(ids).size!==ids.length){ok=false;why.push('duplicate shape ids in '+n)}
  const rx=await get(n.replace('drawings/','drawings/_rels/')+'.rels');for(const m of x.matchAll(/r:embed="([^"]+)"/g))if(!rx.includes(`Id="${m[1]}"`)){ok=false;why.push('embed '+m[1]+' not in rels')}
 }
 if(!ok)console.log('   ',why.join('; '));check(ok,label+': package structure (XML, schema order, relationships, content types)');
 return d;
}
async function checkOdsPackage(blob,label,flat){
 if(flat){const x=await blob.text();check(wellFormed(x),label+': fods well-formed');return}
 const d=await readDirectory(blob),get=async n=>dec.decode(await readEntry(d,n));let ok=true;const why=[];
 if(!wellFormed(await get('content.xml'))){ok=false;why.push('content.xml')}
 const mf=await get('META-INF/manifest.xml');if(!wellFormed(mf)){ok=false;why.push('manifest')}
 for(const e of d.entries)if(/^Pictures\//.test(e.name)&&!mf.includes(`full-path="${e.name}"`)){ok=false;why.push('manifest lacks '+e.name)}
 for(const m of (await get('content.xml')).matchAll(/xlink:href="(Pictures\/[^"]+)"/g))if(!d.byName.has(m[1])){ok=false;why.push('missing '+m[1])}
 check(d.entries[0].name==='mimetype'&&d.entries[0].method===0,label+': mimetype first and stored');
 if(!ok)console.log('   ',why.join('; '));check(ok,label+': package structure (XML, manifest, picture parts)');
}

// ================================================================ xlsx without a drawing
{
 const src=named(mkXlsx({withDrawing:false}),'a.xlsx');
 const r=await run(src,'xlsx',PICS,EDITS);check(r.ext==='xlsx'&&r.note===null,'xlsx: saved as xlsx, no note');
 const {res,list}=await xlsxCells(r.out);
 sameCells(res[0],expected(0,EDITS),'xlsx (no drawing): sheet 1 cells = original + edits');sameCells(res[1],expected(1,EDITS),'xlsx (no drawing): sheet 2 cells = original + edits');
 checkPics(await readSheetPictures(r.out,'xlsx',0),PICS.filter(p=>p.at.sheet===0),'xlsx (no drawing): pictures on sheet 1 at the right cell/offset/size');
 checkPics(await readSheetPictures(r.out,'xlsx',1),PICS.filter(p=>p.at.sheet===1),'xlsx (no drawing): picture on sheet 2');
 const d=await checkXlsxPackage(r.out,'xlsx (no drawing)');
 const pp=await readSheetPictures(r.out,'xlsx',0);const b0=await pp.bytes(pp[0].part);check(b0&&b0.length===RED.length&&b0.every((v,i)=>v===RED[i]),'xlsx: the PNG bytes are stored unchanged');
 const pj=pp.find(p=>p.mime==='image/jpeg'),bj=await pp.bytes(pj.part);check(bj.length===JPG.length&&bj.every((v,i)=>v===JPG[i]),'xlsx: the JPEG bytes are stored unchanged');
 check(/fullCalcOnLoad="1"/.test(dec.decode(await readEntry(d,'xl/workbook.xml'))),'xlsx: a formula edit asks for a full recalculation');
 check(!/<c r="B2"/.test(dec.decode(await readEntry(d,'xl/calcChain.xml'))),'xlsx: the stale calc chain is emptied');
 // untouched parts byte for byte
 const d0=await readDirectory(src);let same=true;for(const n of ['xl/styles.xml','_rels/.rels','xl/_rels/workbook.xml.rels']){const a=await readEntry(d0,n),b=await readEntry(d,n);if(dec.decode(a)!==dec.decode(b))same=false}check(same,'xlsx: untouched parts are unchanged');
 globalThis.__xlsxOut=r.out;
}
// ================================================================ xlsx that already has a drawing (appended to it)
{
 const src=named(mkXlsx({withDrawing:true}),'b.xlsx');
 const old=await readSheetPictures(src,'xlsx',0);check(old.length===1&&near(old[0].from.dx,5)&&near(old[0].from.dy,10)&&near(old[0].width,40)&&near(old[0].height,20),'xlsx reader: finds the picture already in the file (cell D1, offset, size)');
 const r=await run(src,'xlsx',PICS,EDITS);
 const {res}=await xlsxCells(r.out);sameCells(res[0],expected(0,EDITS),'xlsx (with drawing): sheet 1 cells');sameCells(res[1],expected(1,EDITS),'xlsx (with drawing): sheet 2 cells');
 const got=await readSheetPictures(r.out,'xlsx',0);
 check(got.length===3,'xlsx (with drawing): the old picture is kept and two are added ('+got.length+')');
 checkPics(got.filter(p=>!(p.from.col===3&&p.from.row===0)),PICS.filter(p=>p.at.sheet===0),'xlsx (with drawing): added pictures at the right cell/offset/size');
 const d=await checkXlsxPackage(r.out,'xlsx (with drawing)');
 check(d.entries.filter(e=>/^xl\/drawings\/drawing\d+\.xml$/.test(e.name)).length===2,'xlsx (with drawing): sheet 1 reuses its drawing, sheet 2 gets a new one');
 check(d.byName.has('xl/media/image1.png')&&d.entries.filter(e=>/^xl\/media\//.test(e.name)).length===4,'xlsx (with drawing): new media do not overwrite image1.png');
 globalThis.__xlsxOut2=r.out;
}
// ================================================================ xlsm / xltx keep their extension
{
 const r=await run(named(mkXlsx({withDrawing:false}),'m.xlsm'),'xlsm',[PICS[0]],[]);check(r.ext==='xlsm','xlsm: saved as xlsm');
 checkPics(await readSheetPictures(r.out,'xlsm',0),[PICS[0]],'xlsm: picture found');await checkXlsxPackage(r.out,'xlsm');
 check(savePlan('xltx').ext==='xltx','xltx: saved as xltx');
}
// ================================================================ ods
{
 for(const withFrame of [false,true]){
  const label='ods'+(withFrame?' (with a picture already)':'');const src=named(mkOds(withFrame,false),'a.ods');
  const r=await run(src,'ods',PICS,EDITS);check(r.ext==='ods'&&r.note===null,label+': saved as ods');
  const got=await odsCells(r.out,2),want0=expected(0,EDITS,1),want1=expected(1,EDITS,1);
  sameCells(got[0],want0,label+': sheet 1 cells = original + edits');sameCells(got[1],want1,label+': sheet 2 cells = original + edits');
  const p0=await readSheetPictures(r.out,'ods',0),p1=await readSheetPictures(r.out,'ods',1);
  checkPics(withFrame?p0.filter(p=>!(p.from.col===1&&p.from.row===1&&near(p.width,33))):p0,PICS.filter(p=>p.at.sheet===0),label+': pictures on sheet 1');checkPics(p1,PICS.filter(p=>p.at.sheet===1),label+': picture on sheet 2');
  if(withFrame)check(p0.length===3,label+': the picture that was there is kept');
  const b=await p0.bytes(p0.find(p=>p.mime==='image/jpeg')),pn=p0.find(p=>p.mime==='image/png'&&near(p.width,33));
  check(b.length===JPG.length&&b.every((v,i)=>v===JPG[i]),label+': JPEG bytes unchanged');
  await checkOdsPackage(r.out,label);
 }
}
// ================================================================ fods
{
 const src=named(mkOds(true,true),'a.fods');const r=await run(src,'fods',PICS,EDITS);check(r.ext==='fods','fods: saved as fods');
 const got=await odsCells(named(r.out,'x.fods'),2);sameCells(got[0],expected(0,EDITS),'fods: sheet 1 cells');sameCells(got[1],expected(1,EDITS,1),'fods: sheet 2 cells');
 const p0=await readSheetPictures(named(r.out,'x.fods'),'fods',0);check(p0.length===3,'fods: pictures found (3 on sheet 1: one old, two new)');
 checkPics(p0.filter(p=>near(p.width,33)?false:true),PICS.filter(p=>p.at.sheet===0),'fods: new pictures at the right cell/offset/size');
 const jp=p0.find(p=>p.mime==='image/jpeg');check(jp&&jp.data.length===JPG.length,'fods: JPEG embedded as binary data, unchanged');
 await checkOdsPackage(r.out,'fods',true);
}
// ================================================================ xls / csv / tsv -> xlsx (cells read through a stub that plays the sheet reader)
const grid=(s)=>({rows:6,cols:4,name:'Sheet'+(s+1)});
const readCells=async(s,r1,r2,c1,c2)=>{const out=[];for(const [k,v] of base[s]){const [r,c]=k.split(':').map(Number);if(r>=r1&&r<=r2&&c>=c1&&c<=c2)out.push({r,c,v:c===1?v:Number(v)});}
 for(const e of EDITS)if(e.s===s&&e.r>=r1&&e.r<=r2){const i=out.findIndex(x=>x.r===e.r&&x.c===e.c);const x={r:e.r,c:e.c,v:e.kind==='f'?e.cached:e.v,f:e.kind==='f'?e.f:undefined};if(i>=0)out[i]=x;else out.push(x)}
 return out};
for(const [ext,note] of [['xls',"Pictures can't be added to old .xls files, so this copy is saved as .xlsx."],['xlt',"Pictures can't be added to old .xls files, so this copy is saved as .xlsx."],['csv',"A CSV file can't hold pictures, so this copy is saved as an Excel workbook (.xlsx)."],['tsv',"A CSV file can't hold pictures, so this copy is saved as an Excel workbook (.xlsx)."]]){
 const r=await run(named(new Blob(['x']),'a.'+ext),ext,PICS,[],{sheets:[{...grid(0),rows:9,cols:4},{...grid(1),rows:8,cols:6}],readCells});
 check(r.ext==='xlsx'&&r.note===note,`${ext}: saved as .xlsx with the note "${r.note}"`);
 const {res,list}=await xlsxCells(r.out);
 const w0=expected(0,EDITS),w1=expected(1,EDITS);
 const num=m=>new Map([...m].map(([k,v])=>[k,k.endsWith(':1')?v:/^-?[\d.]+$/.test(v)?String(Number(v)):v]));
 sameCells(res[0],num(w0),`${ext}→xlsx: sheet 1 cells`);
 const w1b=new Map(w1);w1b.set('8:6','1');sameCells(res[1],num(w1b),`${ext}→xlsx: sheet 2 cells`);
 checkPics(await readSheetPictures(r.out,'xlsx',0),PICS.filter(p=>p.at.sheet===0),`${ext}→xlsx: pictures on sheet 1`);
 checkPics(await readSheetPictures(r.out,'xlsx',1),PICS.filter(p=>p.at.sheet===1),`${ext}→xlsx: picture on sheet 2`);
 await checkXlsxPackage(r.out,`${ext}→xlsx`);
 if(ext==='csv')globalThis.__csvOut=r.out;
}
// ================================================================ LibreOffice renders the files (skipped when soffice is not installed)
const probe=spawnSync('soffice',['--version'],{encoding:'utf8'});
if(probe.error||probe.status!==0)console.log('skip LibreOffice checks: soffice is not on PATH');
else{
 const dir='/tmp/claude-1000/s/820384823152/scratchpad/picsheet';rmSync(dir+'/out',{recursive:true,force:true});mkdirSync(dir+'/out',{recursive:true});
 const outs=[['xlsx',globalThis.__xlsxOut],['xlsx2',globalThis.__xlsxOut2],['csvx',globalThis.__csvOut]];
 const odsR=await run(named(mkOds(false,false),'a.ods'),'ods',PICS,EDITS);outs.push(['ods',odsR.out]);
 const fR=await run(named(mkOds(false,true),'a.fods'),'fods',PICS,EDITS);outs.push(['fods',fR.out]);
 const ext={xlsx:'xlsx',xlsx2:'xlsx',csvx:'xlsx',ods:'ods',fods:'fods'};
 for(const [name,blob] of outs)writeFileSync(`${dir}/out/${name}.${ext[name]}`,Buffer.from(await blob.arrayBuffer()));
 for(const [name] of outs){
  const f=`${dir}/out/${name}.${ext[name]}`;
  const c=spawnSync('taskset',['-c','0-15','nice','-n','10','soffice',`-env:UserInstallation=file://${dir}/lo-profile`,'--headless','--convert-to','pdf','--outdir',`${dir}/out`,f],{encoding:'utf8',timeout:180000});
  const pdf=`${dir}/out/${name}.pdf`;
  if(!existsSync(pdf)){check(false,`LibreOffice: ${name} converts to PDF`);continue}
  check(true,`LibreOffice: ${name} converts to PDF`);
  const imgs=spawnSync('pdfimages',['-list',pdf],{encoding:'utf8'});
  if(imgs.error){console.log('skip image check: pdfimages missing');continue}
  const n=imgs.stdout.split('\n').filter(l=>/^\s*\d+\s+\d+\s+image/.test(l)).length;
  check(n>=2,`LibreOffice: ${name} shows its pictures in the PDF (${n} image objects)`);
  // where does the first (red) picture land? 10 pt right of and 4 pt below the top-left of cell B3 (row 3 holds "s1r3"; B2 holds the edited text "Edited" in column B)
  const bb=spawnSync('pdftotext',['-f','1','-l','1','-bbox',pdf,'-'],{encoding:'utf8'}).stdout||'',word=w=>{const m=new RegExp(`xMin="([\\d.]+)" yMin="([\\d.]+)"[^>]*>${w}<`).exec(bb);return m&&[+m[1],+m[2]]};
  const edited=word('Edited'),row3=word('s1r3');
  const ppm=spawnSync('pdftoppm',['-r','100','-f','1','-l','1','-png',pdf,`${dir}/out/${name}`]),png=readdirSync(dir+'/out').find(f=>f.startsWith(name+'-')&&f.endsWith('.png'));
  const loc=spawnSync('python3.12',['-c',`import sys\nfrom PIL import Image\nim=Image.open(sys.argv[1]).convert('RGB');W,H=im.size;px=im.load()\nr=[(x,y) for y in range(H) for x in range(W) if px[x,y][0]>200 and px[x,y][1]<70 and px[x,y][2]<70]\nprint(min(x for x,y in r)*0.72,min(y for x,y in r)*0.72) if r else print('none')`,`${dir}/out/${png}`],{encoding:'utf8'}).stdout.trim().split(' ').map(Number);
  if(edited&&row3&&loc.length===2&&!loc.some(Number.isNaN)){
   const dxm=loc[0]-edited[0],dym=loc[1]-row3[1];
   check(Math.abs(dxm-10)<=5&&Math.abs(dym-4)<=6,`LibreOffice: ${name} puts the picture at cell B3 + (10, 4) pt (measured +${dxm.toFixed(1)}, +${dym.toFixed(1)} from the cell's text)`);
  }else check(false,`LibreOffice: ${name} red picture/text found (${loc} ${edited} ${row3})`);
 }
}
console.log(bad?'FAILED '+bad:'all '+good+' passed');process.exit(bad?1:0);
