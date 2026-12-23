# Headless Firefox test: every script / shell / command / config extension opens in a text-like viewer (no 'unsupported', no blank).
# Usage: python3.12 test-script-files.py     (needs selenium + geckodriver; serves the project on a local port)
# For each sample file: open through the #midi file input, report viewer kind (code:<language> | text | unsupported | other) and whether text is shown.
import sys, os, time, tempfile, subprocess, shutil
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
ROOT = os.path.dirname(os.path.abspath(__file__)); PORT = int(os.environ.get('PORT') or 0) or (lambda s: (s.bind(('127.0.0.1', 0)), s.getsockname()[1], s.close())[1])(__import__('socket').socket())   # a free port unless PORT is set: parallel runs never share a server
SH = '#!/bin/sh\n# demo\nset -e\nfor f in *.txt; do\n  echo "$f"\ndone\n'
BASH = '#!/usr/bin/env bash\n# demo\nname="world"\nif [ -n "$name" ]; then echo "hello $name"; fi\n'
S = {  # file name -> (content, expected language for the code viewer or None when plain text is fine)
 'a.sh': (SH, 'bash'), 'a.bash': (BASH, 'bash'), 'a.zsh': ('#!/bin/zsh\nautoload -U compinit\nprint hello\n', 'bash'),
 'a.ksh': ('#!/bin/ksh\nprint hello\n', 'bash'), 'a.csh': ('#!/bin/csh\nset x = 1\necho $x\n', 'bash'),
 'a.tcsh': ('#!/bin/tcsh\nsetenv A 1\necho $A\n', 'bash'), 'a.fish': ('#!/usr/bin/env fish\nset -x A 1\necho $A\n', 'bash'),
 'a.dash': ('#!/bin/dash\necho hi\n', 'bash'), 'a.ash': ('#!/bin/ash\necho hi\n', 'bash'),
 '.bashrc': ('# ~/.bashrc\nalias ll="ls -l"\nexport PATH="$HOME/bin:$PATH"\n', 'bash'), '.zshrc': ('# zshrc\nautoload -U compinit && compinit\n', 'bash'),
 '.profile': ('# profile\nexport EDITOR=vi\n', 'bash'), '.bash_profile': ('# bash_profile\n[ -f ~/.bashrc ] && . ~/.bashrc\n', 'bash'),
 'a.cmd': ('@echo off\nREM demo\n:: note\nset NAME=world\necho Hello %NAME%\ngoto :eof\n', 'batch'),
 'a.bat': ('@echo off\nrem demo\nset /a n=1+2\nif exist a.txt (echo yes) else (echo no)\n:end\n', 'batch'),
 'a.ps1': ('# demo\nparam([string]$Name = "world")\n<# block #>\nGet-ChildItem | ForEach-Object { Write-Host "Hello $Name $_" }\n', 'powershell'),
 'a.psm1': ('function Get-Demo {\n  param($x)\n  Write-Output $x\n}\nExport-ModuleMember -Function Get-Demo\n', 'powershell'),
 'a.psd1': ("@{\n  ModuleVersion = '1.0'\n  RootModule = 'a.psm1'\n}\n", 'powershell'),
 'a.vbs': ("' demo\nDim x\nx = 1\nSub Hi()\n  MsgBox \"hi\"\nEnd Sub\nHi\n", 'vbscript'),
 'a.vbe': ("' demo\nDim x\nx = 2\nWScript.Echo x\n", 'vbscript'),
 'a.wsf': ('<job id="a">\n <script language="VBScript">\n  WScript.Echo "hi"\n </script>\n</job>\n', None),
 'a.wsh': ('[ScriptFile]\nPath=C:\\a.vbs\n[Options]\nTimeout=0\n', None),
 'a.js': ('// demo\nconst a = 1;\nconsole.log(a);\n', 'javascript'), 'a.jse': ('// demo\nvar a = 1;\nWScript.Echo(a);\n', None),
 'a.mjs': ('import fs from "fs";\nexport const a = 1;\n', 'javascript'), 'a.cjs': ('const a = require("a");\nmodule.exports = a;\n', 'javascript'),
 'a.ts': ('// demo\nlet a: number = 1;\ninterface X { y: string }\n', 'typescript'),
 'a.py': ('#!/usr/bin/env python3\n# demo\ndef f(x):\n    return x + 1\nprint(f(1))\n', 'python'),
 'a.pl': ('#!/usr/bin/perl\nuse strict;\nmy $x = 1; # demo\nprint "hi $x\\n";\n', 'perl'),
 'a.pm': ('package A;\nuse strict;\nsub new { my $c = shift; return bless {}, $c; }\n1;\n', 'perl'),
 'a.rb': ('# demo\nclass A\n  def f(x)\n    x + 1\n  end\nend\n', 'ruby'), 'a.php': ('<?php\n// demo\nfunction f($x) { return $x + 1; }\necho f(1);\n', 'php'),
 'a.lua': ('-- demo\nlocal function f(x)\n  return x + 1\nend\nprint(f(1))\n', 'lua'),
 'a.awk': ('#!/usr/bin/awk -f\nBEGIN { FS = ":" }\n{ print $1 }\n', 'awk'), 'a.sed': ('#!/bin/sed -f\ns/foo/bar/g\n/^#/d\n', 'awk'),
 'a.tcl': ('#!/usr/bin/tclsh\nproc hi {x} {\n  puts "hi $x"\n}\nhi world\n', 'tcl'),
 'a.r': ('# demo\nf <- function(x) {\n  x + 1\n}\nprint(f(1))\n', 'r'), 'a.jl': ('# demo\nfunction f(x)\n    return x + 1\nend\nprintln(f(1))\n', 'julia'),
 'a.groovy': ('// demo\ndef f(x) { x + 1 }\nprintln f(1)\n', 'groovy'), 'a.gradle': ("plugins {\n  id 'java'\n}\ndependencies {\n  implementation 'a:b:1'\n}\n", 'groovy'),
 'a.kts': ('plugins {\n  kotlin("jvm")\n}\nval a = 1\n', 'kotlin'), 'a.scala': ('// demo\nobject A {\n  def main(args: Array[String]): Unit = println("hi")\n}\n', 'scala'),
 'a.swift': ('// demo\nlet a = 1\nfunc f(_ x: Int) -> Int { return x + 1 }\n', 'swift'), 'a.go': ('package main\n\nimport "fmt"\n\nfunc main() {\n\tfmt.Println("hi")\n}\n', 'go'),
 'a.rs': ('// demo\nfn main() {\n    let a = 1;\n    println!("{}", a);\n}\n', 'rust'),
 'a.ahk': ('; demo\n#Persistent\nMsgBox, Hello\nF1::Send, hi\n', 'autohotkey'), 'a.au3': ('; demo\n#include <MsgBoxConstants.au3>\nMsgBox($MB_OK, "t", "hi")\n', 'autohotkey'),
 'a.applescript': ('-- demo\ntell application "Finder"\n  activate\nend tell\n', 'applescript'), 'a.scpt': ('-- demo\nset a to 1\ndisplay dialog a\n', None),
 'a.command': ('#!/bin/bash\ncd "$(dirname "$0")"\necho hi\n', 'bash'), 'a.tool': ('#!/bin/sh\necho tool\n', None), 'a.run': ('#!/bin/sh\necho run\n', None),
 'a.reg': ('Windows Registry Editor Version 5.00\n\n; demo\n[HKEY_CURRENT_USER\\Software\\Demo]\n"Name"="value"\n"Num"=dword:00000001\n', 'ini'),
 'a.inf': ('[Version]\nSignature="$Windows NT$"\n; demo\n[Strings]\nName="Demo"\n', 'ini'),
 'a.hta': ('<html><head><HTA:APPLICATION ID="a"/></head><body><script>alert(1)</script></body></html>\n', None),
 'a.vba': ('Attribute VB_Name = "Module1"\n\' demo\nSub Hi()\n  MsgBox "hi"\nEnd Sub\n', 'vbscript'),
 'a.bas': ('Attribute VB_Name = "Module1"\n\' demo\nOption Explicit\nFunction F(x)\n  F = x + 1\nEnd Function\n', 'vbscript'),
 'a.cls': ('VERSION 1.0 CLASS\nBEGIN\n  MultiUse = -1\nEND\nAttribute VB_Name = "C"\nPublic x As Long\n', None),
 'a.frm': ('VERSION 5.00\nBegin VB.Form Form1\n  Caption = "x"\nEnd\nAttribute VB_Name = "Form1"\n', 'vbscript'),
 'Makefile': ('CC=gcc\nall: a.o\n\t$(CC) -o a a.o\n# demo\n', None), 'makefile': ('all:\n\techo hi\n', None), 'a.mk': ('A=1\nall:\n\techo $(A)\n', None),
 'a.cmake': ('cmake_minimum_required(VERSION 3.10)\nproject(a)\nadd_executable(a a.c)\n', None), 'CMakeLists.txt': ('project(a)\n', None),
 'Dockerfile': ('FROM alpine\nRUN echo hi\nCMD ["sh"]\n', None),
 'a.service': ('[Unit]\nDescription=Demo\n[Service]\nExecStart=/bin/true\n[Install]\nWantedBy=multi-user.target\n', None),
 'a.desktop': ('[Desktop Entry]\nType=Application\nName=Demo\nExec=demo\n', None),
 'a.conf': ('# demo\nlisten 80;\nname = value\n', None), 'a.cfg': ('[main]\nname = value\n', None), 'a.ini': ('[main]\n; demo\nname=value\n', None),
 'a.toml': ('# demo\n[pkg]\nname = "a"\nver = 1\n', None), 'a.env': ('# demo\nA=1\nB="two"\n', None), '.env': ('A=1\nB=2\n', None),
 # no / unknown extension, recognised by the first line
 'deploy': ('#!/bin/sh\necho deploy\nexit 0\n', 'bash'), 'build_it': ('#!/usr/bin/env bash\nset -e\necho build\n', 'bash'),
 'runme.xyz': ('#!/bin/bash\necho unknown extension\n', 'bash'), 'tool.py3x': ('#!/usr/bin/env python3\nprint(1)\n', 'python'),
 'plainnote': ('just some text\nwithout a shebang\n', None),
}
# One representative sample per language of visual-viewers/code/languages.mjs (the single source), plus a routing check of EVERY extension below.
NODE = os.environ.get('NODE', '/home/a/build/emsdk/node/24.19.0_64bit/bin/node')
import json
LANGS = json.loads(subprocess.check_output([NODE, '-e', "import('./visual-viewers/code/languages.mjs?v=226').then(m=>console.log(JSON.stringify(Object.fromEntries(Object.entries(m.languages).map(([k,c])=>[k,c.ext])))))"], cwd=ROOT))
have = {n.rsplit('.', 1)[-1] for n in S}
for lang, exts in LANGS.items():
    if lang in ('batch', 'powershell', 'vbscript', 'ini'): continue
    e = next((x for x in exts if x not in have and ('.' not in x)), None)
    if e and not any(S[n][1] == lang for n in S): S['sample.' + e] = ('first line of %s\nreal text 42 "quoted"\n' % lang, lang)
