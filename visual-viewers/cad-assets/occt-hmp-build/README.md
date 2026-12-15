# Optional path-reader build (source only; not built in this environment)
Use occt-import-js tag 0.0.23, with the pinned OCCT submodule and its normal Emscripten build. Copy `hmp-step-path.cpp` to `occt-import-js/src/` (the upstream CMake glob includes it). Add these options to the Emscripten target, after its existing link options:

```
target_link_options (OcctImportJS PUBLIC -lworkerfs.js -sFORCE_FILESYSTEM=1 "-sEXPORTED_RUNTIME_METHODS=['FS']")
```

If the installed Emscripten version exports WORKERFS only through `FS.filesystems.WORKERFS`, the HMP worker also accepts that form. Build with the original project instructions; copy both resulting JS and WASM to `visual-viewers/cad-assets/occt/`. This path needs a dedicated worker, OPFS synchronous access handles, and the HMP binding. It avoids whole-file JS and C++ input buffers and JS mesh arrays, but OCCT still retains entity/shape/triangulation memory. It does not establish 1TB support. This source has NOT been compiled or browser-tested here; stock pinned runtime remains supported. No remote upload or server conversion is used.
