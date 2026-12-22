# Makes sure a zig compiler is available (PATH, or downloaded once into native_glue/build/tools). Sets ZIG.
. "$(dirname "$0")/common.sh"
if command -v zig >/dev/null 2>&1; then ZIG=zig
elif [ -x "$ZIG_DIR/zig" ]; then ZIG=$ZIG_DIR/zig
else
  [ "$(uname -s)-$(uname -m)" = Linux-x86_64 ] || { echo "No compiler: install zig (https://ziglang.org/download/) or mingw-w64, then run make again." >&2; exit 1; }
  for t in curl tar sha256sum; do command -v $t >/dev/null 2>&1 || { echo "Missing tool: $t. Install it (sudo apt install $t) and run make again." >&2; exit 1; }; done
  echo "Downloading the zig compiler $ZIG_VER (build tool only, about 57 MB) from ziglang.org ..."
  mkdir -p "$BUILD/tools"
  curl -fsSL -o "$BUILD/tools/zig.tar.xz" "https://ziglang.org/download/$ZIG_VER/zig-x86_64-linux-$ZIG_VER.tar.xz" || { echo "Download failed. Check your internet connection and run make again." >&2; exit 1; }
  [ "$(sha256sum "$BUILD/tools/zig.tar.xz" | cut -d' ' -f1)" = "$ZIG_SHA" ] || { echo "Checksum of the zig download does not match the official one. Not using it." >&2; rm -f "$BUILD/tools/zig.tar.xz"; exit 1; }
  tar -C "$BUILD/tools" -xf "$BUILD/tools/zig.tar.xz" && rm -f "$BUILD/tools/zig.tar.xz"
  ZIG=$ZIG_DIR/zig
fi
