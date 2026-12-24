#!/usr/bin/env python3
"""Build the G-code preview engine: PrusaSlicer's libvgcode 2.9.8 (AGPL-3.0-or-later, patched) + vg-shim.cpp -> WebAssembly + WebGL2.
Writes visual-viewers/gcode-vg/vg.mjs and vg.wasm (committed build outputs; fetched at run time by vg-api.mjs).
Needs emsdk (default ~/build/emsdk, or $EMSDK) and python >= 3.10 for emscripten itself. Run:  python3.12 build-vgcode-wasm.py
Sources: visual-viewers/gcode-vg/ (see README.md there). Object files go to a temp folder; nothing but vg.mjs/vg.wasm is written to the repo."""
import pathlib, subprocess, os, sys, shutil, tempfile, glob
p = pathlib.Path(__file__).resolve().parent
d = p / 'visual-viewers' / 'gcode-vg'
emsdk = pathlib.Path(os.environ.get('EMSDK') or pathlib.Path.home() / 'build/emsdk')
em = emsdk / 'upstream/emscripten/em++'
if not em.exists(): raise SystemExit('em++ not found under ' + str(emsdk))
env = dict(os.environ)
py = sys.executable if sys.version_info >= (3, 10) else (shutil.which('python3.12') or shutil.which('python3.11') or shutil.which('python3.10'))
if not py: raise SystemExit('emscripten needs python >= 3.10')
env['EMSDK_PYTHON'] = py
nodes = sorted(glob.glob(str(emsdk / 'node/*/bin/node')))
if nodes: env['EMSDK_NODE'] = nodes[-1]
env['PATH'] = str(emsdk / 'upstream/emscripten') + os.pathsep + str(emsdk / 'upstream/bin') + os.pathsep + env['PATH']
lib = d / 'libvgcode'
cpp = sorted(str(f) for f in (lib / 'src').glob('*.cpp'))
cpp.append(str(d / 'vg-shim.cpp'))
common = ['-O3', '-std=c++17', '-DNDEBUG', '-DENABLE_OPENGL_ES', '-fexceptions',
          '-I' + str(lib / 'glad/include'), '-I' + str(lib), '-I' + str(lib / 'include'), '-I' + str(lib / 'src'), '-I' + str(d)]
with tempfile.TemporaryDirectory(prefix='vgbuild') as t:
    objs = []
    for i, f in enumerate(cpp + [str(lib / 'glad/src/gles2.c')]):
        o = os.path.join(t, '%02d.o' % i)
        subprocess.run([str(em)] + common + ['-c', f, '-o', o], check=True, env=env, cwd=t)
        objs.append(o)
    link = ['-O3', '-sMODULARIZE=1', '-sEXPORT_ES6=1', '-sEXPORT_NAME=createVgModule', '-sALLOW_MEMORY_GROWTH=1', '-sMAX_WEBGL_VERSION=2', '-sMIN_WEBGL_VERSION=2',
            '-sFILESYSTEM=0', '-sENVIRONMENT=web,worker', '-sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPF32,HEAPU32,GL,UTF8ToString,wasmMemory',
            '-sEXPORTED_FUNCTIONS=_malloc,_free', '-sSTACK_SIZE=1048576', '-fexceptions', '-lEGL', '-lGLESv2']
    out = d / 'vg.mjs'
    subprocess.run([str(em)] + link + objs + ['-o', str(out)], check=True, env=env, cwd=t)
for n in ('vg.mjs', 'vg.wasm'): print(n, (d / n).stat().st_size, 'bytes')
