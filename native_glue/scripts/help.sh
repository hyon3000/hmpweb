cat <<'T'
HMP native apps (portable, no install; see native_glue/README.md)
  make help        this list
  make all         windows + linux (downloads the zig compiler once into native_glue/build/tools if none is installed)
  make windows     native_glue/build/HMP-windows-x64.exe
  make linux       native_glue/build/hmp-web-linux-x64
  make install-bin copy both to bin/ and refresh bin/SHA256SUMS (alias: publish)
  make check       sh -n on the scripts, sources present
  make bin-check   fail if bin/ files are missing, not executable, or stale
  make filetypes   regenerate the file-type snapshot (on demand only; needs node)
  make clean       empty native_glue/build   (distclean: same)
T
