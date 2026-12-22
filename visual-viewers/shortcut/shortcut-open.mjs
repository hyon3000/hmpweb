// Finding the file a shortcut points to, and handing it to the app's normal open path.
// Nothing here prompts by itself: the file picker must be started from the viewer's own click (browsers require it).
// Order: a copy already readable without asking (files opened together, a dropped folder, the launcher's folder,
// folders granted earlier), then the file picker, then a plain file input. The app's own opener does the rest.
// The ?v suffix keeps an older cached local-folder.mjs (which lacks these exports) from breaking this viewer.
import { Index, Resolver, rememberedHandles } from '../local-folder.mjs?v=52515af4';

const splitPath = p => String(p || '').split(/[\\/]+/).filter(Boolean);
const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
const START_IN = { desktop: 'desktop', documents: 'documents', downloads: 'downloads', pictures: 'pictures', music: 'music', videos: 'videos' };

// Start folder for the picker, when the target's path names one of the usual user folders (best effort).
export function startInFor(path) {
    for (const seg of splitPath(path)) { const k = START_IN[seg.toLowerCase()]; if (k) return k; }
    return undefined;
}

// The item in an index that is the target: same name, and the trailing folder names agree (at least two parts
// when the target has them). Anything less certain is not used.
export function matchIn(index, target) {
    const want = splitPath(target.path);
    const cands = index.byLower.get(String(target.name || '').toLowerCase()) || [];
    let best = null, bestScore = -1, tie = false;
    for (const it of cands) {
        const have = splitPath(it.path);
        let k = 0;
        while (k < want.length && k < have.length && same(want[want.length - 1 - k], have[have.length - 1 - k])) k++;
        if (k > bestScore) { best = it; bestScore = k; tie = false; } else if (k === bestScore) tie = true;
    }
    const need = Math.min(2, want.length);
    return best && !tie && bestScore >= need ? best : null;
}

// Looks for a readable copy of the target. Never prompts. Resolves to a File or null.
export async function findLocally(target) {
    if (!target || target.kind !== 'local' || target.isFolder || !target.name) return null;
    // Local (native) build: the shortcut's own path is read directly, nothing is asked.
    if (globalThis.hmpNative?.readLocalFile && target.path) { try { const f = await globalThis.hmpNative.readLocalFile(target.path); if (f) return f; } catch { /* fall through */ } }
    const attempts = [];
    const sib = globalThis.hmpSiblingFiles;
    if (Array.isArray(sib) && sib.length > 1) attempts.push(() => Index.fromFiles(sib));
    const drop = globalThis.hmpDropEntries;
    if (drop?.ents?.some(e => e.isDirectory)) attempts.push(() => Index.fromEntries(drop.ents));
    if (globalThis.hmpLauncherFolder?.base) attempts.push(() => Index.fromLauncher(globalThis.hmpLauncherFolder));
    for (const h of await rememberedHandles().catch(() => [])) {
        attempts.push(async () => {
            let perm = 'denied';
            try { perm = await h.queryPermission({ mode: 'read' }); } catch { /* not available */ }
            return perm === 'granted' ? Index.fromHandle(h) : null;
        });
    }
    for (const make of attempts) {
        try {
            const ix = await make();
            if (!ix) continue;
            const hit = matchIn(ix, target);
            if (hit) { const f = await new Resolver(ix, '').getFile(hit); if (f) return f; }
        } catch { /* this source could not be read: try the next one */ }
    }
    return null;
}

// Opens a chooser for the file. Must be called synchronously from a click (or after a short wait inside one).
// Resolves to the chosen File, or null when the user cancels.
export async function pickFile(target) {
    if (globalThis.hmpNative) return null; // local build: never show a chooser; the caller reports that the file was not found
    const ext = /\.([^.\\/]+)$/.exec(target.name || '')?.[1]?.toLowerCase() || '';
    if (typeof globalThis.showOpenFilePicker === 'function') {
        try {
            const opts = { multiple: false, excludeAcceptAllOption: false };
            const startIn = startInFor(target.path); if (startIn) opts.startIn = startIn;
            if (ext) opts.types = [{ description: 'The file the shortcut points to', accept: { 'application/octet-stream': ['.' + ext] } }];
            const [handle] = await globalThis.showOpenFilePicker(opts);
            return handle ? await handle.getFile() : null;
        } catch (e) {
            if (e?.name === 'AbortError') return null;
            /* the picker is not usable here: use the plain file input below */
        }
    }
    return new Promise(resolve => {
        const input = document.createElement('input');
        input.type = 'file'; input.multiple = false; input.tabIndex = -1;
        if (ext) input.accept = '.' + ext;
        input.style.display = 'none';
        let done = false;
        const finish = f => { if (done) return; done = true; input.remove(); resolve(f); };
        input.addEventListener('change', () => finish(input.files?.[0] || null));
        input.addEventListener('cancel', () => finish(null));
        document.body.append(input);
        input.click();
    });
}

// Folders: the app's own folder opener (it has its own chooser and folder handling).
export function openFolderViaApp() {
    if (globalThis.hmpNative) return false;
    const input = document.getElementById('music-folder');
    if (!input) return false;
    input.click();
    return true;
}

// Hands a File to the app's normal open path (the same one used for linked files and drops).
export function openInApp(file) {
    const open = globalThis.hmpOpenLocalFile;
    if (typeof open === 'function') return open(file);
    const dt = new DataTransfer();
    dt.items.add(file);
    document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, cancelable: true }));
    return undefined;
}

export const sameName = (a, b) => same(a, b);
