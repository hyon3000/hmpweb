# make windows | make linux | make all:  sh build.sh windows|linux
. "$(dirname "$0")/common.sh"
. "$(dirname "$0")/fetch-zig.sh"
# embed the HTML pages and the browser pin (the .html and .json files stay the source of truth)
emit() { { echo "/* generated from $2 */"; echo "static const unsigned char $1[] = {"; od -An -v -tu1 "$2" | sed 's/  */,/g; s/^,//; s/$/,/'; echo "0};"; } ; }
{ emit HMP_PAGE "$APP/file-types.html"; echo "#define HMP_PAGE_LEN (sizeof HMP_PAGE - 1)"; } > "$BUILD/hmp-page.h"
emit HMP_PAGE2 "$APP/get-browser.html" > "$BUILD/hmp-page2.h"
pin() { sed -n "s/.*\"$1\": *\"\{0,1\}\([^\",]*\)\"\{0,1\},\{0,1\}$/\1/p" "$ROOT/native_glue/shared/browser-pin.json"; }
{ echo "#define PIN_URL \"$(pin url)\""; echo "#define PIN_SHA \"$(pin sha256)\""; echo "#define PIN_SIZE $(pin size)LL"; } > "$BUILD/hmp-pin.h"
case "$1" in
  windows)
    ( cd "$APP" && "$ZIG" rc /nologo /fo "$BUILD/HMP.res" HMP.rc &&
      "$ZIG" cc -Os -s -target x86_64-windows-gnu -municode -Wl,--subsystem,windows -I "$BUILD" -o "$BUILD/HMP-windows-x64.exe" hmp-app.c "$BUILD/HMP.res" -lws2_32 -lshell32 -luser32 -ladvapi32 -lole32 ) || exit 1
    ls -l "$BUILD/HMP-windows-x64.exe"; file "$BUILD/HMP-windows-x64.exe" 2>/dev/null ;;
  linux)
    ( cd "$APP" && "$ZIG" cc -Os -s -target x86_64-linux-musl -static -I "$BUILD" -o "$BUILD/hmp-web-linux-x64" hmp-app.c ) || exit 1
    ls -l "$BUILD/hmp-web-linux-x64"; file "$BUILD/hmp-web-linux-x64" 2>/dev/null ;;
esac