S['ws.ws'] = (' \t \n\t  x note\n', 'whitespace'); S['bf.bf'] = ('Hello ++[>+<-]>. note\n', 'brainfuck')
tmp = tempfile.mkdtemp(prefix='sf'); paths = {}
for n, (c, _) in S.items():
    d0 = os.path.join(tmp, n.replace('.', '_').strip('_') or 'x'); os.makedirs(d0, exist_ok=True)
    p = os.path.join(d0, n); open(p, 'w', newline='\n').write(c); paths[n] = p
srv = subprocess.Popen(['taskset', '-c', '0-15', 'nice', '-n', '10', 'python3.12', '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.2)
prof = tempfile.mkdtemp(prefix='sfff'); o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(prof)
d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
PROBE = """
const q=s=>document.querySelector(s);
const sel=q('select[aria-label="Programming language"]');
if(sel){const t=q('section div[data-row]');return ['code:'+sel.value,(t?t.parentElement.innerText.length:0)];}
const ta=q('textarea.hde-text');if(ta||q('.hnp-menubar'))return ['text',ta?ta.value.length:0];
const bt=document.body.innerText;
if(/can.t be opened|cannot be opened|can.t open/i.test(bt))return ['unsupported',0];
return ['other',0];
"""
rows = []; bad = []
BIG = os.path.join(tmp, 'huge.bf'); 
with open(BIG, 'w') as fh:
    chunk = '+-<>[].,' * 131072
    for _ in range(50): fh.write(chunk)      # 50 MB on ONE line
S['huge.bf'] = ('', 'brainfuck'); paths['huge.bf'] = BIG
try:
    d.set_window_size(1280, 800)
    # routing + picker check for every extension of every language (fast, in one page)
    d.get('http://127.0.0.1:%d/index_dev.html' % PORT); time.sleep(3)
    d.set_script_timeout(600)
    allext = [(e, l) for l, es in LANGS.items() for e in es]
    res = d.execute_async_script('''const done=arguments[arguments.length-1],list=arguments[0];(async()=>{const out=[];const acc=document.getElementById('midi').accept.toLowerCase().split(',');const L=await import('./visual-viewers/code/languages.mjs?v=226');
      for(const [e,l] of list){const f=new File(['x\\n'],'a.'+e);const r=await hmpRoute(f);out.push([e,l,r.kind,r.ext,acc.includes('.'+e),L.languageFor('a.'+e)]);}done(out)})()''', allext)
    # G-code (gcode gco gc g nc ngc tap cnc mpf ncc cam eia min anc) is drawn as a toolpath by the CAD viewer (canonical ext 'gcode'); it keeps its code-viewer language for the 'no moves to draw' text fallback.
    badr = [x for x in res if not ((x[2] == 'document' and x[3] == x[0] or x[1] == 'gcode' and x[2] == 'cad' and x[3] == 'gcode') and x[4] and x[5] == x[1])]
    print(('ok   ' if not badr else 'FAIL ') + 'routing/picker/language for all %d code extensions %s' % (len(res), badr[:8]))
    if badr: bad.append('routing')
    for n, (c, want) in S.items():
        d.get('http://127.0.0.1:%d/index_dev.html' % PORT); time.sleep(2)
        d.find_element('id', 'midi').send_keys(paths[n])
        kind, size = 'other', 0
        for _ in range(60 if n == 'huge.bf' else 16):
            time.sleep(0.5); kind, size = d.execute_script(PROBE)
            if kind != 'other' and size: break
        ok = kind != 'unsupported' and (kind != 'other' or n == 'a.desktop') and (size > 0 or n == 'a.desktop')
        if want and ok and kind != 'code:' + want: ok = False
        rows.append((n, kind, size, ok)); print(('ok   ' if ok else 'FAIL ') + '%-16s -> %s (%d chars)%s' % (n, kind, size, '' if not want else '   expected code:' + want), flush=True)
        if not ok: bad.append(n)
finally:
    d.quit(); srv.terminate(); shutil.rmtree(tmp, ignore_errors=True); shutil.rmtree(prof, ignore_errors=True)
print('\n%d files, %d failed: %s' % (len(rows), len(bad), ' '.join(bad)))
sys.exit(1 if bad else 0)
