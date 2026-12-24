# gcode-vg: the G-code preview engine (libvgcode, WebAssembly + WebGL2)

This folder holds the engine behind the G-code viewer's OrcaSlicer-style preview: layer range, move-by-move playback, colours by feature type,
speed, height, width, fan, temperature, flow, layer time, tool and colour change, option markers (travel, retract, seam ...), and the estimated times.

## Source and licence

- **Upstream:** PrusaSlicer's **libvgcode**, version **2.9.8** (tag `version_2.9.8`, commit `ca1c257086565d7260d933e7258591ba7bdbf04e`),
  https://github.com/prusa3d/PrusaSlicer/tree/version_2.9.8/src/libvgcode . Copyright (c) Prusa Research.
- **Licence: GNU Affero General Public License v3.0 or later (AGPL-3.0-or-later).** Full text: [LICENSE](LICENSE) (PrusaSlicer's own licence file).
  The corresponding source of the compiled `vg.wasm` / `vg.mjs` is **this folder**: `libvgcode/` (the library, with our patches applied),
  `vg-shim.cpp` (our C wrapper), the build script `build-vgcode-wasm.py` at the repository root, and `patches/libvgcode-2.9.8-hmp.patch` (our changes as a diff).
  Anyone who receives the viewer may copy, change and redistribute these files under the same licence.
- The engine is loaded only when a G-code / NC file is opened, only through [`vg-api.mjs`](vg-api.mjs); HMP's other code does not link against it
  (CONTRIBUTING.md rule 5). If the build is missing or WebGL2 is unavailable `createGcodeRenderer()` returns `null` and the viewer falls back to the old renderer.
- Emscripten's runtime glue in `vg.mjs` is MIT / UIUC (Emscripten contributors). The glad OpenGL ES loader inside `libvgcode/glad/` is public domain / MIT-style (see its headers).
- Recorded in [../../THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md) and [../THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).

**For the UI: the "Source and licence" link in the viewer must point to `visual-viewers/gcode-vg/README.md`** (this file; it links the source, the patch and the licence).

## What we changed (`patches/libvgcode-2.9.8-hmp.patch`, already applied to `libvgcode/`)

1. `src/ViewerImpl.cpp`: in the OpenGL ES path `load()` and `update_heights_widths()` pass `std::vector<Vec4>` where `TextureData::set_positions` / `set_heights_widths_angles` take `Vec3`; the data are converted (2 places).
2. `src/OpenGLUtils.cpp`: `gladLoaderLoadGLES2()` needs `dlopen`, which does not exist in WebAssembly; it is replaced by `gladLoadGLES2(eglGetProcAddress)` (Emscripten's EGL loader), and the unload call is removed.

Not vendored: the desktop-GL glad files, the CMake project, tests. `VGCODE_ENABLE_COG_AND_TOOL_MARKERS` stays off (the UI draws its own nozzle marker).
Everything else is byte-identical to the upstream tag (`diff -r` against `git archive version_2.9.8 src/libvgcode`, apart from the omitted files).

## HMP's own files (MIT OR Beerware)

- `vg-shim.cpp`: flat C API over `libvgcode::Viewer`. It also inserts libvgcode's required "phantom" start vertex before every new path (type or role change), exactly as PrusaSlicer's own converter does, because
  libvgcode draws the line vertex[i] -> vertex[i+1] only when both have the same type and role. **So `vertexCount` is larger than the number of rows given to `load()`**; use `vertexAt(id).line` to map back to G-code lines.
  It also widens the visible move range again when a role is shown (upstream only does that for options).
- `vg-api.mjs`: the JS API (the only thing the UI imports). Test: `test-gcode-vg.py` (+ `tests/gcode-vg-harness.html`).

## Rebuild

```
python3.12 build-vgcode-wasm.py        # from the repository root; emsdk at ~/build/emsdk (or $EMSDK); emscripten itself needs Python >= 3.10
```
Outputs `vg.mjs` and `vg.wasm` here (committed). Flags: `-O3 -DNDEBUG -DENABLE_OPENGL_ES -sMODULARIZE -sEXPORT_ES6 -sALLOW_MEMORY_GROWTH -sMIN/MAX_WEBGL_VERSION=2 -sFILESYSTEM=0 -fexceptions -lEGL -lGLESv2`. No object files are kept.
To check the patch: `cd <git archive of version_2.9.8 src/libvgcode> && patch -p1 < patches/libvgcode-2.9.8-hmp.patch`.

## API (vg-api.mjs)

`createGcodeRenderer(canvas, { wasmUrl })` -> renderer or `null` (no WebGL2 / no wasm / fetch failed). It makes the WebGL2 context itself (depth, antialias, preserveDrawingBuffer).
`wasmUrl` defaults to `vg.wasm` beside the module; the wasm is compiled once per page and instantiated per renderer, so `dispose()` frees everything of that renderer (GL objects and wasm heap).

| Call | Meaning |
|---|---|
| `load(rows, {toolColors, colorPrintColors, spiralVase})` | rows: Float32Array, 16 floats per vertex (layout in `cad-assets/gcode-processor.mjs`); copied once into the wasm heap, no JS copy kept |
| `vertexCount`, `layerCount` | after load (`vertexCount` includes the phantom vertices, see above) |
| `setViewType(t)` | `feature height width speed actualSpeed fan temperature flow actualFlow layerTimeLinear layerTimeLog tool colorPrint` |
| `setLayers(a,b)`, `getLayers()` | 0-based, inclusive; also resets the move range to the full layer range |
| `setMoveRange(a,b)`, `getMoveRange()` | vertex ids; `{full, enabled, visible}` |
| `setRoleVisible/isRoleVisible/setRoleColor/roleColor(role)` | libvgcode role ids 0..14 |
| `setOption/option(name)` | `travels wipes retractions unretractions seams toolChanges colorChanges pausePrints customGCodes` |
| `setOptionColor(name,c)`, `optionColor(name)`, `setTravelColor(c)`, `resetColors()` | colours of the option lines/markers (extra) |
| `setTravelRadius(r, wipeR)`, `setTopLayerOnly(on)`, `setStealthTime(on)`, `setBackground(c, alpha)` | extras |
| `colorRange(type)` | `{min, max, colors, log}` of a numeric view type (palette colours; `colors` is the default 11-step blue-to-red ramp) |
| `roleTime(role)`, `travelTime()`, `layerTimes()`, `layerZ(i)`, `totalTime()`, `timeAt(id)` | seconds |
| `vertexAt(id)` | `{x,y,z,height,width,feed,fan,temp,role,type,tool,line,layer,time,colorId}` or `null`; `time` = seconds of that move |
| `render(view, proj)`, `resize(w,h)` | column-major 4x4 Float32Arrays; the UI owns the camera |
| `stats()` | `{cpuBytes, gpuBytes, heapBytes}` |
| `dispose()` | frees everything; later calls throw |
