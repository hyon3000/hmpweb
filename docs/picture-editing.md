# Picture editing in documents: the shared contract

User request (2026-12-25): in documents (PDF, DOC, HWP, PPT and the rest), a picture can be clicked. Clicking selects it.
A selected picture can be resized, cropped, moved, put in front of or behind other pictures, copied, cut and pasted.
This covers pictures the user added (v245 picture insert) **and** pictures the file already holds.

Formats: every type of the picture-insert group:
- pdf, dvi;
- doc dot docx dotx, rtf, odt ott fodt;
- html md txt tex;
- hwp hwpx;
- xls xlsx xlsm xlt xltx ods ots fods csv tsv;
- ppt pptx pptm pps ppsx, odp otp fodp, odg otg fodg.

The UI and the save plumbing are shared (the core). Each format family adds two things:
- a **scanner**, which finds the existing pictures in its view;
- **writer support**, which applies the edits at Save As.

This file is the contract between them. Change it only together with the integrator.

## 1. Store entries

The edit store is doc-edit.mjs `makeStore`. Each finished gesture is one Undo step (`store.group`).

### New pictures: key `pic:<n>`

The v245 contract is unchanged:

```
{ image: { bytes, mime: 'image/png' | 'image/jpeg', pxWidth, pxHeight, name },
  width, height /* pt */,
  at: { kind: 'flow', para, after, page?, x?, y? } | { kind: 'page', page, x, y } | { kind: 'cell', sheet, row, col, dx, dy } }
```

It gains one optional field:
- `crop: { l, t, r, b }`: the share of the image's FULL pixel width (`l`, `r`) or height (`t`, `b`) that is cut away from each side.
  - Each value is ≥ 0, `l + r` ≤ 0.95 and `t + b` ≤ 0.95.
  - Absent or all 0 means not cropped.
- `width` and `height` are always the size in pt of what is SEEN, that is, the cropped part.

### Existing pictures: key `img:<id>`

```
{ id, ref, at?, width, height, crop, deleted? }
```
- `id`: the scanner's id. It is a string, opaque outside its format family; the family's writer resolves it.
- `ref`: a plain-data copy of the scanner record at the first edit: `{ page, part, x, y, width, height, crop, z, kind }`.
- `at`: only present when the picture was moved. It uses the same kinds as new pictures (page / flow / cell) and comes from the adapter's `locate()`.
- `width`, `height`: the seen size in pt. They equal `ref` when the picture was not resized.
- `crop`: the final crop, with the meaning above. It equals `ref.crop` when unchanged.
- `deleted: true`: the picture was removed (Delete or Cut).

No entry means the picture is unchanged.

### Stacking: key `zorder` (one entry per document)

The entry is an array of ops in command order. Each op is `{ page, id, to }`:
- `page`: the page, slide or sheet index, 0-based (`null` in views without pages).
- `id`: `'pic:<n>'` for a new picture, or the scanner id for an existing one.
- `to`: one of `'front'`, `'back'`, `{ above: id }` or `{ below: id }`.

Each z command appends one op; Undo restores the shorter array.

## 2. Scanners: `visual-viewers/pic-scan/<family>.mjs`

The registry is `visual-viewers/pic-scan/index.mjs` (core). It maps the file extension to a family module. If that module is missing or fails to load, existing pictures cannot be edited in that type; new pictures still work as in v245.

| family | types |
|---|---|
| `docx` | docx dotx docm dotm (core) |
| `pdf` | pdf, dvi (DVI is saved as a PDF by `saveDviAsPdf`; its own pictures are not visible, so only new-picture crop applies) |
| `hwp` | hwp hwpx |
| `slides` | ppt pptx pptm pps ppsx pot potx potm |
| `sheet` | all sheet types (may live in sheet-picture-edit.mjs instead) |
| `odf` | odt ott fodt odp otp fodp odg otg fodg |
| `flow` | doc dot rtf html htm xhtml md txt tex ltx latex |

A family module exports:

