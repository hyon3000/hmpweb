# Diff viewer (`visual-viewers/diff/`)

Opens `.diff`, `.patch`, `.rej` as a paper-like document of changes. Read-only. MIT, no third-party code.

- `diff-parse.mjs` - pure parser. A streaming `Indexer` turns lines into compact per-file and per-chunk records (byte offsets, counts); lines are never kept. Formats: unified (git extended headers, svn `Index:`, `diff -u`), `git format-patch` / `git log -p` (header card), context (`-c`), normal (ed style), combined (`diff --cc`). Also lazy chunk decoding, whitespace-ignoring run pairing, mail header parsing and `sniffDiff`.
- `diff-word.mjs` - word-level (intra-line) diff, bounded (2000 chars, 40 000 LCS cells).
- `diff-index.mjs` / `diff-worker.mjs` - reads the file in ~1 MB pieces in a Worker (main-thread fallback with yields) and posts batches. O(1) memory apart from ~45 bytes per chunk.
- `diff-view.mjs` - the UI: file list, summary, unified / side by side, ignore whitespace (recounted by a second worker pass), wrap, tab size, folded unchanged context, hunk chips, copy path / hunk, open raw, print (small diffs), keys `n p j k [ ]`. Only chunks near the viewport are read back with `slice()`; heights live in a Fenwick tree, scrolling is scaled when the document is taller than the browser allows. Ctrl+F uses `hmpDocFind.register` and streams the whole file.
- `diff-hint.mjs` - small "This looks like a diff. View as changes?" bar on plain text files.
- Unreadable input falls back to the plain text view with a friendly note.

Tests: `node visual-viewers/diff/tests/test-diff-parse.mjs`; `python3.12 test-diff-viewer.py [index_dev.html] [shotdir] [--big]` (the `--big` run generates a 600 MB synthetic diff with `tests/gen-big-diff.py`).
Not done: syntax colouring (the code lexer is line-stateful, not cheap per window), ignore-whitespace for context/normal/combined formats (they use plain counts).
