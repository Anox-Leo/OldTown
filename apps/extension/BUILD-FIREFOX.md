# Building the Firefox package

For Mozilla reviewers, and for anyone who wants to check a published
version. The source archive is the whole repository at the release tag.

The package is reproducible: the same commit gives the same file, byte for
byte, on x86_64 and on ARM64. Our CI builds it on both and compares them.
Its SHA-256 is in the notes to reviewers of the version.

## Environment

- Ubuntu 24.04, x86_64 or ARM64, with network access.
- **Node.js**, the exact version of `.node-version`, and the npm that comes
  with it. Angular 22 refuses Node.js older than 24.15.
- **Rust**, through [rustup](https://rustup.rs). The exact version is in
  `rust-toolchain.toml`, at the root: rustup installs it at the first command.
- **wasm-bindgen-cli**, the exact version of `wasm-bindgen` in `Cargo.lock`.

From the root of the source archive:

```sh
sudo apt-get update && sudo apt-get install -y build-essential curl unzip xz-utils zip

cd apps/extension
node=v$(cat .node-version)
arch=$(uname -m | sed 's/aarch64/arm64/; s/x86_64/x64/')
curl -fsSL "https://nodejs.org/dist/$node/node-$node-linux-$arch.tar.xz" | tar -xJ -C "$HOME"
export PATH="$HOME/node-$node-linux-$arch/bin:$PATH"

curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
. "$HOME/.cargo/env"
cargo install --locked wasm-bindgen-cli --version \
  "$(grep -A1 '^name = "wasm-bindgen"$' ../../Cargo.lock | sed -n 's/^version = "\(.*\)"/\1/p')"
```

## Build

Still in `apps/extension`:

```sh
npm ci
npm run build:firefox
scripts/pack-firefox.sh oldtown-firefox.zip
```

The unpacked extension is in `dist/firefox`. The last command writes the
submitted package and prints its SHA-256.

To compare with a signed version, leave out the signature:

```sh
unzip -q oldtown-firefox-vX.Y.Z.xpi -d signed
diff -r --exclude META-INF signed dist/firefox
```

## Where the code comes from

| In the package | Source |
| --- | --- |
| `manifest.json` | `manifest.json` and `manifest.firefox.json`, merged by `scripts/manifest.mts` |
| `background.js`, `send.js`, `view.js` | `src/background/main.ts`, `src/pages/`, bundled by esbuild (`scripts/build-extension.mjs`) |
| `main.js`, `chunk-*.js`, `styles.css`, `index.html` and its copies (`panel.html`, `options.html`, `welcome.html`, `admin.html`) | `src/app/`, built by the Angular CLI |
| `wasm/ot_wasm_bg.wasm` | `crates/ot-wasm`, `ot-core`, `ot-crypto` and `ot-proto` (Rust), built by `scripts/build-wasm.mjs`: end-to-end encryption, protocol, QR codes |
| `3rdpartylicenses.txt` | licenses of the npm libraries, collected by the Angular CLI |
| `send.html`, `view.html`, the other `*.css`, `icons/`, `fonts/` | copied from `src/pages/`, `src/tokens.css` and `public/` |

Paths are relative to `apps/extension`, except `crates/`. Libraries come
unmodified from npm and crates.io, at the versions and checksums of
`package-lock.json` and `Cargo.lock`. No code is downloaded at run time.
