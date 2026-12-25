// node doc-picture.test.mjs -> the pieces of the picture placing UI that need no browser: store keys, the text-family line remap,
// writer-missing messages. (The drop / move / resize UI itself is test-doc-picture-ui.py.)
import { PIC, isPicKey, picturesOf, pictureCount, textKindOf, isImageFile, IMAGE_EXT } from './doc-picture-keys.mjs?v=2b61863c';
import { remapLines, zipAddPictures, pdfWithPictures, textWithPictures, MSG_NO_WRITER, LIMITS } from './doc-picture.mjs?v=ff310b78';
import { makeStore } from './doc-edit.mjs?v=214d5a4d';
let fail = 0;
const ok = (c, m) => { if (!c) { fail++; console.log('FAIL', m); } else console.log('ok  ', m); };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), `${m} (${JSON.stringify(a)})`);

// ---- store keys: pictures are 'pic:<n>' next to text edits, in numeric order, one undo step each
const st = makeStore(() => {});
const pic = n => ({ image: { bytes: new Uint8Array([n]), mime: 'image/png', pxWidth: 1, pxHeight: 1, name: n + '.png' }, width: 10, height: 10, at: { kind: 'page', page: 0, x: 1, y: 2 } });
st.group([{ key: PIC + '10', before: undefined, after: pic(10) }]); st.group([{ key: PIC + '2', before: undefined, after: pic(2) }]); st.typing('0:3', 'words'); st.flush();
eq(picturesOf(st).map(p => p.image.bytes[0]), [2, 10], 'pictures come back in numeric key order, text edits are left out');
eq([pictureCount(st), st.size], [2, 3], 'count of pictures vs all edits');
ok(isPicKey('pic:1') && !isPicKey('0:1') && !isPicKey(3), 'isPicKey');
st.undo(); st.undo(); eq(pictureCount(st), 1, 'each picture add is one undo step (undo the text, then one picture)');
st.group([{ key: PIC + '10', before: st.edits.get(PIC + '10'), after: { ...pic(10), at: { kind: 'page', page: 1, x: 5, y: 6 } } }]);
eq(st.edits.get(PIC + '10').at.page, 1, 'a move is stored in the same key');
st.undo(); eq(st.edits.get(PIC + '10').at.page, 0, 'undo of the move restores the old place');

// ---- text family: the line of a picture follows the words it was placed at
const pics = [{ at: { kind: 'flow', para: 2, after: false, anchor: 'three' } }, { at: { kind: 'flow', para: null } }];
let r = remapLines('one\ntwo\nthree\nfour\n', pics);
eq([r[0].at.para, r[0].at.after, 'anchor' in r[0].at], [2, false, false], 'unchanged text keeps the line and drops the helper field');
eq([r[1].at.para, r[1].at.after], [4, true], 'a picture without a line goes after the last line');
r = remapLines('NEW\nNEW2\none\ntwo\nthree\nfour\n', pics); eq(r[0].at.para, 4, 'lines added above: the picture moves down with its line');
r = remapLines('one\nthree\nfour\n', pics); eq(r[0].at.para, 1, 'a line removed above: the picture moves up with its line');
r = remapLines('one\ntwo\nfour\n', pics); eq(r[0].at.para, 2, 'its own line removed: stays at the same number (clamped to the text)');
r = remapLines('only\n', [{ at: { kind: 'flow', para: 50, anchor: 'zzz' } }]); eq(r[0].at.para, 1, 'a line number past the end is clamped');
r = remapLines('a\r\nb\r\n', [{ at: { kind: 'flow', para: 1, anchor: 'b' } }]); eq(r[0].at.para, 1, 'CRLF text');

// ---- which writer a text file goes to
eq(['txt', 'log', 'html', 'htm', 'md', 'markdown', 'tex', 'ltx', 'latex', 'json', 'py'].map(textKindOf), ['txt', 'txt', 'html', 'html', 'md', 'md', 'tex', 'tex', 'tex', null, null], 'textKindOf');
ok(isImageFile({ name: 'a.HEIC', type: '' }) && isImageFile({ name: 'x', type: 'image/png' }) && !isImageFile({ name: 'a.docx', type: 'application/zip' }) && IMAGE_EXT.test('x.psd'), 'isImageFile by type or extension');

// ---- a writer that is not there: a friendly message, never a raw error
for (const [name, f] of [['zip', () => zipAddPictures('docx', new Map(), async () => null, [pic(1)])], ['pdf', () => pdfWithPictures({}, [pic(1)], {})], ['text', () => textWithPictures('txt', 'x', [pic(1)], {})]]) {
  let e = null; try { await f(); } catch (x) { e = x; }
  if (e && e.friendly && e.message === MSG_NO_WRITER) ok(true, `${name}: missing writer module -> friendly message`);
  else if (e === null) ok(true, `${name}: writer is present and accepted the call`);
  else ok(!!e.friendly, `${name}: writer failure is friendly (${e.message})`);
}
ok(LIMITS.textBytes >= 1 << 20 && LIMITS.count >= 10, 'limits are stated');
if (fail) { console.log(fail + ' failed'); process.exit(1); }
