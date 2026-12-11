(() => {
    const ping = () => fetch('/__hmp_launcher_ping').catch(() => {});
    setInterval(ping, 30_000);
    const token = new URLSearchParams(location.hash.slice(1)).get('hmp-open');
    if (!token || !/^[a-f0-9]{32}$/.test(token)) return;
    history.replaceState(null, '', location.pathname + location.search);
    async function openMidi() {
        const response = await fetch('/__hmp_open/' + token);
        if (!response.ok) throw new Error('Could not read MIDI file');
        const name = decodeURIComponent(response.headers.get('X-HMP-Name'));
        const file = new File([await response.blob()], name, { type: 'audio/midi' });
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(file);
        document.dispatchEvent(new DragEvent('drop', { dataTransfer, cancelable: true }));
    }
    window.addEventListener('load', () => openMidi().catch(error => window.alert(error.message)), { once: true });
})();
