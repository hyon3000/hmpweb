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
        if (mime === 'image/vnd.adobe.photoshop' || mime === 'image/tiff') {
            const lifetime=new AbortController();
            const abort=()=>lifetime.abort(outerSignal?.reason);
            outerSignal?.addEventListener('abort',abort,{once:true});
            try {const info=await openRaster(file,mime==='image/tiff'?'tiff':'psd',lifetime);const dispose=await mountBoundedTiff(info,container,lifetime,file);return ()=>{outerSignal?.removeEventListener('abort',abort);dispose()};}
            catch(e){outerSignal?.removeEventListener('abort',abort);lifetime.abort();throw e;}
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
        let firstResolve,firstReject;const first=new Promise((r,j)=>{firstResolve=r;firstReject=j});
        const firstAbort=()=>firstReject(lifetime.signal.reason??new DOMException('Closed','AbortError'));lifetime.signal.addEventListener('abort',firstAbort,{once:true});
        function paint(){
            ctx.clearRect(0,0,cv.width,cv.height);
            if(preview){ctx.imageSmoothingEnabled=scale<1;const p=preview;ctx.drawImage(tmp,(p.x-x)*scale,(p.y-y)*scale,p.w*scale,p.h*scale);}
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
            ctx.clearRect(0,0,cv.width,cv.height); paint();
            try {
                const valid=()=>!sig.aborted&&id===revision&&!lifetime.signal.aborted;
                const remember=()=>{tmp.width=cv.width;tmp.height=cv.height;tc.clearRect(0,0,cv.width,cv.height);tc.drawImage(cv,0,0);preview=rect;};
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
                        remember();cv.dataset.hmpRasterFrame='preview';cv.dataset.hmpRasterPreview='embedded-jpeg';message('Embedded thumbnail · refining original pixels');ready();
                    }catch(e){if(!valid())return;console.debug('Embedded thumbnail unavailable:',e)}finally{bitmap?.close()}
                }
                // No redundant low-quality pass when the previous frame remains visible.
                if(!firstDone&&!preview&&scale<.75){
                    const f=Math.min(1,256/Math.max(cv.width,cv.height)),pw=Math.max(1,Math.round(cv.width*f)),ph=Math.max(1,Math.round(cv.height*f));
                    const quick=await info.render({...rect,cols:pw,rows:ph,quality:'preview',colorSpace:'srgb'},sig);
                    if(!valid())return;
                    const qcv=document.createElement('canvas');qcv.width=pw;qcv.height=ph;qcv.getContext('2d').putImageData(new ImageData(quick,pw,ph),0,0);
                    ctx.imageSmoothingEnabled=true;ctx.drawImage(qcv,0,0,cv.width,cv.height);remember();cv.dataset.hmpRasterFrame='preview';cv.dataset.hmpRasterPreview='sampled';message('Sampled preview · refining original pixels');ready();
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
        function request(){controller?.abort();++revision;clearTimeout(timer);paint();timer=setTimeout(enqueue,30);}
        const xy=e=>{const r=cv.getBoundingClientRect();return [(e.clientX-r.left)*cv.width/r.width,(e.clientY-r.top)*cv.height/r.height];};
        cv.addEventListener('wheel',e=>{e.preventDefault();const [px,py]=xy(e),ax=x+px/scale,ay=y+py/scale;scale=Math.max(Math.min(cv.width/info.width,cv.height/info.height)/8,Math.min(64,scale*Math.exp(-e.deltaY*.0015)));x=ax-px/scale;y=ay-py/scale;request();},{passive:false});
        cv.addEventListener('pointerdown',e=>{if(e.button!==0)return;drag={p:xy(e),x,y};cv.setPointerCapture(e.pointerId);cv.style.cursor='grabbing';});
        cv.addEventListener('pointermove',e=>{if(!drag)return;const p=xy(e);x=drag.x-(p[0]-drag.p[0])/scale;y=drag.y-(p[1]-drag.p[1])/scale;request();});
        const up=()=>{drag=null;cv.style.cursor='grab';};
        cv.addEventListener('pointerup',up);cv.addEventListener('pointercancel',up);
        let lastW=0,lastH=0;const ro=new ResizeObserver(()=>{const r=cv.getBoundingClientRect();if(r.width<1||r.height<1)return;if(Math.abs(r.width-lastW)<1&&Math.abs(r.height-lastH)<1)return;lastW=r.width;lastH=r.height;request()});
        const initial=cv.getBoundingClientRect();lastW=initial.width;lastH=initial.height;ro.observe(cv);enqueue();const layoutTimer=setTimeout(()=>{if(!firstDone&&!scale)firstReject(Error('Image viewport has no visible size'))},10000);
        let disposed=false;const dispose=()=>{if(disposed)return;disposed=true;lifetime.abort();controller?.abort();clearTimeout(timer);ro.disconnect();void chain.finally(()=>info.close?.()).catch(()=>{});cv.remove();infoEl.remove();status.remove();};
        try{await first;return dispose}catch(e){dispose();throw e}finally{clearTimeout(layoutTimer);lifetime.signal.removeEventListener('abort',firstAbort)}
    }

    const viewers = globalThis.hmpVisualViewers ??= new Map();
    globalThis.hmpPsdMount=mountImageFile;
    for (const extension of Object.keys(mimeByExtension)) viewers.set(extension, mountImageFile);
    Object.assign(globalThis, { isImageFile, mountImageFile });
})();
