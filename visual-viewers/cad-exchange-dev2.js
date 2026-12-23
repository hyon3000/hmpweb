(() => {
    'use strict';
    const workerUrl=new URL('./cad-assets/exchange-worker.js?v=89fd8cd1',document.currentScript.src);
    const registry=globalThis.hmpVisualViewers??=new Map(),extensions=['step','stp','iges','igs','brep'];
    async function mountExchange(file,container,{signal,fcstdParts}={}){
        signal?.throwIfAborted();const extension=fcstdParts?'fcstd':file.name.split('.').at(-1).toLowerCase(),message=document.createElement('p');message.textContent='Loading CAD importer and tessellating '+file.name+'…';message.style.color='white';container.append(message);
        let worker,abort,root,name,dir,dispose,closed=false;
        const cleanupDisk=async()=>{if(root&&name){const n=name;name=null;await root.removeEntry(n,{recursive:true}).catch(()=>{});}};
        try{
            try{root=await navigator.storage.getDirectory();name='hmp-exchange-'+crypto.randomUUID();dir=await root.getDirectoryHandle(name,{create:true});}catch{dir=null;}
            signal?.throwIfAborted();worker=new Worker(workerUrl);
            const output=await new Promise((resolve,reject)=>{abort=()=>reject(signal?.reason??new DOMException('Closed','AbortError'));signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted){abort();return;}worker.onerror=e=>reject(Error(e.message||'CAD importer failed to start.'));worker.onmessageerror=()=>reject(Error('CAD importer returned an unreadable mesh.'));worker.onmessage=({data})=>{if(data.progress){message.textContent=data.progress;return;}data.error?reject(Error(data.error)):resolve(data);};worker.postMessage({file,extension,dir,quality:globalThis.hmpCadExchangeQuality,parts:fcstdParts});});
            worker.terminate();worker=null;signal?.throwIfAborted();message.remove();
            // Keep the OPFS file alive for the paged renderer until the viewer closes.
            // Do not allocate another complete STL ArrayBuffer in the main thread.
            const mesh=output.mesh;Object.defineProperty(mesh,'name',{value:file.name+'.stl',configurable:true});
            dispose=await registry.get('stl')(mesh,container,{signal,solid:true});signal?.throwIfAborted();let note;if(output.note){note=document.createElement('p');note.dataset.hmpCadNote='1';note.textContent=output.note+' The rest of the model is shown.';note.style.cssText='position:absolute;left:8px;top:8px;margin:0;padding:4px 8px;background:rgba(0,0,0,.6);color:#fff;font:12px sans-serif;border-radius:4px;pointer-events:none';container.append(note);}
            const close=()=>{if(closed)return;closed=true;signal?.removeEventListener('abort',close);try{note?.remove();dispose?.();}finally{void cleanupDisk();}};signal?.addEventListener('abort',close,{once:true});return close;
        }catch(e){worker?.terminate();worker=null;dispose?.();await cleanupDisk();throw e;}finally{worker?.terminate();if(abort)signal?.removeEventListener('abort',abort);message.remove();}
    }
    for(const ext of extensions)registry.set(ext,mountExchange);
})();
