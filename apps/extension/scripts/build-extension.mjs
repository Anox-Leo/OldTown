import { build } from 'esbuild';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { firefoxManifest } from './manifest.mts';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const gecko = process.argv[2] === 'firefox';
const dist = path.join(app, gecko ? 'dist/firefox' : 'dist/extension');
const foreign = gecko
  ? { file: /src\/(platform\/chromium|offscreen\/)/, words: ['offscreen', 'chrome://'] }
  : { file: /src\/platform\/gecko/, words: ['sidebarAction', 'openShortcutSettings'] };

const { metafile } = await build({
  entryPoints: {
    background: path.join(app, 'src/background/main.ts'),
    send: path.join(app, 'src/pages/send.ts'),
    ...(gecko
      ? { view: path.join(app, 'src/pages/view.ts') }
      : { offscreen: path.join(app, 'src/offscreen/offscreen.ts') }),
  },
  outdir: dist,
  bundle: true,
  format: 'esm',
  target: gecko ? 'firefox153' : 'chrome120',
  define: { GECKO: String(gecko) },
  minify: true,
  sourcemap: false,
  legalComments: 'none',
  metafile: true,
  logLevel: 'warning',
});

mkdirSync(path.join(dist, 'wasm'), { recursive: true });
copyFileSync(path.join(app, 'src/wasm/ot_wasm_bg.wasm'), path.join(dist, 'wasm/ot_wasm_bg.wasm'));
for (const page of ['send.html', 'page.css', ...(gecko ? ['view.html', 'view.css'] : [])]) {
  copyFileSync(path.join(app, 'src/pages', page), path.join(dist, page));
}
if (gecko) copyFileSync(path.join(dist, 'index.html'), path.join(dist, 'panel.html'));
copyFileSync(path.join(app, 'src/tokens.css'), path.join(dist, 'tokens.css'));
if (gecko) {
  writeFileSync(
    path.join(dist, 'manifest.json'),
    `${JSON.stringify(firefoxManifest(), null, 2)}\n`,
  );
} else {
  copyFileSync(path.join(app, 'src/offscreen/offscreen.html'), path.join(dist, 'offscreen.html'));
  copyFileSync(path.join(app, 'manifest.json'), path.join(dist, 'manifest.json'));
}
copyFileSync(path.join(dist, 'index.html'), path.join(dist, 'options.html'));
copyFileSync(path.join(dist, 'index.html'), path.join(dist, 'admin.html'));
copyFileSync(path.join(dist, 'index.html'), path.join(dist, 'welcome.html'));

const leaks = Object.entries(metafile.outputs).flatMap(([output, { inputs }]) =>
  Object.entries(inputs)
    .filter(([input, { bytesInOutput }]) => bytesInOutput > 0 && foreign.file.test(input))
    .map(([input]) => `${path.basename(output)} (${input})`),
);
for (const file of readdirSync(dist, { recursive: true })) {
  if (!/\.(js|html|json)$/.test(file)) continue;
  const text = readFileSync(path.join(dist, file), 'utf8');
  leaks.push(...foreign.words.filter((w) => text.includes(w)).map((w) => `${file} (${w})`));
}
if (leaks.length > 0) {
  console.error(`code d’un autre navigateur : ${leaks.join(', ')}`);
  process.exitCode = 1;
}
console.log(`extension prête : ${path.relative(process.cwd(), dist)}`);
