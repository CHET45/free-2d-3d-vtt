#!/bin/sh
# Building a scene: serves it straight from the sources and reloads on every save. This computer only.
# Usage: ./dev.sh [scene] [--port 3001]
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
exec node tools/run.mjs --dev "$@"
