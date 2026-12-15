(() => {
    'use strict';
    const workerUrl = new URL('./cad-assets/exchange-worker.js', document.currentScript.src);
    const registry = globalThis.hmpVisualViewers ??= new Map();
    const extensions = ['step', 'stp', 'iges', 'igs', 'brep'];

    async function mountExchange(file, container, { signal } = {}) {
        signal?.throwIfAborted();
        const extension = file.name.split('.').at(-1).toLowerCase();
        const message = document.createElement('p');
        message.textContent = 'Loading CAD importer and tessellating ' + file.name + '…';
        message.style.color = 'white';
        container.append(message);
        let worker, timeout, abort;
        let bytes;
        try {
            worker = new Worker(workerUrl);
            bytes = await new Promise((resolve, reject) => {
                abort = () => reject(signal.reason);
                signal?.addEventListener('abort', abort, { once: true });
                timeout = setTimeout(() => reject(Error('CAD import timed out. Check the connection or try a smaller drawing.')), 90_000);
                worker.onerror = event => reject(Error(event.message || 'CAD importer failed to start.'));
                worker.onmessageerror = () => reject(Error('CAD importer returned an unreadable mesh.'));
                worker.onmessage = ({ data }) => data.error ? reject(Error(data.error)) : resolve(data.bytes);
                worker.postMessage({ file, extension });
            });
        } finally {
            clearTimeout(timeout);
            if (abort) signal?.removeEventListener('abort', abort);
            worker?.terminate();
            message.remove();
        }
        signal?.throwIfAborted();
        const mesh = new File([bytes], file.name + '.stl');
        return registry.get('stl')(mesh, container);
    }
    for (const extension of extensions) registry.set(extension, mountExchange);
})();
