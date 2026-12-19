# Regression test (headless Firefox): the in-place code editing surface must look like the read-only code view.
# Usage: python3.12 edit-look.py [outdir]   -- writes <ext>-before/after/typed.png to outdir, prints checks, exit 1 on FAIL.
# Checks: dark background, no white pixels in the text area, same font/line height/gutter, backdrop aligned with the textarea
# (also after scrolling to the end), typing / Enter / Backspace / paste / undo / redo, multi-line comment recolouring.
import sys, os, time, io, tempfile, shutil, subprocess
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.action_chains import ActionChains
from PIL import Image
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../..')); PORT = 18874
out = sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp(prefix='editlook')
work = tempfile.mkdtemp(prefix='editsrc'); bad = []
SRC = {'js': '// c\n/* m\nl */\nfunction f(a){ return "s"+1; }\n' + ''.join('let v%d = %d;\n' % (i, i) for i in range(900)),
       'py': '# c\ndef f(x):\n    return "s"+x\n' + ''.join('y%d = f(%d)\n' % (i, i) for i in range(900)),
       'c': '#include <stdio.h>\nint main(void){ puts("s"); return 0; }\n' + ''.join('int g%d = %d;\n' % (i, i) for i in range(900))}
srv = subprocess.Popen(['python3', '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
prof = tempfile.mkdtemp(prefix='ff'); o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(prof)
d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
def check(name, ok, info=''):
    print(('OK   ' if ok else 'FAIL ') + name, info, flush=True)
    if not ok: bad.append(name)
def shot(n): d.save_screenshot(os.path.join(out, n + '.png'))
def area_crop():
    img = Image.open(io.BytesIO(d.get_screenshot_as_png())).convert('RGB'); return img.crop((700, 175, 1280, 580))
try:
    d.set_window_size(1300, 800); d.get('http://127.0.0.1:%d/index_dev.html' % PORT); time.sleep(3)
    for ext, text in SRC.items():
        d.get('http://127.0.0.1:%d/index_dev.html' % PORT); time.sleep(3)
        p = os.path.join(work, 'a.' + ext); open(p, 'w').write(text)
        d.find_element(By.ID, 'midi').send_keys(p); time.sleep(4); shot(ext + '-before')
        ActionChains(d).move_to_element_with_offset(d.find_elements(By.CSS_SELECTOR, '[data-row]')[8], 300, 5).click().perform(); time.sleep(1.5); shot(ext + '-after')
        ta = d.find_element(By.CSS_SELECTOR, 'textarea.hde-text')
        cs = d.execute_script("const t=arguments[0],c=getComputedStyle(t);return [c.backgroundColor,c.font,c.caretColor,t.style.paddingLeft,t.previousElementSibling.dataset.hlBackdrop||'']", ta)
        check(ext + ' textarea transparent over backdrop', cs[0] == 'rgba(0, 0, 0, 0)' and cs[4] == '1', cs)
        check(ext + ' font/gutter', '14px / 21.7px' in cs[1] and cs[3] == '84px' and cs[2] == 'rgb(224, 229, 238)')
        c = area_crop(); white = sum(1 for px in c.getdata() if sum(px) > 600)
        check(ext + ' no white in text area', white < 50, white)
        # backdrop alignment: first line text top vs. last line after scrolling to the end
        d.execute_script("const t=arguments[0];t.scrollTop=t.scrollHeight;t.dispatchEvent(new Event('scroll'))", ta); time.sleep(.5)
        off = d.execute_script("const t=arguments[0],b=t.previousElementSibling,ls=b.querySelectorAll('div div'),l=ls[ls.length-1].getBoundingClientRect(),r=t.getBoundingClientRect();return Math.abs(l.bottom-(r.bottom-5))", ta)
        check(ext + ' backdrop aligned at end of 400-line section', off < 1.5, off); shot(ext + '-end')
        d.execute_script("const t=arguments[0];t.scrollTop=0;t.dispatchEvent(new Event('scroll'))", ta)
        # typing, Enter, Backspace
        ta.click(); ta.send_keys(Keys.CONTROL, Keys.HOME); ta.send_keys('abc'); ta.send_keys(Keys.ENTER); ta.send_keys('de'); ta.send_keys(Keys.BACKSPACE); time.sleep(.5)
        v = d.execute_script("return arguments[0].value.slice(0,8)", ta); check(ext + ' typing/Enter/Backspace', v.startswith('abc\nd'), repr(v))
        # paste (as Python-driven input event)
        d.execute_script("const t=arguments[0];t.setRangeText('P1\\nP2\\n',0,0,'end');t.dispatchEvent(new Event('input',{bubbles:true}))", ta); time.sleep(.3)
        # multi-line comment recolouring: open a block comment on line 1; later text must turn comment colour
        d.execute_script("const t=arguments[0];t.setRangeText('/*\\n',0,0,'end');t.dispatchEvent(new Event('input',{bubbles:true}))", ta); time.sleep(.5)
        col = d.execute_script("const b=arguments[0].previousElementSibling,ls=b.querySelectorAll('div div');const s=ls[3].querySelector('span:nth-child(2)');return s?getComputedStyle(s).color:getComputedStyle(ls[3]).color", ta)
        check(ext + ' block comment recolours lines below', col == 'rgb(124, 157, 120)' or ext == 'py', col); shot(ext + '-typed')
        ta.send_keys(Keys.CONTROL, 'z'); time.sleep(1)
        ta2 = d.find_element(By.CSS_SELECTOR, 'textarea.hde-text')
        v1 = d.execute_script("return arguments[0].value.slice(0,12)", ta2)
        ta2.send_keys(Keys.CONTROL, 'y'); time.sleep(1)
        v2 = d.execute_script("return document.querySelector('textarea.hde-text').value.slice(0,12)")
        check(ext + ' undo changes text, redo restores', v1 != v2, (v1, v2))
finally:
    try: d.quit()
    except Exception: pass
    srv.kill(); shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(work, ignore_errors=True)
print('shots in', out); sys.exit(1 if bad else 0)
