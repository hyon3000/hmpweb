// A single viewport-sized PDF, raster image only. NOT a faithful Office page export.
import {recordText} from './text-record.mjs';
const enc=new TextEncoder();
export function jpegPdf(jpeg,w,h,widthPt=w*0.75,heightPt=h*0.75){
  if(!(jpeg instanceof Uint8Array)||!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w*h>4194304||![widthPt,heightPt].every(n=>Number.isFinite(n)&&n>0&&n<=14400))throw new Error('PDF tile dimensions');
  const fmt=n=>n.toFixed(6).replace(/\\.?0+$/,'');
  const wp=fmt(widthPt),hp=fmt(heightPt);
  if(Number(wp)<=0||Number(hp)<=0)throw new Error('PDF dimensions too small');
  const chunks=[],offsets=[0];let pos=0;
  const put=x=>{const b=typeof x==='string'?enc.encode(x):x;chunks.push(b);pos+=b.length};
  const obj=(n,s)=>{offsets[n]=pos;put(`${n} 0 obj\n${s}\nendobj\n`)};
  put('%PDF-1.7\n');
  obj(1,'<< /Type /Catalog /Pages 2 0 R >>');
  obj(2,'<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3,`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${wp} ${hp}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
  offsets[4]=pos;put(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);put(jpeg);put('\nendstream\nendobj\n');
  const commands=`q\n${wp} 0 0 ${hp} 0 0 cm\n/Im0 Do\nQ\n`;
  obj(5,`<< /Length ${enc.encode(commands).length} >>\nstream\n${commands}endstream`);
  const xref=pos;put('xref\n0 6\n0000000000 65535 f \n');for(let i=1;i<=5;i++)put(String(offsets[i]).padStart(10,'0')+' 00000 n \n');
  put(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(chunks,{type:'application/pdf'});
}
// Rectangle coordinates in a fixed-grid preview, not original print layout.
// `x/y/w/h` are document-space CSS pixels. The worker creates only the visible tile.
export async function renderTile(cells,{x,y,w,h,scale=1,colWidth=100,rowHeight=24}){
  if(![x,y,w,h,scale,colWidth,rowHeight].every(Number.isFinite)||x<0||y<0||w<=0||h<=0||scale<=0||colWidth<=0||rowHeight<=0)throw new Error('Invalid viewport');
  const pw=Math.ceil(w*scale),ph=Math.ceil(h*scale);
  if(pw*ph>4194304||pw>4096||ph>4096)throw new Error('Viewport pixel budget exceeded');
  const canvas=new OffscreenCanvas(pw,ph),ctx=canvas.getContext('2d',{alpha:false});recordText(ctx);
  ctx.fillStyle='white';ctx.fillRect(0,0,pw,ph);ctx.scale(scale,scale);ctx.translate(-x,-y);
  ctx.strokeStyle='#aaa';ctx.lineWidth=0.5;ctx.fillStyle='#111';ctx.font='12px sans-serif';ctx.textBaseline='middle';
  const c1=Math.floor(x/colWidth),c2=Math.ceil((x+w)/colWidth);
  const r1=Math.floor(y/rowHeight),r2=Math.ceil((y+h)/rowHeight);
  if((c2-c1)*(r2-r1)>4096)throw new Error('Too many visible cells');
  for(let c=c1;c<=c2;c++){ctx.beginPath();ctx.moveTo(c*colWidth,y);ctx.lineTo(c*colWidth,y+h);ctx.stroke()}
  for(let r=r1;r<=r2;r++){ctx.beginPath();ctx.moveTo(x,r*rowHeight);ctx.lineTo(x+w,r*rowHeight);ctx.stroke()}
  for(const c of cells){
    const left=(c.col-1)*colWidth,top=(c.row-1)*rowHeight;
    ctx.save();ctx.beginPath();ctx.rect(left,top,colWidth,rowHeight);ctx.clip();ctx.fillText(String(c.value??''),left+4,top+rowHeight/2);ctx.restore();
  }
  const jpg=await canvas.convertToBlob({type:'image/jpeg',quality:0.92});
  canvas.width=canvas.height=1;
  return jpegPdf(new Uint8Array(await jpg.arrayBuffer()),pw,ph,w*0.75,h*0.75);
}
