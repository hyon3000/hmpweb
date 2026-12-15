/* Bounded 8/16-bit grayscale/RGB TIFF/BigTIFF; raw, independently bounded Deflate/PackBits blocks. */
(function(g){
'use strict';
const LIMIT=1024*1024, TILE_LIMIT=16*1024*1024;
const safe=x=>{if(x>BigInt(Number.MAX_SAFE_INTEGER))throw Error('TIFF offset is too large');return Number(x)};
async function read(file,p,n,signal){
 signal?.throwIfAborted();
 if(!Number.isSafeInteger(p)||!Number.isSafeInteger(n)||p<0||n<0||n>LIMIT||p+n>file.size)throw Error('Invalid TIFF range');
 const b=await file.slice(p,p+n).arrayBuffer();signal?.throwIfAborted();if(b.byteLength!==n)throw Error('Truncated TIFF');return new DataView(b);
}
async function open(file,signal){
 const h=await read(file,0,Math.min(16,file.size),signal);
 const byteorder=h.getUint16(0),le=byteorder===0x4949;
 if(!le&&byteorder!==0x4d4d)throw Error('Not TIFF');
 const magic=h.getUint16(2,le),big=magic===43;
 if(!big&&magic!==42)throw Error('Not TIFF');
 if(big&&(h.getUint16(4,le)!==8||h.getUint16(6,le)!==0))throw Error('Unsupported BigTIFF offset format');
 const off=(v,p)=>big?safe(v.getBigUint64(p,le)):v.getUint32(p,le),size=big?20:12,head=big?8:2,inline=big?8:4;
 const tags=new Map();let pos=off(h,big?8:4);
 const num=await read(file,pos,head,signal),n=big?safe(num.getBigUint64(0,le)):num.getUint16(0,le);
 if(n>65536)throw Error('Too many TIFF tags');
 const typeSize={1:1,3:2,4:4,16:8,18:8};
 for(let i=0;i<n;i++){
  const v=await read(file,pos+head+i*size,size,signal),tag=v.getUint16(0,le),type=v.getUint16(2,le),len=typeSize[type];
  if(!len)continue;
  const count=big?safe(v.getBigUint64(4,le)):v.getUint32(4,le),at=big?12:8;
  if(!Number.isSafeInteger(count*len))throw Error('Invalid TIFF tag');
  tags.set(tag,{type,len,count,v,at,external:count*len>inline?off(v,at):null});
 }
 const pageCache=new Map();
 async function val(tag,i=0,def){
  const a=tags.get(tag);if(!a)return def;if(i>=a.count)throw Error('Invalid TIFF index');
  let v=a.v,p=a.at+i*a.len;
  if(a.external!==null){
   const byte=i*a.len,base=Math.floor(byte/65536)*65536,key=tag+':'+base;
   v=pageCache.get(key);
   if(!v){v=await read(file,a.external+base,Math.min(65536,a.count*a.len-base),signal);if(pageCache.size>=16)pageCache.delete(pageCache.keys().next().value);pageCache.set(key,v);}
   p=byte-base;
  }
  return a.type===1?v.getUint8(p):a.type===3?v.getUint16(p,le):a.type===4?v.getUint32(p,le):safe(v.getBigUint64(p,le));
 }
 const width=await val(256),height=await val(257),channels=await val(277,0,1),photo=await val(262,0,1);
 const compression=await val(259,0,1),predictor=await val(317,0,1);
 if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||![1,3].includes(channels)||![0,1,2].includes(photo)||(photo===2)!==(channels===3)||![1,5,8,32946,32773].includes(compression)||await val(284,0,1)!==1||await val(274,0,1)!==1||![1,2].includes(predictor)||(compression===1&&predictor!==1)||await val(339,0,1)!==1)throw Error('Viewport TIFF supports raw/LZW/Deflate/PackBits 8/16-bit grayscale/RGB, chunky, top-left');
 const bits=await val(258,0,1),bps=bits/8,pixelBytes=channels*bps;
 if(![8,16].includes(bits))throw Error('Unsupported TIFF bit depth');
 for(let c=0;c<(tags.get(258)?.count||1);c++)if(await val(258,c,1)!==bits)throw Error('Mixed TIFF bit depths unsupported');
 for(let c=0;c<(tags.get(339)?.count||1);c++)if(await val(339,c,1)!==1)throw Error('Unsupported TIFF sample format');
 const tiled=tags.has(324),tw=tiled?await val(322):width,th=tiled?await val(323):Math.min(height,await val(278,0,height)),across=Math.ceil(width/tw),offsetTag=tiled?324:273,countTag=tiled?325:279;
 if(!tw||!th||!tags.has(offsetTag)||!tags.has(countTag)||!Number.isSafeInteger(tw*th*pixelBytes))throw Error('Invalid TIFF blocks');
 // Small row fragments, not full strips/tiles. Can access an uncompressed terabyte TIFF.
 const bytesCache=new Map();let cacheBytes=0;
 const decoded=new Map();let decodedBytes=0,disk=null,diskBytes=0;
 const stored=new Set();const diskLimit=2*1024**3;
 if(compression!==1&&g.navigator?.storage?.getDirectory){
  try{const root=await navigator.storage.getDirectory(),name='hmp-tiff-'+crypto.randomUUID();disk={root,name,dir:await root.getDirectoryHandle(name,{create:true})};}catch{}
 }
 async function close(){decoded.clear();bytesCache.clear();if(disk)try{await disk.root.removeEntry(disk.name,{recursive:true});}catch{}disk=null;}
 async function tile(idx,base,length,ty){
  if(decoded.has(idx)){const a=decoded.get(idx);decoded.delete(idx);decoded.set(idx,a);return a;}
  const rows=tiled?th:Math.min(th,height-ty*th),expected=tw*rows*pixelBytes;
  if(expected>TILE_LIMIT||length>TILE_LIMIT)throw Error('Compressed TIFF block exceeds 16 MiB; smaller tiled source required');
  let a;
  if(disk&&stored.has(idx))try{const f=await(await disk.dir.getFileHandle('t'+idx)).getFile();a=new Uint8Array(await f.arrayBuffer());if(a.length!==expected)throw Error('Invalid cached tile');}catch{stored.delete(idx);a=null;}
  if(!a){
   const input=new Uint8Array(length);for(let o=0;o<length;o+=LIMIT){const n=Math.min(LIMIT,length-o),v=await read(file,base+o,n,signal);input.set(new Uint8Array(v.buffer),o);}
   a=new Uint8Array(expected);let o=0;
   if(compression===5){
    // TIFF LZW MSB-first, early-change 1. Dictionary bounded to 4096 codes.
    const prefix=new Uint16Array(4096),suffix=new Uint8Array(4096),stack=new Uint8Array(4097);let bit=0,width=9,next=258,prev=-1,first=0,ended=false;
    function code(){if(bit+width>input.length*8)return -1;let v=0;for(let k=0;k<width;k++,bit++)v=(v<<1)|((input[bit>>3]>>(7-(bit&7)))&1);return v;}
    while(o<expected){const c=code();if(c===-1||c===257){ended=true;break;}if(c===256){width=9;next=258;prev=-1;continue;}
     if(c>next||c===next&&prev<0)throw Error('Invalid LZW code');let v=c,n=0;if(c===next){stack[n++]=first;v=prev;}
     while(v>=258){if(v>=next||n>=4096)throw Error('Invalid LZW chain');stack[n++]=suffix[v];v=prefix[v];}
     if(v>255)throw Error('Invalid LZW literal');first=v;stack[n++]=v;if(o+n>expected)throw Error('LZW output exceeds block');while(n)a[o++]=stack[--n];
     if(prev>=0&&next<4096){prefix[next]=prev;suffix[next]=first;next++;if(next===(1<<width)-1&&width<12)width++;}prev=c;
    }
   }else if(compression===32773){
    for(let p=0;p<input.length&&o<expected;){let n=input[p++];if(n<=127){n++;if(p+n>input.length||o+n>expected)throw Error('Invalid PackBits literal');a.set(input.subarray(p,p+n),o);p+=n;o+=n;}else if(n>=129){n=257-n;if(p>=input.length||o+n>expected)throw Error('Invalid PackBits run');a.fill(input[p++],o,o+n);o+=n;}}
   }else{
    const reader=new Blob([input]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
    try{for(;;){const {value,done}=await reader.read();if(done)break;if(o+value.length>expected)throw Error('TIFF decompression limit exceeded');a.set(value,o);o+=value.length;}}finally{await reader.cancel().catch(()=>{});}
   }
   if(o!==expected)throw Error('Truncated TIFF decoded block');
   if(predictor===2){const stride=tw*pixelBytes,v=new DataView(a.buffer,a.byteOffset,a.byteLength);
    for(let row=0;row<rows;row++)for(let x=pixelBytes;x<stride;x+=bps){const p=row*stride+x;
     if(bits===8)a[p]=(a[p]+a[p-pixelBytes])&255;
     else v.setUint16(p,(v.getUint16(p,le)+v.getUint16(p-pixelBytes,le))&65535,le);
    }}
   if(disk&&diskBytes+expected<=diskLimit)try{const w=await(await disk.dir.getFileHandle('t'+idx,{create:true})).createWritable();await w.write(a);await w.close();stored.add(idx);diskBytes+=expected;}catch{}
  }
  while(decodedBytes+a.byteLength>32*1024*1024&&decoded.size){const k=decoded.keys().next().value;decodedBytes-=decoded.get(k).byteLength;decoded.delete(k);}
  decoded.set(idx,a);decodedBytes+=a.byteLength;return a;
 }
 async function pixel(x,y){
  const tx=Math.floor(x/tw),ty=Math.floor(y/th),idx=ty*across+tx;
  const base=await val(offsetTag,idx),length=await val(countTag,idx);
  const relative=((y-ty*th)*tw+(x-tx*tw))*pixelBytes;
  function rgb(v,p){const get=c=>bits===8?v.getUint8(p+c):Math.round(v.getUint16(p+c*2,le)/257);
   if(channels===3)return [get(0),get(1),get(2)];
   let z=get(0);if(photo===0)z=255-z;return [z,z,z];}
  if(compression!==1){const a=await tile(idx,base,length,ty);if(relative+pixelBytes>a.length)throw Error('Invalid TIFF tile pixel');return rgb(new DataView(a.buffer,a.byteOffset,a.byteLength),relative);}
  if(relative+pixelBytes>length)throw Error('Invalid TIFF pixel range');
  const chunk=Math.floor(relative/4096)*4096,key=idx+':'+chunk;
  let b=bytesCache.get(key);
  if(!b){
   b=await read(file,base+chunk,Math.min(4096+pixelBytes,length-chunk),signal);
   bytesCache.set(key,b);cacheBytes+=b.byteLength;
   while(cacheBytes>8*1024*1024){const k=bytesCache.keys().next().value;cacheBytes-=bytesCache.get(k).byteLength;bytesCache.delete(k);}
  }else{bytesCache.delete(key);bytesCache.set(key,b);}
  const p=relative-chunk;
  return rgb(b,p);
 }
 async function render({x,y,w,h,cols,rows,quality='final'},abort){
  if(!Number.isInteger(cols)||!Number.isInteger(rows)||cols<1||rows<1||cols*rows>1024*1024)throw Error('Viewport too large');
  const rgba=new Uint8ClampedArray(cols*rows*4);
  // Approximate each output pixel's source footprint with a bounded,
  // stratified area average. This suppresses point-sample aliasing in dense
  // images while keeping only three running channel sums in working memory.
  const shrinkX=w/cols, shrinkY=h/rows;
  // The first pass must become visible quickly even for a 40k-wide source.
  // It is deliberately one bounded source sample per output pixel; the
  // second pass replaces it with a small area average.  Neither pass stores
  // the source image or an unbounded intermediate buffer.
  // Two-by-two is the bounded quality/performance floor for the full-size
  // publication: use a bounded 4-by-4 stratified area sample for the
  // refined preview and background tiles. Keeping both passes identical
  // prevents a visible quality seam while the grid is being filled.
  const samplesX=quality==='preview'?1:(shrinkX>2?Math.min(4,Math.ceil(shrinkX/32)):1);
  const samplesY=quality==='preview'?1:(shrinkY>2?Math.min(4,Math.ceil(shrinkY/32)):1);
  // A viewport usually touches thousands of two-row TIFF strips. Reusing
  // decoded blocks for the current output row avoids re-reading the same
  // compressed strip once per sample while keeping the working set bounded.
  const rowBlocks=new Map();
  // Loading a compressed strip is asynchronous, but reading its pixels is
  // deliberately synchronous. An async function per sample made a 4x4
  // average create millions of Promise continuations for a single viewport.
  async function ensureBlock(idx,ty){
   let a=rowBlocks.get(idx);
   if(!a){const base=await val(offsetTag,idx),length=await val(countTag,idx);a=await tile(idx,base,length,ty);rowBlocks.set(idx,a);if(rowBlocks.size>64)rowBlocks.delete(rowBlocks.keys().next().value);}
   return a;
  }
  function sampleBlock(a,ix,iy,tx,ty){
   const p=((iy-ty*th)*tw+(ix-tx*tw))*pixelBytes;
   if(p<0||p+pixelBytes>a.length)return null;
   const v=new DataView(a.buffer,a.byteOffset,a.byteLength),get=c=>bits===8?v.getUint8(p+c):Math.round(v.getUint16(p+c*2,le)/257);
   if(channels===3)return [get(0),get(1),get(2)];
   let z=get(0);if(photo===0)z=255-z;return [z,z,z];
  }
  for(let j=0;j<rows;j++){
   abort?.throwIfAborted();
   for(let i=0;i<cols;i++){
    abort?.throwIfAborted();
    const p=(j*cols+i)*4;let red=0,green=0,blue=0,count=0;
    for(let sy=0;sy<samplesY;sy++)for(let sx=0;sx<samplesX;sx++){
     const ix=Math.floor(x+(i+(sx+.5)/samplesX)*w/cols),
       iy2=Math.floor(y+(j+(sy+.5)/samplesY)*h/rows);
     if(ix<0||iy2<0||ix>=width||iy2>=height)continue;
     const tx=Math.floor(ix/tw),ty=Math.floor(iy2/th),idx=ty*across+tx;
     const a=await ensureBlock(idx,ty);
     const rgb=sampleBlock(a,ix,iy2,tx,ty);if(rgb){red+=rgb[0];green+=rgb[1];blue+=rgb[2];count++;}
    }
    if(count){rgba[p]=Math.round(red/count);rgba[p+1]=Math.round(green/count);rgba[p+2]=Math.round(blue/count);rgba[p+3]=255;}
   }
  }
  return rgba;
 }
 return {width,height,render,big,close};
}
g.HMPViewportTIFF={open};
})(globalThis);




