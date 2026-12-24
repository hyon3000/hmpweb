// The one <hp:pic> builder for HWPX (the HWPX writer for the rebuilt .hwpx and doc-picture-xml.mjs for pictures added to an existing .hwpx both use it).
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// w h = the SEEN size (the cropped part). crop = {l, t, r, b} (shares of the full picture cut away from each side, optional): the full picture
// is then w / (1 - l - r) wide, and hp:imgDim / hp:imgClip say which part of it shows.
// zOrder: stacking value (default: floating pictures get 1000 + id % 1000, inline ones 0).
export function hwpPicXml({ id, bin, w, h, floating, x = 0, y = 0, crop = null, zOrder = null }) {   // w h x y in HWPUNIT (1/7200 in)
  const c = crop && (crop.l > 0 || crop.t > 0 || crop.r > 0 || crop.b > 0) ? { l: Math.max(0, +crop.l || 0), t: Math.max(0, +crop.t || 0), r: Math.max(0, +crop.r || 0), b: Math.max(0, +crop.b || 0) } : null;
  const dw = c ? Math.round(w / Math.max(0.05, 1 - c.l - c.r)) : w, dh = c ? Math.round(h / Math.max(0.05, 1 - c.t - c.b)) : h;
  const clip = c ? `left="${Math.round(c.l * dw)}" right="${dw - Math.round(c.r * dw)}" top="${Math.round(c.t * dh)}" bottom="${dh - Math.round(c.b * dh)}"` : `left="0" right="${w}" top="0" bottom="${h}"`;
  const z = zOrder != null ? zOrder : floating ? 1000 + (id % 1000) : 0;
  const pos = floating
    ? `<hp:pos treatAsChar="0" affectLSpacing="0" flowWithText="0" allowOverlap="1" holdAnchorAndSO="0" vertRelTo="PAPER" horzRelTo="PAPER" vertAlign="TOP" horzAlign="LEFT" vertOffset="${Math.max(0, y | 0)}" horzOffset="${Math.max(0, x | 0)}"/>`
    : '<hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="COLUMN" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/>';
  return `<hp:pic id="${id}" zOrder="${z}" numberingType="PICTURE" textWrap="${floating ? 'IN_FRONT_OF_TEXT' : 'TOP_AND_BOTTOM'}" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" href="" groupLevel="0" instid="${id}" reverse="0"><hp:offset x="0" y="0"/><hp:orgSz width="${w}" height="${h}"/><hp:curSz width="${w}" height="${h}"/><hp:flip horizontal="0" vertical="0"/><hp:rotationInfo angle="0" centerX="${w >> 1}" centerY="${h >> 1}" rotateimage="1"/><hp:renderingInfo><hc:transMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/><hc:scaMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/><hc:rotMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/></hp:renderingInfo><hp:imgRect><hc:pt0 x="0" y="0"/><hc:pt1 x="${w}" y="0"/><hc:pt2 x="${w}" y="${h}"/><hc:pt3 x="0" y="${h}"/></hp:imgRect><hp:imgClip ${clip}/><hp:inMargin left="0" right="0" top="0" bottom="0"/><hp:imgDim dimwidth="${dw}" dimheight="${dh}"/><hc:img binaryItemIDRef="${esc(bin)}" bright="0" contrast="0" effect="REAL_PIC" alpha="0"/><hp:effects/><hp:sz width="${w}" height="${h}" widthRelTo="ABSOLUTE" heightRelTo="ABSOLUTE" protect="0"/>${pos}<hp:outMargin left="0" right="0" top="0" bottom="0"/></hp:pic>`;
}
