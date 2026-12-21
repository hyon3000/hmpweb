// node visual-viewers/code/tests/local-text.test.mjs — mountText must not mount when its signal is (or becomes) aborted.
import assert from 'node:assert/strict';
import { mountText } from '../../local-text.mjs';
let appended = 0; const container = { append() { appended++; } };
globalThis.document = { createElement() { throw Error('DOM touched'); } };
const file = (onRead) => ({ name: 'a.txt', slice() { return { async arrayBuffer() { onRead?.(); return new TextEncoder().encode('hello\n').buffer; } }; } });
let ac = new AbortController(); ac.abort();
await assert.rejects(mountText(file(), container, { signal: ac.signal }), e => e.name === 'AbortError'); assert.equal(appended, 0);
ac = new AbortController(); const ac2 = ac;
await assert.rejects(mountText(file(() => ac2.abort()), container, { signal: ac.signal }), e => e.name === 'AbortError'); assert.equal(appended, 0);
console.log('ok local-text abort (2 cases)');
