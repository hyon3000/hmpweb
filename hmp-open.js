(() => {
    const ping = () => fetch('/__hmp_launcher_ping').catch(() => {});
    setInterval(ping, 30_000);
    const token = new URLSearchParams(location.hash.slice(1)).get('hmp-open');
    if (!token || !/^[a-f0-9]{32}$/.test(token)) return;
    history.replaceState(null, '', location.pathname + location.search);
    async function openFile() {
        const response = await fetch('/__hmp_open/' + token);
        if (!response.ok) throw new Error('Could not read the file');
        const name = decodeURIComponent(response.headers.get('X-HMP-Name'));
        const blob = await response.blob();
        const file = new File([blob], name, { type: blob.type });
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(file);
        document.dispatchEvent(new DragEvent('drop', { dataTransfer, cancelable: true }));
    }
    window.addEventListener('load', () => openFile().catch(error => window.alert(error.message)), { once: true });
})();
