#!/bin/sh
# Building a scene: serves it straight from the sources and reloads on every save. This computer only.
# Usage: ./dev.sh [scene] [--port 3001]
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Не найден Node.js. Установите версию 22.18 или новее (https://nodejs.org) и запустите снова."
  exit 1
fi
if ! node tools/deps.mjs; then
  echo "Устанавливаю зависимости…"
  npm install --no-audit --no-fund || exit 1
fi
exec node tools/run.mjs --dev "$@"
