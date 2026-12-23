#!/bin/sh
# Creates a new scene folder from the template. Usage: ./new-scene.sh [name] ["Title"]
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Не найден Node.js. Установите версию 22.18 или новее (https://nodejs.org) и запустите снова."
  exit 1
fi
exec node tools/new-scene.mjs "$@"
