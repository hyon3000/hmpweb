. "$(dirname "$0")/common.sh"
for f in HMP-windows-x64.exe hmp-web-linux-x64; do [ -f "$BIN/$f" ] || { echo "bin/$f missing. Run: make all install-bin" >&2; exit 1; }; done
[ -x "$BIN/hmp-web-linux-x64" ] || { echo "bin/hmp-web-linux-x64 is not executable" >&2; exit 1; }
(cd "$BIN" && sha256sum -c SHA256SUMS) || { echo "bin/ is stale. Run: make install-bin" >&2; exit 1; }
