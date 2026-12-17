#!/usr/bin/env python3
"""Build the lossy WebP (VP8) WASM kernel (hmp-vp8-kernel.c) in a scalar and a SIMD128 flavour.
Needs clang with the wasm32 target and wasm-ld (emsdk upstream: ~/build/emsdk/upstream/bin).
Writes visual-viewers/hmp-vp8-{scalar,simd}.wasm and refreshes the inlined copy in visual-viewers/hmp-vp8-wasm.js."""
import pathlib, subprocess, shutil, base64, re, os
p=pathlib.Path(__file__).resolve().parent
clang=shutil.which('clang') or str(pathlib.Path.home()/'build/emsdk/upstream/bin/clang')
if not os.path.exists(clang): raise SystemExit('clang not found')
vv=p/'visual-viewers'
b={}
for name,flag in [('scalar','-mno-simd128'),('simd','-msimd128')]:
 out=vv/f'hmp-vp8-{name}.wasm'
 cmd=[clang,'--target=wasm32','-O3','-nostdlib','-ffreestanding','-mbulk-memory','-mnontrapping-fptoint',flag,
  '-Wl,--no-entry','-Wl,--export-memory','-Wl,--strip-all','-Wl,--initial-memory=8388608','-Wl,--max-memory=8388608','-Wl,-z,stack-size=65536',
  '-o',str(out),str(p/'hmp-vp8-kernel.c')]
 subprocess.run(cmd,check=True)
 b[name]=base64.b64encode(out.read_bytes()).decode()
 print(name,out.stat().st_size,'bytes')
js=vv/'hmp-vp8-wasm.js'
s=js.read_text()
s,n=re.subn(r'const KERNELS=\{[^\n]*\};',lambda m:'const KERNELS={"scalar":"%s","simd":"%s"};'%(b['scalar'],b['simd']),s,count=1)
if n!=1: raise SystemExit('Missing KERNELS placeholder in hmp-vp8-wasm.js')
js.write_text(s)