```
export function supports(ext, container) -> boolean          // the view now shown is one this module can scan
export async function scan(ctx) -> Existing[]                // ctx = { container, ext, file, api, pages, signal }
//   pages = the adapter's page list [{ index, el, rect, ptW, ptH }].
//   scan may cover only the pages on screen; it is called again when the view redraws.
Existing = {
  id,                       // stable for this file; the family's writer finds the same object with it
  page,                     // 0-based page / slide / sheet (null in views without pages)
  part?,                    // optional, format-specific (handed back to the writer untouched)
  x, y, width, height,      // pt from the page's top-left at 100% (what the adapter's boxRect({kind:'page',page,x,y},w,h) maps), the SEEN box
  crop,                     // { l, t, r, b } the file's own crop (zeros when none)
  z,                        // stacking order among the pictures of that page (bigger = on top; only the order matters)
  kind,                     // 'inline' (in a line of text) | 'float' (anchored, positioned) | 'page' (PDF / slide object) | 'cell' (sheet)
  rotation?,                // degrees, when rotated
  can: { move, resize, crop, z, delete, copy },   // what the writer can save for THIS picture
  why?: { crop?: '...', ... },                    // one friendly line for each tool that is off (shown as the button's title)
  image(),                  // Promise<{ bytes, mime: 'image/png'|'image/jpeg', pxWidth, pxHeight, name }>: the original picture, for Copy
                            //   (other image types are turned into PNG here)
  el?,                      // DOM views: the element that shows it; the UI hides it (visibility:hidden) while the picture is being edited
  cover?,                   // canvas views: the CSS colour painted over the original box while the picture is being edited (default '#fff')
}
```

## 3. What the UI does (core)

**Selecting**
- A click or tap on an existing picture selects it. When pictures overlap, the topmost by `z` wins.
- Text under the pointer wins over a picture where that text can be selected or edited (the PDF text layer; Word text in front of a picture).

**The selected picture**
- It gets an outline and 8 handles. Corner handles keep the shape (Shift resizes freely); edge handles move one side.
- A small toolbar offers: Crop, Bring to front, Bring forward, Send backward, Send to back, Copy, Cut, Delete.
  - Icons always carry titles; text labels show when there is room.
  - A tool that `can` turns off is greyed out, with the `why` line as its title.

**Move**
- Drag to move. The arrow keys nudge by 1 pt (10 pt with Shift).
- Moving an `inline` picture makes it float in front of the text at the place it was dropped. Writers turn it into an anchored "in front of text" picture at that page position, like the v245 insert.
- Formats that can only hold pictures in the text flow (rtf, html, md, txt, tex) work differently: the picture moves to the paragraph boundary at the drop point (`at.kind:'flow'`, on its own line).

**Crop**
- Start it with the toolbar's Crop or a double-click; crop handles appear and the cut-away part shows dimmed.
- Enter, Esc or a click outside ends cropping. Reset clears the crop.

**Z-order**
- The four commands append ops.
- The editing layer shows the result: it lifts the overlapping pictures of that page, so the order on screen is right.

**Copy, Cut, Paste** (Ctrl+C / Ctrl+X / Ctrl+V and the toolbar)
- HMP keeps its own copy: the original bytes, the crop and the size. Pasting inside HMP never re-encodes.
- The system clipboard gets a PNG of the seen picture (`navigator.clipboard.write`). If the browser refuses, this is skipped without a message.
- Paste makes a NEW picture `pic:<n>` with the same image, crop and size. It goes 18 pt below and right of the original when that is on screen, otherwise in the middle of the view.
- Picture files pasted from other programs keep working as in v245.
- Copy and paste also work between documents opened one after another in the same tab.

**Other**
- Delete or Backspace removes the picture (an existing picture gets `deleted: true`).
- Undo, Redo, the "Edited — Save as…" chip and Revert all work as they do for text.
- Save As works with picture edits alone: no more "Add a picture first".
- Startup stays light: nothing loads until the first pointer press on a document view, and scanners run lazily, page by page.

## 4. Writers

Every writer entry point gets one more option, `edits = { pictures: ExistingEdit[] /* the 'img:' values */, zorder: ops[] }`:

| writer | entry point | family |
|---|---|---|
| zip packages | doc-picture.mjs `zipAddPictures(kind, rep, readOriginal, pictures, { parts, names, edits })` → doc-picture-xml.mjs `addPictures(kind, getPart, pictures, { …, edits })` → `visual-viewers/pic-edit/<kind>.mjs` `applyEdits(ctx)` | docx: core · pptx: slides · odf/odg: odf · hwpx: hwp |
| flat ODF | `addPicturesFlatOdf(xml, pictures, { edits })` (doc-picture-xml.mjs, core) → `pic-edit/odf.mjs` `applyEditsFlat({ xml, edits, added }) -> xml` | odf |
| PDF | `savePdfWithPictures(file, pictures, { …, edits })` (also `saveDviAsPdf` for new-picture crop) | pdf |
| text | `saveTextWithPictures(kind, text, pictures, { …, edits })` | flow |
| rebuild (doc, ppt, hwp, rtf) | `save(model, { pictures, edits })` / `saveChunks(model, { …, pictures, edits })` | flow: doc, rtf · slides: ppt · hwp: hwp |
| sheets | `saveSheetFile({ …, edits })` | sheet |

`pic-edit/<kind>.mjs` exports:

