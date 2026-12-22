. "$(dirname "$0")/common.sh"
bad=0
for f in "$ROOT"/native_glue/scripts/*.sh; do sh -n "$f" || bad=1; done
for p in native_glue/app/hmp-app.c native_glue/app/file-types.html native_glue/app/HMP.rc native_glue/app/hmp-open.js assets/icons/HMP.ico; do [ -e "$ROOT/$p" ] || { echo "missing: $p"; bad=1; }; done
command -v node >/dev/null 2>&1 && { node --check "$APP/hmp-open.js" || bad=1; node "$ROOT/native_glue/scripts/test-chooser.mjs" || bad=1; }
[ $bad = 0 ] && echo "check ok"; exit $bad
