#!/usr/bin/env python3.12
"""Synthetic huge diff for the viewer test: gen-big-diff.py OUT FILES PER_FILE_LINES  (20000 500 -> ~500 MB, 3 million changed lines)."""
import sys, random
n_files = int(sys.argv[2]); per = int(sys.argv[3]); rnd = random.Random(1)
pad = ' // ' + 'lorem ipsum dolor sit amet ' * 3
with open(sys.argv[1], 'w') as out:
    for i in range(n_files):
        p = f"src/mod{i // 100}/file{i}.c"
        out.write(f"diff --git a/{p} b/{p}\nindex 1234567..89abcde 100644\n--- a/{p}\n+++ b/{p}\n")
        ln = 1
        for h in range(per // 20):
            out.write(f"@@ -{ln},9 +{ln},9 @@ void fn{h}(int a)\n int x = 1;{pad}\n int y = 2;{pad}\n int z = 3;{pad}\n")
            for k in range(3): out.write(f"-  old line {i} {h} {k} value = {rnd.randint(0, 99999)};{pad}\n")
            for k in range(3): out.write(f"+  new line {i} {h} {k} value = {rnd.randint(0, 99999)}; changed{pad}\n")
            out.write(f" return x;{pad}\n }}{pad}\n\n")
            ln += 200
