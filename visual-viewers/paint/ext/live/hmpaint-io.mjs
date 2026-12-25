// The .hmpaint project file (group C, checklist 215): a ZIP with document.json and PNG pictures, so nothing of the picture is
// lost: layers with all their settings, masks, groups, blend modes, layer styles, text and shape layers, adjustment layers,
// live filters, smart objects with their original pixels, the features' data of layers and of the document, alpha channels,
// paths, guides and snapshots. Values this version of Paint does not know are written back as they were read.
//
// Inside: mimetype (first, stored), document.json, pictures/*.png (RGBA layer pixels; masks as grey), data/*.bin (other
// typed arrays, raw little-endian), preview.png. In document.json a picture is { "$png": "pictures/0001.png", "type": ... },
// other binary data { "$bin": "data/0002.bin", "type": "Uint16Array" }; keys of the picture's own data that start with "$"
// are written with one more "$", so a key with one "$" is always such a tag. A tag of a newer Paint is kept as it was read
// (with the files it names, under their own names), and so are files this version does not use. No canvas is used, so
// colours under low alpha are kept exactly.
import { readDirectory, readEntry } from '../../../doc-edit-zip.mjs?v=677f8fd7';
import { zipBlob } from '../../../rebuild/common/zip-writer.mjs?v=0c7a7ca7';
import { encodePng, decodePng, blobBytes, friendly } from '../../io/codec.mjs?v=582f2b55';

export const MIME = 'application/x-hmpaint', VERSION = 1;
const KNOWN = new Set(['format', 'version', 'app', 'doc', 'active', 'paths', 'guides', 'snapshots']);
const BAD = 'This Paint project file (.hmpaint) is damaged or incomplete, so it could not be opened.';
const MAX = 1.5 * 1024 * 1024 * 1024;
const TYPES = { Uint8Array, Uint8ClampedArray, Int8Array, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array, Float64Array,
  ...(typeof BigInt64Array !== 'undefined' ? { BigInt64Array, BigUint64Array } : {}) };
const te = new TextEncoder(), td = new TextDecoder();
const TAGS = new Set(['$png', '$bin', '$map', '$set', '$date', '$num', '$undef']);
export const KEPT = '$hmpaint:kept'; // { [KEPT]: JSON as read } - a value of a newer Paint, written back unchanged (a plain object, so copies keep it)
const unknownTag = v => Object.keys(v).some(k => k[0] === '$' && k[1] !== '$' && !TAGS.has(k));
const SPECIAL = new Set(['mimetype', 'document.json', 'preview.png']);
const pad = n => String(n).padStart(4, '0');

async function pngBytes(w, h, rgba) { return blobBytes(await encodePng(w, h, rgba)); }
function grey(bytes) { const o = new Uint8ClampedArray(bytes.length * 4); for (let i = 0; i < bytes.length; i++) { const v = bytes[i]; o[i * 4] = o[i * 4 + 1] = o[i * 4 + 2] = v; o[i * 4 + 3] = 255; } return o; }

// value -> JSON value; pictures and other binary data go into files (the same array once, however often it is used)
function packer(onProgress, taken = new Set()) {
  const files = [], seen = new Map(); let n = 0, done = 0;
  const file = (dir, ext, data, store) => { let name; do name = `${dir}/${pad(++n)}.${ext}`; while (taken.has(name)); files.push({ name, data, store }); return name; };
  async function pack(v, pic = null) {
    if (v === undefined) return { $undef: 1 };
    if (v === null || typeof v === 'boolean' || typeof v === 'string') return v;
    if (typeof v === 'number') return Number.isFinite(v) ? v : { $num: String(v) };
    if (typeof v === 'bigint') return { $num: v.toString() + 'n' };
    if (typeof v === 'function' || typeof v === 'symbol') return undefined;
    if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) {
      if (seen.has(v)) return seen.get(v);
      let ref;
      const type = v instanceof ArrayBuffer ? 'ArrayBuffer' : v.constructor.name;
      if (pic && (v instanceof Uint8ClampedArray || v instanceof Uint8Array) && v.length === pic.w * pic.h * 4 && pic.w > 0) ref = { $png: file('pictures', 'png', await pngBytes(pic.w, pic.h, v), true), type };
      else if (pic && v instanceof Uint8Array && v.length === pic.w * pic.h && pic.w > 0) ref = { $png: file('pictures', 'png', await pngBytes(pic.w, pic.h, grey(v)), true), type, grey: true };
      else { const b = v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array(v.buffer, v.byteOffset, v.byteLength); ref = { $bin: file('data', 'bin', b.slice(), false), type }; }
      seen.set(v, ref); onProgress?.(++done);
      return ref;
    }
    if (Array.isArray(v)) { const out = []; for (const x of v) { const y = await pack(x); out.push(y === undefined ? null : y); } return out; }
    if (v instanceof Map) return { $map: await pack([...v]) };
    if (v instanceof Set) return { $set: await pack([...v]) };
    if (v instanceof Date) return { $date: v.toISOString() };
    if (Object.keys(v).length === 1 && KEPT in v) return JSON.parse(JSON.stringify(v[KEPT] ?? null));
    const out = {}, p = Number.isInteger(v.width) && Number.isInteger(v.height) ? { w: v.width, h: v.height } : null;
    for (const k of Object.keys(v)) { const y = await pack(v[k], k === 'data' ? p : null); if (y !== undefined) out[k.startsWith('$') ? '$' + k : k] = y; }
    return out;
  }
  return { pack, files };
}
function unpacker(dir, named = new Set()) {
  const cache = new Map();
  const names = v => { if (typeof v === 'string') { if (dir.byName.has(v)) named.add(v); } else if (v && typeof v === 'object') for (const x of Object.values(v)) names(x); };
  const bytes = async name => { const b = await readEntry(dir, name, MAX).catch(() => null); if (!b) throw friendly(BAD, 'bad-file'); return b; };
  async function unpack(v) {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) { const out = []; for (const x of v) out.push(await unpack(x)); return out; }
    if (typeof v.$png === 'string' || typeof v.$bin === 'string') {
      const key = v.$png || v.$bin;
      if (cache.has(key)) return cache.get(key);
      let out;
      if (v.$png) {
        const img = await decodePng(await bytes(v.$png)).catch(e => { throw e?.friendly ? e : friendly(BAD, 'bad-file'); });
        if (v.grey) { out = new Uint8Array(img.width * img.height); for (let i = 0; i < out.length; i++) out[i] = img.data[i * 4]; }
        else out = v.type === 'Uint8Array' ? new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.length) : new Uint8ClampedArray(img.data.buffer, img.data.byteOffset, img.data.length);
      } else {
        const b = await bytes(v.$bin), buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
        out = v.type === 'ArrayBuffer' ? buf : new (TYPES[v.type] || Uint8Array)(buf);
      }
      cache.set(key, out);
      return out;
    }
    if ('$map' in v) return new Map(await unpack(v.$map));
    if ('$set' in v) return new Set(await unpack(v.$set));
    if ('$date' in v) return new Date(v.$date);
    if ('$num' in v) return /n$/.test(v.$num) ? BigInt(v.$num.slice(0, -1)) : Number(v.$num);
    if ('$undef' in v) return undefined;
    if (unknownTag(v)) { names(v); return { [KEPT]: v }; } // a newer Paint's value: as it is (the files it names are kept too)
    const out = {};
    for (const k of Object.keys(v)) out[k.startsWith('$$') ? k.slice(1) : k] = await unpack(v[k]);
    return out;
  }
  return unpack;
}

