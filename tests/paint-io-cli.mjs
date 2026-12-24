// Helper for the GIMP / PIL compatibility test (test-paint-io-gimp.py). Not a test itself.
//   node tests/paint-io-cli.mjs write <dir>        writes sample.psd, sample.ora, ora-simple.ora, per-layer PNGs and sample.json
//   node tests/paint-io-cli.mjs read <file> <dir>  reads psd/ora/xcf with readLayered and writes meta.json + layerN.png (layers in file order, bottom first) + flat.png
import fs from 'node:fs';
import path from 'node:path';
import * as io from '../visual-viewers/paint/io/index.mjs?v=0';
import { encodePng, decodePng } from '../visual-viewers/paint/io/codec.mjs?v=0';
import { flattenJS } from '../visual-viewers/paint/io/blend.mjs?v=0';
import { decodePngNode } from './png-node.mjs';
import { makeSample } from './paint-io-sample.mjs?v=0';

io.setCodecs({ decodePng: decodePngNode });   // PNG writing is the real HMPStreamPNG
const [cmd, a, b] = process.argv.slice(2);
const png = async (file, w, h, data) => fs.writeFileSync(file, Buffer.from(await (await encodePng(w, h, data)).arrayBuffer()));
const meta = (d) => ({ width: d.width, height: d.height, resolution: d.resolution || null, notes: d.notes || [], layers: d.layers.map(l => ({ name: l.name, x: l.x, y: l.y, width: l.width, height: l.height, opacity: l.opacity, visible: l.visible, blend: l.blend, group: l.group || [], locked: !!l.locked, mask: l.mask ? { x: l.mask.x, y: l.mask.y, width: l.mask.width, height: l.mask.height, enabled: l.mask.enabled } : null })) });
if (cmd === 'write') {
  fs.mkdirSync(a, { recursive: true });
  const s = makeSample();
  fs.writeFileSync(path.join(a, 'sample.psd'), Buffer.from(await (await io.writeLayered(s, 'psd')).arrayBuffer()));
  fs.writeFileSync(path.join(a, 'sample.ora'), Buffer.from(await (await io.writeLayered(s, 'ora')).arrayBuffer()));
  for (let i = 0; i < s.layers.length; i++) await png(path.join(a, `layer${i}.png`), s.layers[i].width, s.layers[i].height, s.layers[i].data);
  await png(path.join(a, 'flat.png'), s.width, s.height, flattenJS(s));
  fs.writeFileSync(path.join(a, 'sample.json'), JSON.stringify(meta(s)));
  // an ORA with only plain layers (normal blend, no masks, nested folders) for an independent compositor check
  const simple = { ...s, layers: s.layers.filter(l => l.blend === 'normal' && !l.mask).concat([{ ...s.layers[1], name: 'Folder sticker', blend: 'normal', group: ['A', 'B'], opacity: 0.5 }]) };
  fs.writeFileSync(path.join(a, 'ora-simple.ora'), Buffer.from(await (await io.writeLayered(simple, 'ora')).arrayBuffer()));
  fs.writeFileSync(path.join(a, 'ora-simple.json'), JSON.stringify(meta(simple)));
} else if (cmd === 'read') {
  const ext = a.split('.').pop();
  const d = await io.readLayered(new Blob([fs.readFileSync(a)]), ext);
  fs.mkdirSync(b, { recursive: true });
  for (let i = 0; i < d.layers.length; i++) await png(path.join(b, `layer${i}.png`), d.layers[i].width, d.layers[i].height, d.layers[i].data);
  await png(path.join(b, 'flat.png'), d.width, d.height, flattenJS(d));
  fs.writeFileSync(path.join(b, 'meta.json'), JSON.stringify(meta(d)));
} else { console.error('usage: write <dir> | read <file> <dir>'); process.exit(2); }
