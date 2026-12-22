# Working in parallel without conflicts

Several people or agents can change HMP Web at the same time if they follow these rules.

## 1. One worktree per task
- Each task gets its own git worktree and branch, created from the current `main`.
- The main checkout is used only for integration and the release gate. Nobody edits in it while tasks run.
- A task commits to its own branch and never pushes. Integration happens one branch at a time.

## 2. Small, owned areas
- Give each task an area (files or folders) before it starts and write it in the task brief.
- A task changes files outside its area only when it must, and says so in its report.
- Shared files (`index_dev.html`, `hmp-editor-ui.css`, `hmp-editor-shortcuts.js`, `readme.md`, `THIRD_PARTY_NOTICES.md`): keep edits small and local (add a line or a block; do not reorder or reformat), so that git can merge two edits to the same file.
- New features go into new files where possible, with a single small hook in the shared file.

## 3. Cache-busting versions
- Until versions are generated automatically, a task bumps `?v=` only for files it changed and does not renumber others.
- At integration the release gate makes every path's `?v` consistent (`node test-module-query.cjs`).
- Planned: `?v` values become content hashes written by a script at release time, so tasks never choose numbers.

## 4. Integration order
1. Merge one branch into `main` (in the main checkout).
2. If git reports a conflict, resolve it there; never by overwriting a whole file with one side.
3. Run `node test-module-query.cjs` and the tests the branch touched.
4. Then the next branch. The full release gate runs after all branches are in.

## 5. Planned structure changes
- Split `index_dev.html`: move worker sources and large features into their own files, so most tasks never touch it.
- Content-hash `?v` (see 3).
