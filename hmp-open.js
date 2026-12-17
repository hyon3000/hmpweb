// Added by hmp-launcher.py to the page it serves: keeps the launcher alive and hands over the file chosen on the command line.
(() => {
    const ping = () => fetch('/__hmp_launcher_ping').catch(() => {});
    setInterval(ping, 15_000);
    // App window: the window title is "HMP" (plus the file name), and the HMP icon is used for the taskbar / dock.
    let fileName = '';
    const setTitle = () => { const t = fileName ? 'HMP \u2014 ' + fileName : 'HMP'; if (document.title !== t) document.title = t; };
    const head = document.head || document.documentElement;
    for (const [rel, href] of [['icon', '/assets/icons/hmp-64.png'], ['manifest', '/manifest.webmanifest']]) {
        if (!document.querySelector('link[rel~="' + rel + '"]')) head.append(Object.assign(document.createElement('link'), { rel, href }));
    }
    new MutationObserver(setTitle).observe(document.querySelector('title') || head, { childList: true, subtree: true, characterData: true });
    setTitle();
    const token = new URLSearchParams(location.hash.slice(1)).get('hmp-open');
    if (!token || !/^[a-f0-9]{32}$/.test(token)) return;
    history.replaceState(null, '', location.pathname + location.search);
    // Lets the Markdown / HTML viewers read the pictures and pages next to the opened file (read-only, this launcher only).
    globalThis.hmpLauncherFolder = { token, base: '/__hmp_dir/' + token + '/' };
    async function openFile() {
        const response = await fetch('/__hmp_open/' + token);
        if (!response.ok) throw new Error('read');
        let name = 'file';
        try { name = decodeURIComponent(response.headers.get('X-HMP-Name') || '') || name; } catch { /* keep the default */ }
        fileName = name; setTitle();
        const blob = await response.blob();
        const file = new File([blob], name, { type: blob.type });
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(file);
        document.dispatchEvent(new DragEvent('drop', { dataTransfer, cancelable: true }));
    }
    window.addEventListener('load', () => openFile().catch(() => window.alert('HMP could not read that file. Please close this window and open the file again.')), { once: true });
})();
