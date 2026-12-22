// Shortcut viewer: shows where a shortcut points (Windows .lnk, .url, .website; Linux .desktop, .directory; Mac .webloc,
// .fileloc; Windows .library-ms, .searchConnector-ms) and offers one button in the page body. Nothing is run.
// Web links open in a new tab (http, https, mailto only). Local targets open only after the user picks the file (or finds
// a copy already readable here), and then go through the app's normal open path. All UI is built with createElement and
// textContent. The whole shortcut view lives in the page body: no dialogs, no popups.
import { CAP, parseShortcut } from './shortcut-parse.mjs';
import { findLocally, pickFile, openFolderViaApp, openInApp, sameName } from './shortcut-open.mjs?v=8b8cc59c';

const SVG = 'http://www.w3.org/2000/svg';
const CSS = `
.hmp-sc{height:100%;width:100%;box-sizing:border-box;overflow:auto;display:flex;align-items:center;justify-content:center;padding:18px;background:#151515;color:#eee;font:14px/1.45 "Segoe UI",system-ui,sans-serif}
.hmp-sc.light{background:#f3f5f8;color:#1d2330}
.hmp-sc-card{box-sizing:border-box;margin:auto;width:min(640px,100%);background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.16);border-radius:14px;padding:22px 22px 16px;text-align:center}
.hmp-sc.light .hmp-sc-card{background:#fff;border-color:#d3d9e2}
.hmp-sc-ico{display:block;width:72px;height:72px;margin:0 auto 8px;color:#7fb8ff}
.hmp-sc.light .hmp-sc-ico{color:#0b67c2}
.hmp-sc h2{margin:4px 0 2px;font-size:20px;font-weight:600;overflow-wrap:anywhere}
.hmp-sc-kind{margin:0 0 12px;opacity:.72;font-size:13px}
.hmp-sc-notes{margin:0 0 12px;padding:8px 12px;border-radius:8px;background:rgba(255,190,60,.14);text-align:left;font-size:13px;overflow-wrap:anywhere}
.hmp-sc-table{width:100%;border-collapse:collapse;text-align:left;font-size:13.5px}
.hmp-sc-table th,.hmp-sc-table td{vertical-align:top;padding:7px 6px;border-top:1px solid rgba(128,128,128,.28)}
.hmp-sc-table th{width:32%;white-space:nowrap;font-weight:600;opacity:.85;padding-left:0}
.hmp-sc-table td{overflow-wrap:anywhere;word-break:break-word}
.hmp-sc-mono{font-family:Consolas,"Cousine","Liberation Mono",monospace;font-size:13px;user-select:text;word-break:break-all}
.hmp-sc button{font:inherit;min-height:44px;min-width:44px;padding:0 16px;border-radius:8px;border:1px solid #6a7584;background:transparent;color:inherit;cursor:pointer}
.hmp-sc button.hmp-sc-copy{min-height:44px;min-width:64px;padding:0 12px;margin-left:8px;font-size:12.5px}
.hmp-sc button.hmp-sc-main{background:#2f6fd6;border-color:#2f6fd6;color:#fff;font-weight:600;min-width:220px}
.hmp-sc button:focus-visible{outline:3px solid #ffb703;outline-offset:2px}
.hmp-sc-actions{margin:14px 0 4px;display:flex;flex-wrap:wrap;gap:8px;justify-content:center}
.hmp-sc-status{min-height:22px;margin:6px 0 2px;font-size:13px;overflow-wrap:anywhere}
.hmp-sc-foot{margin:8px 0 0;font-size:12px;opacity:.68}
.hmp-sc{position:relative}
.hmp-sc-text{position:absolute;top:52px;left:0;right:0;bottom:0;background:inherit}
.hmp-sc-text-bar{position:absolute;top:0;left:0;right:0;height:52px;box-sizing:border-box;display:flex;align-items:center;gap:8px;padding:4px 10px;font-size:13px;background:inherit;z-index:2}
@media (max-width:460px){.hmp-sc{padding:8px}.hmp-sc-card{padding:16px 12px}.hmp-sc-table th{display:block;width:auto;white-space:normal;border:0;padding:8px 0 0}.hmp-sc-table td{display:block;padding:2px 0 6px}.hmp-sc-table tr{display:block}.hmp-sc button.hmp-sc-main{min-width:0;width:100%}.hmp-sc-actions{flex-direction:column}}
`;

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const btn = (text, cls) => { const b = el('button', cls, text); b.type = 'button'; return b; };
const delay = ms => new Promise(r => setTimeout(r, ms));
function iconSvg(kind) {
    const s = document.createElementNS(SVG, 'svg');
    s.setAttribute('viewBox', '0 0 64 64'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('class', 'hmp-sc-ico');
    const add = (tag, attrs) => { const n = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); s.append(n); };
    add('rect', { x: 6, y: 8, width: 52, height: 48, rx: 8, fill: 'currentColor', 'fill-opacity': '.14' });
    if (kind === 'web') {
        add('circle', { cx: 32, cy: 32, r: 17, fill: 'none', stroke: 'currentColor', 'stroke-width': 3.5 });
        add('path', { d: 'M15 32h34M32 15c6 7 6 27 0 34M32 15c-6 7-6 27 0 34', fill: 'none', stroke: 'currentColor', 'stroke-width': 2.5 });
    } else if (kind === 'folder') {
        add('path', { d: 'M14 22h13l4 5h19v19H14z', fill: 'currentColor' });
    } else {
        add('path', { d: 'M20 44 40 24M28 24h12v12', fill: 'none', stroke: 'currentColor', 'stroke-width': 5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    }
    return s;
}
// Language tags as the desktop-entry localized keys spell them: ko_KR, ko.
const langList = () => {
    const out = [];
    for (const l of (navigator.languages?.length ? navigator.languages : [navigator.language || 'en'])) {
        const u = String(l).replace('-', '_'); for (const v of [u, u.split('_')[0]]) if (v && !out.includes(v)) out.push(v);
    }
    return out;
};
// Same test as the Markdown reader: a light background behind the viewer gets the light palette.
function bright(node) {
    for (let e = node; e; e = e.parentElement) {
        const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/.exec(getComputedStyle(e).backgroundColor || '');
        if (m && (m[4] === undefined || +m[4] > 0.5)) return (0.2126 * m[1] + 0.7152 * m[2] + 0.0722 * m[3]) / 255 > 0.6;
    }
    return false;
}

export async function mountShortcut(file, container, { signal } = {}) {
    signal?.throwIfAborted();
    const ac = new AbortController();
    let closed = false, textCleanup = null;
    const alive = () => !closed && !ac.signal.aborted;
    const head = new Uint8Array(await file.slice(0, CAP).arrayBuffer());
    signal?.throwIfAborted();
    const res = parseShortcut(head, { name: file.name, size: file.size, langs: langList() });
    const root = el('section', 'hmp-sc'), style = el('style'), card = el('div', 'hmp-sc-card');
    style.textContent = CSS;
    root.setAttribute('aria-label', 'Shortcut');
    root.append(style, card);
    container.append(root);
    if (bright(container)) root.classList.add('light');
    const cleanup = () => {
        if (closed) return; closed = true; ac.abort();
        signal?.removeEventListener('abort', cleanup);
        try { textCleanup?.(); } catch { /* the text view is already gone */ }
        root.remove();
    };
    signal?.addEventListener('abort', cleanup, { once: true });

    const target = res.ok ? (res.target || { kind: 'none' }) : { kind: 'none' };
    const title = res.ok ? res.title : file.name.replace(/\.[^.\\/]+$/, '') || file.name;
    card.append(iconSvg(target.kind === 'web' ? 'web' : target.isFolder ? 'folder' : 'file'));
    card.append(el('h2', null, title));
    card.append(el('p', 'hmp-sc-kind', res.ok ? res.formatLabel : 'Shortcut'));
    const notes = res.ok ? res.notes : [res.message];
    if (notes.length) { const n = el('div', 'hmp-sc-notes'); n.setAttribute('role', 'note'); n.textContent = notes.join(' '); card.append(n); }

    const status = el('div', 'hmp-sc-status'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    const setStatus = t => { if (alive()) status.textContent = t; };

    if (res.ok) {
        const table = el('table', 'hmp-sc-table'), tbody = el('tbody');
        table.append(tbody);
        for (const r of res.rows) {
            const tr = el('tr'), th = el('th', null, r.label), td = el('td');
            const val = el('span', r.mono ? 'hmp-sc-mono' : null, r.value);
            td.append(val);
            if (r.target && target.kind !== 'none' && r.value) {
                const cb = btn('Copy', 'hmp-sc-copy');
                cb.setAttribute('aria-label', 'Copy: ' + r.value);
                cb.onclick = async () => {
                    try { await navigator.clipboard.writeText(r.value); setStatus('Copied to the clipboard.'); }
                    catch { const sel = window.getSelection(); const rg = document.createRange(); rg.selectNodeContents(val); sel?.removeAllRanges(); sel?.addRange(rg); setStatus('Press Ctrl+C to copy the selected text.'); }
                };
                td.append(cb);
            }
            tr.append(th, td); tbody.append(tr);
        }
        card.append(table);
    }

    const actions = el('div', 'hmp-sc-actions');
    card.append(actions);
    card.append(status);

    if (res.ok && target.kind === 'web') {
        const go = btn('Open this web page', 'hmp-sc-main');
        go.onclick = () => { window.open(target.url, '_blank', 'noopener,noreferrer'); setStatus('Opened in a new tab.'); };
        actions.append(go);
    } else if (res.ok && target.kind === 'text') {
        setStatus('This kind of link cannot be opened here.');
    } else if (res.ok && target.kind === 'local') {
        const go = btn(target.isFolder ? 'Open that folder' : 'Open that file', 'hmp-sc-main');
        if (target.bare) setStatus('Only the program name is stored. Choose the file to open.');
        // A copy already readable without asking (launcher folder, files opened together, granted folders) is looked up now.
        const hit = target.isFolder ? Promise.resolve(null) : findLocally(target).catch(() => null);
        let busy = false;
        const runLocal = async () => {
            if (busy) return;
            busy = true; go.disabled = true;
            try {
                if (target.isFolder) {
                    if (globalThis.hmpNative && target.path) { setStatus('Opening ' + target.name + ' …'); if (!await globalThis.hmpNative.openFolder(target.path)) setStatus('That folder was not found on this computer.'); return; }
                    setStatus('Find the folder "' + target.name + '" and choose it in the next step.');
                    if (!openFolderViaApp()) setStatus('This folder cannot be opened here.');
                    return;
                }
                const local = await Promise.race([hit, delay(1500).then(() => null)]);
                if (!alive()) return;
                if (local) { setStatus('Opening ' + local.name + ' …'); openInApp(local); return; }
                if (globalThis.hmpNative) { setStatus('That file was not found on this computer.'); return; }
                setStatus('Find the file: choose it in the next step.');
                const f = await pickFile(target);
                if (!alive()) return;
                if (!f) { setStatus('No file was chosen. Press the button to choose it.'); return; }
                if (target.name && !sameName(f.name, target.name)) { showMismatch(f); return; }
                setStatus('Opening ' + f.name + ' …');
                openInApp(f);
            } catch (e) {
                console.warn('[HMP] shortcut target could not be opened', e);
                if (alive()) setStatus('That file could not be opened here. Please try again.');
            } finally { busy = false; go.disabled = false; }
        };
        // The file is not the one the shortcut names: say so inline, and let the user decide. No popup.
        const showMismatch = f => {
            const note = el('div', 'hmp-sc-notes');
            note.setAttribute('role', 'note');
            note.textContent = 'This is not the file the shortcut points to. It should be "' + target.name + '", but you chose "' + f.name + '". Open it anyway?';
            const anyway = btn('Open anyway', 'hmp-sc-main');
            const again = btn('Choose another file');
            const back = () => { note.remove(); anyway.remove(); again.remove(); go.hidden = false; };
            anyway.onclick = () => { back(); setStatus('Opening ' + f.name + ' …'); openInApp(f); };
            again.onclick = () => { back(); void runLocal(); };
            card.insertBefore(note, actions);
            go.hidden = true;
            actions.append(anyway, again);
            setStatus('');
        };
        go.onclick = () => { void runLocal(); };
        actions.append(go);
    }

    // Every shortcut can also be read as plain text (the source of a .desktop or .url file, or the bytes of a damaged file).
    {
        const plain = btn('View as plain text');
        plain.onclick = async () => {
            plain.disabled = true;
            try {
                card.hidden = true;
                const bar = el('div', 'hmp-sc-text-bar');
                const back = btn('Back to the shortcut view');
                back.onclick = () => { textCleanup?.(); textCleanup = null; host.remove(); bar.remove(); card.hidden = false; plain.disabled = false; };
                bar.append(back);
                const host = el('div', 'hmp-sc-text');
                root.append(bar, host);
                const m = await import('../office-region/mount-text-region.mjs?v=cf8711b3');
                const stem = file.name.replace(/\.[^.\\/]+$/, '') || file.name;
                const c = await m.mountTextRegion(new File([file], stem + '.txt', { type: 'text/plain' }), host, { signal: ac.signal });
                if (alive()) textCleanup = typeof c === 'function' ? c : null; else c?.();
            } catch (e) {
                console.warn('[HMP] plain text view failed', e);
                root.querySelectorAll('.hmp-sc-text-bar, .hmp-sc-text').forEach(n => n.remove());
                card.hidden = false; plain.disabled = false;
                setStatus('The plain text view could not be opened.');
            }
        };
        actions.append(plain);
    }

    card.append(el('p', 'hmp-sc-foot', 'Shortcuts only point to a file. HMP never runs programs.'));
    return cleanup;
}
