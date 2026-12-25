#!/bin/sh
# Creates a new scene folder from the template. Usage: ./new-scene.sh [name] ["Title"]
cd "$(dirname "$0")" || exit 1
# a ready archive brings a Node of its own (tools/pack.mjs)
[ -x runtime/node ] && PATH="$PWD/runtime:$PATH"
if ! command -v node >/dev/null 2>&1; then
  echo "Не найден Node.js. Установите версию 22.18 или новее (https://nodejs.org) и запустите снова."
  echo "Node.js is not installed. Install version 22.18 or newer (https://nodejs.org) and run this again."
  exit 1
fi
exec node tools/new-scene.mjs "$@"
