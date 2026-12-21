// node visual-viewers/code/tests/asm-index.test.mjs — assembly index: bounded long lines, basic labels/procedures.
import assert from 'node:assert/strict';
import { AsmIndex, lineStream, LIMITS } from '../asm-index.mjs?v=221';
const blob = s => new Blob([s]);
// A file with no line break must not be gathered into one huge string: lineStream stops after maxLine characters.
{ const big = new Uint8Array(8 << 20).fill(0x41); let n = 0, len = 0, cut = false;
  for await (const l of lineStream(new Blob([big]), 0, 1 << 20, undefined, LIMITS.longLine)) { n++; len = l.text.length; cut = !!l.cut; }
  assert.equal(n, 1); assert.ok(cut); assert.ok(len <= (1 << 20) + LIMITS.longLine, 'bounded by one chunk'); }
{ const msgs = []; const ix = new AsmIndex(blob('x'.repeat(5 << 20)), m => msgs.push(m)); await ix.run(new AbortController().signal);
  assert.equal(msgs.at(-1).t, 'unavailable'); }
{ const src = 'main:\n  push rbp\n  call helper\n  ret\nhelper:\n  mov eax, 1\n  ret\n'; const msgs = []; const ix = new AsmIndex(blob(src), m => msgs.push(m)); await ix.run(new AbortController().signal);
  const done = msgs.find(m => m.t === 'done'); assert.equal(done.lines, 7); assert.ok(done.labels >= 2);
  const r = await ix.resolve({ form: 'sym', name: 'helper', ref: 3 }); assert.equal(r.line, 5); }
// Lines are still split the same way across chunk borders and CR/LF.
{ const lines = []; for await (const l of lineStream(blob('a\r\nbb\rccc\n'), 0, 3)) lines.push(l.text + '@' + l.off); assert.deepEqual(lines, ['a@0', 'bb@3', 'ccc@6']); }
console.log('asm-index tests ok');
