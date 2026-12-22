#!/usr/bin/env bash
# CI only: several tests hard-code the author's machine paths for node and geckodriver. Point those paths at the runner's
# tools instead of editing the tests (other people are editing them at the same time).
set -euo pipefail
NODE_BIN="$(command -v node)"; GECKO_BIN="$(command -v geckodriver || true)"
sudo mkdir -p /home/a/build/emsdk/node/24.19.0_64bit/bin /home/a/.cache/selenium/geckodriver/linux64/0.37.1
sudo ln -sf "$NODE_BIN" /home/a/build/emsdk/node/24.19.0_64bit/bin/node
if [ -n "$GECKO_BIN" ]; then sudo ln -sf "$GECKO_BIN" /home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver; echo "GECKO=$GECKO_BIN" >> "${GITHUB_ENV:-/dev/null}"; fi
echo "node=$NODE_BIN gecko=${GECKO_BIN:-none} firefox=$(command -v firefox || echo none)"
firefox --version || true; geckodriver --version | head -1 || true