(() => {
    'use strict';

    const mimeByExtension = {
        jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
        webp: 'image/webp', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff',
        psd: 'image/vnd.adobe.photoshop', psb: 'image/vnd.adobe.photoshop',
    };
    const imageMimes = new Map(Object.values(mimeByExtension).map(mime => [mime, mime]));
    imageMimes.set('image/x-ms-bmp', 'image/bmp');
    imageMimes.set('image/x-bmp', 'image/bmp');
    imageMimes.set('image/x-tiff', 'image/tiff');

    function imageMime(file) {
        if (!file) return undefined;
        const extension = /\.([a-z]+)$/i.exec(file.name || '')?.[1].toLowerCase();
        return (Object.hasOwn(mimeByExtension, extension) && mimeByExtension[extension]) ||
            imageMimes.get((file.type || '').toLowerCase());
    }

    function isImageFile(file) {
        return Boolean(imageMime(file));
    }

    // Serialized into a Blob worker so TIFF also opens from a direct file:// page.
    function runTiffDecoder() {
        let buffer, pages;
        const supportedCompression = new Set([1, 3, 4, 5, 6, 7, 8, 32773, 32809, 32946]);
        const supportedColor = new Set([0, 1, 2, 3, 5]);

        self.onmessage = async ({ data: { file, page } }) => {
            try {
                if (file) {
                    buffer = await file.arrayBuffer();
                    const header = new DataView(buffer);
                    if (header.byteLength < 8) throw new Error('Incomplete TIFF header.');
                    const order = header.getUint16(0);
                    if ((order !== 0x4949 && order !== 0x4d4d) || header.getUint16(2, order === 0x4949) !== 42) {
                        throw new Error('Only classic TIFF files are supported.');
                    }
                    pages = self.UTIF.decode(buffer).filter(ifd => ifd.t256 && ifd.t257 &&
                        (ifd.t273 || ifd.t324) && !((ifd.t254?.[0] ?? 0) & 5) && ifd.t255?.[0] !== 2);
                    if (!pages.length) throw new Error('No displayable TIFF pages were found.');
                }
                const ifd = pages[page];
                const width = ifd.t256[0], height = ifd.t257[0];
                if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
                    width > 16384 || height > 16384 || width * height > 32000000) {
                    throw new Error('TIFF page exceeds the supported dimensions (16,384 pixels per side, 32 megapixels).');
                }
                const compression = ifd.t259?.[0] ?? 1;
                if (!supportedCompression.has(compression) || ifd.t284?.[0] === 2) {
                    throw new Error('This TIFF page uses an unsupported compression or planar layout.');
                }
                const offsets = ifd.t273 || ifd.t324;
                const lengths = ifd.t279 || ifd.t325;
                if (!lengths || !offsets.length || offsets.length !== lengths.length ||
                    offsets.some((offset, i) => offset < 8 || lengths[i] < 1 || offset + lengths[i] > buffer.byteLength)) {
                    throw new Error('TIFF page has invalid strip or tile data.');
                }
                const image = { ...ifd };
                if (compression === 32946) image.t259 = [8];
                self.UTIF.decodeImage(buffer, image, pages);
                if (!image.data?.length) throw new Error('TIFF page contains no pixel data.');
                if (!supportedColor.has(image.t262?.[0] ?? 2)) {
                    throw new Error('This TIFF page uses an unsupported color interpretation.');
                }
                const rgba = self.UTIF.toRGBA8(image);
                self.postMessage({ page, count: pages.length, width, height, pixels: rgba.buffer }, [rgba.buffer]);
            } catch (error) {
                self.postMessage({ error: error.message || 'Could not decode TIFF page.' });
            }
        };
    }

    function createTiffWorker() {
        const libraries = globalThis.hmpTiffLibraries;
        if (typeof libraries !== 'function') throw new Error('The local TIFF decoder could not be loaded.');
        const source = `(${libraries.toString()}).call(self);(\n${runTiffDecoder.toString()}\n)();`;
        const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
        try {
            return new Worker(url);
        } finally {
            URL.revokeObjectURL(url);
        }
    }

    async function mountImageFile(file, container) {
        const mime = imageMime(file);
        if (!mime) throw new TypeError('Unsupported image file.');
        if (mime === 'image/vnd.adobe.photoshop')
            throw Error('PSD/PSB raster decoder is not installed in this build.');
        if (mime === 'image/tiff' && globalThis.HMPViewportTIFF) {
            let info;
            const lifetime=new AbortController();
            try { info=await HMPViewportTIFF.open(file,lifetime.signal); }
            catch(e) {
                if(file.size>128*1024*1024)throw Error('Large TIFF needs a supported viewport decoder: '+e.message);
            }
            if(info) return mountBoundedTiff(info,container,lifetime,file);
        }
        if (['image/png','image/bmp'].includes(mime) && globalThis.HMPViewportRaster) {
            const lifetime=new AbortController();let info;
            try {info=await HMPViewportRaster.open(file,lifetime.signal);}
            catch(e){if(file.size>128*1024*1024)throw e;}
            if(info)return mountBoundedTiff(info,container,lifetime,file);
        }
        if(file.size>128*1024*1024)throw Error('No safe incremental decoder for this image layout');
        const root = document.createElement('div');
        const info = document.createElement('div');
        info.textContent = `${file.name} · detecting dimensions… · ${file.size.toLocaleString()} bytes`;
        Object.assign(info.style, { position:'absolute', top:'6px', left:'8px', zIndex:'4', padding:'3px 6px', background:'#18212dcc', color:'#fff', font:'12px Segoe UI,sans-serif', pointerEvents:'none' });
        const viewport = document.createElement('div');
        Object.assign(root.style, {
            display: 'flex', flexDirection: 'column', width: '100%', height: '100%', color: 'inherit',
        });
        Object.assign(viewport.style, {
            flex: '1 1 0', minHeight: '0', minWidth: '0', display: 'grid', placeItems: 'center',
            gridTemplate: 'minmax(0, 1fr) / minmax(0, 1fr)', overflow: 'hidden', touchAction: 'none', cursor: 'grab',
        });
        const tiff = mime === 'image/tiff';
        const surface = document.createElement(tiff ? 'canvas' : 'img');
        Object.assign(surface.style, {
            display: 'block', maxWidth: '100%', maxHeight: '100%', objectFit: 'contain',
        });
        if (tiff) {
            surface.setAttribute('role', 'img');
            surface.setAttribute('aria-label', file.name || 'TIFF image');
            surface.width = surface.height = 0;
        } else {
            surface.alt = file.name || 'Image';
        }
        let zoom=1, panX=0, panY=0, drag=null;
        const updateTransform=()=>{surface.style.transform=`translate(${panX}px,${panY}px) scale(${zoom})`;};
        viewport.addEventListener('wheel', e=>{
            e.preventDefault();
            const r=viewport.getBoundingClientRect(),x=e.clientX-r.left-r.width/2,y=e.clientY-r.top-r.height/2;
            const z=Math.max(.1,Math.min(512,zoom*Math.exp(-e.deltaY*.0015)));
            panX=x-(x-panX)*z/zoom;panY=y-(y-panY)*z/zoom;zoom=z;updateTransform();
        },{passive:false});
        viewport.addEventListener('pointerdown',e=>{if(e.button!==0)return;drag={x:e.clientX,y:e.clientY,px:panX,py:panY};viewport.setPointerCapture(e.pointerId);viewport.style.cursor='grabbing';});
        viewport.addEventListener('pointermove',e=>{if(!drag)return;panX=drag.px+e.clientX-drag.x;panY=drag.py+e.clientY-drag.y;updateTransform();});
        const stopDrag=()=>{drag=null;viewport.style.cursor='grab';};
        viewport.addEventListener('pointerup',stopDrag);viewport.addEventListener('pointercancel',stopDrag);
        surface.draggable=false;
        viewport.append(surface);
        root.style.position='relative'; root.append(info,viewport);
        container.append(root);

        const controller = new AbortController();
        const { signal } = controller;
        let imageUrl, worker, pending, timeout;

        function closeWorker() {
            clearTimeout(timeout);
            worker?.terminate();
            worker = undefined;
        }

        function unmount() {
            if (signal.aborted) return;
            controller.abort();
            closeWorker();
            pending?.reject(signal.reason);
            pending = undefined;
            if (imageUrl) {
                surface.removeAttribute('src');
                URL.revokeObjectURL(imageUrl);
                imageUrl = undefined;
            }
            if (tiff) surface.width = surface.height = 0;
            root.remove();
        }

        function requestPage(page, sourceFile) {
            return new Promise((resolve, reject) => {
                pending = { resolve, reject };
                timeout = setTimeout(() => {
                    closeWorker();
                    pending = undefined;
                    reject(new Error('TIFF decoding timed out.'));
                }, 15000);
                try {
                    worker.postMessage({ page, file: sourceFile });
                } catch (error) {
                    clearTimeout(timeout);
                    pending = undefined;
                    reject(error);
                }
            });
        }

        async function openTiff() {
            worker = createTiffWorker();
            worker.onmessage = ({ data }) => {
                clearTimeout(timeout);
                const request = pending;
                pending = undefined;
                if (data.error) request?.reject(new Error(data.error));
                else request?.resolve(data);
            };
            worker.onerror = () => {
                closeWorker();
                pending?.reject(new Error('The TIFF decoder failed.'));
                pending = undefined;
            };
            const first = await requestPage(0, file);
            signal.throwIfAborted();
            const context = surface.getContext('2d');
            if (!context) throw new Error('Could not create a TIFF canvas.');
            function draw({ page, count, width, height, pixels }) {
                surface.width = width;
                surface.height = height;
                info.textContent = `${file.name} · ${width.toLocaleString()}×${height.toLocaleString()} · ${file.size.toLocaleString()} bytes`;
                context.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
                surface.setAttribute('aria-label', `${file.name || 'TIFF image'}, page ${page + 1} of ${count}`);
            }
            draw(first);
            const { count } = first;
            if (count === 1) {
                closeWorker();
                return;
            }

            let current = 0;
            const controls = document.createElement('div');
            const previous = document.createElement('button');
            const next = document.createElement('button');
            const status = document.createElement('span');
            previous.type = next.type = 'button';
            previous.textContent = 'Previous page';
            next.textContent = 'Next page';
            status.setAttribute('role', 'status');
            Object.assign(controls.style, {
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5em',
            });
            controls.append(previous, status, next);
            root.append(controls);

            function updateControls(error) {
                previous.disabled = !worker || current === 0;
                next.disabled = !worker || current === count - 1;
                status.textContent = `${current + 1} / ${count}${error ? ' · ' + error : ''}`;
            }
            async function navigate(direction) {
                if (pending || !worker || signal.aborted) return;
                const page = current + direction;
                if (page < 0 || page >= count) return;
                previous.disabled = next.disabled = true;
                status.textContent = `Loading page ${page + 1}…`;
                try {
                    const result = await requestPage(page);
                    if (signal.aborted) return;
                    draw(result);
                    current = page;
                    updateControls();
                } catch (error) {
                    if (!signal.aborted) updateControls(error.message);
                }
            }
            previous.onclick = () => navigate(-1);
            next.onclick = () => navigate(1);
            updateControls();
        }

        async function openNative() {
            // Keep original encoded bytes so animated GIF stays a native animation.
            imageUrl = URL.createObjectURL(file.type === mime ? file : file.slice(0, file.size, mime));
            surface.src = imageUrl;
            try {
                await surface.decode();
                info.textContent = `${file.name} · ${surface.naturalWidth.toLocaleString()}×${surface.naturalHeight.toLocaleString()} · ${file.size.toLocaleString()} bytes`;
            } catch {
                signal.throwIfAborted();
                throw new Error('Could not decode the image.');
            }
            signal.throwIfAborted();
        }

        try {
            await (tiff ? openTiff() : openNative());
            return unmount;
        } catch (error) {
            unmount();
            throw error;
        }
    }


    function mountBoundedTiff(info,container,lifetime,file){
        const cv=document.createElement('canvas'),ctx=cv.getContext('2d'),tmp=document.createElement('canvas'),tc=tmp.getContext('2d');
        const infoEl=document.createElement('div');
        infoEl.textContent=`${file.name} · ${info.width.toLocaleString()}×${info.height.toLocaleString()} · ${file.size.toLocaleString()} bytes`;
        Object.assign(infoEl.style,{position:'absolute',top:'6px',left:'8px',zIndex:'4',padding:'3px 6px',background:'#18212dcc',color:'#fff',font:'12px Segoe UI,sans-serif',pointerEvents:'none'});
        container.style.position='relative'; container.append(infoEl);
        Object.assign(cv.style,{width:'100%',height:'100%',display:'block',touchAction:'none',cursor:'grab'});
        cv.hmpSaveAsRaster = { width: info.width, height: info.height, render: info.render };
        container.append(cv);
        let x=0,y=0,scale=0,drag=null,controller=null,revision=0,timer=0,preview=null;
        function paint(){
            ctx.clearRect(0,0,cv.width,cv.height);
            if(preview){const p=preview;ctx.drawImage(tmp,(p.x-x)*scale,(p.y-y)*scale,p.w*scale,p.h*scale);}
        }
        function size(){
            const r=cv.getBoundingClientRect(),w=Math.max(1,Math.min(2048,Math.round(r.width))),h=Math.max(1,Math.min(2048,Math.round(r.height)));
            if(cv.width!==w||cv.height!==h){cv.width=w;cv.height=h;}
            if(!scale){scale=Math.min(w/info.width,h/info.height);x=(info.width-w/scale)/2;y=(info.height-h/scale)/2;}
        }
        async function draw(){
            size();const id=++revision;controller?.abort();controller=new AbortController();
            const sig=controller.signal,rect={x,y,w:cv.width/scale,h:cv.height/scale};
            // Keep the old completed frame visible while the new view is built.
            // Then render a bounded grid and commit each tile as soon as it arrives.
            ctx.clearRect(0,0,cv.width,cv.height); paint();
            const cell=256;
            try {
                // Do not make the first visible frame wait for a viewport-sized
                // grid.  A 128x128 whole-view pass touches at most 16,384
                // source samples and is enough to give immediate orientation
                // even when the source has 40,000 x 30,131 pixels.  It is
                // drawn scaled to the canvas first; the old frame remains the
                // fallback while this bounded preview is being read.
                const pw=Math.min(128,cv.width),ph=Math.min(128,cv.height);
                const quick=await info.render({...rect,cols:pw,rows:ph,quality:'preview'},sig);
                if(sig.aborted||id!==revision||lifetime.signal.aborted)return;
                const qcv=document.createElement('canvas');qcv.width=pw;qcv.height=ph;
                qcv.getContext('2d').putImageData(new ImageData(quick,pw,ph),0,0);
                ctx.imageSmoothingEnabled=true;
                ctx.drawImage(qcv,0,0,cv.width,cv.height);
                // The completed preview is also a valid frame to reuse during
                // wheel/pan requests. It is deliberately bounded by canvas
                // dimensions, never by source dimensions.
                tmp.width=cv.width;tmp.height=cv.height;tc.clearRect(0,0,cv.width,cv.height);tc.drawImage(cv,0,0);
                preview=rect;
                // Before starting the full-resolution grid, replace the
                // one-sample image with a bounded 4x4 whole-view pass. This
                // removes the visible salt-and-pepper preview over the entire
                // viewport, so unfinished 8x8 tiles never expose black or a
                // radically different image around the tile being refined.
                const previewScale=Math.min(1,256/Math.max(cv.width,cv.height));
                const rw=Math.max(1,Math.round(cv.width*previewScale)),rh=Math.max(1,Math.round(cv.height*previewScale));
                const refined=await info.render({...rect,cols:rw,rows:rh,quality:'preview-refine'},sig);
                if(sig.aborted||id!==revision||lifetime.signal.aborted)return;
                const rcv=document.createElement('canvas');rcv.width=rw;rcv.height=rh;
                rcv.getContext('2d').putImageData(new ImageData(refined,rw,rh),0,0);
                ctx.drawImage(rcv,0,0,cv.width,cv.height);
                tmp.width=cv.width;tmp.height=cv.height;tc.clearRect(0,0,cv.width,cv.height);tc.drawImage(cv,0,0);
                const cells=[];
                for(let top=0;top<cv.height;top+=cell) for(let left=0;left<cv.width;left+=cell){
                    const tw=Math.min(cell,cv.width-left),th=Math.min(cell,cv.height-top);
                    cells.push({left,top,tw,th,args:{x:x+left/scale,y:y+top/scale,w:tw/scale,h:th/scale,cols:tw,rows:th}});
                }
                // Refine one bounded tile at a time. The preview above means
                // this work can never block the first frame.
                for(const c of cells){
                    sig.throwIfAborted(); if(id!==revision)return;
                    const rgba=await info.render(c.args,sig);
                    if(sig.aborted||id!==revision||lifetime.signal.aborted)return;
                    ctx.putImageData(new ImageData(rgba,c.tw,c.th),c.left,c.top);
                }
                if(sig.aborted||id!==revision)return;
                tmp.width=cv.width;tmp.height=cv.height;tc.clearRect(0,0,cv.width,cv.height);tc.drawImage(cv,0,0);
                preview=rect;
            }catch(e){if(!sig.aborted&&!lifetime.signal.aborted){console.error(e);cv.title=e.message;}return;}
        }
        function request(){controller?.abort();++revision;clearTimeout(timer);paint();timer=setTimeout(draw,30);}
        const xy=e=>{const r=cv.getBoundingClientRect();return [(e.clientX-r.left)*cv.width/r.width,(e.clientY-r.top)*cv.height/r.height];};
        cv.addEventListener('wheel',e=>{e.preventDefault();const [px,py]=xy(e),ax=x+px/scale,ay=y+py/scale;scale=Math.max(Math.min(cv.width/info.width,cv.height/info.height)/8,Math.min(64,scale*Math.exp(-e.deltaY*.0015)));x=ax-px/scale;y=ay-py/scale;request();},{passive:false});
        cv.addEventListener('pointerdown',e=>{if(e.button!==0)return;drag={p:xy(e),x,y};cv.setPointerCapture(e.pointerId);cv.style.cursor='grabbing';});
        cv.addEventListener('pointermove',e=>{if(!drag)return;const p=xy(e);x=drag.x-(p[0]-drag.p[0])/scale;y=drag.y-(p[1]-drag.p[1])/scale;request();});
        const up=()=>{drag=null;cv.style.cursor='grab';};
        cv.addEventListener('pointerup',up);cv.addEventListener('pointercancel',up);
        const ro=new ResizeObserver(()=>{size();request();});ro.observe(cv);draw();
        return ()=>{lifetime.abort();controller?.abort();clearTimeout(timer);ro.disconnect();info.close?.();cv.remove();};
    }

    const viewers = globalThis.hmpVisualViewers ??= new Map();
    for (const extension of Object.keys(mimeByExtension)) viewers.set(extension, mountImageFile);
    Object.assign(globalThis, { isImageFile, mountImageFile });
})();
