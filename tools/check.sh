#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."

usage() {
  cat <<'TXT'
Usage : tools/check.sh [--list] [groupe…]

Sans groupe : ceux que concernent les fichiers changés depuis origin/main,
commités ou non. N'affiche que les échecs (tout, dans la CI).

  rust       formatage, clippy et tests des crates
  deps       cargo deny (alertes de sécurité, licences)
  deploy     scripts de déploiement et de release
  otp        otp-relay
  design     jetons de design
  site       page d'invitation, sans navigateur
  extension  tests et lint de l'extension
  android    lint et tests JVM de l'appli
TXT
}

changed() {
  git diff --name-only "$(git merge-base origin/main HEAD)"
  git ls-files --others --exclude-standard
}

groups_for() {
  while read -r file; do
    case $file in
      *CLAUDE.md | *README.md | LICENSE | SECURITY.md | PRIVACY.md) ;;
      Cargo.lock | deny.toml | Cargo.toml | crates/*/Cargo.toml) echo rust deps ;;
      crates/ot-ffi/*) echo rust android ;;
      crates/ot-wasm/*) echo rust extension ;;
      crates/* | rustfmt.toml | rust-toolchain.toml) echo rust ;;
      deploy/* | tools/check.sh | apps/android/scripts/*) echo rust deploy ;;
      tools/otp-relay/*) echo rust otp ;;
      design/* | branding/* | tools/design-tokens/*) echo design site extension android ;;
      tools/publish-page/* | netlify.toml) echo site ;;
      apps/site/*) echo site ;;
      apps/shared/*) echo rust site extension android ;;
      apps/extension/*) echo extension ;;
      apps/android/*) echo android ;;
    esac
  done | tr ' ' '\n' | sort -u
}

rust() {
  cargo fmt --all --check
  cargo clippy --workspace --all-targets --locked -- -D warnings
  cargo test --workspace --locked
  if cargo tree --locked -p ot-server -e normal,build --target all --prefix none | grep '^ot-crypto '; then
    echo "ot-server dépend de ot-crypto"
    return 1
  fi
}

deps() { cargo deny check; }

deploy() {
  shellcheck tools/check.sh deploy/ot-diag.sh deploy/tests/*.sh apps/android/scripts/sign-release.sh
  sh deploy/tests/ot-diag-test.sh
}

otp() {
  shellcheck tools/otp-relay/install.sh
  (cd tools/otp-relay && python3 -m unittest discover -s tests -t .)
}

design() {
  node tools/design-tokens/gen.mjs --check
  node --test 'tools/design-tokens/*.test.mjs'
}

site() { node --test 'apps/site/tests/*.test.mjs' 'tools/publish-page/*.test.mjs'; }

extension() {
  cargo build --locked -p ot-server -p ot-cli
  cd apps/extension
  [ -d node_modules ] || npm ci
  npm run wasm
  npm run lint
  npm test
}

android() {
  cd apps/android
  ./gradlew --console=plain lintDebug testDebugUnitTest
}

all='design site otp deploy deps rust extension android'
list=false
wanted=()
for arg; do
  case $arg in
    -h | --help) usage && exit ;;
    --list) list=true ;;
    *) [[ " $all " == *" $arg "* ]] || { usage >&2; exit 2; }; wanted+=("$arg") ;;
  esac
done
[ ${#wanted[@]} -gt 0 ] || mapfile -t wanted < <(changed | groups_for)

failed=()
for group in $all; do
  [[ " ${wanted[*]} " == *" $group "* ]] || continue
  if $list; then
    echo "$group"
    continue
  fi
  start=$SECONDS
  log=$(mktemp "${TMPDIR:-/tmp}/check-$group.XXXXXX")
  set +e
  if [ -n "${CI:-}" ]; then
    (set -e; "$group")
  else
    (set -e; "$group") >"$log" 2>&1
  fi
  status=$?
  set -e
  if [ $status = 0 ]; then
    echo "ok     $group ($((SECONDS - start)) s)"
    rm -f "$log"
  else
    failed+=("$group")
    [ -n "${CI:-}" ] || tail -n 60 "$log"
    echo "ÉCHEC  $group ($((SECONDS - start)) s), journal : $log"
  fi
done
[ ${#failed[@]} = 0 ]
