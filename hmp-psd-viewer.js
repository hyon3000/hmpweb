
/* dev2-only bounded PSD composite viewer.  It never calls file.arrayBuffer();
   only the PSD header, row tables and the visible rows are read. */
(function(){
  'use strict';
  const psdRead=async(file,p,n,signal)=>{signal?.throwIfAborted();if(!Number.isSafeInteger(p)||!Number.isSafeInteger(n)||n<0||p<0||p+n>file.size||n>8*1024*1024)throw Error('PSD range is invalid or too large');const b=await file.slice(p,p+n).arrayBuffer();signal?.throwIfAborted();if(b.byteLength!==n)throw Error('Truncated PSD');return new Uint8Array(b)};
  const u16=(b,o)=>b[o]*256+b[o+1],u32=(b,o)=>b[o]*0x1000000+b[o+1]*0x10000+b[o+2]*256+b[o+3],u64=(b,o)=>{let n=0;for(let i=0;i<8;i++)n=n*256+b[o+i];if(!Number.isSafeInteger(n))throw Error('PSB offset exceeds safe range');return n};
  async function openPsd(file,signal){
    const h=await psdRead(file,0,26,signal),s=new TextDecoder().decode(h.subarray(0,4));
    const version=u16(h,4),psb=version===2;
    if(s!=='8BPS'||![1,2].includes(version))throw Error('Only PSD/PSB files are supported');
    const channels=u16(h,12),height=u32(h,14),width=u32(h,18),depth=u16(h,22),mode=u16(h,24);
    // PSB stores 32-bit dimensions. Do not reject a valid 108199×81503
    // document merely because it exceeds the old arbitrary 100000 limit;
    // viewport reads below remain bounded and never allocate width*height.
    if(!width||!height||!channels||channels>4||![8,16].includes(depth)||![1,3].includes(mode))throw Error(`PSD requires RGB or grayscale, 8/16-bit composite data (channels=${channels}, depth=${depth}, mode=${mode})`);
    // PSB color-mode and image-resource lengths stay 32-bit; only the
    // layer/mask section uses an unsigned 64-bit big-endian length.


    let p=26;const sectionLength=async(section)=>{const wide=psb&&section===2,width=wide?8:4,b=await psdRead(file,p,width,signal),n=wide?u64(b,0):u32(b,0);p+=width;return n};
    for(let section=0;section<3;section++){const n=await sectionLength(section);if(!Number.isSafeInteger(n)||n<0||p+n>file.size)throw Error('PSD section exceeds file bounds');p+=n;}
    const bytes=depth/8,compressed=u16(await psdRead(file,p,2,signal),0),dataStart=p+2;if(![0,1].includes(compressed))throw Error('Unsupported PSD composite compression');
    const rowBytes=width*bytes;if(!Number.isSafeInteger(rowBytes)||rowBytes>8*1024*1024)throw Error('PSD row is too large');
    const channelRows=[];let data=p+2;
    if(compressed===0){for(let c=0;c<channels;c++){channelRows.push(data);data+=rowBytes*height;}}
    else{const rowLenBytes=psb?4:2,tableBytes=channels*height*rowLenBytes;if(tableBytes>64*1024*1024)throw Error('PSD RLE row table is too large');const t=await psdRead(file,data,tableBytes,signal);data+=tableBytes;for(let c=0;c<channels;c++){const rows=[];for(let y=0;y<height;y++){const at=(c*height+y)*rowLenBytes,n=psb?u32(t,at):u16(t,at);rows.push([data,n]);data+=n;}channelRows.push(rows);}}
    if(data>file.size)throw Error('PSD composite data is truncated');
    const channelAt=async(c,y,signal)=>{if(y<0||y>=height)return null;if(compressed===0)return psdRead(file,channelRows[c]+y*rowBytes,rowBytes,signal);const [off,n]=channelRows[c][y],src=await psdRead(file,off,n,signal),out=new Uint8Array(rowBytes);let i=0,o=0;while(i<src.length&&o<rowBytes){const n=src[i++];if(n<=127){const k=n+1;if(i+k>src.length||o+k>rowBytes)throw Error('Invalid PSD RLE row');out.set(src.subarray(i,i+k),o);i+=k;o+=k;}else if(n>=129){const k=257-n;if(i>=src.length||o+k>rowBytes)throw Error('Invalid PSD RLE run');out.fill(src[i++],o,o+k);o+=k;} }if(o!==rowBytes)throw Error('Truncated PSD RLE row');return out;};
    async function render({x,y,w,h,cols,rows},abort){if(cols<1||rows<1||cols*rows>1024*1024)throw Error('PSD viewport too large');const out=new Uint8ClampedArray(cols*rows*4),cache=new Map();const sample=async(ix,iy)=>{if(ix<0||iy<0||ix>=width||iy>=height)return null;const yy=iy;let a=cache.get(yy);if(!a){a=[];for(let c=0;c<Math.min(channels,3);c++)a[c]=await channelAt(c,yy,abort);cache.set(yy,a);if(cache.size>16)cache.delete(cache.keys().next().value);}const p=ix*bytes,get=c=>depth===8?a[c]?.[p]??0:Math.round(((a[c]?.[p]*256+(a[c]?.[p+1]??0))/257));if(mode===1){const z=get(0);return [z,z,z]}return [get(0),get(1),get(2)];};const sx=Math.min(8,Math.max(1,Math.ceil((w/cols)/4))),sy=Math.min(8,Math.max(1,Math.ceil((h/rows)/4)));for(let j=0;j<rows;j++){abort?.throwIfAborted();for(let i=0;i<cols;i++){let r=0,g=0,b=0,n=0;for(let oy=0;oy<sy;oy++)for(let ox=0;ox<sx;ox++){const rgb=await sample(Math.floor(x+(i+(ox+.5)/sx)*w/cols),Math.floor(y+(j+(oy+.5)/sy)*h/rows));if(rgb){r+=rgb[0];g+=rgb[1];b+=rgb[2];n++;}}const q=(j*cols+i)*4;if(n){out[q]=Math.round(r/n);out[q+1]=Math.round(g/n);out[q+2]=Math.round(b/n);out[q+3]=255;}}}return out;}
    return {width,height,render,close(){}};
  }
  function mountPsd(file,container){const life=new AbortController(),cv=document.createElement('canvas'),ctx=cv.getContext('2d'),infoPromise=openPsd(file,life.signal),meta=document.createElement('div');meta.textContent=`${file.name} · detecting dimensions… · ${file.size.toLocaleString()} bytes`;Object.assign(meta.style,{position:'absolute',top:'6px',left:'8px',zIndex:'4',padding:'3px 6px',background:'#18212dcc',color:'#fff',font:'12px Segoe UI,sans-serif',pointerEvents:'none'});container.style.position='relative';container.append(meta,cv);Object.assign(cv.style,{width:'100%',height:'100%',display:'block',background:'#000',touchAction:'none',cursor:'grab'});let info,scale=0,x=0,y=0,drag,rev=0,timer;cv.hmpSaveAsRaster={get width(){return info?.width||0},get height(){return info?.height||0},render:(r,s)=>info.render(r,s)};const xy=e=>{const r=cv.getBoundingClientRect();return[(e.clientX-r.left)*cv.width/r.width,(e.clientY-r.top)*cv.height/r.height]};async function draw(){info??=await infoPromise;meta.textContent=`${file.name} · ${info.width.toLocaleString()}×${info.height.toLocaleString()} · ${file.size.toLocaleString()} bytes`;const r=cv.getBoundingClientRect(),w=Math.max(1,Math.min(2048,Math.round(r.width))),h=Math.max(1,Math.min(2048,Math.round(r.height)));if(cv.width!==w||cv.height!==h)cv.width=w,cv.height=h;if(!scale){scale=Math.min(w/info.width,h/info.height);x=(info.width-w/scale)/2;y=(info.height-h/scale)/2}const id=++rev,rect={x,y,w:w/scale,h:h/scale},cols=Math.max(1,Math.min(1024,Math.round(w))),rows=Math.max(1,Math.min(1024,Math.round(h))),rgba=await info.render({...rect,cols,rows},life.signal);if(id!==rev)return;ctx.putImageData(new ImageData(rgba,cols,rows),0,0)}function request(){clearTimeout(timer);timer=setTimeout(()=>draw().catch(e=>{cv.title=e.message}),30)}cv.addEventListener('wheel',e=>{e.preventDefault();const[p,q]=xy(e),ax=x+p/scale,ay=y+q/scale;scale=Math.max(.01,Math.min(64,scale*Math.exp(-e.deltaY*.0015)));x=ax-p/scale;y=ay-q/scale;request()},{passive:false});cv.addEventListener('pointerdown',e=>{if(e.button!==0)return;drag={p:xy(e),x,y};cv.setPointerCapture(e.pointerId)});cv.addEventListener('pointermove',e=>{if(!drag)return;const p=xy(e);x=drag.x-(p[0]-drag.p[0])/scale;y=drag.y-(p[1]-drag.p[1])/scale;request()});cv.addEventListener('pointerup',()=>drag=null);new ResizeObserver(request).observe(cv);draw();return()=>{life.abort();clearTimeout(timer);cv.remove()}}
  globalThis.hmpPsd={open:openPsd};globalThis.hmpVisualViewers??=new Map();
  // Keep the generic viewer's registration order irrelevant: the dispatcher
  // in image-viewer.js resolves hmpPsdMount when the file is actually opened.
  // Also surface an asynchronous decoder failure instead of leaving a black
  // canvas. The mount itself remains bounded and is not replaced by a second
  // decoder instance.
  const rawPsdMount=globalThis.hmpPsdMount||mountPsd;
  const psdMount= (file,container) => {
    container.dataset.hmpPsdViewer='1';
    const status=document.createElement('div');
    status.hidden=true; status.setAttribute('role','alert');
    Object.assign(status.style,{position:'absolute',left:'8px',right:'8px',bottom:'8px',zIndex:'5',padding:'6px 8px',background:'#5b1010e8',color:'#fff',font:'12px Segoe UI,sans-serif',whiteSpace:'pre-wrap'});
    container.append(status);
    const show=e=>{const message=e?.reason?.message||e?.error?.message||e?.message;if(message&&container.isConnected){console.error('[HMP] PSD/PSB viewer:',message);status.textContent='This Photoshop file could not be displayed here. Save a copy as PNG or JPG and open that instead.';status.hidden=false;}};
    addEventListener('unhandledrejection',show);
    addEventListener('error',show);
    let dispose, closed = false;
    try{dispose=rawPsdMount(file,container);}catch(e){show({message:e.message});}
    // The PSD decoder is async: its failure is marked friendly here (source). It stays unhandled, so the page status shows the friendly text.
    if(dispose?.then) dispose = dispose.then(fn=>{if(closed)fn?.();else dispose=fn;}, e=>{if(e?.name==='AbortError')throw e;const f=Error('This Photoshop file could not be displayed here. Save a copy as PNG or JPG and open that instead.',{cause:e});f.hmpFriendly=true;throw f});
    return ()=>{closed=true;removeEventListener('unhandledrejection',show);removeEventListener('error',show);if(typeof dispose==='function')dispose();status.remove();};
  };
  // Replace image-viewer.js placeholders for both extensions.
  globalThis.hmpPsdMount=psdMount;
  globalThis.hmpVisualViewers.set('psd',psdMount);
  globalThis.hmpVisualViewers.set('psb',psdMount);
  const addPsd=()=>{const input=document.getElementById('midi');if(input&&!input.accept.includes('.psd'))input.accept+=',.psd'};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',addPsd,{once:true});else addPsd();
  setInterval(()=>{const info=document.getElementById('info'),text=globalThis.hmpVisualInfo;if(info&&text&&info.textContent!==text)info.textContent=text},120);
})();
/* ---- PSB alias (was a separate inline script) ---- */
// Dev2 image metadata overlay and PSB alias. The raster viewer remains tile/row bounded.
(()=>{const v=globalThis.hmpVisualViewers;if(v?.get('psd'))v.set('psb',v.get('psd'));})();
