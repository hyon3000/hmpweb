// Checks the effect-pack registry: every listed effect has a unique id, a known file, working code, friendly names and
// well-formed parameters. Runs every effect once on a small picture. Run: node visual-viewers/paint/fx/packs.test.mjs
import * as fx from './index.mjs?v=de288e9c';
import { PACK_META, PACK_MODS } from './packs.mjs?v=41b35e4d';

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.log('FAIL', msg); } };
const TYPES = new Set(['number', 'int', 'angle', 'color', 'bool', 'choice', 'levels', 'point', 'text']);

const all = fx.list();
const seen = new Map();
for (const m of all) { ok(!seen.has(m.id), `id "${m.id}" is used twice`); seen.set(m.id, m); }

for (const m of PACK_META) {
  ok(typeof m.id === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(m.id), `id "${m.id}" uses only a-z, 0-9 and -`);
  ok(typeof PACK_MODS[m.mod] === 'function', `${m.id}: mod "${m.mod}" is one of the packs`);
  ok(typeof m.name === 'string' && m.name.trim().length > 1 && !/undefined|null|NaN/.test(m.name), `${m.id}: has a friendly name`);
  ok(typeof m.group === 'string' && m.group.trim().length > 1, `${m.id}: has a menu group`);
  ok([1, 2, 3].includes(m.tier), `${m.id}: tier is 1, 2 or 3`);
  ok(typeof m.preview === 'boolean', `${m.id}: preview is true or false`);
  ok(Array.isArray(m.params), `${m.id}: params is a list`);
  const keys = new Set();
  for (const d of m.params || []) {
    ok(TYPES.has(d.type), `${m.id}.${d.key}: known parameter type (${d.type})`);
    ok(!keys.has(d.key), `${m.id}.${d.key}: key used once`); keys.add(d.key);
    ok(typeof d.label === 'string' && d.label.length > 1, `${m.id}.${d.key}: has a label`);
    if (d.type === 'number' || d.type === 'int') ok(d.min <= d.default && d.default <= d.max, `${m.id}.${d.key}: default inside min..max`);
    if (d.type === 'choice') ok(Array.isArray(d.choices) && d.choices.includes(d.default), `${m.id}.${d.key}: default is one of the choices`);
  }
}

// every pack file loads, and holds code for exactly the effects it lists
for (const [mod, load] of Object.entries(PACK_MODS)) {
  const { impl } = await load();
  ok(impl && typeof impl === 'object', `${mod}: exports impl`);
  const listed = PACK_META.filter(m => m.mod === mod).map(m => m.id);
  for (const id of listed) ok(typeof impl[id] === 'function', `${mod}: has code for ${id}`);
  for (const id of Object.keys(impl || {})) ok(listed.includes(id), `${mod}: ${id} is listed in its meta file`);
}

// one run of every pack effect with its defaults on a small picture
const W = 24, H = 16, src = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; src.data.set([x * 10 % 256, y * 15 % 256, (x * y) % 256, 255], i); }
const before = new Uint8ClampedArray(src.data);
for (const m of PACK_META) {
  try {
    const f = await fx.get(m.id);
    const out = f.apply(src, {});
    ok(out && out.data instanceof Uint8ClampedArray && out.data.length === out.width * out.height * 4, `${m.id}: gives a picture`);
    if (!m.sizeChange) ok(out.width === W && out.height === H, `${m.id}: keeps the size`);
    ok(src.data.every((v, i) => v === before[i]), `${m.id}: leaves its input unchanged`);
  } catch (e) { ok(false, `${m.id}: runs with its defaults (${e && e.message})`); }
}

console.log(`paint fx packs: ${PACK_META.length} effects in ${Object.keys(PACK_MODS).length} packs; ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
