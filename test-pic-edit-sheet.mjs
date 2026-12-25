// Picture editing in spreadsheets (docs/picture-editing.md, family "sheet"): the writers apply move, resize, crop, z-order and delete
// to pictures the file already holds and to new ones. Synthetic xlsx / ods / fods only. Run: node test-pic-edit-sheet.mjs
// Set PICSHEET_OUT=<dir> to also keep the saved files there (the LibreOffice check in test-pic-edit-sheet-lo.py reads them).
import {deflateRawSync,deflateSync} from 'node:zlib';
import {mkdirSync,writeFileSync} from 'node:fs';
import {saveSheetFile,readSheetPictures} from './visual-viewers/sheet-pictures.mjs?v=6f0f93f9';
import {readDirectory,readEntry} from './visual-viewers/doc-edit-zip.mjs?v=677f8fd7';
import {crc32} from './visual-viewers/office-region/zip-build.mjs?v=36bc7e2a';
import {picId} from './visual-viewers/sheet-pic-xlsx.mjs?v=039290f0';
import {odsId} from './visual-viewers/sheet-pic-ods.mjs?v=cf91b527';

let bad=0,good=0;const check=(c,m)=>{console.log((c?'ok   ':'FAIL ')+m);if(c)good++;else bad++};
const enc=new TextEncoder(),dec=new TextDecoder(),near=(a,b,t=0.6)=>Math.abs(a-b)<=t;
function makeZip(files){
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
export function png(w,h,[r,g,b]){
 const raw=Buffer.concat(Array.from({length:h},()=>Buffer.concat([Buffer.from([0]),Buffer.from(Array.from({length:w},()=>[r,g,b]).flat())])));
 const ch=(t,d)=>{const len=Buffer.alloc(4);len.writeUInt32BE(d.length);const td=Buffer.concat([Buffer.from(t),d]),c=Buffer.alloc(4);c.writeUInt32BE(crc32(new Uint8Array(td)));return Buffer.concat([len,td,c])};
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(w,0);ihdr.writeUInt32BE(h,4);ihdr[8]=8;ihdr[9]=2;
 return new Uint8Array(Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),ch('IHDR',ihdr),ch('IDAT',deflateSync(raw)),ch('IEND',Buffer.alloc(0))]));
}
function png2(w,h,left,right){   // left half / right half in two colours
 const raw=Buffer.concat(Array.from({length:h},()=>Buffer.concat([Buffer.from([0]),Buffer.from(Array.from({length:w},(_,x)=>x<w/2?left:right).flat())])));
 const ch=(t,d)=>{const len=Buffer.alloc(4);len.writeUInt32BE(d.length);const td=Buffer.concat([Buffer.from(t),d]),c=Buffer.alloc(4);c.writeUInt32BE(crc32(new Uint8Array(td)));return Buffer.concat([len,td,c])};
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(w,0);ihdr.writeUInt32BE(h,4);ihdr[8]=8;ihdr[9]=2;
 return new Uint8Array(Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),ch('IHDR',ihdr),ch('IDAT',deflateSync(raw)),ch('IEND',Buffer.alloc(0))]));
}
const HALF=png2(80,40,[255,0,0],[0,0,255]);
const RED=png(40,20,[255,0,0]),GREEN=png(30,30,[0,160,0]),BLUE=png(20,20,[0,0,255]);
const NEWP=png(24,24,[255,0,255]);
const same=(a,b)=>a&&b&&a.length===b.length&&a.every((v,i)=>v===b[i]);
const REL='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rels=l=>`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${l.map(([id,t,tg])=>`<Relationship Id="${id}" Type="${REL}/${t}" Target="${tg}"/>`).join('')}</Relationships>`;
const NS=`xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${REL}"`;
const pic=(id,name,rid,extra='',w=508000,h=254000)=>`<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${id}" name="${name}"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="${rid}"/>${extra}<a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic>`;
const from=(c,r,dx=0,dy=0)=>`<xdr:from><xdr:col>${c}</xdr:col><xdr:colOff>${dx}</xdr:colOff><xdr:row>${r}</xdr:row><xdr:rowOff>${dy}</xdr:rowOff></xdr:from>`;
// anchors: 0 one-cell RED (40x20pt at D1+5,10), 1 two-cell GREEN cropped (B3..D6), 2 absolute BLUE at (200,100) 30x30 pt, 3 one-cell RED again (same media as 0) at A8
const DRAWING=`<?xml version="1.0"?><xdr:wsDr ${NS}>`+
 `<xdr:oneCellAnchor>${from(3,0,63500,127000)}<xdr:ext cx="508000" cy="254000"/>${pic(2,'P0','rId1')}<xdr:clientData/></xdr:oneCellAnchor>`+
 `<xdr:twoCellAnchor editAs="oneCell">${from(1,2)}<xdr:to><xdr:col>3</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>5</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>${pic(3,'P1','rId2','<a:srcRect l="10000" t="20000" r="0" b="0"/>')}<xdr:clientData/></xdr:twoCellAnchor>`+
 `<xdr:absoluteAnchor><xdr:pos x="2540000" y="1270000"/><xdr:ext cx="381000" cy="381000"/>${pic(4,'P2','rId3')}<xdr:clientData/></xdr:absoluteAnchor>`+
 `<xdr:oneCellAnchor>${from(0,7)}<xdr:ext cx="508000" cy="254000"/>${pic(5,'P3','rId1')}<xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`;
