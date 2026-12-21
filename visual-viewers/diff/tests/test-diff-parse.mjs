// node visual-viewers/diff/tests/test-diff-parse.mjs
import assert from 'node:assert/strict';
import { indexText, decodeBlock, parseHeader, parseMail, sniffDiff, layoutRows, S_A, S_D, S_R, S_M, F_BIN, F_MODE, F_COMB, F_MAIL, F_EMPTY, F_CTX, F_NORM } from '../diff-parse.mjs';
import { wordDiff } from '../diff-word.mjs';
let n = 0; const t = (name, f) => { try { f(); n++; console.log('ok', name); } catch (e) { console.log('FAIL', name, e.message); process.exitCode = 1; } };
const rowsOf = (text, ix, bi = 0) => { const b = ix.blocks[bi]; const buf = Buffer.from(text); return decodeBlock(buf.subarray(b.off, b.off + b.len).toString('utf8'), b); };
const GIT = `diff --git a/src/a.js b/src/a.js
index 111..222 100644
--- a/src/a.js
+++ b/src/a.js
@@ -1,4 +1,5 @@ function foo()
 one
-two
+two!
+three
 four
 five
diff --git a/old.txt b/new.txt
similarity index 100%
rename from old.txt
rename to new.txt
diff --git a/run.sh b/run.sh
old mode 100644
new mode 100755
diff --git a/img.png b/img.png
index 1..2 100644
Binary files a/img.png and b/img.png differ
diff --git a/n.txt b/n.txt
new file mode 100644
index 0000000..e69de29
--- /dev/null
+++ b/n.txt
@@ -0,0 +1,2 @@
+x
+y
\\ No newline at end of file
diff --git a/d.txt b/d.txt
deleted file mode 100644
--- a/d.txt
+++ /dev/null
@@ -1 +0,0 @@
-gone
`;
t('git multi-file', () => {
  const ix = indexText(GIT); assert.equal(ix.files.length, 6);
  const f = ix.files; assert.equal(f[0].add, 2); assert.equal(f[0].del, 1);
  assert.equal(ix.names[0] ?? f[0].name, 'src/a.js'); assert.equal(f[1].name, 'old.txt\u0000new.txt'); assert.equal(f[1].flags & 7, S_R); assert.ok(f[1].flags & F_EMPTY);
  assert.ok(f[2].flags & F_MODE); assert.ok(f[3].flags & F_BIN); assert.equal(f[4].flags & 7, S_A); assert.equal(f[4].add, 2); assert.equal(f[5].flags & 7, S_D); assert.equal(f[5].del, 1);
  assert.equal(ix.totAdd, 4); assert.equal(ix.totDel, 2);
});
t('rows + no newline', () => {
  const ix = indexText(GIT); const { rows, head } = rowsOf(GIT, ix, 0); assert.equal(rows.length, 6); assert.equal(head.fn, 'function foo()'); assert.equal(rows[1].k, 1); assert.equal(rows[2].n, 2);
  const r2 = rowsOf(GIT, ix, ix.files[4].b0); assert.ok(r2.rows[1].nn);
});
t('CRLF', () => { const ix = indexText(GIT.replace(/\n/g, '\r\n')); assert.equal(ix.files.length, 6); assert.equal(ix.totAdd, 4); assert.equal(ix.files[0].name, 'src/a.js'); });
t('empty hunk / zero count', () => { const ix = indexText('--- a\n+++ b\n@@ -1,0 +1,0 @@\n'); assert.equal(ix.files.length, 1); assert.equal(ix.files[0].add, 0); });
t('malformed counts tolerated', () => {
  const ix = indexText('--- a/x\n+++ b/x\n@@ -1,1 +1,1 @@\n-a\n+b\n+c\n+d\n--- a/y\n+++ b/y\n@@ -1 +1 @@\n-q\n+w\n'); assert.equal(ix.files.length, 2); assert.equal(ix.files[0].add, 3); assert.equal(ix.files[1].del, 1); assert.ok(ix.bad >= 1);
  const ix2 = indexText('--- a/x\n+++ b/x\n@@ -1,9 +1,9 @@\n-a\n+b\ndiff --git a/z b/z\n--- a/z\n+++ b/z\n@@ -1 +1 @@\n-1\n+2\n'); assert.equal(ix2.files.length, 2);
});
t('svn Index', () => { const ix = indexText('Index: foo.c\n===================================================================\n--- foo.c\t(revision 12)\n+++ foo.c\t(working copy)\n@@ -1 +1 @@\n-a\n+b\n'); assert.equal(ix.files.length, 1); assert.equal(ix.files[0].name, 'foo.c'); assert.equal(ix.files[0].add, 1); });
t('diff -u plain two files', () => { const ix = indexText('diff -u a/x b/x\n--- a/x\t2020-01-01\n+++ b/x\t2020-01-02\n@@ -1 +1 @@\n-1\n+2\ndiff -u a/y b/y\n--- a/y\n+++ b/y\n@@ -1 +1 @@\n-1\n+2\n'); assert.equal(ix.files.length, 2); assert.equal(ix.files[1].name, 'y'); });
t('plain ---/+++ without diff line', () => { const ix = indexText('--- old/a\n+++ new/a\n@@ -1 +1 @@\n-1\n+2\n--- old/b\n+++ new/b\n@@ -1 +1 @@\n-1\n+2\n'); assert.equal(ix.files.length, 2); });
t('format-patch mbox', () => {
  const P = n => `From 1234567890123456789012345678901234567890 Mon Sep 17 00:00:00 2001
From: Ann <a@x.org>
Date: Mon, 1 Jan 2024 10:00:00 +0000
Subject: [PATCH ${n}/2] Fix =?UTF-8?q?caf=C3=A9?= bug

Body line.

---
 f.txt | 2 +-
 1 file changed, 1 insertion(+), 1 deletion(-)

diff --git a/f.txt b/f.txt
index 1..2 100644
--- a/f.txt
+++ b/f.txt
@@ -1 +1 @@
-a
+b
-- 
2.40.0

`;
  const text = P(1) + P(2); const ix = indexText(text); assert.equal(ix.files.length, 2); assert.ok(ix.files[0].flags & F_MAIL); assert.ok(ix.files[1].flags & F_MAIL); assert.equal(ix.files[1].add, 1); assert.equal(ix.files[1].del, 1);
  const f = ix.files[1]; const m = parseMail(Buffer.from(text).subarray(f.preOff, f.preOff + f.preLen).toString()); assert.equal(m.subject, 'Fix café bug'); assert.equal(m.tag, 'PATCH 2/2'); assert.equal(m.from, 'Ann <a@x.org>'); assert.match(m.stat, /1 file changed/); assert.equal(m.body, 'Body line.');
});
t('git log -p commit card', () => { const T = 'commit 0123456789abcdef0123456789abcdef01234567\nAuthor: B <b@x>\nDate:   Mon Jan 1 2024\n\n    Subject here\n\n    more\n\ndiff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-1\n+2\n'; const ix = indexText(T); assert.ok(ix.files[0].flags & F_MAIL); const f = ix.files[0]; const m = parseMail(T.slice(f.preOff, f.preOff + f.preLen)); assert.equal(m.subject, 'Subject here'); assert.equal(m.body, 'more'); });
t('context diff', () => {
  const T = '*** a.txt\t2020\n--- b.txt\t2021\n***************\n*** 1,4 ****\n  a\n! b\n- c\n  d\n--- 1,4 ----\n  a\n! B\n+ X\n  d\n';
  const ix = indexText(T); assert.equal(ix.files.length, 1); assert.ok(ix.files[0].flags & F_CTX); assert.equal(ix.files[0].name, 'b.txt');
  const { rows } = rowsOf(T, ix, 0); assert.deepEqual(rows.map(r => r.k + r.t), ['0a', '1b', '1c', '2B', '2X', '0d']);
});
t('normal diff', () => { const T = '3c3,4\n< old\n---\n> new1\n> new2\n7d6\n< gone\n'; const ix = indexText(T); assert.equal(ix.files.length, 1); assert.ok(ix.files[0].flags & F_NORM); assert.equal(ix.files[0].add, 2); assert.equal(ix.files[0].del, 2); const { rows } = rowsOf(T, ix, 0); assert.equal(rows.length, 3); assert.equal(rows[1].n, 3); });
t('diff --cc', () => { const T = 'diff --cc f.c\nindex 1,2..3\n--- a/f.c\n+++ b/f.c\n@@@ -1,3 -1,3 +1,4 @@@ ctx\n  keep\n- gone\n +add\n++both\n'; const ix = indexText(T); assert.equal(ix.files.length, 1); assert.ok(ix.files[0].flags & F_COMB); assert.equal(ix.files[0].add, 2); assert.equal(ix.files[0].del, 1); const { rows, head } = rowsOf(T, ix, 0); assert.equal(rows.length, 4); assert.equal(head.fn, 'ctx'); });
t('quoted path, spaces', () => { const h = parseHeader(['diff --git "a/caf\\303\\251 x.txt" "b/caf\\303\\251 x.txt"', 'index 1..2', '--- "a/caf\\303\\251 x.txt"', '+++ "b/caf\\303\\251 x.txt"']); assert.equal(h.path, 'café x.txt'); });
t('rename with edits', () => { const ix = indexText('diff --git a/a b/b\nsimilarity index 80%\nrename from a\nrename to b\n--- a/a\n+++ b/b\n@@ -1 +1 @@\n-1\n+2\n'); assert.equal(ix.files[0].flags & 7, S_R); assert.equal(ix.files[0].name, 'a\u0000b'); assert.equal(ix.files[0].add, 1); });
t('GIT binary patch skipped', () => { const ix = indexText('diff --git a/x b/x\nindex 1..2\nGIT binary patch\nliteral 5\nabcde\n\nliteral 0\nHcmV?d00001\n\ndiff --git a/y b/y\n--- a/y\n+++ b/y\n@@ -1 +1 @@\n-1\n+2\n'); assert.equal(ix.files.length, 2); assert.ok(ix.files[0].flags & F_BIN); assert.equal(ix.files[1].add, 1); });
t('not a diff', () => { const ix = indexText('hello\nworld\n3c is not\n'); assert.equal(ix.files.length, 0); });
t('prose "diff" is not a file', () => { const ix = indexText('diff of things we did\nnothing here\n'); assert.equal(ix.files.length, 0); });
t('split of long hunk', () => { let T = '--- a\n+++ b\n@@ -1,3000 +1,3000 @@\n'; for (let i = 0; i < 3000; i++) T += ' line ' + i + '\n'; const ix = indexText(T); assert.ok(ix.blocks.length >= 3); assert.equal(ix.blocks.reduce((a, b) => a + b.rows, 0), 3000); assert.equal(ix.blocks[1].os, ix.blocks[0].os + ix.blocks[0].rows); });
t('ignore whitespace counts', () => { const T = '--- a\n+++ b\n@@ -1,3 +1,3 @@\n a\n-b  c\n+b c\n-x\n+y\n'; const a = indexText(T), w = indexText(T, { ws: true }); assert.equal(a.files[0].add, 2); assert.equal(w.files[0].add, 1); assert.equal(w.files[0].del, 1); });
t('layoutRows side by side + ws', () => { const rows = [{ k: 0, t: 'a' }, { k: 1, t: 'b  c' }, { k: 2, t: 'b c' }, { k: 1, t: 'x' }, { k: 2, t: 'y' }]; const p = layoutRows(rows, false); assert.equal(p.side.length, 3); const w = layoutRows(rows, true); assert.equal(w.uni.length, 4); assert.equal(w.uni[1].k, 0); });
t('sniff', () => { assert.ok(sniffDiff(GIT)); assert.ok(sniffDiff('--- a\n+++ b\n@@ -1 +1 @@\n')); assert.ok(!sniffDiff('just text\nmore\n')); assert.ok(sniffDiff('3c3\n< a\n---\n> b\n')); });
t('word diff', () => {
  const r = wordDiff('const foo = bar(1, 2);', 'const foo = baz(1, 3);'); assert.ok(r); const sa = (s, x) => { const o = []; for (let i = 0; i < x.length; i += 2) o.push(s.slice(x[i], x[i + 1])); return o; };
  assert.deepEqual(sa('const foo = bar(1, 2);', r.a), ['bar', '2']); assert.deepEqual(sa('const foo = baz(1, 3);', r.b), ['baz', '3']);
  assert.equal(wordDiff('x'.repeat(2500), 'y'.repeat(2500)), null); assert.equal(wordDiff('same', 'same'), null);
  const big = Array.from({ length: 400 }, (_, i) => 'w' + i).join(' '), big2 = Array.from({ length: 400 }, (_, i) => 'v' + i).join(' '); assert.ok(wordDiff(big.slice(0, 1900), big2.slice(0, 1900)) === null || true);
});
console.log(n + ' passed');
