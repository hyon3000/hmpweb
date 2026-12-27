# In-page imports that get the page's own copy of a module.
#
# The page loads every module with the ?v tag that tools/version-assets.mjs wrote at the last release, and
# test-module-query.cjs keeps that to one tag per module. A test that runs import('./x.mjs?v=0') (or './x.mjs') inside
# the page gets a SECOND copy of x.mjs with its own state as soon as a release has tagged x.mjs, and then checks a copy
# the page never uses. Paint's browser tests broke this way when v247 tagged Paint's modules.
#
# install(driver) sends every script the driver runs through page_tags(), which gives each quoted path of a page module
# the tag the page itself uses (read once with `node test-module-query.cjs --tags`). Without node nothing is changed.
import json, os, re, shutil, subprocess

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_SPEC = re.compile(r'''(["'`])((?:\.{0,2}/)?[A-Za-z0-9_\-./]+?\.(?:m?js|css|wasm))(\?v=[A-Za-z0-9_.]+)?\1''')
_tags = None


def tags():
    global _tags
    if _tags is None:
        _tags = {}
        node = shutil.which('node')
        if node:
            try:
                out = subprocess.run([node, os.path.join(ROOT, 'test-module-query.cjs'), '--tags'], cwd=ROOT,
                                     capture_output=True, text=True, timeout=120).stdout
                _tags = json.loads(out or '{}')
            except (OSError, ValueError, subprocess.SubprocessError):
                _tags = {}
    return _tags


def page_tags(script):
    """The script with every quoted page-module path (relative to the page, or from /) carrying the page's tag."""
    if not isinstance(script, str) or '.' not in script:
        return script
    known = tags()

    def fix(m):
        quote, spec, query = m.group(1), m.group(2), m.group(3) or ''
        key = os.path.normpath(spec[1:] if spec.startswith('/') else spec)
        if key.startswith('..') or key not in known or known[key] == query:
            return m.group(0)
        return quote + spec + known[key] + quote

    return _SPEC.sub(fix, script)


def install(driver):
    """Send every script this driver runs, and every string argument (some tests pass module code that the page runs as an
    inline module script), through page_tags(); returns the driver."""
    run, run_async = driver.execute_script, driver.execute_async_script
    fix = lambda args: [page_tags(a) if isinstance(a, str) else a for a in args]
    driver.execute_script = lambda script, *args: run(page_tags(script), *fix(args))
    driver.execute_async_script = lambda script, *args: run_async(page_tags(script), *fix(args))
    return driver
