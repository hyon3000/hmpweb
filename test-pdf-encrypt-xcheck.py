#!/usr/bin/env python3.12
"""Independent cross-check of the PDF password writer: our output must open with the password (and only with it) in pypdf,
poppler (pdftotext) and Ghostscript. Run: taskset -c 0-15 nice -n 10 python3.12 test-pdf-encrypt-xcheck.py"""
import pathlib, shutil, subprocess, sys, tempfile
import pypdf
NODE = '/home/a/build/emsdk/node/24.19.0_64bit/bin/node'; root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-pdfenc-')); fails = []
def check(n, ok, i=''):
    print(('PASS ' if ok else 'FAIL ') + n, i); (not ok) and fails.append(n)
PW = 'pä55 wörd 한글'
(tmp / 'in.ps').write_text('%!PS\n/Helvetica findfont 24 scalefont setfont 72 700 moveto (ENCSECRET hello) show showpage\n/Helvetica findfont 24 scalefont setfont 72 700 moveto (PAGE TWO) show showpage\n')
subprocess.run(['gs', '-q', '-dNOPAUSE', '-dBATCH', '-sDEVICE=pdfwrite', '-dCompatibilityLevel=1.6', '-o', str(tmp / 'plain.pdf'), str(tmp / 'in.ps')], check=True)
r = subprocess.run([NODE, str(root / 'visual-viewers/password/tests/pdf-encrypt.test.mjs'), str(tmp / 'plain.pdf'), str(tmp)], capture_output=True, text=True)
print(r.stdout, end=''); check('node unit test (our writer -> our verifier, wrong password rejected)', r.returncode == 0, r.stderr[-300:])
e = tmp / 'enc.pdf'
rd = pypdf.PdfReader(str(e)); check('pypdf: file is encrypted', rd.is_encrypted)
check('pypdf: wrong password rejected', rd.decrypt('nope') == 0)
rd = pypdf.PdfReader(str(e)); check('pypdf: right password opens', rd.decrypt(PW) != 0 and 'ENCSECRET' in rd.pages[0].extract_text() and 'PAGE TWO' in rd.pages[1].extract_text())
o = subprocess.run(['pdftotext', '-upw', PW, str(e), '-'], capture_output=True, text=True); check('poppler: right password', 'ENCSECRET' in o.stdout and 'PAGE TWO' in o.stdout)
o = subprocess.run(['pdftotext', '-upw', 'bad', str(e), '-'], capture_output=True, text=True); check('poppler: wrong password rejected', o.returncode != 0 and 'ENCSECRET' not in o.stdout)
g = ['gs', '-q', '-dNOPAUSE', '-dBATCH', '-sDEVICE=txtwrite', '-o', '-']
o = subprocess.run(g + ['-sPDFPassword=' + PW, str(e)], capture_output=True, text=True); check('Ghostscript: right password', 'ENCSECRET' in o.stdout)
o = subprocess.run(g + ['-sPDFPassword=bad', str(e)], capture_output=True, text=True); check('Ghostscript: wrong password rejected', o.returncode != 0 and 'ENCSECRET' not in o.stdout)
shutil.rmtree(tmp, ignore_errors=True)
print('FAILED: ' + ', '.join(fails) if fails else 'ALL PASSED'); sys.exit(1 if fails else 0)
