'use strict';
// Preload: the small, privileged side. It only hands plain data to the page; File objects are built in the page (shim.js).
const { contextBridge, ipcRenderer, webFrame, webUtils } = require('electron');
const fs = require('fs');
const path = require('path');

const bridge = {
  platform: process.platform,
  base: () => ipcRenderer.sendSync('hmp:base'),
  pathOf: file => { try { return webUtils.getPathForFile(file) || ''; } catch { return ''; } },
  stat(p) {
    try { const s = fs.statSync(p); return { file: s.isFile(), dir: s.isDirectory(), size: s.size, mtime: s.mtimeMs, name: path.basename(p) }; }
    catch { return null; }
  },
  token: p => ipcRenderer.sendSync('hmp:token', String(p || '')),
  listFolder(dir, max = 100000) {
    const out = [], root = path.basename(dir), skip = new Set(['.git', 'node_modules', '.svn', '.hg']);
    (function walk(d, rel) {
      let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        if (out.length >= max) return;
        const full = path.join(d, e.name), r = rel + '/' + e.name;
        if (e.isDirectory()) { if (!skip.has(e.name)) walk(full, r); } else if (e.isFile()) out.push({ full, rel: r });
      }
    })(dir, root);
    return out;
  },
  initialPaths: () => ipcRenderer.sendSync('hmp:initial'),
  onOpenPaths: cb => ipcRenderer.on('hmp:open', (_e, list) => cb(list))
};
contextBridge.exposeInMainWorld('__hmpBridge', bridge);
// Runs in the page world before any page script.
webFrame.executeJavaScript(fs.readFileSync(path.join(__dirname, 'shim.js'), 'utf8'));
