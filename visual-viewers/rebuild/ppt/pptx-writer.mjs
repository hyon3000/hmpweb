// Model -> brand-new minimal .pptx (PresentationML written from scratch; one blank master + layout + theme).
import { xmlEsc, xmlText } from '../common/bytes.mjs?v=2922f7f6';
import { zipChunks, zipBlob } from '../common/zip-writer.mjs?v=b46d7dd1';

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const E = (v) => Math.max(0, Math.round(v * 1587.5)); // 1/576 in -> EMU
const Es = (v) => Math.round(v * 1587.5);
const hex = (c) => (/^#[0-9a-f]{6}$/i.test(c ?? '') ? c.slice(1).toUpperCase() : null);
const RT = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function runXml(r, defPts) {
  const attrs = [`lang="${/[가-힯]/.test(r.text) ? 'ko-KR' : 'en-US'}"`];
  const pts = r.points || defPts;
  if (pts) attrs.push(`sz="${Math.max(100, Math.min(400000, Math.round(pts * 100)))}"`);
  if (r.bold) attrs.push('b="1"'); else if (r.bold === false) attrs.push('b="0"');
  if (r.italic) attrs.push('i="1"'); else if (r.italic === false) attrs.push('i="0"');
  if (r.underline) attrs.push('u="sng"'); else if (r.underline === false) attrs.push('u="none"');
  if (r.strike) attrs.push('strike="sngStrike"'); else if (r.strike === false) attrs.push('strike="noStrike"');
  if (r.script === 1) attrs.push('baseline="30000"'); else if (r.script === 2) attrs.push('baseline="-25000"');
  let inner = '';
  const c = hex(r.color); if (c) inner += `<a:solidFill><a:srgbClr val="${c}"/></a:solidFill>`;
  if (r.font) { const f = xmlEsc(r.font); inner += `<a:latin typeface="${f}"/><a:ea typeface="${f}"/><a:cs typeface="${f}"/>`; }
  const rpr = (tag) => `<a:${tag} ${attrs.join(' ')}${inner ? `>${inner}</a:${tag}>` : '/>'}`;
  const parts = String(r.text).split('\n');
  return parts.map((t, i) => (i ? `<a:br>${rpr('rPr')}</a:br>` : '') + (t ? `<a:r>${rpr('rPr')}<a:t>${xmlText(t)}</a:t></a:r>` : '')).join('');
}
function paraXml(p) {
  let pp = [];
  const lvl = Math.max(0, Math.min(8, p.level | 0));
  if (lvl) pp.push(`lvl="${lvl}"`);
  const emu = (v) => Math.round(v * 1587.5);
  // PPT stores absolute positions: marL = text start, indent = first-line / bullet start. OOXML indent is relative.
  if (p.marL !== undefined || p.indent !== undefined || p.bullet) {
    const marL = p.marL !== undefined ? emu(p.marL) : p.bullet ? 285750 * (lvl + 1) : 0;
    const ind = p.marL !== undefined || p.indent !== undefined ? emu(p.indent ?? 0) - marL : p.bullet ? -285750 : 0;
    pp.push(`marL="${marL}"`, `indent="${ind}"`);
  }
  if (p.align) pp.push(`algn="${{ left: 'l', center: 'ctr', right: 'r', justify: 'just' }[p.align] ?? 'l'}"`);
  let inner = '';
  if (p.lineSpacing > 0 && p.lineSpacing < 500) inner += `<a:lnSpc><a:spcPct val="${p.lineSpacing * 1000}"/></a:lnSpc>`;
  if (p.bullet) inner += `<a:buFont typeface="Arial"/><a:buChar char="${xmlEsc(p.bulletChar || '•')}"/>`; else inner += '<a:buNone/>';
  const runs = p.runs.map((r) => runXml(r, p.defaultPoints)).join('');
  const last = p.runs.at(-1);
  const end = !runs ? `<a:endParaRPr lang="en-US" sz="${Math.round((p.defaultPoints || 18) * 100)}"/>` : '';
  return `<a:p><a:pPr ${pp.join(' ')}>${inner}</a:pPr>${runs}${end}</a:p>`;
}
const srcRectXml = (c) => {
  if (!c) return '';
  const at = ['l', 't', 'r', 'b'].map((k) => [k, Math.round(Math.max(0, +c[k] || 0) * 100000)]).filter(([, v]) => v > 0).map(([k, v]) => ` ${k}="${v}"`).join('');
  return at ? `<a:srcRect${at}/>` : '';
};
function xfrm(s) {
  const a = [];
  if (s.rot) a.push(`rot="${Math.round(s.rot * 60000)}"`); if (s.flipH) a.push('flipH="1"'); if (s.flipV) a.push('flipV="1"');
  return `<a:xfrm ${a.join(' ')}><a:off x="${Es(s.x)}" y="${Es(s.y)}"/><a:ext cx="${E(s.w)}" cy="${E(s.h)}"/></a:xfrm>`;
}
const spPrFill = (s) => (hex(s.fill) ? `<a:solidFill><a:srgbClr val="${hex(s.fill)}"/></a:solidFill>` : '<a:noFill/>');
const spPrLine = (s) => (s.line ? `<a:ln w="${Math.max(0, Math.min(20116800, Math.round(s.line.width)))}"><a:solidFill><a:srgbClr val="${hex(s.line.color) ?? '000000'}"/></a:solidFill></a:ln>` : '<a:ln><a:noFill/></a:ln>');

export function buildPptx(model) {
  const parts = [], slideRels = [];
  const usedMedia = new Set();
  const slideXmls = model.slides.map((slide, si) => {
    const rels = [`<Relationship Id="rId1" Type="${RT}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>`];
    const mediaRel = new Map();
    let nid = 2, body = '';
    for (const s of slide.shapes) {
      const id = nid++, name = xmlEsc(`${s.kind === 'picture' ? 'Picture' : 'Shape'} ${id}`);
      if (s.kind === 'picture') {
        const m = model.media[s.media];
        if (!m || m.lost) continue;
        usedMedia.add(s.media);
        let rid = mediaRel.get(s.media);
        if (!rid) { rid = `rId${rels.length + 1}`; mediaRel.set(s.media, rid); rels.push(`<Relationship Id="${rid}" Type="${RT}/image" Target="../media/image${s.media + 1}.${m.ext}"/>`); }
        body += `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${name}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rid}"/>${srcRectXml(s.crop)}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(s)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
      } else if (s.kind === 'line') {
        body += `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>${xfrm(s)}<a:prstGeom prst="line"><a:avLst/></a:prstGeom>${spPrLine(s)}</p:spPr></p:cxnSp>`;
      } else {
        const hasText = s.paragraphs?.length;
        const isBox = hasText && !s.fill && !s.line;
        const bodyPr = `<a:bodyPr wrap="${s.wrap === false ? 'none' : 'square'}" rtlCol="0" anchor="${s.anchor ?? 't'}"><a:noAutofit/></a:bodyPr>`;
        body += `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr${isBox ? ' txBox="1"' : ''}/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(s)}<a:prstGeom prst="${s.geom || 'rect'}">${s.geom === 'roundRect' && Number.isFinite(s.adj) ? `<a:avLst><a:gd name="adj" fmla="val ${s.adj}"/></a:avLst>` : '<a:avLst/>'}</a:prstGeom>${spPrFill(s)}${spPrLine(s)}</p:spPr>` +
          (hasText ? `<p:txBody>${bodyPr}<a:lstStyle/>${s.paragraphs.map(paraXml).join('')}</p:txBody>` : '') + '</p:sp>';
      }
    }
    const bg = hex(slide.bg) ? `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="${hex(slide.bg)}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>` : '';
    slideRels.push(`${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`);
    return `${HEAD}<p:sld ${NS}><p:cSld>${bg}<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${body}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
  });
  const n = model.slides.length;
  const mediaExt = new Set(); for (const i of usedMedia) mediaExt.add(model.media[i].ext);
  const ctype = { png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', tiff: 'image/tiff', emf: 'image/x-emf', wmf: 'image/x-wmf' };
  const ct = `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${[...mediaExt].map((e) => `<Default Extension="${e}" ContentType="${ctype[e]}"/>`).join('')}<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${model.slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('')}</Types>`;
  const W = E(model.size?.w || 5760), H = E(model.size?.h || 4320);
  const pres = `${HEAD}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${model.slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${W}" cy="${H}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
  const presRels = `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RT}/slideMaster" Target="slideMasters/slideMaster1.xml"/><Relationship Id="rId2" Type="${RT}/theme" Target="theme/theme1.xml"/>${model.slides.map((_, i) => `<Relationship Id="rId${i + 3}" Type="${RT}/slide" Target="slides/slide${i + 1}.xml"/>`).join('')}</Relationships>`;
  const emptyTree = '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree>';
  const master = `${HEAD}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>${emptyTree}</p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`;
  const layout = `${HEAD}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank">${emptyTree}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
  const rel1 = (type, target) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RT}/${type}" Target="${target}"/></Relationships>`;
  const out = [
    { name: '[Content_Types].xml', data: ct },
    { name: '_rels/.rels', data: rel1('officeDocument', 'ppt/presentation.xml') },
    { name: 'ppt/presentation.xml', data: pres },
    { name: 'ppt/_rels/presentation.xml.rels', data: presRels },
    { name: 'ppt/slideMasters/slideMaster1.xml', data: master },
    { name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RT}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="${RT}/theme" Target="../theme/theme1.xml"/></Relationships>` },
    { name: 'ppt/slideLayouts/slideLayout1.xml', data: layout },
    { name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data: rel1('slideMaster', '../slideMasters/slideMaster1.xml') },
    { name: 'ppt/theme/theme1.xml', data: THEME },
  ];
  slideXmls.forEach((x, i) => { out.push({ name: `ppt/slides/slide${i + 1}.xml`, data: x }, { name: `ppt/slides/_rels/slide${i + 1}.xml.rels`, data: slideRels[i] }); });
  for (const i of usedMedia) out.push({ name: `ppt/media/image${i + 1}.${model.media[i].ext}`, data: model.media[i].bytes ?? (() => model.media[i].stream()), ...(model.media[i].bytes ? {} : { store: true }) });
  return out;
}
export const saveChunks = (model) => zipChunks(buildPptx(model));
export const save = (model) => zipBlob(buildPptx(model), 'application/vnd.openxmlformats-officedocument.presentationml.presentation');

const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
const THEME = `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Rebuilt"><a:themeElements><a:clrScheme name="Rebuilt"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F2937"/></a:dk2><a:lt2><a:srgbClr val="E5E7EB"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="Rebuilt"><a:majorFont><a:latin typeface="Arial"/><a:ea typeface="Malgun Gothic"/><a:cs typeface="Arial"/></a:majorFont><a:minorFont><a:latin typeface="Arial"/><a:ea typeface="Malgun Gothic"/><a:cs typeface="Arial"/></a:minorFont></a:fontScheme><a:fmtScheme name="Rebuilt"><a:fillStyleLst>${fill}${fill}${fill}</a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst>${fill}${fill}${fill}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
