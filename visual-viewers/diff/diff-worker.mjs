// MIT License. Copyright (c) HMP Web contributors.
import { indexFile } from './diff-index.mjs?v=fe428ff4';
let stop = false;
onmessage = e => { const m = e.data; if (m.type === 'cancel') { stop = true; return; } if (m.type === 'start') indexFile(m.file, { ws: m.ws, post: (x, t) => postMessage({ ...x, id: m.id }, t), cancelled: () => stop }); };