```
export async function applyEdits({ kind, getPart, setPart, names, parts, edits, added })
//   getPart(name) -> Promise<string | Uint8Array | null>   (the part as it is after text edits and new pictures)
//   setPart(name, stringOrBytes)
//   added = [{ key: 'pic:<n>', part, mark }]: where addPictures put each new picture
//           (mark = the format's own id: docx wp:docPr id, pptx p:cNvPr id, odf draw:name, hwpx hp:pic id)
```

**Rules for every writer**
- New-picture crop: every writer honours `pic.crop`:
  - DOCX / PPTX / XLSX: `a:srcRect`;
  - ODF: `fo:clip`;
  - HWPX: `hp:imgClip`;
  - PDF: a clip path;
  - RTF: `\piccropl` / `\piccropt` / `\piccropr` / `\piccropb`;
  - HTML / MD: an overflow-hidden wrapper;
  - TeX: `trim=…,clip`.
  - The crop builders for new pictures in doc-picture-xml.mjs (`dmlPicXml`, `odfFrameXml`) belong to the core. HWPX `hwpPicXml` belongs to hwp.
- Z ops: apply them in order to the drawing order of their page / slide / part:
  - `'front'`: drawn last.
    - DOCX: highest `relativeHeight` among the part's anchored pictures;
    - PPTX: end of `p:spTree`;
    - PDF: after all page content;
    - sheets: last anchor;
    - ODF: highest `draw:z-index`;
    - HWPX: highest `zOrder`.
  - `'back'`: drawn first, but never behind the page itself. DOCX keeps `behindDoc` as it was.
  - `{ above: id }`: right after `id`. `{ below: id }`: right before `id`.
  - Inline pictures cannot overlap: scanners give them `can.z: false`.
