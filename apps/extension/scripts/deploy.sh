#!/usr/bin/env bash
set -euo pipefail

app="$(cd "$(dirname "$0")/.." && pwd)"
dest="${1:-${OT_EXT_DIR:-}}"
if [[ -z "$dest" ]]; then
  echo "usage : $0 <dossier de l'extension>   (ou OT_EXT_DIR=<dossier>)" >&2
  exit 2
fi

node_version="$(node --version | sed 's/^v//')"
IFS=. read -r major minor _ <<<"$node_version"
if (( major < 24 || (major == 24 && minor < 15) )); then
  echo "Node $node_version trop ancien : 24.15 au moins (brew upgrade node)." >&2
  exit 1
fi

dest_abs="$(cd "$(dirname "$dest")" 2>/dev/null && pwd)/$(basename "$dest")" || dest_abs="$dest"
repo="$(cd "$app/../.." && pwd)"
if [[ "$dest_abs" == "$repo" || "$dest_abs" == "$repo"/* ]]; then
  echo "$dest est dans le dépôt : donner le dossier chargé par le navigateur." >&2
  echo "Avec OT_EXT_DIR défini, lancer simplement : npm run deploy" >&2
  exit 1
fi

if [[ -e "$dest" ]]; then
  if [[ ! -d "$dest" ]]; then
    echo "$dest existe et n'est pas un dossier." >&2
    exit 1
  fi
  if [[ -n "$(ls -A "$dest")" ]] && ! grep -qs '"name": "OldTown"' "$dest/manifest.json"; then
    echo "$dest n'est ni vide ni une extension OldTown : rien n'est remplacé." >&2
    exit 1
  fi
fi

cd "$app"
[[ -d node_modules ]] || npm ci
npm run build

built="$app/dist/extension"
mkdir -p "$dest"
rsync -a --delete --exclude=/manifest.json "$built/" "$dest/"
node "$app/scripts/stamp-build.mjs" "$built" "$dest"
echo "Extension copiée dans $dest : elle se recharge seule en moins d'une minute."
echo "La première fois, la charger ou l'actualiser dans brave://extensions."
