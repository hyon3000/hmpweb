(() => {
    'use strict';
    const assets = new URL('./cad-assets/', document.currentScript.src);
    const viewerModule = new URL('cadview/cadview.js', assets);
    const dwgWorker = new URL('dwg-to-dxf.js', assets);

    function convertDwg(bytes) {
        return new Promise((resolve, reject) => {
            const worker = new Worker(dwgWorker, { type: 'module' });
            const timeout = setTimeout(() => {
                finish(new Error('DWG conversion timed out.'));
            }, 60000);

            function finish(error, result) {
                clearTimeout(timeout);
                worker.terminate();
                if (error) reject(error);
                else resolve(result);
            }

            worker.onmessage = ({ data }) => {
                if (data.dxf instanceof ArrayBuffer) finish(null, data.dxf);
                else finish(new Error(data.error || 'DWG conversion failed.'));
            };
            worker.onerror = event => {
                event.preventDefault();
                finish(new Error('DWG converter could not start. Check the local worker, loader and WASM assets.'));
            };
            worker.onmessageerror = () => finish(new Error('Could not read the DWG conversion result.'));
            try {
                worker.postMessage(bytes, [bytes]);
            } catch (error) {
                finish(error);
            }
        });
    }

    async function mountCadFile(file, container) {
        const format = /\.(dxf|dwg)$/i.exec(file.name)?.[1].toLowerCase();
        if (!format) throw new Error('Choose a DXF or DWG drawing.');

        const [{ CadViewer, parseDxf }, bytes] = await Promise.all([
            import(viewerModule.href),
            file.arrayBuffer()
        ]);
        const dxf = format === 'dwg' ? await convertDwg(bytes) : bytes;
        const drawing = parseDxf(dxf);
        if (!drawing.entities.length) throw new Error('The drawing contains no supported entities.');

        const canvas = container.ownerDocument.createElement('canvas');
        canvas.style.cssText = 'position:relative;display:block;width:100%;height:100%;touch-action:none';
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', file.name);
        container.append(canvas);

        let viewer;
        const cleanup = () => {
            try {
                viewer?.destroy();
            } finally {
                viewer = undefined;
                canvas.remove();
            }
        };

        try {
            viewer = new CadViewer(canvas, { theme: 'dark' });
            viewer.loadDocument(drawing);
            canvas.addEventListener('dblclick', () => viewer?.fitToView());
        } catch (error) {
            cleanup();
            throw error;
        }
        return cleanup;
    }

    const viewers = globalThis.hmpVisualViewers ??= new Map();
    viewers.set('dxf', mountCadFile);
    viewers.set('dwg', mountCadFile);
})();
