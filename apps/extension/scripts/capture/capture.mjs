import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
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
    await page.clock.setFixedTime(now);
    page.on('pageerror', (e) => {
      failed = true;
      console.error(`${scenario.name} (${label}) : ${e.message}`);
    });
    await page.addInitScript(installFakeChrome, {
      theme,
      state: scenario.state,
      items: scenario.items ?? [],
      replies: scenario.replies ?? {},
    });
    await page.goto(`${base}/${scenario.page ?? 'index.html'}`);
    await page.waitForSelector('app-root > *');
    if (scenario.act) await scenario.act(page);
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
