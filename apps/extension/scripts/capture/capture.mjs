import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { copyFileSync } from 'node:fs';
import { chromium } from 'playwright';

import { installFakeChrome } from './fake-chrome.mjs';
import { now, scenarios } from './scenarios.mjs';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dist = path.join(app, 'dist/captures');
const root = path.join(dist, 'browser');
const out = path.join(app, 'captures');
const themes = { nuit: 'dark', parchemin: 'light' };
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
};

const args = process.argv.slice(2);
const only = args.filter((a) => !a.startsWith('--'));

if (!args.includes('--no-build')) {
  const ng = spawnSync(
    'npx',
    ['ng', 'build', '--configuration', 'development', '--output-path', dist],
    { cwd: app, stdio: 'inherit' },
  );
  if (ng.status !== 0) process.exit(ng.status ?? 1);
  await build({
    entryPoints: { send: path.join(app, 'src/pages/send.ts') },
    outdir: root,
    bundle: true,
    format: 'esm',
    target: 'chrome120',
    define: { GECKO: 'false' },
    logLevel: 'warning',
  });
  for (const page of ['send.html', 'page.css']) {
    copyFileSync(path.join(app, 'src/pages', page), path.join(root, page));
  }
  copyFileSync(path.join(app, 'src/tokens.css'), path.join(root, 'tokens.css'));
  cpSync(path.join(app, 'src/wasm'), path.join(root, 'wasm'), { recursive: true });
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const original = /^\/f\/blob_(\d)\//.exec(url.pathname);
  if (original) {
    res.setHeader('Content-Type', 'image/png');
    res.end(images.large[Number(original[1])]);
    return;
  }
  let file = path.join(root, path.normalize(url.pathname));
  if (!file.startsWith(root) || !existsSync(file) || url.pathname === '/')
    file = path.join(root, 'index.html');
  res.setHeader('Content-Type', types[path.extname(file)] ?? 'application/octet-stream');
  res.end(readFileSync(file));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
const address = server.address();
const base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;

mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const images = await paint(browser);
const withThumbs = (value) =>
  JSON.parse(
    JSON.stringify(value ?? null).replace(/"@thumb(\d)"/g, (_, n) =>
      JSON.stringify(images.webp[n]),
    ),
  );
const chosen = scenarios.filter((s) => only.length === 0 || only.includes(s.name));
let failed = false;
for (const scenario of chosen) {
  for (const [label, theme] of Object.entries(themes)) {
    const page = await browser.newPage({
      viewport: { width: scenario.width ?? 380, height: scenario.height ?? 580 },
      deviceScaleFactor: 2,
      locale: 'fr-FR',
      timezoneId: 'Europe/Paris',
    });
    if (scenario.clock) await page.clock.install({ time: now });
    else await page.clock.setFixedTime(now);
    page.on('pageerror', (e) => {
      failed = true;
      console.error(`${scenario.name} (${label}) : ${e.message}`);
    });
    await page.addInitScript(installFakeChrome, {
      theme,
      state: scenario.state,
      items: withThumbs(scenario.items ?? []),
      replies: withThumbs(scenario.replies ?? {}),
      failures: scenario.failures ?? {},
      granted: scenario.granted ?? true,
      pinned: scenario.pinned ?? true,
      clipboard: scenario.clipboard,
      camera: scenario.camera ?? false,
    });
    await page.goto(`${base}/${scenario.page ?? 'index.html'}`);
    await page.waitForSelector(scenario.ready ?? 'app-root > *');
    if (scenario.act) await scenario.act(page, images);
    await page.evaluate(() => document.fonts.ready);
    const file = path.join(out, `${scenario.name}-${label}.png`);
    await page.screenshot({ path: file, fullPage: scenario.fullPage ?? false });
    console.log(path.relative(app, file));
    await page.close();
  }
}
await browser.close();
server.close();
if (failed) process.exit(1);

async function paint(b) {
  const page = await b.newPage();
  const out = await page.evaluate(async () => {
    const palette = [
      ['#d98b5f', '#f2d3a1', '#6b8fb5'],
      ['#4f7a6a', '#a9c9a4', '#e8d9b5'],
      ['#7a5c8e', '#d6a2c4', '#f0e2c8'],
      ['#355c7d', '#6c9bbf', '#f8b195'],
      ['#c06c84', '#f67280', '#355c7d'],
      ['#8a9a5b', '#d9cfa0', '#4a5d3a'],
      ['#b5651d', '#e6b35a', '#2f3e46'],
      ['#3a6ea5', '#c0d6df', '#ebebeb'],
      ['#6d597a', '#b56576', '#eaac8b'],
    ];
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const webp = [];
    const png = [];
    const large = [];
    const encoded = (type, quality) => canvas.toDataURL(type, quality).split(',')[1];
    const draw = ([sky, ground, sun], scale) => {
      canvas.width = 256 * scale;
      canvas.height = 192 * scale;
      ctx.scale(scale, scale);
      const g = ctx.createLinearGradient(0, 0, 0, 192);
      g.addColorStop(0, sky);
      g.addColorStop(1, ground);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 256, 192);
      ctx.fillStyle = sun;
      ctx.beginPath();
      ctx.arc(180, 60, 26, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = ground;
      ctx.beginPath();
      ctx.moveTo(0, 192);
      ctx.lineTo(90, 110);
      ctx.lineTo(170, 192);
      ctx.fill();
    };
    for (const colors of palette) {
      draw(colors, 1);
      webp.push(encoded('image/webp', 0.5));
      png.push(encoded('image/png'));
      draw(colors, 4);
      large.push(encoded('image/png'));
    }
    return { webp, png, large };
  });
  await page.close();
  const buffers = (list) => list.map((b64) => Buffer.from(b64, 'base64'));
  return { webp: out.webp, png: buffers(out.png), large: buffers(out.large) };
}
