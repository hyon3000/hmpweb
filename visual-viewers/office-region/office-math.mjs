// Small bounded OMML box layout. Uses browser font metrics, never executes markup.
const kids=n=>Array.from(n?.children??[]), c=(n,k)=>kids(n).find(x=>x.localName===k), attr=(n,k,d)=>Array.from(n?.attributes??[]).find(x=>x.localName===k)?.value??d;
export function layoutOfficeMath(ctx,root,size=20,color='#111'){
 let count=0;const font=s=>`${s}px "Cambria Math", "STIX Two Math", "DejaVu Serif", serif`;
 function text(t,s){ctx.font=font(s);const m=ctx.measureText(t);return {w:m.width,up:s*.82,down:s*.24,paint(x,y){ctx.font=font(s);ctx.fillStyle=color;ctx.textBaseline='alphabetic';ctx.fillText(t,x,y)}}}
 function row(boxes){return {w:boxes.reduce((a,b)=>a+b.w,0),up:Math.max(0,...boxes.map(b=>b.up)),down:Math.max(0,...boxes.map(b=>b.down)),paint(x,y){for(const b of boxes){b.paint(x,y);x+=b.w}}}}
 function visit(n,s,depth=0){if(!n)return row([]);if(++count>4096||depth>32)throw Error('OMML layout budget');const tag=n.localName,V=(k,sz=s)=>visit(c(n,k),sz,depth+1),vs=k=>kids(n).filter(x=>x.localName===k).map(x=>visit(x,s,depth+1));
 if(tag==='r')return text(c(n,'t')?.textContent??'',s);
 if(tag==='sSub'||tag==='sSup'||tag==='sSubSup'){const b=V('e'),sub=V('sub',s*.68),sup=V('sup',s*.68),dy=s*.32,uy=s*.48;return {w:b.w+Math.max(sub.w,sup.w),up:Math.max(b.up,sup.up+uy),down:Math.max(b.down,sub.down+dy),paint(x,y){b.paint(x,y);sub.paint(x+b.w,y+dy);sup.paint(x+b.w,y-uy)}}}
 if(tag==='d'){const pr=c(n,'dPr'),sep=attr(c(pr,'sepChr'),'val','|'),es=vs('e');return row([text(attr(c(pr,'begChr'),'val','('),s),...es.flatMap((b,i)=>i?[text(sep,s),b]:[b]),text(attr(c(pr,'endChr'),'val',')'),s)])}
 if(tag==='f'){const n=V('num',s*.85),d=V('den',s*.85),w=Math.max(n.w,d.w)+s*.3,up=n.up+n.down+s*.18,down=d.up+d.down+s*.18;return {w,up,down,paint(x,y){n.paint(x+(w-n.w)/2,y-n.down-s*.12);d.paint(x+(w-d.w)/2,y+d.up+s*.12);ctx.fillStyle=color;ctx.fillRect(x,y-s*.035,w,Math.max(.7,s*.07))}}}
 if(tag==='nary'){const op=text(attr(c(c(n,'naryPr'),'chr'),'val','∑'),s*1.35),sub=V('sub',s*.65),sup=V('sup',s*.65),w=Math.max(op.w,sub.w,sup.w);return row([{w,up:op.up+sup.up+sup.down,down:op.down+sub.up+sub.down,paint(x,y){op.paint(x+(w-op.w)/2,y);sup.paint(x+(w-sup.w)/2,y-op.up-sup.down);sub.paint(x+(w-sub.w)/2,y+op.down+sub.up)}},V('e')])}
 if(tag==='func')return row([V('fName'),text(' ',s*.4),V('e')]);
 if(tag==='t')return text(n.textContent??'',s);
 if(!['oMath','oMathPara','e','sub','sup','num','den','fName'].includes(tag))throw Error('Unsupported OMML element: '+tag);
 return row(kids(n).filter(q=>!q.localName.endsWith('Pr')).map(q=>visit(q,s,depth+1)));
 }return visit(root,size);
}
