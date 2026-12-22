. "$(dirname "$0")/common.sh"
mkdir -p "$BIN"; n=0
for f in HMP-windows-x64.exe hmp-web-linux-x64; do
  [ -f "$BUILD/$f" ] || continue
  cp "$BUILD/$f" "$BIN/$f"; chmod 755 "$BIN/$f"; n=$((n+1)); echo "bin/$f"
done
[ $n -gt 0 ] || { echo "Nothing built yet. Run: make all" >&2; exit 1; }
(cd "$BIN" && sha256sum HMP-windows-x64.exe hmp-web-linux-x64 > SHA256SUMS)
echo "bin/SHA256SUMS refreshed"
