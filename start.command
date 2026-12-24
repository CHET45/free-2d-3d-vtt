#!/bin/sh
# Game night on macOS by a double click: the same as ./start.sh, in a window of the Terminal that opens by itself.
cd "$(dirname "$0")" || exit 1
exec sh ./start.sh "$@"
