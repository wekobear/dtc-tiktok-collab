#!/bin/zsh
set -eu
cd -- "${0:A:h}"
NODE_BIN="${NODE_BIN:-$(command -v node || true)}"
if [[ ! -f "$NODE_BIN" || ! -x "$NODE_BIN" ]]; then
  print '需要 Node.js 24（含 node:sqlite）。请将 node 加入 PATH 或将 NODE_BIN 设为可执行文件路径。'
  read '?按回车退出。'
  exit 1
fi
exec "$NODE_BIN" ./server.mjs
