// MIT License. Copyright (c) HMP Web contributors.
// Plain-text files that look like a diff get a small bar: "This looks like a diff. View as changes?" (never switches by itself).
import { sniffDiff } from './diff-parse.mjs?v=5ea82219';
export async function mountTextWithHint(textMount, file, container, opts) {
  let cleanup = await textMount(file, container, opts), diffCleanup = null, bar = null;
  const done = () => { bar?.remove(); bar = null; };
  (async () => {
    try {
      if (!file.size || file.size > 4e12) return; const head = new Uint8Array(await file.slice(0, 65536).arrayBuffer()); if (head.subarray(0, 8192).includes(0)) return;
      let end = head.length; if (file.size > head.length) { const nl = head.lastIndexOf(10); if (nl > 0) end = nl + 1; }
      if (!sniffDiff(new TextDecoder().decode(head.subarray(0, end))) || opts?.signal?.aborted || !container.isConnected) return;
      bar = document.createElement('div'); bar.setAttribute('role', 'status');
      bar.style.cssText = 'position:absolute;z-index:30;top:8px;left:50%;transform:translateX(-50%);display:flex;gap:10px;align-items:center;padding:6px 12px;border-radius:8px;background:#0b3d91;color:#fff;font:14px system-ui;box-shadow:0 2px 10px #0006;max-width:calc(100% - 16px)';
      const t = document.createElement('span'); t.textContent = 'This looks like a diff. View as changes?';
      const mk = (txt, fn) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = txt; b.style.cssText = 'font:inherit;padding:2px 10px;border-radius:6px;border:1px solid #fff;background:transparent;color:#fff;cursor:pointer'; b.onclick = fn; return b; };
      bar.append(t, mk('View as changes', async () => {
        done(); try { cleanup?.(); } catch { } cleanup = null;
        const m = await import('./diff-view.mjs?v=d067d19c'); const name = /\.diff$/i.test(file.name) ? file.name : file.name.replace(/\.[^.\\/]*$/, '') + '.diff';
        diffCleanup = await m.mountDiff(file, container, opts);
      }), mk('No thanks', done));
      if (getComputedStyle(container).position === 'static') container.style.position = 'relative'; container.append(bar);
    } catch { }
  })();
  return () => { done(); try { cleanup?.(); } catch { } try { diffCleanup?.(); } catch { } };
}
