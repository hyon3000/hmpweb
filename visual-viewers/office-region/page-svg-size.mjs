// ONE page-SVG size check for the rHWP page views (mount-hwp-reader, mount-hwpx-window-dev2, hwp-save-as).
// No DOM insertion: the SVG is only parsed to read its size and is later used in image mode, never as executable markup.
// width/height must be plain numbers or px ('210mm' is not 210 px); otherwise the viewBox size is used.
export function pageSvgSize(svg,limit=8*1024*1024,{maxSide=4096,maxPixels=4194304}={}){
 if(typeof svg!=='string'||svg.length>limit)throw new Error('Invalid page SVG');
 const d=new DOMParser().parseFromString(svg,'image/svg+xml'),r=d.documentElement;
 if(r.localName!=='svg'||r.namespaceURI!=='http://www.w3.org/2000/svg'||d.querySelector('parsererror')||d.doctype)throw new Error('Invalid page SVG');
 const parse=s=>{const m=/^([0-9]+(?:\.[0-9]+)?)(px)?$/.exec(s??'');return m?Number(m[1]):NaN};
 let w=parse(r.getAttribute('width')),h=parse(r.getAttribute('height'));
 const vb=(r.getAttribute('viewBox')??'').trim().split(/[\s,]+/).map(Number);
 if(!(w>0&&h>0)&&vb.length===4&&vb.every(Number.isFinite)){w=vb[2];h=vb[3]}
 if(![w,h].every(n=>Number.isFinite(n)&&n>0&&n<=maxSide)||w*h>maxPixels)throw new Error('Page raster budget exceeded');
 return {width:Math.ceil(w),height:Math.ceil(h),widthPt:w*.75,heightPt:h*.75};
}
