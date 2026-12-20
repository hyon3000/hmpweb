// Writes a NEW HWPX (KS X 6101: ZIP of XML parts) from the HWP document model of hwp-reader.mjs. Own MIT code written from
// the public KS X 6101 element names. Nothing of the original bytes is reused.
import {crc32} from '../../doc-edit-zip.mjs';

const NS = 'xmlns:ha="http://www.hancom.co.kr/hwpml/2011/app" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hp10="http://www.hancom.co.kr/hwpml/2016/paragraph" xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core" xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head" xmlns:hhs="http://www.hancom.co.kr/hwpml/2011/history" xmlns:hm="http://www.hancom.co.kr/hwpml/2011/master-page" xmlns:hpf="http://www.hancom.co.kr/schema/2011/hpf" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf/"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>\n';
export const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '');
const ALIGN = ['JUSTIFY', 'LEFT', 'RIGHT', 'CENTER'];
const LANGS = ['HANGUL', 'LATIN', 'HANJA', 'JAPANESE', 'OTHER', 'SYMBOL', 'USER'];

function headerXml(m) {
  const nf = m.fonts.length;
  let x = XML + `<hh:head ${NS} version="1.31" secCnt="${m.sections.length}"><hh:beginNum page="1" footnote="1" endnote="1" pic="1" tbl="1" equation="1"/><hh:refList>`;
  x += `<hh:fontfaces itemCnt="7">`;
  const fl = m.fontLangs ? m.fontLangs.map(a => (a.length ? a : [m.fonts[0]])) : LANGS.map(() => m.fonts);
  LANGS.forEach((lang, li) => {
    x += `<hh:fontface lang="${lang}" fontCnt="${fl[li].length}">`;
    fl[li].forEach((n, i) => { x += `<hh:font id="${i}" face="${esc(n)}" type="TTF" isEmbedded="0"/>`; });
    x += '</hh:fontface>';
  });
  x += '</hh:fontfaces>';
  const bd = (t, w) => ['leftBorder', 'rightBorder', 'topBorder', 'bottomBorder'].map(k => `<hh:${k} type="${t}" width="${w}" color="#000000"/>`).join('');
  const bf = (id, t, w) => `<hh:borderFill id="${id}" threeD="0" shadow="0" centerLine="NONE" breakCellSeparateLine="0"><hh:slash type="NONE" Crooked="0" isCounter="0"/><hh:backSlash type="NONE" Crooked="0" isCounter="0"/>${bd(t, w)}<hh:diagonal type="SOLID" width="0.1 mm" color="#000000"/></hh:borderFill>`;
  x += `<hh:borderFills itemCnt="2">${bf(1, 'NONE', '0.1 mm')}${bf(2, 'SOLID', '0.12 mm')}</hh:borderFills>`;
  x += `<hh:charProperties itemCnt="${m.charShapes.length}">`;
  m.charShapes.forEach((c, i) => {
    const refs = LANGS.map((l, li) => `${l.toLowerCase()}="${Math.max(0, Math.min(m.fontLangs && c.faces ? c.faces[li] : c.face, fl[li].length - 1))}"`).join(' ');
    x += `<hh:charPr id="${i}" height="${c.height > 0 ? c.height : 1000}" textColor="${c.color}" shadeColor="none" useFontSpace="0" useKerning="0" symMark="NONE" borderFillIDRef="1"><hh:fontRef ${refs}/>`
      + `<hh:ratio hangul="100" latin="100" hanja="100" japanese="100" other="100" symbol="100" user="100"/><hh:spacing hangul="0" latin="0" hanja="0" japanese="0" other="0" symbol="0" user="0"/>`
      + `<hh:relSz hangul="100" latin="100" hanja="100" japanese="100" other="100" symbol="100" user="100"/><hh:offset hangul="0" latin="0" hanja="0" japanese="0" other="0" symbol="0" user="0"/>`
      + (c.italic ? '<hh:italic/>' : '') + (c.bold ? '<hh:bold/>' : '')
      + `<hh:underline type="${c.underline ? 'BOTTOM' : 'NONE'}" shape="SOLID" color="#000000"/><hh:strikeout shape="${c.strike ? 'SOLID' : 'NONE'}" color="#000000"/><hh:outline type="NONE"/><hh:shadow type="NONE" color="#B2B2B2" offsetX="10" offsetY="10"/></hh:charPr>`;
  });
  x += '</hh:charProperties>';
  x += '<hh:tabProperties itemCnt="1"><hh:tabPr id="0" autoTabLeft="0" autoTabRight="0"/></hh:tabProperties>';
  x += `<hh:paraProperties itemCnt="${m.paraShapes.length}">`;
  m.paraShapes.forEach((p, i) => {
    x += `<hh:paraPr id="${i}" tabPrIDRef="0" condense="0" fontLineHeight="0" snapToGrid="1" suppressLineNumbers="0" checked="0"><hh:align horizontal="${ALIGN[p.align] || 'JUSTIFY'}" vertical="BASELINE"/><hh:heading type="NONE" idRef="0" level="0"/>`
      + `<hh:breakSetting breakLatinWord="KEEP_WORD" breakNonLatinWord="KEEP_WORD" widowOrphan="0" keepWithNext="0" keepLines="0" pageBreakBefore="0" lineWrap="BREAK"/><hh:autoSpacing eAsianEng="0" eAsianNum="0"/>`
      + `<hh:margin><hc:intent value="${p.indent | 0}" unit="HWPUNIT"/><hc:left value="${p.left | 0}" unit="HWPUNIT"/><hc:right value="${p.right | 0}" unit="HWPUNIT"/><hc:prev value="${p.prev | 0}" unit="HWPUNIT"/><hc:next value="${p.next | 0}" unit="HWPUNIT"/></hh:margin>`
      + `<hh:lineSpacing type="PERCENT" value="${p.line > 0 && p.line <= 500 ? p.line : 160}" unit="HWPUNIT"/><hh:border borderFillIDRef="1" offsetLeft="0" offsetRight="0" offsetTop="0" offsetBottom="0" connect="0" ignoreMargin="0"/></hh:paraPr>`;
  });
  x += '</hh:paraProperties>';
  x += `<hh:styles itemCnt="1"><hh:style id="0" type="PARA" name="Normal" engName="Normal" paraPrIDRef="0" charPrIDRef="0" nextStyleIDRef="0" langID="1042" lockForm="0"/></hh:styles>`;
  return x + '</hh:refList><hh:compatibleDocument targetProgram="HWP201X"><hh:layoutCompatibility/></hh:compatibleDocument><hh:docOption><hh:linkinfo path="" pageInherit="0" footnoteInherit="0"/></hh:docOption></hh:head>';
}

