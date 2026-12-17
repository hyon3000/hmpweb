// Installed-app support (PWA): files opened with "Open with HMP" arrive through the launch queue and are handed to the page
// exactly like a dropped file. Does nothing in an ordinary tab. Nothing is cached here; the service worker is untouched.
(() => {
    if (!('launchQueue' in globalThis)) return;
    globalThis.launchQueue.setConsumer(async launchParams => {
        const handles = launchParams.files || [];
        if (!handles.length) return;
        try {
            const files = await Promise.all(handles.map(h => h.getFile()));
            const dataTransfer = new DataTransfer();
            for (const file of files) dataTransfer.items.add(file);
            const send = () => document.dispatchEvent(new DragEvent('drop', { dataTransfer, cancelable: true }));
            if (document.readyState === 'complete') send(); else window.addEventListener('load', send, { once: true });
        } catch { /* the user can still open the file from the File menu */ }
    });
})();
