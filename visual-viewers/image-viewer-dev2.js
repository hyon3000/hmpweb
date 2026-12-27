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
        if(!rasterScripts.has(name))rasterScripts.set(name,(globalThis.HmpCrc32||name!=='raster-png-bmp.js?v=a1103166'?Promise.resolve():new Promise(done=>{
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
                try{const dispose=await mountBoundedRaster(info,container,lifetime,file);return ()=>{outerSignal?.removeEventListener('abort',abort);dispose()};}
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
            try {const info=await openRaster(file,mime==='image/tiff'?'tiff':'psd',lifetime);const dispose=await mountBoundedRaster(info,container,lifetime,file);return ()=>{outerSignal?.removeEventListener('abort',abort);dispose()};}
            catch(e){outerSignal?.removeEventListener('abort',abort);lifetime.abort();throw e;}
        }
        if (mime === 'image/png' || mime === 'image/apng') {
            // Animated PNG (acTL with more than one frame before the first IDAT, whatever the extension): bounded player (raster-apng.js)
            // on the GIF controls. A single-frame APNG, a plain PNG or any failure continues on the paths below.
            let anim=null;
            const lifetime=new AbortController(),abort=()=>lifetime.abort(outerSignal?.reason);
            outerSignal?.addEventListener('abort',abort,{once:true});
            try{
                const gif=await loadRasterScript('raster-gif.js','HMPGif');
                await loadRasterScript('apng-core.js?v=e8d308bf','HmpApng');
                const mod=await loadRasterScript('raster-apng.js?v=3c7b0ec1','HMPApng');
                if(await mod.isAnimated(file)){
                    anim=await mod.open(file,lifetime.signal);
                    if(anim){const dispose=gif.mount(anim,container,lifetime,file);return ()=>{outerSignal?.removeEventListener('abort',abort);dispose()};}
                }
            }catch(e){
                if(anim){const a=anim;anim=null;Promise.resolve().then(()=>a.close?.()).catch(()=>{});}
                if(outerSignal?.aborted){outerSignal.removeEventListener('abort',abort);lifetime.abort();throw e;}
                console.warn('Animated PNG player unavailable; showing the first frame:',e);
            }
            outerSignal?.removeEventListener('abort',abort);lifetime.abort();
        }
        if (mime === 'image/gif') {
            // Bounded GIF reader: animates RAM canvases, shows huge canvases' first frame from a store (raster-gif.js).
            const lifetime=new AbortController();
            const abort=()=>lifetime.abort(outerSignal?.reason);
            outerSignal?.addEventListener('abort',abort,{once:true});
            try {
                await loadRasterScript('raster-png-bmp.js?v=a1103166','HMPPngBmp');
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
                const reader=await loadRasterScript('raster-png-bmp.js?v=a1103166','HMPPngBmp');
                const info=await reader.open(file,lifetime.signal);
                const dispose=await mountBoundedRaster(info,container,lifetime,file);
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


    // ---- Display tiles of the bounded picture viewer (PNG, BMP, huge JPEG and WebP, TIFF, PSD) ----
    // Everything rendered stays in a multi-resolution tile cache across zoom and pan. A level is one tile lattice in
    // source pixels (d = tile pixels per source pixel). Every paint draws the best cached tiles of each visible area over
    // the preview (coarse first, best last), so a view change never falls back to the thumbnail where sharper pixels were
    // already shown; sharper tiles replace them as they arrive. How a view picks its level (chooseLevel):
    //  exact    pictures up to EXACT_MAX_PX: each view is rendered exactly as before (the viewport strips), old tiles bridge;
    //  dyadic   tiled TIFF: power-of-two strides on fixed source tiles, as before, kept within the zoom band below;
    //  adaptive bigger pictures: levels made at the view's scale (native pixels from 100% up). A level stays in use while it
    //           holds 1/ZOOM_IN_KEEP .. ZOOM_OUT_KEEP times the detail the view needs, so small zooms re-render nothing.
    // While the view moves, tiles may be drawn up to ZOOM_IN_KEEP times enlarged; once it has been still for SHARPEN_IDLE ms,
    // tiles enlarged more than SHARPEN_AT times are decoded again at the view's detail (the old ones stay until replaced).
    // Cached tiles up to TOO_FINE times finer than the view needs still count for it (zooming out re-renders nothing they
    // cover); tiles finer than that only fill gaps, and that area is rendered again for the view.
    const RASTER_TILE=256,RASTER_RUN=16,EXACT_MAX_PX=16e6,ZOOM_IN_KEEP=1.4,ZOOM_OUT_KEEP=1.5,TOO_FINE=4,SHARPEN_AT=1.15,SHARPEN_IDLE=250,MiB=1048576;
    const rectHit=(a,b)=>a.x<b.x2&&b.x<a.x2&&a.y<b.y2&&b.y<a.y2;
    const rectAnd=(a,b)=>({x:Math.max(a.x,b.x),y:Math.max(a.y,b.y),x2:Math.min(a.x2,b.x2),y2:Math.min(a.y2,b.y2)});
    const rectEmpty=r=>r.x2<=r.x||r.y2<=r.y;
    // Is rect r inside the union of rects? (a partly covered area still needs its own tile)
    function rectCovered(r,rects){
        if(rectEmpty(r))return true;
        const parts=[];
        for(const t of rects){if(!rectHit(t,r))continue;if(t.x<=r.x&&t.y<=r.y&&t.x2>=r.x2&&t.y2>=r.y2)return true;parts.push(rectAnd(t,r));}
        if(!parts.length)return false;
        const xs=[r.x,r.x2];for(const p of parts)xs.push(p.x,p.x2);xs.sort((a,b)=>a-b);
        for(let i=1;i<xs.length;i++){
            if(xs[i]<=xs[i-1])continue;
            const spans=parts.filter(p=>p.x<=xs[i-1]&&p.x2>=xs[i]).sort((a,b)=>a.y-b.y);
            let end=r.y;for(const p of spans){if(p.y>end)break;end=Math.max(end,p.y2);if(end>=r.y2)break;}
            if(end<r.y2)return false;
        }
        return true;
    }
    // Tile pixels per source pixel, capped at native: no tile holds more detail than the picture.
    const tileDensity=t=>Math.min(1,t.cols/(t.x2-t.x),t.rows/(t.y2-t.y));
    // Per-open cache of rendered tiles ({key,level,i,j,x,y,x2,y2,cols,rows,canvas}, source coordinates). Map order = LRU.
    function createRasterTileCache(maxBytes=80*MiB,maxTiles=320){
        const tiles=new Map();let bytes=0,evictions=0;
        function remove(k){const t=tiles.get(k);if(!t)return;tiles.delete(k);bytes-=t.bytes;t.canvas.width=t.canvas.height=0;}
        // Over budget, off-screen tiles go first, then visible tiles the view can spare (hidden under better tiles, or far
        // finer than it needs), then the least recently used. Tiles the current view still needs (pinned) stay.
        function put(t,image,dx,view,pinned,spare){
            const cost=t.cols*t.rows*4;remove(t.key);
            if(cost>maxBytes)return false;
            while(bytes+cost>maxBytes||tiles.size>=maxTiles){
                let victim;
                for(const o of tiles.values())if(!pinned.has(o.key)&&!rectHit(o,view)){victim=o.key;break;}
                if(victim===undefined)for(const o of tiles.values())if(!pinned.has(o.key)&&spare(o)){victim=o.key;break;}
                if(victim===undefined)for(const o of tiles.values())if(!pinned.has(o.key)){victim=o.key;break;}
                if(victim===undefined)return false;
                remove(victim);evictions++;
            }
            const canvas=document.createElement('canvas');canvas.width=t.cols;canvas.height=t.rows;
            const c=canvas.getContext('2d');if(!c)throw Error('Picture tile canvas unavailable');
            c.putImageData(image,-dx,0,dx,0,t.cols,t.rows);
            t.canvas=canvas;t.bytes=cost;tiles.set(t.key,t);bytes+=cost;return true;
        }
        return {
            put,has:k=>tiles.has(k),size:()=>tiles.size,
            touch(k){const t=tiles.get(k);if(t){tiles.delete(k);tiles.set(k,t);}},
            visible(view){const out=[];for(const t of tiles.values())if(rectHit(t,view))out.push(t);return out;},
            covered(r,ok){const rs=[];for(const t of tiles.values())if(rectHit(t,r)&&ok(t))rs.push(t);return rectCovered(r,rs);},
            levelIds(){const s=new Set();for(const t of tiles.values())s.add(t.level);return s;},
            setBudget(b,n){maxBytes=b;maxTiles=n;},
            clear(){for(const k of [...tiles.keys()])remove(k);},
            stats:()=>({bytes,tiles:tiles.size,maxBytes,maxTiles,evictions}),
        };
    }

    async function mountBoundedRaster(info,container,lifetime,file){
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
        const W=info.width,H=info.height,policy=info.tiled?'dyadic':W*H<=EXACT_MAX_PX?'exact':'adaptive';
        const cache=createRasterTileCache(),levels=new Map(),picture={x:0,y:0,x2:W,y2:H};
        let x=0,y=0,scale=0,drag=null,timer=0,preview=null,previewKind='',firstDone=false,frameDone=false,complete=false;
        let level=null,levelSeq=0,changedAt=0,pumping=false,running=Promise.resolve(),job=null,previewTried=false,paintFrame=0,sharpenTimer=0;
        const view=()=>({x,y,x2:x+cv.width/scale,y2:y+cv.height/scale});
        const need=()=>Math.min(1,scale);
        const cancelPaint=()=>{if(paintFrame){cancelAnimationFrame(paintFrame);paintFrame=0;}};
        const schedulePaint=()=>{if(!paintFrame)paintFrame=requestAnimationFrame(()=>{paintFrame=0;if(!lifetime.signal.aborted)paint();});};
        cv.hmpRasterTileStats=cv.hmpTiffTileCacheStats=cache.stats;
        cv.hmpRasterView=()=>({scale,x,y,policy,complete,frameDone,level:level&&{id:level.id,kind:level.kind,d:level.d}});
        let firstResolve,firstReject;const first=new Promise((r,j)=>{firstResolve=r;firstReject=j});
        const firstAbort=()=>firstReject(lifetime.signal.reason??new DOMException('Closed','AbortError'));lifetime.signal.addEventListener('abort',firstAbort,{once:true});
        const ready=()=>{if(!firstDone){firstDone=true;firstResolve();}};
        const message=(progress)=>{status.textContent=[progress,...(info.warnings??[])].filter(Boolean).join(' · ');status.hidden=!status.textContent;};
        // ---- levels ----
        function newLevel(props){const L={id:++levelSeq,rank:0,...props};levels.set(L.id,L);return L;}
        // exact: the viewport strips the viewer always rendered, with the same rectangles, so the pixels are identical
        function exactLevel(){
            const cw=cv.width,ch=cv.height;
            for(const L of levels.values())if(L.kind==='exact'&&L.d===scale&&L.x===x&&L.y===y&&L.cw===cw&&L.ch===ch)return L;
            return newLevel({kind:'exact',d:scale,x,y,cw,ch,step:Math.min(ch,Math.max(1,Math.floor(262144/cw)))});
        }
        // a lattice anchored at the source origin (native pixels, or a TIFF power-of-two stride)
        function originLevel(kind,d){
            for(const L of levels.values())if(L.kind===kind&&L.d===d&&L.ax===0&&L.ay===0)return L;
            return newLevel({kind,d,ax:0,ay:0,span:RASTER_TILE/d,clip:kind==='dyadic',stride:1/d});
        }
        function chooseLevel(){
            if(policy==='exact')return exactLevel();
            // moving: the wide zoom-in margin; still: tiles at most SHARPEN_AT times enlarged
            const n=need(),keep=performance.now()-changedAt>=SHARPEN_IDLE-1?SHARPEN_AT:ZOOM_IN_KEEP;
            if(policy==='dyadic'){
                if(level&&level.d>=n/keep*(1-1e-9)&&level.d<2*n)return level;
                return originLevel('dyadic',1/2**Math.max(0,Math.floor(Math.log2(1/scale))));
            }
            if(scale>=1)return originLevel('adaptive',1);
            const inBand=L=>L.kind==='adaptive'&&L.d>=n/keep*(1-1e-9)&&L.d<=n*ZOOM_OUT_KEEP*(1+1e-9);
            if(level&&inBand(level))return level;
            let best=null;for(const L of levels.values())if(inBand(L)&&(!best||Math.abs(Math.log(L.d/n))<Math.abs(Math.log(best.d/n))))best=L;
            if(best)return best;
            if(n*ZOOM_OUT_KEEP>=1)return originLevel('adaptive',1);
            // anchored at the view, so this view's tiles land 1:1 on the canvas pixels
            return newLevel({kind:'adaptive',d:n,ax:x,ay:y,span:RASTER_TILE/n,clip:false});
        }
        function pickLevel(){
            level=chooseLevel();
            const used=cache.levelIds();for(const id of [...levels.keys()])if(id!==level.id&&!used.has(id))levels.delete(id);
        }
        // tiles of level L for the current view (lattice levels: only those over the visible picture)
        function wanted(L){
            const out=[];
            if(L.kind==='exact'){
                for(let top=0,k=0;top<L.ch;top+=L.step,k++){
                    const th=Math.min(L.step,L.ch-top),ty=L.y+top/L.d;
                    out.push({key:L.id+':'+k,level:L.id,i:0,j:k,x:L.x,y:ty,x2:L.x+L.cw/L.d,y2:ty+th/L.d,cols:L.cw,rows:th});
                }
                return out;
            }
            const v=rectAnd(view(),picture);
            if(rectEmpty(v))return out;
            const i0=Math.floor((v.x-L.ax)/L.span),i1=Math.ceil((v.x2-L.ax)/L.span),j0=Math.floor((v.y-L.ay)/L.span),j1=Math.ceil((v.y2-L.ay)/L.span);
            for(let j=j0;j<j1;j++)for(let i=i0;i<i1;i++){
                const t={key:L.id+':'+i+':'+j,level:L.id,i,j,x:L.ax+i*L.span,y:L.ay+j*L.span,x2:L.ax+(i+1)*L.span,y2:L.ay+(j+1)*L.span,cols:RASTER_TILE,rows:RASTER_TILE};
                if(L.clip){t.x2=Math.min(W,t.x2);t.y2=Math.min(H,t.y2);t.cols=Math.ceil((t.x2-t.x)/L.stride);t.rows=Math.ceil((t.y2-t.y)/L.stride);}
                if(!rectEmpty(t)&&rectHit(t,v))out.push(t);
            }
            return out;
        }
        // Missing tiles of the current view. A lattice tile is skipped when cached tiles at least as sharp (and not far
        // finer) already cover its visible part; exact strips are always rendered for their own view.
        function plan(){
            const L=level,n=need(),v=rectAnd(view(),picture),todo=[];
            const sharp=o=>{const d=tileDensity(o);return d>=Math.min(1,L.d)*(1-1e-9)&&d<=TOO_FINE*n*(1+1e-9);};
            for(const t of wanted(L)){
                if(cache.has(t.key)){cache.touch(t.key);continue;}
                if(L.kind!=='exact'&&cache.covered(rectAnd(t,v),sharp))continue;
                todo.push(t);
            }
            return todo;
        }
        // One decoder call per run of neighbouring tiles in a tile row (row-ordered decoders then read each source row
        // once); tiled TIFF keeps one call per tile. The run nearest the view centre goes first, except while the decoder
        // still reads the file from the top (or before the first full frame): then top first.
        function nextJob(todo){
            const L=level,rows=new Map(),runs=[],maxRun=L.kind==='adaptive'?RASTER_RUN:1;
            for(const t of todo){let r=rows.get(t.j);if(!r)rows.set(t.j,r=[]);r.push(t);}
            for(const r of rows.values()){
                r.sort((a,b)=>a.i-b.i);let run=[];
                for(const t of r){const p=run[run.length-1];if(p&&(t.i!==p.i+1||run.length>=maxRun)){runs.push(run);run=[];}run.push(t);}
                if(run.length)runs.push(run);
            }
            const st=info.stats?.(),scanning=st&&'finished' in st?!st.finished:!frameDone,v=view(),cx=(v.x+v.x2)/2,cy=(v.y+v.y2)/2;
            let best=null,bestScore=Infinity;
            for(const run of runs){
                const a=run[0],b=run[run.length-1];
                const score=scanning?a.y*1e6+a.x:Math.hypot((a.x+b.x2)/2-cx,(a.y+a.y2)/2-cy);
                if(score<bestScore){bestScore=score;best=run;}
            }
            const a=best[0];
            const rect=L.kind==='exact'?{x:a.x,y:a.y,w:L.cw/L.d,h:a.rows/L.d,cols:a.cols,rows:a.rows}
                :L.kind==='dyadic'?{x:a.x,y:a.y,w:a.x2-a.x,h:a.y2-a.y,cols:a.cols,rows:a.rows}
                :{x:a.x,y:a.y,w:best.length*L.span,h:L.span,cols:best.length*RASTER_TILE,rows:RASTER_TILE};
            return {tiles:best,rect,level:L.id};
        }
        // ---- painting ----
        function levelRank(L){
            if(policy==='exact'&&L===level)return 1e9;
            const d=Math.min(1,L.d);return d<=TOO_FINE*need()*(1+1e-9)?d:-1/d;
        }
        const better=(B,L)=>B.rank>L.rank||(B.rank===L.rank&&B.id>L.id);
        // Does level L alone hold every tile over source rect r?
        function levelCovers(L,r){
            if(L.kind==='exact'){
                if(r.x<L.x||r.x2>L.x+L.cw/L.d||r.y<L.y||r.y2>L.y+L.ch/L.d)return false;
                const k0=Math.max(0,Math.floor((r.y-L.y)*L.d/L.step)),k1=Math.min(Math.ceil(L.ch/L.step),Math.ceil((r.y2-L.y)*L.d/L.step));
                for(let k=k0;k<k1;k++)if(!cache.has(L.id+':'+k))return false;
                return true;
            }
            const i0=Math.floor((r.x-L.ax)/L.span),i1=Math.ceil((r.x2-L.ax)/L.span),j0=Math.floor((r.y-L.ay)/L.span),j1=Math.ceil((r.y2-L.ay)/L.span);
            if((i1-i0)*(j1-j0)>cache.size())return false;
            for(let j=j0;j<j1;j++)for(let i=i0;i<i1;i++)if(!cache.has(L.id+':'+i+':'+j))return false;
            return true;
        }
        // a visible tile the view can lose first: far finer than needed, off the picture, or hidden under a better level
        function spare(o){
            const L=levels.get(o.level);if(!L)return true;
            L.rank=levelRank(L);if(L.rank<0)return true;
            const r=rectAnd(o,rectAnd(view(),picture));if(rectEmpty(r))return true;
            for(const B of levels.values()){if(B===L)continue;B.rank=levelRank(B);if(better(B,L)&&levelCovers(B,r))return true;}
            return false;
        }
        const snap=v=>{const r=Math.round(v);return Math.abs(v-r)<1e-6?r:v;};
        // exact canvas edges of a tile; adaptive tiles use their lattice, so neighbours share edges exactly
        function tileEdges(t){
            const L=levels.get(t.level);
            if(L&&L.kind==='adaptive'){const s=snap(L.span*scale),ox=(L.ax-x)*scale,oy=(L.ay-y)*scale;return [ox+t.i*s,oy+t.j*s,ox+(t.i+1)*s,oy+(t.j+1)*s];}
            return [(t.x-x)*scale,(t.y-y)*scale,(t.x2-x)*scale,(t.y2-y)*scale];
        }
        // A tile fills whole canvas pixels (neighbours meet without seams) and its pixels are mapped there exactly; a tile
        // at its own scale is a plain 1:1 copy.
        function drawTile(t){
            const [ex,ey,ex2,ey2]=tileEdges(t),l=Math.round(ex),top=Math.round(ey),r=Math.round(ex2),b=Math.round(ey2);
            const dl=Math.max(0,l),dt=Math.max(0,top),dr=Math.min(cv.width,r),db=Math.min(cv.height,b);
            if(dr<=dl||db<=dt)return;
            const tw=t.canvas.width,th=t.canvas.height,mx=(ex2-ex)/tw,my=(ey2-ey)/th;
            let sx,sy,sw,sh;
            if(levels.get(t.level)?.kind==='dyadic'){
                // tiled TIFF keeps its earlier mapping (the tile stretched over its rounded box), so it looks as before
                const fx=tw/(r-l),fy=th/(b-top);sx=(dl-l)*fx;sy=(dt-top)*fy;sw=(dr-dl)*fx;sh=(db-dt)*fy;
            }else{
                sx=snap(Math.min(tw,Math.max(0,(dl-ex)/mx)));sy=snap(Math.min(th,Math.max(0,(dt-ey)/my)));
                sw=snap(Math.min(tw,Math.max(0,(dr-ex)/mx)))-sx;sh=snap(Math.min(th,Math.max(0,(db-ey)/my)))-sy;
            }
            if(sw<=0||sh<=0)return;
            // shrunk: smooth (well filtered when much smaller); enlarged: smooth a reduced tile but keep native pixels sharp
            const d=t.cols/(t.x2-t.x);
            ctx.imageSmoothingEnabled=mx<1-1e-9||my<1-1e-9||((mx>1+1e-9||my>1+1e-9)&&d<1-1e-9);
            ctx.imageSmoothingQuality=mx<.5||my<.5?'high':'low';
            // transparent pixels of a better tile replace, not blend with, what lies under it
            ctx.clearRect(dl,dt,dr-dl,db-dt);
            ctx.drawImage(t.canvas,sx,sy,sw,sh,dl,dt,dr-dl,db-dt);
        }
        function paint(){
            ctx.clearRect(0,0,cv.width,cv.height);
            if(!scale)return;
            if(preview&&!(complete&&policy!=='dyadic')){ctx.imageSmoothingEnabled=policy==='dyadic'?scale<1:true;const p=preview;ctx.drawImage(tmp,(p.x-x)*scale,(p.y-y)*scale,p.w*scale,p.h*scale);}
            const v=view(),vis=rectAnd(v,picture),byLevel=new Map(),order=[],draws=[];
            for(const t of cache.visible(v)){let a=byLevel.get(t.level);if(!a)byLevel.set(t.level,a=[]);a.push(t);}
            for(const id of byLevel.keys()){const L=levels.get(id);if(L){L.rank=levelRank(L);order.push(L);}}
            order.sort((a,b)=>better(a,b)?-1:better(b,a)?1:0);
            // best level first; a tile is left out when one better level holds every tile over its visible picture part
            for(let n=0;n<order.length;n++)for(const t of byLevel.get(order[n].id)){
                const r=rectAnd(t,vis);if(rectEmpty(r))continue;
                let hidden=false;for(let m=0;m<n&&!hidden;m++)hidden=levelCovers(order[m],r);
                if(!hidden)draws.push(t);
            }
            for(let n=draws.length-1;n>=0;n--)drawTile(draws[n]);
        }
        // Once a finished view shows the whole picture, keep it as the preview: areas never rendered sharper then fall
        // back to this frame, not to the small first preview.
        function keepWholePicture(){
            if(policy==='dyadic')return;
            const px=-x*scale,py=-y*scale,pw=W*scale,ph=H*scale;
            if(px<-.5||py<-.5||px+pw>cv.width+.5||py+ph>cv.height+.5)return;
            const w=Math.max(1,Math.round(pw)),h=Math.max(1,Math.round(ph));
            if(previewKind==='whole'&&tmp.width>=w)return;
            const sx=Math.max(0,px),sy=Math.max(0,py);
            tmp.width=w;tmp.height=h;tc.drawImage(cv,sx,sy,Math.min(cv.width-sx,pw),Math.min(cv.height-sy,ph),0,0,w,h);
            preview={x:0,y:0,w:W,h:H};previewKind='whole';
        }
        // ---- rendering ----
        // Keep a preview at its own resolution, at most the canvas size.
        function remember(source,region,kind){
            const f=Math.min(1,cv.width/source.width,cv.height/source.height);
            tmp.width=Math.max(1,Math.round(source.width*f));tmp.height=Math.max(1,Math.round(source.height*f));
            tc.drawImage(source,0,0,tmp.width,tmp.height);preview=region;previewKind=kind;
        }
        async function firstPreview(){
            // An embedded JPEG thumbnail is not the full pixel raster and is never the final frame.
            if(info.thumbnail&&typeof createImageBitmap==='function'){
                let bitmap;
                try{const t=info.thumbnail;bitmap=await createImageBitmap(new Blob([t.bytes],{type:'image/jpeg'}));
                    if(lifetime.signal.aborted)return;
                    if(bitmap.width!==t.width||bitmap.height!==t.height)throw Error('Thumbnail size mismatch');
                    remember(bitmap,{x:0,y:0,w:W,h:H},'embedded');cv.dataset.hmpRasterFrame='preview';cv.dataset.hmpRasterPreview='embedded-jpeg';message('Embedded thumbnail · refining original pixels');
                    cancelPaint();paint();ready();return;
                }catch(e){if(lifetime.signal.aborted)return;console.debug('Embedded thumbnail unavailable:',e)}finally{bitmap?.close()}
            }
            if(scale<.75){
                try{
                    const rect={x,y,w:cv.width/scale,h:cv.height/scale},f=Math.min(1,256/Math.max(cv.width,cv.height)),pw=Math.max(1,Math.round(cv.width*f)),ph=Math.max(1,Math.round(cv.height*f));
                    const quick=await info.render({...rect,cols:pw,rows:ph,quality:'preview',colorSpace:'srgb'},lifetime.signal);
                    if(lifetime.signal.aborted)return;
                    const qcv=document.createElement('canvas');qcv.width=pw;qcv.height=ph;qcv.getContext('2d').putImageData(new ImageData(quick,pw,ph),0,0);
                    remember(qcv,{x:rect.x,y:rect.y,w:rect.w,h:rect.h},'sampled');qcv.width=qcv.height=0;cv.dataset.hmpRasterFrame='preview';cv.dataset.hmpRasterPreview='sampled';message('Sampled preview · refining original pixels');
                    cancelPaint();paint();ready();
                }catch(e){if(lifetime.signal.aborted)return;console.debug('Quick preview unavailable:',e)}
            }
        }
        function finish(){
            complete=true;frameDone=true;cancelPaint();paint();
            cv.dataset.hmpRasterFrame='final';delete cv.dataset.hmpRasterPreview;message('');ready();
            keepWholePicture();
        }
        function fail(e){
            if(lifetime.signal.aborted)return;console.error(e);
            status.textContent=e?.hmpFriendly||e?.friendly?String(e.message):'Part of this picture could not be shown. Zoom or move the picture to try again.';
            status.hidden=false;cv.title=status.textContent;cv.dataset.hmpRasterFrame='error';if(!firstDone)firstReject(e);
        }
        const sleep=ms=>new Promise(r=>setTimeout(r,ms));
        // One decode at a time. The plan is made again before every decode, so the newest view always decides what comes
        // next; a decode the view no longer needs is cancelled (request), a finished one is cached even if the view moved.
        function pump(){
            if(pumping||lifetime.signal.aborted)return;pumping=true;
            running=(async()=>{try{
                if(!previewTried&&!firstDone){previewTried=true;await firstPreview();}
                for(;;){
                    if(lifetime.signal.aborted||!level)return;
                    const wait=changedAt+30-performance.now();if(wait>0){await sleep(wait);continue;}
                    const todo=plan();
                    if(!todo.length){finish();return;}
                    if(!frameDone)message('Refining original pixels');
                    const next=nextJob(todo),ac=new AbortController();job={...next,ac};
                    let rgba;
                    try{rgba=await info.render({...next.rect,colorSpace:'srgb'},ac.signal);}
                    catch(e){if(lifetime.signal.aborted)return;if(ac.signal.aborted){job=null;continue;}throw e;}
                    job=null;
                    if(lifetime.signal.aborted)return;
                    if(!levels.has(next.level))continue;
                    // the newest view's tiles stay while this run is stored
                    const image=new ImageData(rgba,next.rect.cols,next.rect.rows),keep=new Set(next.tiles.map(t=>t.key)),v=view();let dx=0;
                    for(const t of wanted(level))keep.add(t.key);
                    for(const t of next.tiles){
                        if(!cache.put(t,image,dx,v,keep,spare))throw Object.assign(Error('This view of the picture needs more memory than the viewer keeps. Make the window smaller.'),{hmpFriendly:true});
                        dx+=t.cols;
                    }
                    cv.dataset.hmpRasterFrame='preview';cv.dataset.hmpRasterPreview='cached-original';
                    if(!firstDone){cancelPaint();paint();ready();}else schedulePaint();
                }
            }catch(e){fail(e);}
            finally{pumping=false;job=null;}})();
        }
        function size(){
            const r=cv.getBoundingClientRect();if(r.width<1||r.height<1)return false;const w=Math.max(1,Math.min(2048,Math.round(r.width))),h=Math.max(1,Math.min(2048,Math.round(r.height)));
            if(cv.width!==w||cv.height!==h){
                cv.width=w;cv.height=h;
                // three times every tile one view can need (tiles are at least 128 canvas pixels wide), within 48..128 MiB
                const most=(Math.ceil(w/128)+1)*(Math.ceil(h/128)+1)*RASTER_TILE*RASTER_TILE*4,b=Math.max(48*MiB,Math.min(128*MiB,3*most));
                cache.setBudget(b,Math.ceil(b/(RASTER_TILE*RASTER_TILE*4))+64);
            }
            if(!scale){scale=Math.min(w/W,h/H);x=(W-w/scale)/2;y=(H-h/scale)/2;}return true;
        }
        // Every view change: pick the level, cancel a decode that no longer helps, repaint from the cache at once, and
        // let the pump plan again after a short pause in the gesture.
        function request(initial){
            clearTimeout(timer);clearTimeout(sharpenTimer);
            if(lifetime.signal.aborted||!size())return;
            changedAt=initial===true?0:performance.now();
            pickLevel();complete=false;
            if(job&&(job.level!==level.id||!job.tiles.some(t=>rectHit(t,view()))))job.ac.abort();
            if(firstDone){cv.dataset.hmpRasterFrame='preview';cv.dataset.hmpRasterPreview='cached-original';}
            cancelPaint();paint();
            timer=setTimeout(pump,initial===true?0:30);
            if(initial!==true)sharpenTimer=setTimeout(sharpen,SHARPEN_IDLE+10);
        }
        // The view has been still for SHARPEN_IDLE ms: if its tiles are drawn enlarged more than SHARPEN_AT times and the
        // picture holds more detail, decode the sharper level now; the current tiles stay on screen until it arrives.
        function sharpen(){
            sharpenTimer=0;
            if(lifetime.signal.aborted||!level||policy==='exact')return;
            const wait=changedAt+SHARPEN_IDLE-performance.now();if(wait>0){sharpenTimer=setTimeout(sharpen,wait+10);return;}
            const was=level;pickLevel();if(level===was)return;
            complete=false;if(job&&job.level!==level.id)job.ac.abort();
            if(firstDone){cv.dataset.hmpRasterFrame='preview';cv.dataset.hmpRasterPreview='cached-original';}
            pump();
        }
        const xy=e=>{const r=cv.getBoundingClientRect();return [(e.clientX-r.left)*cv.width/r.width,(e.clientY-r.top)*cv.height/r.height];};
        cv.addEventListener('wheel',e=>{e.preventDefault();if(!scale)return;const [px,py]=xy(e),ax=x+px/scale,ay=y+py/scale;scale=Math.max(Math.min(cv.width/W,cv.height/H)/8,Math.min(64,scale*Math.exp(-e.deltaY*.0015)));x=ax-px/scale;y=ay-py/scale;request();},{passive:false});
        const offPinch=globalThis.HMPPinchWheel?.attach(cv,.0015);
        cv.addEventListener('pointerdown',e=>{if(e.button!==0)return;drag={p:xy(e),x,y};cv.setPointerCapture(e.pointerId);cv.style.cursor='grabbing';});
        cv.addEventListener('pointermove',e=>{if(!drag||!scale)return;const p=xy(e);x=drag.x-(p[0]-drag.p[0])/scale;y=drag.y-(p[1]-drag.p[1])/scale;request();});
        const up=()=>{drag=null;cv.style.cursor='grab';};
        cv.addEventListener('pointerup',up);cv.addEventListener('pointercancel',up);
        let lastW=0,lastH=0;const ro=new ResizeObserver(()=>{const r=cv.getBoundingClientRect();if(r.width<1||r.height<1)return;if(Math.abs(r.width-lastW)<1&&Math.abs(r.height-lastH)<1)return;lastW=r.width;lastH=r.height;request()});
        const initial=cv.getBoundingClientRect();lastW=initial.width;lastH=initial.height;ro.observe(cv);request(true);const layoutTimer=setTimeout(()=>{if(!firstDone&&!scale)firstReject(Error('Image viewport has no visible size'))},10000);
        let disposed=false;const dispose=()=>{if(disposed)return;disposed=true;offPinch?.();lifetime.abort();job?.ac.abort();clearTimeout(timer);clearTimeout(sharpenTimer);cancelPaint();cache.clear();levels.clear();tmp.width=tmp.height=0;ro.disconnect();void running.finally(()=>info.close?.()).catch(()=>{});cv.remove();infoEl.remove();status.remove();};
        try{await first;return dispose}catch(e){dispose();throw e}finally{clearTimeout(layoutTimer);lifetime.signal.removeEventListener('abort',firstAbort)}
    }

    const viewers = globalThis.hmpVisualViewers ??= new Map();
    globalThis.hmpPsdMount=mountImageFile;
    for (const extension of Object.keys(mimeByExtension)) viewers.set(extension, mountImageFile);
    Object.assign(globalThis, { isImageFile, mountImageFile });
})();
