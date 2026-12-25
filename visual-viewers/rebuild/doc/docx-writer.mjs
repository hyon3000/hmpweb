// Model -> brand-new minimal .docx (WordprocessingML written from scratch; nothing of the source file is reused).
import { xmlEsc, xmlText } from '../common/bytes.mjs?v=2922f7f6';
import { zipChunks, zipBlob } from '../common/zip-writer.mjs?v=0c7a7ca7';

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const clampInt = (v, lo, hi, d = 0) => (Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d);
const hex = (c) => (/^#[0-9a-f]{6}$/i.test(c ?? '') ? c.slice(1).toUpperCase() : null);

function rPr(r) {
  let x = '';
  if (r.font || r.eastFont) {
    const f = xmlEsc(r.font || r.eastFont), e = xmlEsc(r.eastFont || r.font);
    x += `<w:rFonts w:ascii="${f}" w:hAnsi="${f}" w:eastAsia="${e}" w:cs="${f}"/>`;
  }
  if (r.bold) x += '<w:b/><w:bCs/>'; else if (r.bold === false) x += '<w:b w:val="0"/><w:bCs w:val="0"/>'; // false only after an edit: switches off style bold
  if (r.italic) x += '<w:i/><w:iCs/>'; else if (r.italic === false) x += '<w:i w:val="0"/><w:iCs w:val="0"/>';
  if (r.strike) x += '<w:strike/>'; else if (r.strike === false) x += '<w:strike w:val="0"/>';
  const c = hex(r.color); if (c) x += `<w:color w:val="${c}"/>`;
  if (r.points) { const s = clampInt(r.points * 2, 2, 3276); x += `<w:sz w:val="${s}"/><w:szCs w:val="${s}"/>`; }
  if (r.underline) x += '<w:u w:val="single"/>'; else if (r.underline === false) x += '<w:u w:val="none"/>';
  if (r.script === 1) x += '<w:vertAlign w:val="superscript"/>'; else if (r.script === 2) x += '<w:vertAlign w:val="subscript"/>';
  return x ? `<w:rPr>${x}</w:rPr>` : '';
}
function textRuns(text, props) {
  let out = '';
  const parts = String(text).split(/(\n|\t)/);
  let buf = '';
  const flush = () => { if (buf) { out += `<w:t xml:space="preserve">${xmlText(buf)}</w:t>`; buf = ''; } };
  for (const p of parts) { if (p === '\n') { flush(); out += '<w:br/>'; } else if (p === '\t') { flush(); out += '<w:tab/>'; } else buf += p; }
  flush();
  return out ? `<w:r>${props}${out}</w:r>` : '';
}
function pPr(s = {}, extra = '') {
  let x = '';
  if (Number.isInteger(s.heading) && s.heading >= 1 && s.heading <= 9) x += `<w:pStyle w:val="Heading${s.heading}"/>`;
  else if (s.heading === 0) x += '<w:pStyle w:val="Title"/>';
  if (s.keepNext) x += '<w:keepNext/>';
  if (s.keepLines) x += '<w:keepLines/>';
  if (s.pageBreakBefore) x += '<w:pageBreakBefore/>';
  if (s.list && s.list.kind) x += `<w:numPr><w:ilvl w:val="${clampInt(s.list.level, 0, 8)}"/><w:numId w:val="${s.list.kind === 'decimal' ? 2 : 1}"/></w:numPr>`;
  const sp = [];
  if (Number.isFinite(s.before)) sp.push(`w:before="${clampInt(s.before, 0, 31680)}"`);
  if (Number.isFinite(s.after)) sp.push(`w:after="${clampInt(s.after, 0, 31680)}"`);
  if (Number.isFinite(s.lineSpacing) && s.lineSpacing !== 0) {
    if (s.lineMultiple === 1 || s.lineMultiple === undefined) sp.push(`w:line="${clampInt(Math.abs(s.lineSpacing), 20, 31680, 240)}" w:lineRule="auto"`);
    else sp.push(`w:line="${clampInt(Math.abs(s.lineSpacing), 20, 31680, 240)}" w:lineRule="${s.lineSpacing < 0 ? 'exact' : 'atLeast'}"`);
  }
  if (sp.length) x += `<w:spacing ${sp.join(' ')}/>`;
  const ind = [];
  if (Number.isFinite(s.left)) ind.push(`w:left="${clampInt(s.left, -31680, 31680)}"`);
  if (Number.isFinite(s.right)) ind.push(`w:right="${clampInt(s.right, -31680, 31680)}"`);
  if (Number.isFinite(s.firstLine) && s.firstLine !== 0) ind.push(s.firstLine < 0 ? `w:hanging="${clampInt(-s.firstLine, 0, 31680)}"` : `w:firstLine="${clampInt(s.firstLine, 0, 31680)}"`);
  if (ind.length) x += `<w:ind ${ind.join(' ')}/>`;
  if (s.align) x += `<w:jc w:val="${{ left: 'left', center: 'center', right: 'right', justify: 'both' }[s.align] ?? 'left'}"/>`;
  x += extra;
  return x ? `<w:pPr>${x}</w:pPr>` : '';
}
function sectPr(g = {}, refs = '') {
  const w = clampInt(g.width, 1440, 31680, 12240), h = clampInt(g.height, 1440, 31680, 15840);
  const m = (v, d) => clampInt(v, 0, Math.min(w, h) / 2, d);
  const cols = g.columnsMinusOne > 0 && g.columnsMinusOne < 8 ? `<w:cols w:num="${g.columnsMinusOne + 1}" w:space="${clampInt(g.columnGap, 0, 2880, 720)}"/>` : '';
  return `<w:sectPr>${refs.replace('<w:titlePg/>', '')}<w:pgSz w:w="${w}" w:h="${h}"${g.orientation === 1 ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="${m(g.top, 1440)}" w:right="${m(g.right, 1800)}" w:bottom="${m(g.bottom, 1440)}" w:left="${m(g.left, 1800)}" w:header="720" w:footer="720" w:gutter="0"/>${cols}${refs.includes('<w:titlePg/>') ? '<w:titlePg/>' : ''}</w:sectPr>`;
}

export function buildDocx(model) {
  const rels = [], media = new Map(), used = [], linkRel = new Map();
  let relN = 1, imgN = 0;
  const addRel = (type, target, external) => { const id = `rId${++relN + 5}`; rels.push(`<Relationship Id="${id}" Type="${type}" Target="${xmlEsc(target)}"${external ? ' TargetMode="External"' : ''}/>`); return id; };
  const mediaRel = (idx) => {
    if (media.has(idx)) return media.get(idx);
    const m = model.media?.[idx]; if (!m) return null;
    const name = `media/image${++imgN}.${m.ext}`;
    const id = addRel('http://schemas.openxmlformats.org/officeDocument/2006/relationships/image', name);
    // m.load: a big file's picture is read from the file only when the zip reaches it (one picture in memory at a time)
    used.push({ name: `word/${name}`, data: m.bytes ?? (async function* () { const b = await m.load(); for (let o = 0; o < b.length; o += 1048576) yield b.subarray(o, o + 1048576); }) });
    const v = { id, n: imgN, name }; media.set(idx, v); return v;
  };
  // Pre-pass: relationship ids must be known before the body is streamed out.
  const eachPara = function* () {
    for (const b of model.blocks) {
      if (b.kind === 'paragraph') yield b;
      else if (b.kind === 'table') for (const r of b.rows) for (const c of r.cells) yield* c.paragraphs;
    }
  };
  const goodLink = (l) => /^(https?:|mailto:)/i.test(l ?? '');
  for (const p of eachPara()) for (const r of p.runs ?? []) {
    if (r.picture) mediaRel(r.picture.media);
    else if (goodLink(r.link) && !linkRel.has(r.link)) linkRel.set(r.link, addRel('http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink', r.link, true));
  }
  const hfs = (model.headerFooters ?? []).filter((h) => h.blocks?.length);
  const hfParas = function* (h) { for (const b of h.blocks) { if (b.kind === 'paragraph') yield b; else if (b.kind === 'table') for (const r of b.rows) for (const c of r.cells) yield* c.paragraphs; } };
  for (const h of hfs) {
    h.used = new Set();
    for (const p of hfParas(h)) for (const r of p.runs ?? []) {
      if (r.picture) { if (mediaRel(r.picture.media)) h.used.add(r.picture.media); }
      else if (goodLink(r.link) && !linkRel.has(r.link)) linkRel.set(r.link, addRel('http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink', r.link, true));
    }
  }
  // pic.crop = {l,t,r,b}: shares of the full image that are cut away (a:srcRect counts in 1/1000 of a percent); width / height are the size that is SEEN.
  const srcRect = (c) => {
    if (!c) return '';
    const v = (x) => clampInt((x || 0) * 100000, 0, 95000);
    return v(c.l) || v(c.t) || v(c.r) || v(c.b) ? `<a:srcRect l="${v(c.l)}" t="${v(c.t)}" r="${v(c.r)}" b="${v(c.b)}"/>` : '';
  };
  const picture = (pic) => {
    const rel = mediaRel(pic.media); if (!rel) return '';
    const cx = clampInt(pic.width * 635, 9525, 12e6, 1e6), cy = clampInt(pic.height * 635, 9525, 12e6, 1e6);
    const gfx = `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${rel.n}" name="image${rel.n}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rel.id}"/>${srcRect(pic.crop)}<a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>`;
    // A floating picture (pic.float = {x, y} in twips from the page's top-left): anchored to the paragraph, in front of the text, no wrapping.
    if (pic.float) {
      const ox = clampInt(pic.float.x * 635, -12e6, 1.2e8, 0), oy = clampInt(pic.float.y * 635, -12e6, 1.2e8, 0);
      const name = xmlEsc(pic.name || `Picture ${rel.n}`);
      return `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="${251659264 + (Number.isFinite(pic.z) ? pic.z : rel.n) * 1024}" behindDoc="${pic.behind ? 1 : 0}" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="${['page', 'margin', 'column'].includes(pic.float.relH) ? pic.float.relH : 'page'}"><wp:posOffset>${ox}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="${['page', 'margin', 'paragraph'].includes(pic.float.relV) ? pic.float.relV : 'page'}"><wp:posOffset>${oy}</wp:posOffset></wp:positionV><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>${pic.wrap === 'square' ? '<wp:wrapSquare wrapText="bothSides"/>' : pic.wrap === 'topAndBottom' ? '<wp:wrapTopAndBottom/>' : '<wp:wrapNone/>'}<wp:docPr id="${rel.n}" name="${name}" descr="${name}"/><wp:cNvGraphicFramePr/>${gfx}</wp:anchor></w:drawing></w:r>`;
    }
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${rel.n}" name="Picture ${rel.n}"/><wp:cNvGraphicFramePr/>${gfx}</wp:inline></w:drawing></w:r>`;
  };
  const para = (p, extra = '') => {
    let body = '';
    for (const r of p.runs ?? []) {
      if (r.picture) { body += picture(r.picture); continue; }
      const t = textRuns(r.text ?? '', rPr(r));
      if (goodLink(r.link) && t) {
        body += `<w:hyperlink r:id="${linkRel.get(r.link)}">${t}</w:hyperlink>`;
      } else body += t;
    }
    return `<w:p>${pPr(p.style, extra)}${body}</w:p>`;
  };
  const table = (t) => {
    const rows = t.rows.filter((r) => r.cells.length);
    const ncol = Math.max(1, ...rows.map((r) => r.cells.length));
    const grid = Array.from({ length: ncol }, (_, i) => clampInt(Math.max(...rows.map((r) => r.widths?.[i] || 0)), 700, 31680, 2000));
    let x = `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="808080"/>`).join('')}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="70" w:type="dxa"/><w:right w:w="70" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${grid.map((g) => `<w:gridCol w:w="${g}"/>`).join('')}</w:tblGrid>`;
    for (const r of rows) {
      x += '<w:tr>';
      r.cells.forEach((c, i) => {
        const w = grid[i];
        const ps = c.paragraphs.length ? c.paragraphs : [{ runs: [] }];
        x += `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/></w:tcPr>${ps.map((p) => para(p)).join('')}</w:tc>`;
      });
      x += '</w:tr>';
    }
    return x + '</w:tbl><w:p/>';
  };
  // Header and footer parts (word/headerN.xml, footerN.xml), each with its own relationships file for its pictures and links.
  const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const hfParts = [], hfRefs = new Map();   // section index -> '<w:headerReference .../>...'
  hfs.forEach((h, k) => {
    const name = `${h.kind}${k + 1}.xml`, id = addRel(`${REL}/${h.kind}`, name);
    const body = h.blocks.map((b) => (b.kind === 'table' ? table(b) : b.kind === 'paragraph' ? para(b) : '')).join('') || '<w:p/>';
    const tag = h.kind === 'header' ? 'hdr' : 'ftr';
    const rl = [...h.used].map((idx) => { const v = media.get(idx); return `<Relationship Id="${v.id}" Type="${REL}/image" Target="${v.name}"/>`; });
    for (const p of hfParas(h)) for (const r of p.runs ?? []) if (goodLink(r.link) && linkRel.has(r.link)) rl.push(`<Relationship Id="${linkRel.get(r.link)}" Type="${REL}/hyperlink" Target="${xmlEsc(r.link)}" TargetMode="External"/>`);
    hfParts.push({ name: `word/${name}`, data: `${HEAD}<w:${tag} ${NS}>${body}</w:${tag}>` });
    if (rl.length) hfParts.push({ name: `word/_rels/${name}.rels`, data: `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${[...new Set(rl)].join('')}</Relationships>` });
    hfRefs.set(h.section, (hfRefs.get(h.section) ?? '') + `<w:${h.kind}Reference w:type="${h.type}" r:id="${id}"/>`);
    if (h.type === 'first') hfRefs.set(h.section, hfRefs.get(h.section) + '<w:titlePg/>');
    h.partName = name;
  });
  const refsOf = (sec) => hfRefs.get(sec) ?? '';
  async function* docChunks() {
    let body = '', lastGeo = null, sectionSeen = 0, cur = -1;
    const blocks = model.blocks;
    yield `${HEAD}<w:document ${NS}><w:body>`;
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (b.kind === 'section') {
        if (sectionSeen++ > 0 && lastGeo) body += `<w:p><w:pPr>${sectPr(lastGeo, refsOf(cur))}</w:pPr></w:p>`;
        lastGeo = b.geometry; cur++;
      } else if (b.kind === 'pageBreak') {
        if (blocks[i + 1]?.kind === 'section') continue;
        body += '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
      } else if (b.kind === 'paragraph') body += para(b);
      else if (b.kind === 'table') body += table(b);
      if (body.length > 65536) { yield body; body = ''; }
    }
    yield `${body || '<w:p/>'}${sectPr(lastGeo ?? {}, refsOf(Math.max(cur, 0)))}</w:body></w:document>`;
  }
  const docRels = `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>${rels.join('')}</Relationships>`;
  const exts = new Set(used.map((u) => u.name.split('.').pop()));
  const ct = `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${[...exts].map((e) => `<Default Extension="${e}" ContentType="${{ png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', emf: 'image/x-emf', wmf: 'image/x-wmf', tiff: 'image/tiff' }[e] ?? 'application/octet-stream'}"/>`).join('')}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/></Types>`;
  const rootRels = `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  return [
    { name: '[Content_Types].xml', data: ct },
    { name: '_rels/.rels', data: rootRels },
    { name: 'word/document.xml', data: docChunks },
    { name: 'word/_rels/document.xml.rels', data: docRels },
    { name: 'word/styles.xml', data: STYLES },
    { name: 'word/numbering.xml', data: NUMBERING },
    { name: 'word/settings.xml', data: `${HEAD}<w:settings ${NS}><w:defaultTabStop w:val="720"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>` },
    ...hfParts,
    ...used,
  ];
}
export const saveChunks = (model) => zipChunks(buildDocx(model));
export const save = (model) => zipBlob(buildDocx(model), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');

const heading = (n, sz, extra = '') => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${sz}"/></w:rPr></w:style>`;
const STYLES = `${HEAD}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Malgun Gothic" w:cs="Times New Roman"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="en-US" w:eastAsia="ko-KR"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => heading(n, Math.max(20, 56 - n * 6))).join('')}<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:rPr><w:b/><w:sz w:val="52"/></w:rPr></w:style><w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style></w:styles>`;
const lvl = (i, fmt, text, left) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${left}" w:hanging="360"/></w:pPr></w:lvl>`;
const NUMBERING = `${HEAD}<w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${[0, 1, 2, 3].map((i) => lvl(i, 'bullet', '•', 720 * (i + 1))).join('')}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${[0, 1, 2, 3].map((i) => lvl(i, 'decimal', `%${i + 1}.`, 720 * (i + 1))).join('')}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>`;
