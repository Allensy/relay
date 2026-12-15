#!/bin/sh
cd "$(dirname "$0")" || exit 1
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)' 2>/dev/null; then
  printf 'Install Node.js 24 or newer from https://nodejs.org and try again. Press Return to close.\n'
  read -r answer
  exit 1
fi
HOST=127.0.0.1 exec node server/main.ts --open
