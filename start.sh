#!/bin/sh
# Game night: builds the scene if its code changed, then runs the server with a Cloudflare tunnel.
# Usage: ./start.sh [scene] [--port 3001] [--data ~/my-table] [--no-open]. Without a scene name it asks which one.
cd "$(dirname "$0")" || exit 1
# a ready archive brings a Node of its own (tools/pack.mjs)
[ -x runtime/node ] && PATH="$PWD/runtime:$PATH"
if ! command -v node >/dev/null 2>&1; then
  echo "Не найден Node.js. Установите версию 22.18 или новее (https://nodejs.org) и запустите снова."
  echo "Node.js is not installed. Install version 22.18 or newer (https://nodejs.org) and run this again."
  exit 1
fi
node tools/node-version.mjs || exit 1
if ! node tools/deps.mjs; then
  echo "Устанавливаю зависимости… · Installing dependencies…"
  if ! npm install --no-audit --no-fund; then
    node tools/deps.mjs --failed
    exit 1
  fi
fi
exec node tools/run.mjs --tunnel "$@"