const row=(r)=>`<row r="${r}"><c r="A${r}"><v>${r}</v></c><c r="B${r}"><v>${r*2}</v></c></row>`;
function mkXlsx(){
 return makeZip([
  ['[Content_Types].xml',`<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>`],
  ['_rels/.rels',rels([['rId1','officeDocument','xl/workbook.xml']])],
  ['xl/workbook.xml',`<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><sheets><sheet name="One" sheetId="1" r:id="rId1"/></sheets></workbook>`],
  ['xl/_rels/workbook.xml.rels',rels([['rId1','worksheet','worksheets/sheet1.xml']])],
  ['xl/worksheets/sheet1.xml',`<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><sheetData>${[1,2,3,4,5,6,7,8].map(row).join('')}</sheetData><drawing r:id="rId1"/></worksheet>`],
  ['xl/worksheets/_rels/sheet1.xml.rels',rels([['rId1','drawing','../drawings/drawing1.xml']])],
  ['xl/drawings/drawing1.xml',DRAWING],
  ['xl/drawings/_rels/drawing1.xml.rels',rels([['rId1','image','../media/image1.png'],['rId2','image','../media/image2.png'],['rId3','image','../media/image3.png']])],
  ['xl/media/image1.png',RED,true],['xl/media/image2.png',GREEN,true],['xl/media/image3.png',BLUE,true],
 ]);
}
const ODF=`xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink"`;
const frame=(name,href,x,y,w,h,extra='',body)=>`<draw:frame draw:name="${name}" text:anchor-type="paragraph"${extra} svg:x="${x}pt" svg:y="${y}pt" svg:width="${w}pt" svg:height="${h}pt">${body||`<draw:image xlink:href="${href}" xlink:type="simple"/>`}</draw:frame>`;
const odsTable=(frames)=>`<table:table table:name="One"><table:table-column table:number-columns-repeated="4"/>`+[1,2,3,4,5,6,7,8].map(r=>`<table:table-row>`+[1,2,3,4].map(c=>`<table:table-cell office:value-type="float" office:value="${r*c}">${frames[`${r}:${c}`]||''}<text:p>${r*c}</text:p></table:table-cell>`).join('')+`</table:table-row>`).join('')+`</table:table>`;
const ODSFRAMES={'1:4':frame('F0','Pictures/a.png',5,10,40,20,' draw:z-index="1"'),'3:2':frame('F1','Pictures/b.png',0,0,30,30,' draw:z-index="2" draw:style-name="gr1"'),'6:1':frame('F2','Pictures/a.png',2,2,40,20,' draw:z-index="3"')};
function mkOds(flat){
 const auto=`<office:automatic-styles><style:style style:name="gr1" style:family="graphic"><style:graphic-properties fo:clip="rect(5.625pt, 0pt, 0pt, 5.625pt)" draw:stroke="none"/></style:style></office:automatic-styles>`;
 const body=`<office:body><office:spreadsheet>${odsTable(ODSFRAMES)}</office:spreadsheet></office:body>`;
 if(flat){const b64=u=>Buffer.from(u).toString('base64');let t=body.replace(/<draw:image xlink:href="Pictures\/a.png"[^>]*\/>/g,`<draw:image><office:binary-data>${b64(RED)}</office:binary-data></draw:image>`).replace(/<draw:image xlink:href="Pictures\/b.png"[^>]*\/>/g,`<draw:image><office:binary-data>${b64(GREEN)}</office:binary-data></draw:image>`);
  return new Blob([`<?xml version="1.0"?><office:document ${ODF} office:version="1.2" office:mimetype="application/vnd.oasis.opendocument.spreadsheet">${auto}${t}</office:document>`]);}
 return makeZip([['mimetype','application/vnd.oasis.opendocument.spreadsheet',true],['content.xml',`<?xml version="1.0"?><office:document-content ${ODF} office:version="1.2">${auto}${body}</office:document-content>`],
  ['META-INF/manifest.xml','<?xml version="1.0"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="Pictures/a.png" manifest:media-type="image/png"/><manifest:file-entry manifest:full-path="Pictures/b.png" manifest:media-type="image/png"/></manifest:manifest>'],
  ['Pictures/a.png',RED,true],['Pictures/b.png',GREEN,true]]);
}
const named=(b,name)=>Object.assign(b,{name});
async function save(file,ext,{pictures=[],edits=null}={}){
 const parts=[];const r=await saveSheetFile({file,ext,pictures,edits,overlay:[],write:async b=>parts.push(b instanceof Blob?new Uint8Array(await b.arrayBuffer()):b)});
 const out=named(new Blob(parts),'out.'+ext);if(process.env.PICSHEET_OUT){mkdirSync(process.env.PICSHEET_OUT,{recursive:true});writeFileSync(process.env.PICSHEET_OUT+'/'+globalThis.__label+'.'+r.ext,Buffer.from(await out.arrayBuffer()))}
 return {out,...r};
}
const img=(bytes,mime,w,h,name)=>({bytes,mime,pxWidth:w,pxHeight:h,name});
const NEWPIC=(at,crop)=>({image:img(NEWP,'image/png',24,24,'n.png'),width:18,height:18,at:{kind:'cell',sheet:0,...at},...(crop?{crop}:{})});
const E=(id,o)=>({id,ref:{width:o.rw,height:o.rh,crop:o.rc||{l:0,t:0,r:0,b:0}},width:o.w,height:o.h,crop:o.crop||o.rc||{l:0,t:0,r:0,b:0},...(o.at?{at:o.at}:{}),...(o.deleted?{deleted:true}:{})});
const Z=0;
// ================================================================= xlsx reader: ids, crop, z
{
 const f=named(mkXlsx(),'a.xlsx'),l=await readSheetPictures(f,'xlsx',0);
 check(l.length===4&&l.filter(p=>p.abs).length===1,'xlsx reader: 4 pictures, one of them an absolute anchor');
 check(l.map(p=>p.index).join()==='0,1,2,3'&&l.every(p=>p.drawing==='xl/drawings/drawing1.xml'),'xlsx reader: index = place among the anchors of the drawing, with the drawing part');
 const g=l.find(p=>p.index===1);check(near(g.crop.l,0.1,1e-6)&&near(g.crop.t,0.2,1e-6),'xlsx reader: a:srcRect read as the crop (0.1, 0.2)');
 check(l.find(p=>p.index===0).crop.l===0,'xlsx reader: no srcRect = no crop');
}
// ================================================================= xlsx writer
{
 globalThis.__label='xlsx-all';
 const f=named(mkXlsx(),'a.xlsx'),D='xl/drawings/drawing1.xml',id=i=>picId(0,D,i);
 const edits={pictures:[
   E(id(0),{rw:40,rh:20,w:60,h:30,at:{kind:'cell',sheet:0,row:9,col:0,dx:3,dy:4}}),       // move + resize a one-cell anchor
   E(id(1),{rw:60,rh:60,w:60,h:36,rc:{l:0.1,t:0.2,r:0,b:0},crop:{l:0.1,t:0.2,r:0,b:0.4}}),  // crop a two-cell anchor (size changes with it)
   E(id(3),{rw:40,rh:20,w:40,h:20,deleted:true}),                                          // delete; its media is still used by anchor 0
  ],zorder:[{page:0,id:id(1),to:'front'},{page:0,id:'pic:1',to:'back'}]};
 const r=await save(f,'xlsx',{pictures:[{...NEWPIC({row:1,col:6,dx:2,dy:2},{l:0.25,t:0,r:0.25,b:0}),key:'pic:1'}],edits});
 const l=(await readSheetPictures(r.out,'xlsx',0)),d=await readDirectory(r.out),dx=dec.decode(await readEntry(d,D));
 check(l.length===4,'xlsx: 4 old + 1 new - 1 deleted = 4 pictures read back, absolute one included ('+l.length+')');
 const mv=l.find(p=>p.part.endsWith('image1.png')&&p.from?.row===9);
 check(mv&&near(mv.from.dx,3)&&near(mv.from.dy,4)&&near(mv.width,60)&&near(mv.height,30),'xlsx: moved + resized picture at J? row 10, offset 3/4, 60 x 30 pt');
 const cr=l.find(p=>p.part.endsWith('image2.png'));
 check(cr&&near(cr.crop.b,0.4,1e-6)&&near(cr.crop.l,0.1,1e-6)&&near(cr.crop.t,0.2,1e-6)&&cr.to===undefined&&near(cr.width,60)&&near(cr.height,36),'xlsx: cropped picture has the new crop; the two-cell anchor became a one-cell anchor with the exact size');
 const nw=l.find(p=>p.from?.col===6);check(nw&&near(nw.crop.l,0.25,1e-6)&&near(nw.crop.r,0.25,1e-6),'xlsx: a new picture is saved with its crop (a:srcRect)');
 const order=l.map(p=>p.index);
 check(order[0]===l.indexOf(nw)&&nw.index<=l[1].index,'xlsx: "pic:1 to back" puts the new picture first in the drawing ('+order+')');
 check(l[l.length-1].part.endsWith('image2.png'),'xlsx: "front" puts the cropped picture last');
 check(!/P3/.test(dx),'xlsx: the deleted anchor is gone');
 check(same(await readEntry(d,'xl/media/image1.png'),RED),'xlsx: media still used by another anchor stays unchanged');
 check(same(await readEntry(d,'xl/media/image2.png'),GREEN)&&same(await readEntry(d,'xl/media/image3.png'),BLUE),'xlsx: original picture bytes are never re-encoded');
 const dr=dec.decode(await readEntry(d,'xl/drawings/_rels/drawing1.xml.rels'));check((dr.match(/<Relationship /g)||[]).length===4,'xlsx: relationships: 3 old + 1 new (shared image kept)');
 const ids=[...dx.matchAll(/cNvPr id="(\d+)"/g)].map(m=>m[1]);check(new Set(ids).size===ids.length,'xlsx: shape ids stay unique');
}
{
 globalThis.__label='xlsx-delete';
 const f=named(mkXlsx(),'a.xlsx'),D='xl/drawings/drawing1.xml',id=i=>picId(0,D,i);
 const r=await save(f,'xlsx',{edits:{pictures:[E(id(1),{rw:60,rh:60,w:60,h:60,deleted:true}),E(id(2),{rw:30,rh:30,w:30,h:30,deleted:true})],zorder:[]}});
 const d=await readDirectory(r.out),dr=dec.decode(await readEntry(d,'xl/drawings/_rels/drawing1.xml.rels'));
  check(!dr.includes('image2.png')&&!dr.includes('image3.png')&&dr.includes('image1.png'),'xlsx delete: relationships of the deleted pictures are removed');
 check(!same(await readEntry(d,'xl/media/image2.png'),GREEN)&&!same(await readEntry(d,'xl/media/image3.png'),BLUE),'xlsx delete: the picture bytes of a deleted picture do not stay in the file');
 check(same(await readEntry(d,'xl/media/image1.png'),RED),'xlsx delete: others untouched');
 check((await readSheetPictures(r.out,'xlsx',0)).length===2,'xlsx delete: two anchors left');
}
{ // z-order commands only: {above} / {below}
 globalThis.__label='xlsx-z';
 const f=named(mkXlsx(),'a.xlsx'),D='xl/drawings/drawing1.xml',id=i=>picId(0,D,i);
 const r=await save(f,'xlsx',{edits:{pictures:[],zorder:[{page:0,id:id(3),to:{below:id(0)}},{page:0,id:id(0),to:{above:id(1)}}]}});
 const l=await readSheetPictures(r.out,'xlsx',0),parts=l.map(p=>p.name);
 check(parts.join()==='P3,P1,P0,P2','xlsx z: below / above ('+parts+')');
 const x=dec.decode(await readEntry(await readDirectory(r.out),D));check(/P2/.test(x),'xlsx z: untouched anchors kept');
}
{ // no change at all: byte-identical drawing
 const f=named(mkXlsx(),'a.xlsx'),r=await save(f,'xlsx',{edits:{pictures:[],zorder:[]}});
 const a=dec.decode(await readEntry(await readDirectory(f),'xl/drawings/drawing1.xml')),b=dec.decode(await readEntry(await readDirectory(r.out),'xl/drawings/drawing1.xml'));
 check(a===b,'xlsx: no edits = the drawing part is unchanged');
}
// ================================================================= ods / fods
for(const flat of [false,true]){
 const ext=flat?'fods':'ods',L=ext+': ';globalThis.__label=ext+'-all';
 const f=named(mkOds(flat),'a.'+ext);
 const l0=await readSheetPictures(f,ext,0);
 check(l0.length===3&&l0.map(p=>p.index).join()==='0,1,2',L+'reader: 3 frames, index = ordinal');
 const g=l0.find(p=>p.index===1);check(near(g.crop.l,0.25,1e-3)&&near(g.crop.t,0.25,1e-3)&&g.crop.r===0,L+'reader: fo:clip read as the crop (5.625 pt of 22.5 pt = 0.25)');
 check(l0.find(p=>p.index===0).z===1&&l0.find(p=>p.index===2).z===3,L+'reader: z = draw:z-index');
 const id=n=>odsId(0,n);
 const edits={pictures:[
   E(id(0),{rw:40,rh:20,w:80,h:40,at:{kind:'cell',sheet:0,row:4,col:2,dx:6,dy:7}}),     // move to another cell + resize
   E(id(1),{rw:30,rh:30,w:30,h:15,rc:{l:0.25,t:0.25,r:0,b:0},crop:{l:0.25,t:0.25,r:0,b:0.5}}),
   E(id(2),{rw:40,rh:20,w:40,h:20,deleted:true})],
  zorder:[{page:0,id:id(1),to:'back'},{page:0,id:'pic:1',to:{below:id(0)}}]};
 const r=await save(f,ext,{pictures:[{...NEWPIC({row:7,col:3,dx:1,dy:1},{l:0.5,t:0,r:0,b:0}),key:'pic:1'}],edits});
 const l=await readSheetPictures(r.out,ext,0);
 check(l.length===3,L+'4 - 1 deleted + 1 new = 3 ('+l.length+')');
 const mv=l.find(p=>p.width>79);check(mv&&mv.from.row===4&&mv.from.col===2&&near(mv.from.dx,6)&&near(mv.from.dy,7)&&near(mv.height,40),L+'moved to cell C5 with offset and resized to 80 x 40 pt');
 const cr=l.find(p=>near(p.height,15));check(cr&&near(cr.crop.b,0.5,1e-3)&&near(cr.crop.l,0.25,1e-3)&&near(cr.crop.t,0.25,1e-3),L+'crop changed (bottom 0.5)');
 const nw=l.find(p=>p.from.row===7);check(nw&&near(nw.crop.l,0.5,1e-3),L+'new picture saved with its crop');
 const byZ=l.slice().sort((a,b)=>a.z-b.z);
 check(byZ[0]===cr&&byZ.indexOf(nw)<byZ.indexOf(mv),L+'z-order: cropped one at the back, the new one below the moved one ('+byZ.map(p=>p.z)+')');
 check(new Set(l.map(p=>p.z)).size===l.length,L+'every picture has its own z-index');
 if(!flat){const d=await readDirectory(r.out),cx=dec.decode(await readEntry(d,'content.xml'));check(!/data-hmpid/.test(cx),L+'no temporary marks are left');
  check(same(await readEntry(d,'Pictures/a.png'),RED)&&same(await readEntry(d,'Pictures/b.png'),GREEN),L+'picture bytes unchanged (a.png is still used)');
  check(/xmlns:fo=/.test(cx),L+'namespaces for fo:clip are declared')}
 else check(!/data-hmpid/.test(await r.out.text()),L+'no temporary marks are left');
}
{ // ods: delete the only user of a picture part
 globalThis.__label='ods-del';
 const f=named(mkOds(false),'a.ods'),r=await save(f,'ods',{edits:{pictures:[E(odsId(0,1),{rw:30,rh:30,w:30,h:30,deleted:true})],zorder:[]}});
 const d=await readDirectory(r.out);check(!same(await readEntry(d,'Pictures/b.png'),GREEN),'ods delete: the removed picture bytes do not stay in the file');
 check((await readSheetPictures(r.out,'ods',0)).length===2,'ods delete: two frames left');
}
// ================================================================= xls / csv: new pictures only (crop + z)
{
 globalThis.__label='csv-new';
 const base=[[1,2],[3,4]];
 const readCells=async(s,r1,r2,c1,c2)=>{const o=[];base.forEach((row,i)=>row.forEach((v,j)=>{if(i+1>=r1&&i+1<=r2&&j+1>=c1&&j+1<=c2)o.push({r:i+1,c:j+1,v})}));return o};
 const parts=[];const r=await saveSheetFile({file:named(new Blob(['1,2']),'a.csv'),ext:'csv',pictures:[{...NEWPIC({row:0,col:3,dx:0,dy:0},{l:0,t:0.5,r:0,b:0}),key:'pic:1'},{...NEWPIC({row:0,col:4,dx:0,dy:0}),key:'pic:2'}],edits:{pictures:[],zorder:[{page:0,id:'pic:2',to:'back'}]},overlay:[],sheets:[{name:'S',rows:2,cols:2}],readCells,write:async b=>parts.push(b instanceof Blob?new Uint8Array(await b.arrayBuffer()):b)});
 const out=named(new Blob(parts),'o.xlsx'),l=await readSheetPictures(out,'xlsx',0);
 check(r.ext==='xlsx'&&l.length===2&&l[0].from.col===4&&l[1].from.col===3&&near(l[1].crop.t,0.5,1e-6),'csv: saved as xlsx; new pictures keep crop and z-order');
}
// ================================================================= files for the LibreOffice check (only with PICSHEET_OUT)
if(process.env.PICSHEET_OUT){
 // sheet with one existing two-colour picture (red | blue, 80 x 40 pt) at C2; edits: crop the left half off, new cropped picture, a plain one underneath
 const x=mkXlsx(),dxml=`<?xml version="1.0"?><xdr:wsDr ${NS}><xdr:oneCellAnchor>${from(2,1)}<xdr:ext cx="1016000" cy="508000"/>${pic(2,'H','rId1','',1016000,508000)}<xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`;
 const mk=files=>makeZip(files);
 const base=[['[Content_Types].xml',`<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>`],
  ['_rels/.rels',rels([['rId1','officeDocument','xl/workbook.xml']])],['xl/workbook.xml',`<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><sheets><sheet name="One" sheetId="1" r:id="rId1"/></sheets></workbook>`],
  ['xl/_rels/workbook.xml.rels',rels([['rId1','worksheet','worksheets/sheet1.xml']])],
  ['xl/worksheets/sheet1.xml',`<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><sheetData>${[1,2].map(row).join('')}</sheetData><drawing r:id="rId1"/></worksheet>`],
  ['xl/worksheets/_rels/sheet1.xml.rels',rels([['rId1','drawing','../drawings/drawing1.xml']])],['xl/drawings/drawing1.xml',dxml],['xl/drawings/_rels/drawing1.xml.rels',rels([['rId1','image','../media/image1.png']])],['xl/media/image1.png',HALF,true]];
 globalThis.__label='lo-xlsx-crop';
 const fx=named(mk(base),'h.xlsx');
 const NP=(at,crop,w,h)=>({image:img(HALF,'image/png',80,40,'h.png'),width:w,height:h,at:{kind:'cell',sheet:0,...at},...(crop?{crop}:{})});
 await save(fx,'xlsx',{pictures:[{...NP({row:10,col:2,dx:0,dy:0},{l:0.5,t:0,r:0,b:0},40,40),key:'pic:1'},{...NP({row:15,col:2,dx:0,dy:0},null,80,40),key:'pic:2'}],edits:{pictures:[E(picId(0,'xl/drawings/drawing1.xml',0),{rw:80,rh:40,w:40,h:40,crop:{l:0.5,t:0,r:0,b:0},at:{kind:'cell',sheet:0,row:4,col:2,dx:0,dy:0}})],zorder:[]}});
 const odsS=`<office:automatic-styles/>`;
 const odsHalf=(flat)=>{const fr={'2:3':frame('H','Pictures/h.png',0,0,80,40,' draw:z-index="1"',flat?`<draw:image><office:binary-data>${Buffer.from(HALF).toString('base64')}</office:binary-data></draw:image>`:null)};const body=`<office:body><office:spreadsheet>${odsTable(fr)}</office:spreadsheet></office:body>`;
  if(flat)return new Blob([`<?xml version="1.0"?><office:document ${ODF} office:version="1.2" office:mimetype="application/vnd.oasis.opendocument.spreadsheet">${odsS}${body}</office:document>`]);
  return makeZip([['mimetype','application/vnd.oasis.opendocument.spreadsheet',true],['content.xml',`<?xml version="1.0"?><office:document-content ${ODF} office:version="1.2">${odsS}${body}</office:document-content>`],['META-INF/manifest.xml','<?xml version="1.0"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="Pictures/h.png" manifest:media-type="image/png"/></manifest:manifest>'],['Pictures/h.png',HALF,true]])};
 for(const ext of ['ods','fods']){
  globalThis.__label='lo-'+ext+'-crop';
  await save(named(odsHalf(ext==='fods'),'h.'+ext),ext,{pictures:[{...NP({row:10,col:2,dx:0,dy:0},{l:0.5,t:0,r:0,b:0},40,40),key:'pic:1'},{...NP({row:15,col:2,dx:0,dy:0},null,80,40),key:'pic:2'}],edits:{pictures:[E(odsId(0,0),{rw:80,rh:40,w:40,h:40,crop:{l:0.5,t:0,r:0,b:0},at:{kind:'cell',sheet:0,row:4,col:2,dx:0,dy:0}})],zorder:[]}});
 }
 // stacking: red 40x40 and green 40x40 overlapping by 20 pt; later = on top unless a z command says otherwise
 for(const [ext,src] of [['xlsx',fx],['ods',null],['fods',null]]){
  for(const mode of ['default','red-front','existing-back']){
   globalThis.__label='lo-z-'+ext+'-'+mode;
   const RG=(bytes,w)=>({image:img(bytes,'image/png',40,40,'z.png'),width:40,height:40,at:{kind:'cell',sheet:0,row:10,col:2,dx:w,dy:0}});
   const zorder=mode==='red-front'?[{page:0,id:'pic:1',to:'front'}]:mode==='existing-back'?[{page:0,id:'pic:2',to:{below:ext==='xlsx'?picId(0,'xl/drawings/drawing1.xml',0):odsId(0,0)}}]:[];
   const f=ext==='xlsx'?fx:named(odsHalf(ext==='fods'),'h.'+ext);
   await save(f,ext,{pictures:[{...RG(png(40,40,[255,0,0]),0),key:'pic:1'},{...RG(png(40,40,[0,160,0]),20),key:'pic:2'}],edits:{pictures:[E(ext==='xlsx'?picId(0,'xl/drawings/drawing1.xml',0):odsId(0,0),{rw:80,rh:40,w:80,h:40,at:{kind:'cell',sheet:0,row:10,col:2,dx:10,dy:0}})],zorder}});
  }
 }
}