- Never re-encode an original picture. Resize, crop, move and z only change the placement (crop uses the format's own crop fields, or a clip in PDF).
- Delete removes the placement. Remove the image part only when nothing else uses it.
- If a writer cannot apply an edit, it throws a friendly error. Scanners should prevent this with `can`, so the UI never offers it.

## 5. Ownership (parallel work, one worktree per family)

- **core**:
  - doc-picture.mjs, doc-picture-dom.mjs, doc-picture-keys.mjs, doc-picture-image.mjs;
  - doc-edit.mjs, doc-rebuild-edit.mjs, doc-picture-xml.mjs;
  - pic-scan/index.mjs, pic-scan/docx.mjs, pic-edit/docx.mjs, the new clipboard module;
  - the page wiring;
  - office-region/docx-html.mjs and mount-docx-html.mjs (only what the Word-view scanner needs).
- **pdf**: pic-scan/pdf.mjs, rebuild/pdf/pdf-pictures.mjs (also `saveDviAsPdf`) and the PDF helpers it needs, the PDF viewer files when needed.
- **hwp**: pic-scan/hwp.mjs, pic-edit/hwpx.mjs, rebuild/hwp/*, the office-region hwp* / hwpx* renderers.
- **slides**: pic-scan/slides.mjs, pic-edit/pptx.mjs, rebuild/ppt/*, office-region mount-pptx-pages-dev2.mjs, pptx-page-renderer.mjs, slide-objects.mjs.
- **sheet**: the picture parts of sheet-picture-edit.mjs, sheet-pictures.mjs, sheet-save-xlsx.mjs, sheet-save-ods.mjs and sheet-view.mjs.
- **odf**: pic-scan/odf.mjs, pic-edit/odf.mjs, the flat-ODF edits, the ODF views (odf-region.mjs and friends).
- **flow**: pic-scan/flow.mjs, rebuild/doc/*, rebuild/rtf/*, rebuild/text/text-pictures.mjs, the legacy DOC, RTF, HTML, Markdown and TeX views.

Tests:
- Each family uses its own files: node tests, plus `test-pic-edit-<family>.py` for the browser.
- Each family adds its entries to tools/ci/tests.json; conflicts there are resolved at merge by keeping both.
- Fixtures are made by the tests (synthetic). Private files must never be copied into the repo.

## 6. Clarifications (v1.1, from the first family reports)

1. `applyEdits` ctx:
   - `getPart(name)` gives the part as it is now, as a string or bytes.
   - `setPart(name, data)` takes a string or bytes.
   - `removePart(name)` deletes a part from the output, for example an image nothing uses any more.
   - `names` lists every part of the package, including the `_rels/*.rels` files.
2. Errors: writers and pic-edit modules throw errors with `friendly: true` and a plain message. Every caller shows that message unchanged.
   - Do not rely on `instanceof`: the `?v` cache tags can load a module twice.
3. Every new picture handed to a writer carries `key: 'pic:<n>'` and its `crop`. rebuild/common/pictures.mjs `normalizePictures` keeps both fields, and `withPictures` has an `{ always }` option for saves with edits but no new pictures. The flow family did this; the file now belongs to flow, and the core does not edit it.
4. `Existing.hide?(on) -> Promise | void` is optional.
   - A view that can redraw its page without some pictures provides it: slides, HWP, ODF.
   - When `hide` exists, the UI calls it to take the original away while the picture is being edited, and to put it back. Only views without `hide` and without `el` get the flat `cover`.
5. `at` is present whenever the top-left corner of an existing picture changed: on a move, and on a resize from the left or top edge.
6. A moved existing picture stays on its own page, unless the scanner sets `can.movePage: true`. The writer must then support `at.page !== ref.page`.
7. Sheets: an Existing record from the sheet scanner also carries `at = { kind: 'cell', sheet, row, col, dx, dy }`. That is the anchor cell plus a pt offset, the same shape as the grid adapter's `locate()`.
   - `x` and `y` are pt from the top-left of the sheet's cell area at 100%; `page` is the sheet index.
   - The UI places sheet pictures with `boxRect(Existing.at, width, height)`.
   - Ids: xlsx `"<sheet>|<drawing part>|<anchor index>"`, ods/fods `"<sheet>|<frame ordinal>"`.
8. `img:<id>.ref` must copy `width`, `height` and `crop` from the scanner record. Writers find a resize or a crop by comparing the edit with `ref`; a move is shown by `at` being present.
9. The zip writer behind the zip editors (doc-edit-zip.mjs `writePatched`, core) must be able to leave a part out, so that `removePart` really drops unused media. Until then, families replace an orphaned image with a 1x1 picture.
10. A z command on an existing picture also writes its `img:<id>` entry, if there is none yet. The entry has `ref` copied and nothing else changed, so every writer sees that picture's own crop and box.
11. The PDF writer gets `{ …, edits, password }`, where `password` is the one the user gave when opening, and `ctx.file` is the open PDF's File or Blob. The PDF writer refuses existing-picture edits together with text edits, with this friendly line: "Changes to the text and changes to existing pictures cannot be saved together in a PDF yet. Save the text first, then change the pictures." The UI shows that line as it is.
12. No second copies of helpers:
    - doc-picture-dom.mjs (core) exports `scrollerOf` and the page-list helper; scanners import them.
    - pic-scan/pdf.mjs (pdf) exports its pdf.js page walker; the flow family's DOC route for pdf.js pages uses it.
13. Big files: a view that draws pictures must not stop at a size cap. Decks and documents of any size open lazily, page by page, with bounded memory (the huge-file rule). This applies to the PPT slide view (slides) and the DOC page view (flow).
14. Part removal is `removePart(name)` in the applyEdits ctx. There is no `setPart(name, null)` alias.
15. Flat ODF `applyEditsFlat({ xml, edits, added })` is synchronous and returns the XML string. An `added` entry is `{ key, part, mark }`, where `mark` is what the family uses to find the new picture: hwpx = the `hp:pic` id, odf = the `draw:name`.
16. Office Art (escher) records have one shared reader, visual-viewers/rebuild/common/officeart.mjs, owned by the slides family. It covers the record walk, shape properties, anchors, and the BStore with random-access BLIP fetch. Both PowerPoint .ppt and Word .doc floating pictures use it.
17. A view that draws its pages in parts (the lazy DOC view) fires a bubbling `hmp-doc-pages` event from its root whenever parts load; the picture layer scans again shortly after (any lazy view may fire it). Page numbers (`index`, `at.page`, `Existing.page`) need not be consecutive (the DOC view uses `part*1000 + n`): the core only ever compares them for equality or order, and turns them into a position in the page list when it needs a share of the document.
18. A scanner record may carry `overText: true`: the picture is drawn in front of the text under it (a sheet's pictures over cells, an in-front floating picture). A click on such a picture selects it even when a glyph is under the pointer. Without the flag the glyph wins, as before (for example the invisible text over a scanned PDF page). Records that are inline, or drawn behind the text, never set it.
19. Huge parts, streaming: the applyEdits ctx also has `partChunks(name)` (an async iterable of Uint8Array: the part as it is now, in pieces) and `setPartStream(name, fn)` (`fn()` returns an async iterable of Uint8Array: the replacement, deflated as it is written). A writer for a part that can be hundreds of MB should read with `partChunks` and write with `setPartStream` instead of `getPart` / `setPart`. `getPart` of a part that was replaced by a stream collects it. The zip callers pass the source of the chunks (`entryChunks` of doc-edit-zip.mjs); a caller without one gets the whole part as one piece.
20. A pasted copy of an inline picture carries `at.inline: true` (the clipboard entry remembers `src`: 'inline' or 'floating'). A writer that knows inline placement puts such a picture inline into the paragraph at the paste point, not as a floating anchor at x/y; a copy keeps the kind of its original. A writer that cannot place inline pictures ignores the flag.
