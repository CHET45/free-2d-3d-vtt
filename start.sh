#!/bin/sh
# Game night: builds the scene if its code changed, then runs the server with a Cloudflare tunnel.
# Usage: ./start.sh [scene] [--port 3001]. Without a scene name it asks which one.
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Не найден Node.js. Установите версию 22.18 или новее (https://nodejs.org) и запустите снова."
  exit 1
fi
if ! node tools/deps.mjs; then
  echo "Устанавливаю зависимости…"
  npm install --no-audit --no-fund || exit 1
fi
exec node tools/run.mjs --tunnel "$@"