function textXml(s) {
  let o = '', buf = '';
  const flush = () => { if (buf) { o += esc(buf); buf = ''; } };
  for (const ch of s) { if (ch === '\t') { flush(); o += '<hp:tab width="4000" leader="0" type="1"/>'; } else if (ch === '\n') { flush(); o += '<hp:lineBreak/>'; } else buf += ch; }
  flush();
  return o;
}

export function* sectionXml(m, si, ids) {
  const sec = m.sections[si], pg = sec.page;
  yield XML + `<hs:sec ${NS}>`;
  const secPr = `<hp:secPr id="" textDirection="HORIZONTAL" spaceColumns="1134" tabStop="8000" tabStopVal="4000" tabStopUnit="HWPUNIT" outlineShapeIDRef="0" memoShapeIDRef="0" textVerticalWidthHead="0" masterPageCnt="0"><hp:grid lineGrid="0" charGrid="0" wonggojiFormat="0"/><hp:startNum pageStartsOn="BOTH" page="0" pic="0" tbl="0" equation="0"/><hp:visibility hideFirstHeader="0" hideFirstFooter="0" hideFirstMasterPage="0" border="SHOW_ALL" fill="SHOW_ALL" hideFirstPageNum="0" hideFirstEmptyLine="0" showLineNumber="0"/><hp:lineNumberShape restartType="0" countBy="0" distance="0" startNumber="0"/><hp:pagePr landscape="${pg.landscape ? 'NARROWLY' : 'WIDELY'}" width="${pg.w}" height="${pg.h}" gutterType="LEFT_ONLY"><hp:margin header="4252" footer="4252" gutter="0" left="${pg.ml}" right="${pg.mr}" top="${pg.mt}" bottom="${pg.mb}"/></hp:pagePr></hp:secPr><hp:ctrl><hp:colPr id="" type="NEWSPAPER" layout="LEFT" colCount="1" sameSz="1" sameGap="0"/></hp:ctrl>`;
  let objId = 1000 + si * 100000;
  function* para(p, first) {
    yield `<hp:p id="0" paraPrIDRef="${p.ps | 0}" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0">`;
    if (first) yield `<hp:run charPrIDRef="${p.cs0 | 0}">${secPr}</hp:run>`;
    let any = false;
    for (const r of p.runs) {
      if (r.s !== undefined) { if (r.s === '') continue; any = true; yield `<hp:run charPrIDRef="${r.cs | 0}"><hp:t>${textXml(r.s)}</hp:t></hp:run>`; }
      else if (r.tbl) { any = true; yield `<hp:run charPrIDRef="${p.cs0 | 0}">`; yield* table(r.tbl); yield '</hp:run>'; }
      else if (r.pic) { const n = ids.get(r.pic.bin); if (n) { any = true; yield `<hp:run charPrIDRef="${p.cs0 | 0}">${picture(r.pic, n)}</hp:run>`; } }
    }
    if (!any) yield `<hp:run charPrIDRef="${p.cs0 | 0}"><hp:t/></hp:run>`;
    yield '</hp:p>';
  }
  function picture(p, name) {
    const id = ++objId, w = p.w || 8000, h = p.h || 6000;
    return `<hp:pic id="${id}" zOrder="0" numberingType="PICTURE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" href="" groupLevel="0" instid="${id}" reverse="0"><hp:offset x="0" y="0"/><hp:orgSz width="${w}" height="${h}"/><hp:curSz width="${w}" height="${h}"/><hp:flip horizontal="0" vertical="0"/><hp:rotationInfo angle="0" centerX="${w >> 1}" centerY="${h >> 1}" rotateimage="1"/><hp:renderingInfo><hc:transMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/><hc:scaMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/><hc:rotMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/></hp:renderingInfo><hp:imgRect><hc:pt0 x="0" y="0"/><hc:pt1 x="${w}" y="0"/><hc:pt2 x="${w}" y="${h}"/><hc:pt3 x="0" y="${h}"/></hp:imgRect><hp:imgClip left="0" right="${w}" top="0" bottom="${h}"/><hp:inMargin left="0" right="0" top="0" bottom="0"/><hp:imgDim dimwidth="${w}" dimheight="${h}"/><hc:img binaryItemIDRef="${name}" bright="0" contrast="0" effect="REAL_PIC" alpha="0"/><hp:effects/><hp:sz width="${w}" height="${h}" widthRelTo="ABSOLUTE" heightRelTo="ABSOLUTE" protect="0"/><hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="COLUMN" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/><hp:outMargin left="0" right="0" top="0" bottom="0"/></hp:pic>`;
  }
  function* table(t) {
    const id = ++objId;
    yield `<hp:tbl id="${id}" zOrder="0" numberingType="TABLE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" pageBreak="CELL" repeatHeader="0" rowCnt="${t.rows.length}" colCnt="${t.cols}" cellSpacing="0" borderFillIDRef="2" noAdjust="0"><hp:sz width="${t.w || 40000}" height="${t.h || 2000 * t.rows.length}" widthRelTo="ABSOLUTE" heightRelTo="ABSOLUTE" protect="0"/><hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="COLUMN" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/><hp:outMargin left="0" right="0" top="0" bottom="0"/><hp:inMargin left="510" right="510" top="141" bottom="141"/>`;
    for (const row of t.rows) {
      yield '<hp:tr>';
      for (const c of row) {
        yield `<hp:tc name="" header="0" hasMargin="0" protect="0" editable="0" dirty="0" borderFillIDRef="2"><hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="CENTER" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">`;
        if (!c.paras.length) yield '<hp:p id="0" paraPrIDRef="0" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="0"><hp:t/></hp:run></hp:p>';
        for (const p of c.paras) yield* para(p, false);
        yield `</hp:subList><hp:cellAddr colAddr="${c.col}" rowAddr="${c.row}"/><hp:cellSpan colSpan="${c.cs}" rowSpan="${c.rs}"/><hp:cellSz width="${c.w}" height="${c.h}"/><hp:cellMargin left="510" right="510" top="141" bottom="141"/></hp:tc>`;
      }
      yield '</hp:tr>';
    }
    yield '</hp:tbl>';
  }
  if (!sec.blocks.length) sec.blocks.push({t: 'p', ps: 0, cs0: 0, runs: []});
  let first = true;
  for (const p of sec.blocks) { yield* para(p, first); first = false; }
  yield '</hs:sec>';
}

