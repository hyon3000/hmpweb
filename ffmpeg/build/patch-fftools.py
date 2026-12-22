#!/usr/bin/env python3
# Applied after copying ffmpeg.wasm 0.12.10's fftools (which already carry the browser patches for ffmpeg.c/cmdutils.c) over FFmpeg 5.1.4:
# ffprobe.c is adapted the same way, and its duplicate globals are renamed because ffmpeg.c and ffprobe.c share one wasm module.
#  - ffprobe main() ends through exit_program() so Module.ret is set (exit_program records the code and abort()s)
import sys
p = sys.argv[1] + '/ffprobe.c'
s = open(p).read()
n = s.replace('const char program_name[] = "ffprobe";', 'const char program_name_probe[] = "ffprobe";', 1)
n = n.replace('const int program_birth_year = 2007;', 'const int program_birth_year_probe = 2007;', 1)
n = n.replace('    return ret < 0;\n}', '    exit_program(ret < 0);\n    return ret < 0;\n}', 1)
assert n != s
open(p, 'w').write(n)
