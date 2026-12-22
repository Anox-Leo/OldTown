#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 2 || ! -f "$1" || -e "$2" ]]; then
  echo "usage : $0 <extension.zip d'une release> <paquet.zip à créer>" >&2
  exit 2
fi
source_zip="$(realpath "$1")"
package="$(realpath -m "$2")"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
unzip -q "$source_zip" -d "$work"
jq 'del(.key, .version_name)' "$work/manifest.json" >"$work/manifest.new"
mv "$work/manifest.new" "$work/manifest.json"
(cd "$work" && zip -qr "$package" .)
echo "Paquet du Web Store : $package ($(jq -r .version "$work/manifest.json"))"