// project: { doc, active, paths, guides, snapshots, extra (values of a newer Paint, kept), kept (files kept as read:
// [{ name, data }]), preview: {width,height,data}? } -> Blob
export async function writeProject(project, { onProgress } = {}) {
  const kept = (project.kept || []).filter(f => f && typeof f.name === 'string' && !SPECIAL.has(f.name) && f.data);
  const { pack, files } = packer(onProgress, new Set(kept.map(f => f.name)));
  const man = { format: 'hmpaint', version: VERSION, app: 'HMP Paint' };
  for (const [k, v] of Object.entries(project.extra || {})) if (!KNOWN.has(k)) man[k] = await pack(v);
  man.doc = await pack(project.doc);
  man.active = Number.isInteger(project.active) ? project.active : project.doc.layers.length - 1;
  man.paths = await pack(project.paths || []);
  man.guides = await pack(project.guides || []);
  man.snapshots = await pack(project.snapshots || []);
  const entries = [{ name: 'mimetype', data: te.encode(MIME), store: true }, { name: 'document.json', data: te.encode(JSON.stringify(man)) }, ...files, ...kept.map(f => ({ name: f.name, data: f.data, store: /\.(png|jpe?g|webp|gif|zip)$/i.test(f.name) }))];
  const p = project.preview;
  if (p?.width > 0 && p?.height > 0) entries.push({ name: 'preview.png', data: await pngBytes(p.width, p.height, p.data), store: true });
  return zipBlob(entries, MIME);
}

// Blob/File -> { doc, active, paths, guides, snapshots, extra, kept, notes }
export async function readProject(file) {
  let dir;
  try { dir = await readDirectory(file); } catch { throw friendly(BAD, 'bad-file'); }
  const raw = await readEntry(dir, 'document.json', 512 * 1024 * 1024).catch(() => null);
  if (!raw) throw friendly(BAD, 'bad-file');
  let man;
  try { man = JSON.parse(td.decode(raw)); } catch { throw friendly(BAD, 'bad-file'); }
  if (!man || man.format !== 'hmpaint' || !man.doc) throw friendly(BAD, 'bad-file');
  const named = new Set(), unpack = unpacker(dir, named), notes = [];
  if (man.version > VERSION) notes.push('This project was saved by a newer version of Paint. What this version does not know is kept as it is.');
  const doc = await unpack(man.doc);
  if (!(doc.width > 0 && doc.height > 0) || !Array.isArray(doc.layers)) throw friendly(BAD, 'bad-file');
  for (const l of doc.layers) if (!(l.data instanceof Uint8ClampedArray) || l.data.length !== l.width * l.height * 4) throw friendly(BAD, 'bad-file');
  const extra = {};
  for (const k of Object.keys(man)) if (!KNOWN.has(k)) extra[k] = await unpack(man[k]);
  const out = { doc, active: man.active, paths: await unpack(man.paths || []), guides: await unpack(man.guides || []), snapshots: await unpack(man.snapshots || []), extra, notes };
  // files kept as they are: the ones a newer Paint's values name, and the ones nothing here uses
  const used = new Set(); (function refs(v) { if (v && typeof v === 'object') { if (typeof v.$png === 'string') used.add(v.$png); if (typeof v.$bin === 'string') used.add(v.$bin); for (const x of Object.values(v)) refs(x); } })(man);
  out.kept = [];
  for (const en of dir.entries) {
    if (SPECIAL.has(en.name) || en.name.endsWith('/') || (used.has(en.name) && !named.has(en.name))) continue;
    const data = await readEntry(dir, en.name, MAX).catch(() => null);
    if (data) out.kept.push({ name: en.name, data });
  }
  return out;
}
