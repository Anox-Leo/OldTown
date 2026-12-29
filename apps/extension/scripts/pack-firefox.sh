#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 || -e "$1" ]]; then
  echo "usage : $0 <paquet.zip à créer>" >&2
  exit 2
fi
package="$(realpath -m "$1")"
cd "$(dirname "$0")/../dist/firefox"

find . -type f -exec chmod 644 {} + -exec touch -d '1980-01-01 00:00:00 UTC' {} +
find . -type f -printf '%P\n' | LC_ALL=C sort | TZ=UTC zip -qX -@ "$package"
sha256sum "$package"
