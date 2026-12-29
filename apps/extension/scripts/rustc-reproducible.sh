#!/bin/sh
set -eu

for arg; do
  shift
  case $arg in
    metadata=*)
      case " $* " in
        *" wasm32-unknown-unknown "*) arg="metadata=$CARGO_PKG_NAME-$CARGO_PKG_VERSION" ;;
      esac
      ;;
  esac
  set -- "$@" "$arg"
done
exec "$@"
