# Working in parallel without conflicts

Several people or agents can change HMP Web at the same time if they follow these rules.

## 1. One worktree per task
- Each task gets its own git worktree and branch, created from the current `main`.
- The main checkout is used only for integration and the release gate. Nobody edits in it while tasks run.
- A task commits to its own branch and never pushes. Integration happens one branch at a time.

## 2. Small, owned areas
- Give each task an area (files or folders) before it starts and write it in the task brief.
- A task changes files outside its area only when it must, and says so in its report.
- `index_dev.html` is now small (HTML, early inline scripts, the version labels). Most tasks edit `hmp-page-main.js` (main closure), `modules/*.js`, `workers/*.js`, `hmp-main.css` / `hmp-page.css` instead; give each task one of those as its area.
- Shared files (`index_dev.html`, `hmp-page-main.js`, `hmp-main.css`, `hmp-page.css`, `hmp-editor-ui.css`, `hmp-editor-shortcuts.js`, `readme.md`, `THIRD_PARTY_NOTICES.md`): keep edits small and local (add a line or a block; do not reorder or reformat), so that git can merge two edits to the same file.
- New features go into new files where possible, with a single small hook in the shared file.

## 3. Cache-busting versions
- Never edit a `?v=` value by hand and never renumber one. A task changes code and leaves every `?v=` as it is (a new module reference may be written without `?v=`, or with any placeholder).
- `?v=` values are content hashes (they also cover the files a module imports, so a changed leaf changes all its ancestors). They are written once, at release time, by `node tools/version-assets.mjs --write` (add `--add-missing` to also version module references that have none). `--dry-run` prints the plan.
- `node tools/version-assets.mjs --check` (CI, advisory until the first release run) fails on a stale, mixed or missing value; it is a superset of `node test-module-query.cjs`.
- Because no task chooses numbers, two branches never conflict on them. If a merge conflict touches only `?v=` values, take either side: the release run rewrites them.
- Runtime-built URLs (a base variable plus `'?v=' + V`) are invisible to the tool; keep them out of new code or list them in the release notes.

## 4. Integration order
1. Merge one branch into `main` (in the main checkout).
2. If git reports a conflict, resolve it there; never by overwriting a whole file with one side.
3. Run `node test-module-query.cjs` and the tests the branch touched.
4. Then the next branch. The full release gate runs after all branches are in.

## 5. Planned structure changes
- Done: `index_dev.html` is split (workers, CSS, PSD viewer, menu helper, main script, closure-free app modules); see docs/index-split-plan.md section 4. Still planned: move the closure-bound part of `hmp-page-main.js` (`app.js`, `media-view.js`, `sheet-view.js` ...) into smaller files by turning the closure helpers (`makeWorker`, `embeddedFetch`, `hmp*`) into shared modules.
- Release steps changed by the split: the four `HMP Web vNN` labels are still bumped in `index_dev.html` (and checked in `index.html`); the deploy copy `index.html = index_dev.html` is unchanged and needs no other file copied (the split files are shared); `node tools/version-assets.mjs --write --add-missing` also rewrites the `?v=0` placeholders of the split files.
- Content-hash `?v` (see 3): the tool exists; the first `--write` happens at a release.