// ---- ZIP writer (stored / deflate) ------------------------------------------------------------------------------
async function deflate(u8) {
  try { return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()); } catch { return null; }
}
const u16 = n => [n & 255, (n >> 8) & 255], u32 = n => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
// entries: [{name, data: Uint8Array|string|Blob, store?}] in order; yields Uint8Array chunks.
export async function* zipChunks(entries) {
  const enc = new TextEncoder(), cd = []; let pos = 0;
  for (const e of entries) {
    const data = typeof e.data === 'string' ? enc.encode(e.data) : e.data instanceof Uint8Array ? e.data : new Uint8Array(await e.data.arrayBuffer());
    let method = 0, body = data;
    if (!e.store && data.length > 64) { const z = await deflate(data); if (z && z.length < data.length) { method = 8; body = z; } }
    const name = enc.encode(e.name), crc = crc32(data);
    const lh = new Uint8Array([0x50, 0x4b, 3, 4, ...u16(20), ...u16(0x0800), ...u16(method), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(body.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...name]);
    yield lh; yield body;
    cd.push(new Uint8Array([0x50, 0x4b, 1, 2, ...u16(20), ...u16(20), ...u16(0x0800), ...u16(method), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(body.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(pos), ...name]));
    pos += lh.length + body.length;
  }
  let cdLen = 0; for (const c of cd) { yield c; cdLen += c.length; }
  yield new Uint8Array([0x50, 0x4b, 5, 6, 0, 0, 0, 0, ...u16(cd.length), ...u16(cd.length), ...u32(cdLen), ...u32(pos), 0, 0]);
}

export const HWPX_MIME = 'application/hwp+zip';
export async function* hwpxChunks(m, {title = ''} = {}) {
  const bin = new Map(), binEntries = []; // hwp bin id -> item id
  for (const [id, b] of m.bin) { const n = 'image' + (binEntries.length + 1); bin.set(id, n); binEntries.push({id: n, path: 'BinData/' + n + '.' + b.ext, mime: b.blob.type || 'image/' + b.ext, blob: b.blob}); }
  const entries = [{name: 'mimetype', data: HWPX_MIME, store: true}];
  entries.push({name: 'version.xml', data: XML + '<hv:HCFVersion xmlns:hv="http://www.hancom.co.kr/hwpml/2011/version" tagetApplication="WORDPROCESSOR" major="5" minor="0" micro="5" buildNumber="0" os="1" xmlVersion="1.4" application="HMP Web" appVersion="1"/>'});
  entries.push({name: 'META-INF/container.xml', data: XML + '<ocf:container xmlns:ocf="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:hpf="http://www.hancom.co.kr/schema/2011/hpf"><ocf:rootfiles><ocf:rootfile full-path="Contents/content.hpf" media-type="application/hwpml-package+xml"/><ocf:rootfile full-path="Preview/PrvText.txt" media-type="text/plain"/></ocf:rootfiles></ocf:container>'});
  entries.push({name: 'META-INF/manifest.xml', data: XML + '<odf:manifest xmlns:odf="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>'});
  let items = '<opf:item id="header" href="Contents/header.xml" media-type="application/xml"/>', spine = '<opf:itemref idref="header" linear="yes"/>';
  m.sections.forEach((_, i) => { items += `<opf:item id="section${i}" href="Contents/section${i}.xml" media-type="application/xml"/>`; spine += `<opf:itemref idref="section${i}" linear="yes"/>`; });
  for (const b of binEntries) items += `<opf:item id="${b.id}" href="${b.path}" media-type="${b.mime}" isEmbeded="1"/>`;
  items += '<opf:item id="settings" href="settings.xml" media-type="application/xml"/>';
  entries.push({name: 'Contents/content.hpf', data: XML + `<opf:package ${NS} version="" unique-identifier="" id=""><opf:metadata><opf:title>${esc(title)}</opf:title><opf:language>ko</opf:language></opf:metadata><opf:manifest>${items}</opf:manifest><opf:spine>${spine}</opf:spine></opf:package>`});
  entries.push({name: 'Contents/header.xml', data: headerXml(m)});
  m.sections.forEach((_, i) => { entries.push({name: `Contents/section${i}.xml`, data: [...sectionXml(m, i, bin)].join('')}); });
  for (const b of binEntries) entries.push({name: b.path, data: b.blob, store: true});
  entries.push({name: 'settings.xml', data: XML + '<ha:HWPApplicationSetting xmlns:ha="http://www.hancom.co.kr/hwpml/2011/app" xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0"><ha:CaretPosition listIDRef="0" paraIDRef="0" pos="0"/></ha:HWPApplicationSetting>'});
  const preview = m.paras.map(p => p.runs.map(r => r.s || '').join('')).filter(Boolean).join('\r\n').slice(0, 1024);
  entries.push({name: 'Preview/PrvText.txt', data: preview});
  yield* zipChunks(entries);
}
