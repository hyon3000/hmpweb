. "$(dirname "$0")/common.sh"
command -v node >/dev/null 2>&1 || { echo "Needs Node.js 20+ (only to regenerate the file-type snapshot)." >&2; exit 1; }
node "$ROOT/native_glue/scripts/filetypes.mjs"
