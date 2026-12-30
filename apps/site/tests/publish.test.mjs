import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { APK_URL, PAGE_HOST, UPDATES_PATH, XPI_URL } from '../i/invite.js';
import { expectedCsp, publish, siteFiles, withoutFirefox } from '../publish.mjs';

const TOKEN = 'secret';
const API = 'https://api.netlify.com/api/v1';
const sha1 = (bytes) => createHash('sha1').update(bytes).digest('hex');
const files = siteFiles();
const XPI = signedXpi('1.3.9');

function signedXpi(version) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xpi-'));
  const manifest = { version, browser_specific_settings: { gecko: { id: 'extension@exemple' } } };
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
  execFileSync('zip', ['-q', 'a.xpi', 'manifest.json'], { cwd: dir });
  const xpi = fs.readFileSync(path.join(dir, 'a.xpi'));
  fs.rmSync(dir, { recursive: true });
  return xpi;
}

function netlify({
  apk = 200,
  xpi = 200,
  states = ['uploaded', 'ready'],
  csp = expectedCsp(files),
  served,
} = {}) {
  const stored = new Map();
  const calls = [];
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
  const deps = {
    waits: 0,
    lines: [],
    wait: async () => (deps.waits += 1),
    log: (line) => deps.lines.push(line),
    fetch: async (url, init = {}) => {
      calls.push(`${init.method ?? 'GET'} ${url}`);
      assert.equal(url.startsWith(API), init.headers?.Authorization === `Bearer ${TOKEN}`, url);
      if (url === APK_URL) return new Response(null, { status: apk });
      if (url === XPI_URL) return new Response(xpi === 200 ? XPI : null, { status: xpi });
      if (url === `${API}/sites/${PAGE_HOST}/deploys`) {
        deps.sent = JSON.parse(init.body);
        const required = ['/i/page.js', UPDATES_PATH].map((file) => deps.sent.files[file]);
        return reply({ id: 'd1', state: 'uploading', required: required.filter(Boolean) });
      }
      if (url.startsWith(`${API}/deploys/d1/files/`)) {
        stored.set(url.slice(`${API}/deploys/d1/files`.length), init.body);
        return reply({});
      }
      if (url === `${API}/deploys/d1`) return reply({ id: 'd1', state: states.shift() ?? 'ready' });
      assert.equal(url, `https://${PAGE_HOST}/i/invite.js`);
      const headers = csp ? { 'Content-Security-Policy': csp } : {};
      return new Response(served ?? files.get('/i/invite.js'), { headers });
    },
  };
  return { deps, calls, stored };
}

test('seuls les fichiers servis partent, en-têtes compris', () => {
  for (const url of [
    '/_headers',
    '/index.html',
    '/404.html',
    '/i/index.html',
    '/.well-known/assetlinks.json',
  ]) {
    assert.ok(files.has(url), url);
  }
  assert.ok(
    ![...files.keys()].some((url) => /^\/tests\/|CLAUDE\.md$|publish\.mjs$/.test(url)),
  );
});

test("la page part, n'envoie que ce qui manque, puis se vérifie en ligne", async () => {
  const { deps, stored } = netlify();
  await publish(files, TOKEN, deps);
  assert.equal(deps.sent.files['/i/page.js'], sha1(files.get('/i/page.js')));
  assert.equal(Object.keys(deps.sent.files).length, files.size + 1);
  assert.deepEqual([...stored.keys()], ['/i/page.js', UPDATES_PATH]);
  assert.equal(deps.lines.length, 1);
});

test("Firefox lit la version du XPI publié, même reprise d'une release passée", async () => {
  const { deps, stored } = netlify();
  await publish(files, TOKEN, deps);
  const update_hash = `sha256:${createHash('sha256').update(XPI).digest('hex')}`;
  assert.deepEqual(JSON.parse(stored.get(UPDATES_PATH)), {
    addons: {
      'extension@exemple': { updates: [{ version: '1.3.9', update_link: XPI_URL, update_hash }] },
    },
  });
});

test("rien ne part tant que l'APK de cette version n'est pas publiée", async () => {
  const { deps, calls } = netlify({ apk: 404 });
  await assert.rejects(publish(files, TOKEN, deps), /release pas encore publiée/);
  assert.deepEqual(calls, [`HEAD ${APK_URL}`]);
});

test('sans extension pour Firefox dans la release, la page part sans la proposer', async () => {
  const without = withoutFirefox(files).get('/i/invite.js');
  const { deps } = netlify({ xpi: 404, served: without });
  await publish(files, TOKEN, deps);
  assert.equal(deps.sent.files['/i/invite.js'], sha1(without));
  assert.ok(!(UPDATES_PATH in deps.sent.files));
  assert.match(without.toString(), /^export const FIREFOX_READY = false;$/m);
  assert.match(deps.lines[0], /^::warning.*oldtown\.xpi absent/);
  assert.match(files.get('/i/invite.js').toString(), /FIREFOX_READY = true;/);
});

test('GitHub en panne : la page attend, sans perdre Firefox', async () => {
  const { deps, calls } = netlify({ xpi: 503 });
  await assert.rejects(publish(files, TOKEN, deps), /oldtown\.xpi : HTTP 503/);
  assert.deepEqual(calls, [`HEAD ${APK_URL}`, `GET ${XPI_URL}`]);
});

test('un échec de Netlify, un autre contenu ou des en-têtes absents se voient', async () => {
  await assert.rejects(publish(files, TOKEN, netlify({ states: ['error'] }).deps), /error/);
  await assert.rejects(publish(files, TOKEN, netlify({ served: 'autre' }).deps), /ne sert pas/);
  await assert.rejects(publish(files, TOKEN, netlify({ csp: null }).deps), /ne sert pas/);
});
