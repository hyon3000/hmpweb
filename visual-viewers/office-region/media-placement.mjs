// Convert an unrotated, ungrouped PowerPoint EMU box to CSS coordinates.
// The canvas element uses object-fit:contain, hence account for letterboxing.
export function mediaPlacement(box,size,canvas,holder){
 if(!box||!size||![box.x,box.y,box.w,box.h,size.w,size.h,canvas.left,canvas.top,canvas.width,canvas.height,holder.left,holder.top].every(Number.isFinite)||box.w<=0||box.h<=0||size.w<=0||size.h<=0||canvas.width<=0||canvas.height<=0)return null;
 if(box.x<0||box.y<0||box.x+box.w>size.w||box.y+box.h>size.h)return null;
 const s=Math.min(canvas.width/size.w,canvas.height/size.h);
 const x=canvas.left-holder.left+(canvas.width-size.w*s)/2+box.x*s,y=canvas.top-holder.top+(canvas.height-size.h*s)/2+box.y*s;
 return {left:x,top:y,width:box.w*s,height:box.h*s};
}
