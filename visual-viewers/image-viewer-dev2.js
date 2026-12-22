(() => {
    'use strict';

    const mimeByExtension = {
        jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
        webp: 'image/webp', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff',
        psd: 'image/vnd.adobe.photoshop', psb: 'image/vnd.adobe.photoshop',
        avif: 'image/avif', apng: 'image/apng', ico: 'image/x-icon', cur: 'image/x-icon',
        heic: 'image/heic', heif: 'image/heif', jxl: 'image/jxl', jp2: 'image/jp2',
    };
    const imageMimes = new Map(Object.values(mimeByExtension).map(mime => [mime, mime]));
    imageMimes.set('image/x-ms-bmp', 'image/bmp');
    imageMimes.set('image/x-bmp', 'image/bmp');
    imageMimes.set('image/x-tiff', 'image/tiff');
    imageMimes.set('image/vnd.microsoft.icon', 'image/x-icon');

    function imageMime(file) {
        if (!file) return undefined;
        const extension = /\.([a-z0-9]+)$/i.exec(file.name || '')?.[1].toLowerCase();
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
                    throw new Error('Legacy whole-file TIFF decoder disabled; use bounded raster decoder.');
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

    const viewerScript=document.currentScript?.src;
    // Bounded picture readers (raster-png-bmp.js, raster-gif.js): loaded on first use, next to this script.
    const rasterScripts=new Map();
    function loadRasterScript(name,globalName){
        if(globalThis[globalName])return Promise.resolve(globalThis[globalName]);
        if(!rasterScripts.has(name))rasterScripts.set(name,(globalThis.HmpCrc32||name!=='raster-png-bmp.js?v=6fe3fda5'?Promise.resolve():new Promise(done=>{
            // the one CRC-32 (hmp-crc32.js) is normally already on the page; load it first if this viewer runs without it
            const dep=document.createElement('script');dep.src=new URL('../hmp-crc32.js?v=8886fe34',viewerScript||location.href).href;dep.onload=dep.onerror=()=>done();document.head.append(dep);
        })).then(()=>new Promise((resolve,reject)=>{
            const script=document.createElement('script');
            script.src=new URL('./'+name,viewerScript||location.href).href;
            script.onload=()=>globalThis[globalName]?resolve(globalThis[globalName]):reject(Error('Picture reader did not start'));
            script.onerror=()=>{rasterScripts.delete(name);reject(Error('Picture reader could not be loaded'))};
            document.head.append(script);
        })));
        return rasterScripts.get(name);
    }
    async function openRaster(file,kind,lifetime){
        if(!globalThis.HMPRasterRegion)throw Error('Raster module missing: visual-viewers/raster-region.js');
        const open=kind==='psd'?HMPRasterRegion.openPSD:HMPRasterRegion.openTIFF;
        // Direct file:// pages retain the local range path; HTTP(S) uses a dedicated worker.
        if(!viewerScript||!/^https?:/.test(viewerScript)||typeof Worker!=='function')return open(file,lifetime.signal);
        let worker;try{worker=new Worker(new URL('./raster-worker.js',viewerScript));}catch{return open(file,lifetime.signal)}
        let seq=0,closed=false,dead=false,pending=new Map(),timer;
        const fail=e=>{dead=true;for(const p of pending.values()){p.cleanup();p.reject(e)}pending.clear();worker.terminate()};
        worker.onerror=e=>{const err=Error(e.message||'Raster worker failed to start');err.workerFailure=true;fail(err)};
        worker.onmessageerror=()=>fail(Error('Raster worker response could not be decoded'));
        worker.onmessage=({data:m})=>{if(m.type==='closed'){clearTimeout(timer);worker.terminate();return}const p=pending.get(m.id);if(!p)return;pending.delete(m.id);p.cleanup();m.error?p.reject(m.aborted?new DOMException(m.error,'AbortError'):Error(m.error)):p.resolve(m)};
        function request(type,data,signal){if(closed||dead)return Promise.reject(Error('Raster session closed'));if(signal?.aborted)return Promise.reject(signal.reason);const id=++seq;return new Promise((resolve,reject)=>{const abort=()=>{worker.postMessage({type:'cancel',id});pending.delete(id);cleanup();reject(signal.reason??new DOMException('Aborted','AbortError'))};const cleanup=()=>signal?.removeEventListener('abort',abort);pending.set(id,{resolve,reject,cleanup});signal?.addEventListener('abort',abort,{once:true});try{worker.postMessage({type,id,...data})}catch(e){pending.delete(id);cleanup();reject(e)}})}
        function close(){if(closed)return;closed=true;for(const p of pending.values()){p.cleanup();p.reject(new DOMException('Closed','AbortError'))}pending.clear();if(!dead){worker.postMessage({type:'close'});timer=setTimeout(()=>worker.terminate(),5000)}}
        lifetime.signal.addEventListener('abort',close,{once:true});
        try{const {meta}=await request('open',{file,kind},lifetime.signal);return {...meta,async render(rect,signal){const {pixels,stats}=await request('render',{rect},signal);globalThis.hmpRasterStats=stats;return new Uint8ClampedArray(pixels)},close}}
        catch(e){close();if(e.workerFailure&&!lifetime.signal.aborted){console.warn('Raster worker unavailable; bounded local decoder:',e);return open(file,lifetime.signal)}throw e}
    }
    async function mountImageFile(file, container, {signal:outerSignal}={}) {
        outerSignal?.throwIfAborted();
        const mime = imageMime(file);
        if (!mime) throw new TypeError('Unsupported image file.');
        if (mime === 'image/webp') {
            // Animated WebP: frame-by-frame player (raster-webp-anim.js) on the GIF viewer; null = static or too large -> paths below.
            let anim=null;
            const lifetime=new AbortController(),abort=()=>lifetime.abort(outerSignal?.reason);
            outerSignal?.addEventListener('abort',abort,{once:true});
            try{
                const mod=await loadRasterScript('raster-webp-anim.js','HMPWebpAnim');
                if(await mod.isAnimated(file)){
                    const gif=await loadRasterScript('raster-gif.js','HMPGif');
                    anim=await mod.open(file,lifetime.signal);
                    if(anim){const dispose=gif.mount(anim,container,lifetime,file);return ()=>{outerSignal?.removeEventListener('abort',abort);dispose()};}
                }
            }catch(e){
                // An animation opened before gif.mount failed is closed here (frames, prefetched bitmap), not left to the GC.
                if(anim){const a=anim;anim=null;Promise.resolve().then(()=>a.close?.()).catch(()=>{});}
                if(outerSignal?.aborted){outerSignal.removeEventListener('abort',abort);lifetime.abort();throw e;}
                console.warn('Animated WebP player unavailable; showing the first frame:',e);
            }
            outerSignal?.removeEventListener('abort',abort);lifetime.abort();
        }
        if (mime === 'image/jpeg' || mime === 'image/webp') {
            // Huge JPEG/WebP: bounded-memory decoders (raster-img.js); null = small enough for the browser decoder below.
            const lifetime=new AbortController(),abort=()=>lifetime.abort(outerSignal?.reason);
            outerSignal?.addEventListener('abort',abort,{once:true});
            let info=null,err=null;
            try{
                if(!globalThis.HMPRasterImg&&viewerScript)await new Promise((res,rej)=>{const s=document.createElement('script');s.src=new URL('./raster-img.js?v=ff0a328c',viewerScript);s.onload=res;s.onerror=rej;document.head.append(s);});
                info=await globalThis.HMPRasterImg?.open(file,mime,lifetime)||null;
            }catch(e){err=e;}
            if(info){
                try{const dispose=await mountBoundedTiff(info,container,lifetime,file);return ()=>{outerSignal?.removeEventListener('abort',abort);dispose()};}
                catch(e){outerSignal?.removeEventListener('abort',abort);lifetime.abort();throw e;}
            }
            outerSignal?.removeEventListener('abort',abort);lifetime.abort();
            if(err&&outerSignal?.aborted)throw err;
            if(err)console.warn('Bounded JPEG/WebP decoder unavailable; using the browser decoder:',err);
        }
        if (mime === 'image/vnd.adobe.photoshop' || mime === 'image/tiff') {
            const lifetime=new AbortController();
            const abort=()=>lifetime.abort(outerSignal?.reason);
            outerSignal?.addEventListener('abort',abort,{once:true});
            try {const info=await openRaster(file,mime==='image/tiff'?'tiff':'psd',lifetime);const dispose=await mountBoundedTiff(info,container,lifetime,file);return ()=>{outerSignal?.removeEventListener('abort',abort);dispose()};}
            catch(e){outerSignal?.removeEventListener('abort',abort);lifetime.abort();throw e;}
        }
        if (mime === 'image/gif') {
            // Bounded GIF reader: animates RAM canvases, shows huge canvases' first frame from a store (raster-gif.js).
            const lifetime=new AbortController();
            const abort=()=>lifetime.abort(outerSignal?.reason);
            outerSignal?.addEventListener('abort',abort,{once:true});
            try {
                await loadRasterScript('raster-png-bmp.js?v=6fe3fda5','HMPPngBmp');
                const gif=await loadRasterScript('raster-gif.js','HMPGif');
                const info=await gif.open(file,lifetime.signal);
                const dispose=gif.mount(info,container,lifetime,file);
                return ()=>{outerSignal?.removeEventListener('abort',abort);dispose()};
            } catch(e){outerSignal?.removeEventListener('abort',abort);lifetime.abort();throw e;}
        }
        if (['image/png','image/bmp'].includes(mime)) {
            // Bounded PNG/BMP reader: no size cap; compressed layouts stream to a temporary store (raster-png-bmp.js).
            const lifetime=new AbortController();
            const abort=()=>lifetime.abort(outerSignal?.reason);
            outerSignal?.addEventListener('abort',abort,{once:true});
            try {
                const reader=await loadRasterScript('raster-png-bmp.js?v=6fe3fda5','HMPPngBmp');
                const info=await reader.open(file,lifetime.signal);
                const dispose=await mountBoundedTiff(info,container,lifetime,file);
                return ()=>{outerSignal?.removeEventListener('abort',abort);dispose()};
            } catch(e){outerSignal?.removeEventListener('abort',abort);lifetime.abort();throw e;}
        }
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
        const offPinch=globalThis.HMPPinchWheel?.attach(viewport,.0015);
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
            offPinch?.();root.remove();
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
                throw Object.assign(new Error('Could not decode the image: the browser may not support this codec, or the file may be damaged.'),{hmpFriendly:true});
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


    // Per-open TIFF display cache. Coordinates are in original image pixels, not screen pixels.
    // LRU uses Map order; visible tiles are protected ahead of off-screen tiles.
    function createTiffDisplayCache(maxBytes=80*1024*1024,maxTiles=320){
        const tiles=new Map();let bytes=0,evictions=0;
        const keyOf=r=>[r.x,r.y,r.w,r.h,r.cols,r.rows].join(':');
        const intersects=(a,b)=>a.x<b.x+b.w&&b.x<a.x+a.w&&a.y<b.y+b.h&&b.y<a.y+a.h;
        const density=t=>Math.min(1,t.cols/t.w,t.rows/t.h);
        const touch=(k,t)=>{tiles.delete(k);tiles.set(k,t);};
        function visible(view,mark=false){
            const out=[];
            for(const [k,t] of tiles)if(intersects(t,view))out.push([k,t]);
            if(mark)for(const [k,t] of out)touch(k,t);
            return out.map(([,t])=>t).sort((a,b)=>density(a)-density(b));
        }
        // Union coverage, not just an overlap: a partially cached request still needs refinement.
        function covered(r,minimum,exclude){
            if(r.w<=0||r.h<=0)return true;
            const x2=r.x+r.w,y2=r.y+r.h,rects=[];
            for(const [k,t] of tiles){
                if(k===exclude||density(t)+1e-12<minimum||!intersects(t,r))continue;
                if(t.x<=r.x&&t.y<=r.y&&t.x+t.w>=x2&&t.y+t.h>=y2)return true;
                rects.push([Math.max(r.x,t.x),Math.min(x2,t.x+t.w),Math.max(r.y,t.y),Math.min(y2,t.y+t.h)]);
            }
            if(!rects.length)return false;
            const xs=[r.x,x2,...rects.flatMap(t=>[t[0],t[1]])].sort((a,b)=>a-b);
            for(let i=1;i<xs.length;i++){
                if(xs[i]<=xs[i-1])continue;
                const spans=rects.filter(t=>t[0]<=xs[i-1]&&t[1]>=xs[i]).sort((a,b)=>a[2]-b[2]);
                let end=r.y;for(const t of spans){if(t[2]>end)break;end=Math.max(end,t[3]);if(end>=y2)break;}
                if(end<y2)return false;
            }
            return true;
        }
        function remove(k){const t=tiles.get(k);if(!t)return;tiles.delete(k);bytes-=t.bytes;t.canvas.width=t.canvas.height=0;}
        function put(r,rgba,view,pinned=new Set()){
            const k=keyOf(r),cost=r.cols*r.rows*4;
            if(tiles.has(k)){touch(k,tiles.get(k));return true;}
            if(cost>maxBytes||maxTiles<1)return false;
            while(bytes+cost>maxBytes||tiles.size>=maxTiles){
                let victim;
                // Exact tiles needed by the current render stay pinned until that view completes.
                // Off-screen LRU first, then redundant visible tiles, then visible LRU.
                for(const [key,t] of tiles)if(!pinned.has(key)&&!intersects(t,view)){victim=key;break;}
                if(victim===undefined)for(const [key,t] of tiles)if(!pinned.has(key)&&covered(t,density(t),key)){victim=key;break;}
                // If forced to discard visible detail, prefer tiles replaced by the incoming tile.
                if(victim===undefined)for(const [key,t] of tiles)if(!pinned.has(key)&&r.x<=Math.max(view.x,t.x)&&r.y<=Math.max(view.y,t.y)&&r.x+r.w>=Math.min(view.x+view.w,t.x+t.w)&&r.y+r.h>=Math.min(view.y+view.h,t.y+t.h)){victim=key;break;}
                if(victim===undefined)for(const key of tiles.keys())if(!pinned.has(key)){victim=key;break;}
                if(victim===undefined)return false;remove(victim);evictions++;
            }
            const canvas=document.createElement('canvas');canvas.width=r.cols;canvas.height=r.rows;
            const c=canvas.getContext('2d');if(!c)throw Error('TIFF tile canvas unavailable');
            c.putImageData(new ImageData(rgba,r.cols,r.rows),0,0);
            tiles.set(k,{...r,canvas,bytes:cost});bytes+=cost;return true;
        }
        function clear(){for(const k of tiles.keys())remove(k);}
        return {visible,covered,put,clear,density,keyOf,has:r=>tiles.has(keyOf(r)),stats:()=>({bytes,tiles:tiles.size,maxBytes,maxTiles,evictions})};
    }

    function* tiffDisplayRequests(info,rect,scale,viewWidth,viewHeight){
        if(info.tiled){
            // Fixed source-coordinate dyadic grid; at >=100% use native pixels, never upsample in the decoder.
            const stride=2**Math.max(0,Math.floor(Math.log2(1/scale))),span=256*stride;
            const x0=Math.max(0,rect.x),y0=Math.max(0,rect.y),x1=Math.min(info.width,rect.x+rect.w),y1=Math.min(info.height,rect.y+rect.h);
            if(x1<=x0||y1<=y0)return;
            for(let sy=Math.floor(y0/span)*span;sy<y1;sy+=span)for(let sx=Math.floor(x0/span)*span;sx<x1;sx+=span){
                const w=Math.min(span,info.width-sx),h=Math.min(span,info.height-sy);
                yield {x:sx,y:sy,w,h,cols:Math.ceil(w/stride),rows:Math.ceil(h/stride)};
            }
        }else{
            // Preserve source-row order for stripped TIFF; don't split it into independent columns.
            const step=Math.min(viewHeight,Math.max(1,Math.floor(262144/viewWidth)));
            for(let top=0;top<viewHeight;top+=step){
                const th=Math.min(step,viewHeight-top);
                yield {x:rect.x,y:rect.y+top/scale,w:rect.w,h:th/scale,cols:viewWidth,rows:th};
            }
        }
    }

    async function mountBoundedTiff(info,container,lifetime,file){
        const cv=document.createElement('canvas'),ctx=cv.getContext('2d'),tmp=document.createElement('canvas'),tc=tmp.getContext('2d');
        if(!ctx||!tc){await info.close?.();throw Error('Canvas 2D unavailable')}
        const infoEl=document.createElement('div');
        infoEl.textContent=`${file.name} · ${info.width.toLocaleString()}×${info.height.toLocaleString()} · ${file.size.toLocaleString()} bytes`;
        Object.assign(infoEl.style,{position:'absolute',top:'6px',left:'8px',zIndex:'4',padding:'3px 6px',background:'#18212dcc',color:'#fff',font:'12px Segoe UI,sans-serif',pointerEvents:'none'});
        container.style.position='relative'; container.append(infoEl);
        const status=document.createElement('div');status.setAttribute('role','alert');status.hidden=true;
        Object.assign(status.style,{position:'absolute',bottom:'8px',left:'8px',right:'8px',zIndex:'5',background:'#601010e8',color:'#fff',padding:'6px',whiteSpace:'pre-wrap'});container.append(status);
        if(info.warnings?.length){status.textContent=info.warnings.join(' · ');status.hidden=false;}
        Object.assign(cv.style,{width:'100%',height:'100%',display:'block',touchAction:'none',cursor:'grab'});
        cv.hmpSaveAsRaster = { width: info.width, height: info.height, render: info.render };
        container.append(cv);
        let x=0,y=0,scale=0,drag=null,controller=null,revision=0,timer=0,preview=null,chain=Promise.resolve(),firstDone=false;
        // Keep other formats on their existing streaming paths.
        const tileCache=imageMime(file)==='image/tiff'?createTiffDisplayCache():null;
        const view=()=>({x,y,w:cv.width/scale,h:cv.height/scale});
        const inImage=r=>{const l=Math.max(0,r.x),t=Math.max(0,r.y),right=Math.min(info.width,r.x+r.w),bottom=Math.min(info.height,r.y+r.h);return {x:l,y:t,w:Math.max(0,right-l),h:Math.max(0,bottom-t)};};
        let paintFrame=0;
        const cancelPaint=()=>{if(paintFrame){cancelAnimationFrame(paintFrame);paintFrame=0;}};
        const schedulePaint=()=>{if(!paintFrame)paintFrame=requestAnimationFrame(()=>{paintFrame=0;if(!lifetime.signal.aborted)paint();});};
        if(tileCache)cv.hmpTiffTileCacheStats=tileCache.stats;
        let firstResolve,firstReject;const first=new Promise((r,j)=>{firstResolve=r;firstReject=j});
        const firstAbort=()=>firstReject(lifetime.signal.reason??new DOMException('Closed','AbortError'));lifetime.signal.addEventListener('abort',firstAbort,{once:true});
        function paint(){
            ctx.clearRect(0,0,cv.width,cv.height);
            if(!scale)return;
            if(preview){ctx.imageSmoothingEnabled=scale<1;const p=preview;ctx.drawImage(tmp,(p.x-x)*scale,(p.y-y)*scale,p.w*scale,p.h*scale);}
            if(tileCache&&scale){
                // Coarse first, fine last; transparent fine pixels must replace, not blend with, the preview.
                for(const t of tileCache.visible(view())){
                    const l=Math.round((t.x-x)*scale),top=Math.round((t.y-y)*scale),r=Math.round((t.x+t.w-x)*scale),b=Math.round((t.y+t.h-y)*scale);
                    const dl=Math.max(0,l),dt=Math.max(0,top),dr=Math.min(cv.width,r),db=Math.min(cv.height,b);
                    if(dr<=dl||db<=dt)continue;
                    const fx=t.canvas.width/(r-l),fy=t.canvas.height/(b-top);
                    ctx.imageSmoothingEnabled=tileCache.density(t)>scale;
                    ctx.clearRect(dl,dt,dr-dl,db-dt);
                    ctx.drawImage(t.canvas,(dl-l)*fx,(dt-top)*fy,(dr-dl)*fx,(db-dt)*fy,dl,dt,dr-dl,db-dt);
                }
            }
        }
        function size(){
            const r=cv.getBoundingClientRect();if(r.width<1||r.height<1)return false;const w=Math.max(1,Math.min(2048,Math.round(r.width))),h=Math.max(1,Math.min(2048,Math.round(r.height)));
            if(cv.width!==w||cv.height!==h){cv.width=w;cv.height=h;}
            if(!scale){scale=Math.min(w/info.width,h/info.height);x=(info.width-w/scale)/2;y=(info.height-h/scale)/2;}return true;
        }
        async function draw(){
            if(!size())return;const id=++revision;controller?.abort();controller=new AbortController();
            const sig=controller.signal,rect={x,y,w:cv.width/scale,h:cv.height/scale};
            // Keep the old completed frame visible while the new view is built.
            // Then render a bounded grid and commit each tile as soon as it arrives.
            if(tileCache)tileCache.visible(rect,true);
            cancelPaint();paint();
            try {
                const valid=()=>!sig.aborted&&id===revision&&!lifetime.signal.aborted;
                const remember=(source=cv,region=rect)=>{
                    // Keep the preview at its own resolution rather than allocating another full viewport.
                    const f=tileCache?Math.min(1,cv.width/source.width,cv.height/source.height):1;
                    tmp.width=Math.max(1,Math.round(source.width*f));tmp.height=Math.max(1,Math.round(source.height*f));
                    tc.drawImage(source,0,0,tmp.width,tmp.height);preview=region;
                };
                const ready=()=>{if(!firstDone){firstDone=true;firstResolve();}};
                const message=(progress)=>{status.textContent=[progress,...(info.warnings??[])].filter(Boolean).join(' · ');status.hidden=!status.textContent;};
                // This embedded JPEG is not the full pixel raster and is never the final frame.
                if(!firstDone&&info.thumbnail&&typeof createImageBitmap==='function'){
                    let bitmap;
                    try{const t=info.thumbnail;bitmap=await createImageBitmap(new Blob([t.bytes],{type:'image/jpeg'}));
                        if(!valid())return;
                        if(bitmap.width!==t.width||bitmap.height!==t.height)throw Error('Thumbnail size mismatch');
                        ctx.clearRect(0,0,cv.width,cv.height);ctx.imageSmoothingEnabled=true;
                        ctx.drawImage(bitmap,-x*scale,-y*scale,info.width*scale,info.height*scale);
                        if(tileCache)remember(bitmap,{x:0,y:0,w:info.width,h:info.height});else remember();cv.dataset.hmpRasterFrame='preview';cv.dataset.hmpRasterPreview='embedded-jpeg';message('Embedded thumbnail · refining original pixels');ready();
                    }catch(e){if(!valid())return;console.debug('Embedded thumbnail unavailable:',e)}finally{bitmap?.close()}
                }
                // No redundant low-quality pass when the previous frame remains visible.
                if(!firstDone&&!preview&&scale<.75){
                    const f=Math.min(1,256/Math.max(cv.width,cv.height)),pw=Math.max(1,Math.round(cv.width*f)),ph=Math.max(1,Math.round(cv.height*f));
                    const quick=await info.render({...rect,cols:pw,rows:ph,quality:'preview',colorSpace:'srgb'},sig);
                    if(!valid())return;
                    const qcv=document.createElement('canvas');qcv.width=pw;qcv.height=ph;qcv.getContext('2d').putImageData(new ImageData(quick,pw,ph),0,0);
                    ctx.imageSmoothingEnabled=true;ctx.drawImage(qcv,0,0,cv.width,cv.height);if(tileCache)remember(qcv);else remember();qcv.width=qcv.height=0;cv.dataset.hmpRasterFrame='preview';cv.dataset.hmpRasterPreview='sampled';message('Sampled preview · refining original pixels');ready();
                }
                if(tileCache){
                    cv.dataset.hmpRasterFrame='preview';cv.dataset.hmpRasterPreview='cached-original';message('Refining original pixels');
                    const plan=[];
                    for(const r of tiffDisplayRequests(info,rect,scale,cv.width,cv.height)){
                        // Only the visible, in-image portion must be covered at the requested resolution.
                        const part=inImage({x:Math.max(r.x,rect.x),y:Math.max(r.y,rect.y),w:Math.min(r.x+r.w,rect.x+rect.w)-Math.max(r.x,rect.x),h:Math.min(r.y+r.h,rect.y+rect.h)-Math.max(r.y,rect.y)});
                        if(part.w>0&&part.h>0)plan.push({r,part});
                    }
                    const pinned=new Set(plan.map(({r})=>tileCache.keyOf(r)));
                    const complete=({r,part})=>tileCache.has(r)||tileCache.covered(part,tileCache.density(r));
                    // A 2048px viewport needs at most 17x17 of the 256px tiles at the chosen level.
                    // Exact current-level tiles all fit; after eviction, repair only genuinely uncovered regions.
                    let remaining=plan;
                    for(let pass=0;remaining.length;pass++){
                        if(pass>plan.length)throw Error('TIFF display cache could not cover the viewport');
                        for(const entry of remaining){
                            sig.throwIfAborted();if(!valid())return;
                            if(complete(entry))continue;
                            const r=entry.r,rgba=await info.render({...r,colorSpace:'srgb'},sig);
                            if(lifetime.signal.aborted)return;
                            // Cache completed work even if the user changed view during this request.
                            const current=valid();
                            if(!tileCache.put(r,rgba,view(),current?pinned:undefined))throw Error('TIFF display cache budget exhausted');
                            if(!current){schedulePaint();return;}
                            if(!firstDone){paint();ready();}else schedulePaint();
                        }
                        remaining=plan.filter(entry=>!complete(entry));
                    }
                    if(!valid())return;
                    cancelPaint();paint();cv.dataset.hmpRasterFrame='final';delete cv.dataset.hmpRasterPreview;message('');ready();return;
                }
                // Stripped TIFF/PSD: one source-row ordered pass across the viewport.
                // Tiled TIFF stays tile-local to avoid cache thrashing on very wide images.
                const stepX=info.tiled?256:cv.width;
                const stepY=info.tiled?256:Math.min(cv.height,Math.max(1,Math.floor(262144/cv.width)));
                for(let top=0;top<cv.height;top+=stepY)for(let left=0;left<cv.width;left+=stepX){
                    sig.throwIfAborted();if(!valid())return;
                    const tw=Math.min(stepX,cv.width-left),th=Math.min(stepY,cv.height-top);
                    const rgba=await info.render({x:x+left/scale,y:y+top/scale,w:tw/scale,h:th/scale,cols:tw,rows:th,colorSpace:'srgb'},sig);
                    if(!valid())return;
                    ctx.putImageData(new ImageData(rgba,tw,th),left,top);
                    if(!firstDone){cv.dataset.hmpRasterFrame='preview';cv.dataset.hmpRasterPreview='partial-original';message('Rendering original pixels');ready();}
                }
                if(!valid())return;remember();cv.dataset.hmpRasterFrame='final';delete cv.dataset.hmpRasterPreview;message('');ready();
            }catch(e){if(!sig.aborted&&!lifetime.signal.aborted){console.error(e);status.textContent='Image render error: '+String(e?.message??e);status.hidden=false;cv.title=status.textContent;cv.dataset.hmpRasterFrame='error';if(!firstDone)firstReject(e);}return;}
        }
        function enqueue(){const expected=revision;chain=chain.catch(()=>{}).then(()=>{if(expected===revision&&!lifetime.signal.aborted)return draw()});}
        function request(){controller?.abort();++revision;clearTimeout(timer);cancelPaint();if(tileCache&&scale){tileCache.visible(view(),true);cv.dataset.hmpRasterFrame='preview';cv.dataset.hmpRasterPreview='cached-original';}paint();timer=setTimeout(enqueue,30);}
        const xy=e=>{const r=cv.getBoundingClientRect();return [(e.clientX-r.left)*cv.width/r.width,(e.clientY-r.top)*cv.height/r.height];};
        cv.addEventListener('wheel',e=>{e.preventDefault();const [px,py]=xy(e),ax=x+px/scale,ay=y+py/scale;scale=Math.max(Math.min(cv.width/info.width,cv.height/info.height)/8,Math.min(64,scale*Math.exp(-e.deltaY*.0015)));x=ax-px/scale;y=ay-py/scale;request();},{passive:false});
        const offPinch=globalThis.HMPPinchWheel?.attach(cv,.0015);
        cv.addEventListener('pointerdown',e=>{if(e.button!==0)return;drag={p:xy(e),x,y};cv.setPointerCapture(e.pointerId);cv.style.cursor='grabbing';});
        cv.addEventListener('pointermove',e=>{if(!drag)return;const p=xy(e);x=drag.x-(p[0]-drag.p[0])/scale;y=drag.y-(p[1]-drag.p[1])/scale;request();});
        const up=()=>{drag=null;cv.style.cursor='grab';};
        cv.addEventListener('pointerup',up);cv.addEventListener('pointercancel',up);
        let lastW=0,lastH=0;const ro=new ResizeObserver(()=>{const r=cv.getBoundingClientRect();if(r.width<1||r.height<1)return;if(Math.abs(r.width-lastW)<1&&Math.abs(r.height-lastH)<1)return;lastW=r.width;lastH=r.height;request()});
        const initial=cv.getBoundingClientRect();lastW=initial.width;lastH=initial.height;ro.observe(cv);enqueue();const layoutTimer=setTimeout(()=>{if(!firstDone&&!scale)firstReject(Error('Image viewport has no visible size'))},10000);
        let disposed=false;const dispose=()=>{if(disposed)return;disposed=true;offPinch?.();lifetime.abort();controller?.abort();clearTimeout(timer);cancelPaint();tileCache?.clear();tmp.width=tmp.height=0;ro.disconnect();void chain.finally(()=>info.close?.()).catch(()=>{});cv.remove();infoEl.remove();status.remove();};
        try{await first;return dispose}catch(e){dispose();throw e}finally{clearTimeout(layoutTimer);lifetime.signal.removeEventListener('abort',firstAbort)}
    }

    const viewers = globalThis.hmpVisualViewers ??= new Map();
    globalThis.hmpPsdMount=mountImageFile;
    for (const extension of Object.keys(mimeByExtension)) viewers.set(extension, mountImageFile);
    Object.assign(globalThis, { isImageFile, mountImageFile });
})();