// ---- the <drawing> tag put into a sheet as a stream: the same result however the bytes are cut into chunks
{
 const {insertDrawingStream}=await import('./visual-viewers/sheet-save-xlsx.mjs?v=d10b1a04');
 const rows='<row r="1"><c r="A1"><v>1</v></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>a &lt;sheetData&gt; in text</t></is></c></row>';
 const docs={
  plain:`<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:A2"/><sheetData>${rows}</sheetData><pageMargins left="1"/></worksheet>`,
  withR:`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetData>${rows}</sheetData><mergeCells count="0"/><legacyDrawing r:id="rId9"/><tableParts count="0"/></worksheet>`,
  empty:`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>`,
  none:`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"></worksheet>`,
 };
 const cut=(s,n)=>(async function*(){const b=enc.encode(s);for(let i=0;i<b.length;i+=n)yield b.subarray(i,i+n)})();
 const run=async(s,n)=>{let out='';for await(const c of insertDrawingStream(cut(s,n),'rId7'))out+=dec.decode(c,{stream:true});return out};
 for(const [k,s] of Object.entries(docs)){
  const ref=await run(s,1e9);let same=true;for(const n of [1,2,3,5,7,16,17,40])if(await run(s,n)!==ref){same=false;break}
  check(same,`streamed <drawing> insert (${k}): identical for every chunk size`);
  check(ref.split('<drawing r:id="rId7"/>').length===2&&/xmlns:r=/.test(ref.slice(0,ref.indexOf('>',ref.indexOf('<worksheet'))+1)),`streamed <drawing> insert (${k}): the tag once, xmlns:r on the root`);
  const strip=ref.replace('<drawing r:id="rId7"/>','').replace(' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"','');
  check(strip===s.replace(' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',''),`streamed <drawing> insert (${k}): nothing else changed`);
 }
 const w=await run(docs.withR,3),i1=w.indexOf('<drawing'),i2=w.indexOf('<legacyDrawing'),i3=w.indexOf('<mergeCells');
 check(i3<i1&&i1<i2,'streamed <drawing> insert: after mergeCells, before legacyDrawing (CT_Worksheet order)');
}
// ---- a package part replaced by a stream is a valid zip entry (data descriptor, CRC, sizes) and the rest is copied as it was
{
 const {ZipPkg}=await import('./visual-viewers/sheet-save-xlsx.mjs?v=d10b1a04');
 const big='<root>'+'x'.repeat(300000)+'</root>',z=makeZip([['a.xml','<a/>'],['b.xml',big],['c.txt','tail']]);
 const f=Object.assign(new Blob([z]),{name:'t.zip'});
 const pkg=await ZipPkg.open(f);
 pkg.pipe('b.xml',async function*(src){for await(const c of src)yield enc.encode(dec.decode(c).replace('<root>','<ROOT>'))});
 pkg.remove('c.txt');
 const parts=[];await pkg.flush(async b=>{parts.push(b)});const out=new Blob(parts);
 const dir=await readDirectory(Object.assign(out,{name:'o.zip'}));
 const b=await readEntry(dir,'b.xml',1<<24);
 check(dec.decode(b)==='<ROOT>'+'x'.repeat(300000)+'</root>'&&dec.decode(await readEntry(dir,'a.xml'))==='<a/>','streamed zip entry: content right, the others copied');
 check(!dir.byName.has('c.txt')&&dir.entries.length===2,'removePart-style removal: the entry is gone from the directory');
 check(dir.byName.get('b.xml').csize<2000&&(dir.byName.get('b.xml').flags&8)===8,'streamed zip entry is deflated and uses a data descriptor');
}
console.log(bad?`FAILED ${bad} of ${good+bad}`:`all ${good} passed`);process.exit(bad?1:0);
