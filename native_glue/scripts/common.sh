# sourced by the other scripts
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
BUILD=$ROOT/native_glue/build
BIN=$ROOT/bin
APP=$ROOT/native_glue/app
mkdir -p "$BUILD"
# zig is only a BUILD tool (downloaded from ziglang.org, sha256 pinned from https://ziglang.org/download/index.json, never committed)
ZIG_VER=0.17.1
ZIG_SHA=3581863e3cbcfd0fce0efc682ce7e9e93da96668a977791d356a26d2a7e9b17a
ZIG_DIR=$BUILD/tools/zig-x86_64-linux-$ZIG_VER
