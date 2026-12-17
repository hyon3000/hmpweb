#!/usr/bin/env python3
"""Build the raster WASM kernel (hmp-raster-kernel.c) in a scalar and a SIMD128 flavour.
Needs clang with the wasm32 target and wasm-ld (emsdk upstream: ~/build/emsdk/upstream/bin).
Writes visual-viewers/hmp-raster-{scalar,simd}.wasm and refreshes the inlined copy in visual-viewers/hmp-raster-wasm.js
(inlined so file:// pages and workers need no extra request; the .wasm files are the reviewable build outputs)."""
import pathlib, subprocess, shutil, base64, re, sys, os
p=pathlib.Path(__file__).resolve().parent
clang=shutil.which('clang') or str(pathlib.Path.home()/'build/emsdk/upstream/bin/clang')
if not os.path.exists(clang): raise SystemExit('clang not found')
src=(p/'hmp-raster-kernel.c').read_text()
vv=p/'visual-viewers'
b={}
for name,flag in [('scalar','-mno-simd128'),('simd','-msimd128')]:
 out=vv/f'hmp-raster-{name}.wasm'
 cmd=[clang,'--target=wasm32','-O3','-nostdlib','-ffreestanding','-mbulk-memory','-mnontrapping-fptoint',flag,
  '-Wl,--no-entry','-Wl,--export-memory','-Wl,--strip-all','-Wl,--initial-memory=11534336','-Wl,--max-memory=11534336','-Wl,-z,stack-size=65536']
 cmd+=['-o',str(out),str(p/'hmp-raster-kernel.c')]
 subprocess.run(cmd,check=True)
 b[name]=base64.b64encode(out.read_bytes()).decode()
 print(name,out.stat().st_size,'bytes')
js=vv/'hmp-raster-wasm.js'
s=js.read_text()
s,n=re.subn(r'const KERNELS=\{[^\n]*\};','const KERNELS={"scalar":"%s","simd":"%s"};'%(b['scalar'],b['simd']),s,count=1)
if n!=1: raise SystemExit('Missing KERNELS placeholder in hmp-raster-wasm.js')
js.write_text(s)
