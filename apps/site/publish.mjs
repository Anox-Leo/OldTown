import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { APK_URL, PAGE_HOST, UPDATES_PATH, XPI_URL } from './i/invite.js';

const SITE = path.dirname(fileURLToPath(import.meta.url));
const API = 'https://api.netlify.com/api/v1';
const POLL_MS = 3_000;
const POLLS = 60;
const HIDDEN = /^\/(tests\/|CLAUDE\.md$|publish\.mjs$)/;
const WITNESS = '/i/invite.js';

export function siteFiles(dir = SITE) {
  const files = new Map();
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    const url = `/${path.relative(dir, file).split(path.sep).join('/')}`;
    if (!HIDDEN.test(url)) files.set(url, fs.readFileSync(file));
  }
  return files;
}

const sha1 = (bytes) => createHash('sha1').update(bytes).digest('hex');

export function expectedCsp(files) {
  return /^\s+Content-Security-Policy: (.+)$/m.exec(files.get('/_headers').toString())[1];
}

export function withoutFirefox(files) {
  const ready = files.get(WITNESS).toString();
  const page = ready.replace('FIREFOX_READY = true;', 'FIREFOX_READY = false;');
  if (page === ready) throw new Error(`${WITNESS} : FIREFOX_READY introuvable`);
  return new Map(files).set(WITNESS, Buffer.from(page));
}

function manifestOf(xpi) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xpi-'));
  try {
    const file = path.join(dir, 'oldtown.xpi');
    fs.writeFileSync(file, xpi);
    return JSON.parse(execFileSync('unzip', ['-p', file, 'manifest.json'], { encoding: 'utf8' }));
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
}

export function withUpdates(files, xpi) {
  const { version, browser_specific_settings: settings } = manifestOf(xpi);
  const update_hash = `sha256:${createHash('sha256').update(xpi).digest('hex')}`;
  const updates = [{ version, update_link: XPI_URL, update_hash }];
  const list = { addons: { [settings.gecko.id]: { updates } } };
  return new Map(files).set(UPDATES_PATH, Buffer.from(`${JSON.stringify(list, null, 2)}\n`));
}

export async function publish(files, token, deps) {
  const call = async (what, address, init) => {
    const response = await deps.fetch(`${API}${address}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, ...init?.headers },
    });
    if (!response.ok) throw new Error(`${what} : HTTP ${response.status}`);
    return response.json();
  };

  const apk = await deps.fetch(APK_URL, { method: 'HEAD' });
  if (!apk.ok) throw new Error(`${APK_URL} : HTTP ${apk.status}, release pas encore publiée ?`);
  const xpi = await deps.fetch(XPI_URL);
  if (!xpi.ok && xpi.status !== 404) throw new Error(`${XPI_URL} : HTTP ${xpi.status}`);
  if (xpi.ok) {
    files = withUpdates(files, Buffer.from(await xpi.arrayBuffer()));
  } else {
    deps.log(`::warning title=Page::${XPI_URL} absent : la page ne propose pas Firefox`);
    files = withoutFirefox(files);
  }

  const digests = new Map([...files].map(([url, bytes]) => [url, sha1(bytes)]));
  let deploy = await call('création', `/sites/${PAGE_HOST}/deploys`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ files: Object.fromEntries(digests) }),
  });
  const { id } = deploy;
  const missing = new Set(deploy.required);
  for (const [url, bytes] of files) {
    if (!missing.delete(digests.get(url))) continue;
    await call(`envoi de ${url}`, `/deploys/${id}/files${url}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: bytes,
    });
  }
  for (let poll = 0; deploy.state !== 'ready' && poll < POLLS; poll += 1) {
    if (deploy.state === 'error') break;
    await deps.wait(POLL_MS);
    deploy = await call('état', `/deploys/${id}`);
  }
  if (deploy.state !== 'ready') throw new Error(`mise en ligne : ${deploy.state}`);

  for (let poll = 0; poll < POLLS; poll += 1) {
    const live = await deps.fetch(`https://${PAGE_HOST}${WITNESS}`, { cache: 'no-store' });
    const same = live.ok && sha1(Buffer.from(await live.arrayBuffer())) === digests.get(WITNESS);
    if (same && live.headers.get('content-security-policy') === expectedCsp(files)) {
      deps.log(`https://${PAGE_HOST}/i/ en ligne (${files.size} fichiers, ${id}).`);
      return;
    }
    await deps.wait(POLL_MS);
  }
  throw new Error(`${PAGE_HOST} ne sert pas la page envoyée, ou sans ses en-têtes`);
}

if (import.meta.main) {
  const token = process.env.NETLIFY_TOKEN;
  if (!token) throw new Error('variable NETLIFY_TOKEN manquante');
  await publish(siteFiles(), token, { fetch, wait: sleep, log: (line) => console.log(line) });
}
