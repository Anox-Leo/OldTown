#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 2 || ! -f "$1" || -e "$2" ]]; then
  echo "usage : $0 <APK non signée> <APK signée à créer>" >&2
  exit 2
fi
: "${KEYSTORE:?}" "${STORE_PASSWORD:?}" "${KEY_ALIAS:?}" "${KEY_PASSWORD:?}" "${ANDROID_HOME:?}"
export STORE_PASSWORD KEY_PASSWORD
root="$(cd "$(dirname "$0")/../../.." && pwd)"
links="${ASSETLINKS:-$root/apps/site/.well-known/assetlinks.json}"
tools="$(find "$ANDROID_HOME/build-tools" -mindepth 1 -maxdepth 1 | sort -V | tail -1)"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
(umask 077 && base64 -d <<<"$KEYSTORE" >"$work/release.jks")
"$tools/zipalign" -c -P 16 4 "$1"
"$tools/apksigner" sign --ks "$work/release.jks" --ks-key-alias "$KEY_ALIAS" \
  --ks-pass env:STORE_PASSWORD --key-pass env:KEY_PASSWORD \
  --v2-signing-enabled true --v4-signing-enabled false --in "$1" --out "$work/signed.apk"

want="$(jq -r '.[0].target.sha256_cert_fingerprints[0]' "$links" | tr -d ':' | tr 'A-F' 'a-f')"
got="$("$tools/apksigner" verify --print-certs "$work/signed.apk" |
  sed -n 's/^.*Signer.*certificate SHA-256 digest: //p' | sort -u)"
if [[ -z "$want" || "$got" != "$want" ]]; then
  echo "certificat $got différent d'assetlinks.json ($want)" >&2
  exit 1
fi
mv "$work/signed.apk" "$2"
echo "APK signée : $2"
