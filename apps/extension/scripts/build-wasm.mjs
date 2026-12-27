import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.resolve(app, '../..');
const cargoHome = process.env.CARGO_HOME ?? path.join(homedir(), '.cargo');
const rustflags = [
  `--remap-path-prefix=${root}=oldtown`,
  `--remap-path-prefix=${cargoHome}=cargo-home`,
].join('\x1f');
const env = { ...process.env, CARGO_ENCODED_RUSTFLAGS: rustflags };
if (process.platform !== 'win32') {
  env.RUSTC_WRAPPER = path.join(app, 'scripts/rustc-reproducible.sh');
}
const run = (cmd, args) => execFileSync(cmd, args, { cwd: app, stdio: 'inherit', env });

run('cargo', [
  'build',
  '--locked',
  '--manifest-path',
  path.join(root, 'Cargo.toml'),
  '-p',
  'ot-wasm',
  '--target',
  'wasm32-unknown-unknown',
  '--profile',
  'wasm',
]);
run('wasm-bindgen', [
  '--target',
  'web',
  '--out-dir',
  path.join(app, 'src/wasm'),
  '--out-name',
  'ot_wasm',
  path.join(root, 'target/wasm32-unknown-unknown/wasm/ot_wasm.wasm'),
]);
