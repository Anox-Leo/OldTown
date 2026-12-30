import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { comments } from '../../../design/comments.mjs';
import { APK_URL, PAGE_HOST, UPDATES_PATH, VERSION, XPI_URL } from '../i/invite.js';
import { qrcode } from '../i/qrcode.js';
import { headersFor, SITE } from './fixtures.mjs';

const ROOT = path.join(SITE, '../..');
const read = (file) => fs.readFileSync(path.join(SITE, file), 'utf8');
const files = fs
  .readdirSync(SITE, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => path.relative(SITE, path.join(entry.parentPath, entry.name)));
const served = files.filter(
  (file) => !file.startsWith('tests/') && file !== 'CLAUDE.md' && file !== 'publish.mjs',
);
const pages = served.filter((file) => file.endsWith('.html'));

const csp = (text) =>
  Object.fromEntries(
    text.split(';').map((rule) => {
      const [name, ...values] = rule.trim().split(/\s+/);
      return [name, values.join(' ')];
    }),
  );

test("une seule définition de l'adresse de la page", () => {
  const holders = [...files, '../../netlify.toml'].filter(
    (file) => !/\.ttf$/.test(file) && read(file).includes(PAGE_HOST),
  );
  assert.deepEqual(holders, ['i/invite.js']);
});

test('CSP : la même en en-tête et dans chaque page, plus frame-ancestors', () => {
  const { 'frame-ancestors': ancestors, ...header } = csp(
    headersFor('/i/')['Content-Security-Policy'],
  );
  assert.equal(ancestors, "'none'");
  assert.deepEqual(header, {
    'default-src': "'none'",
    'script-src': "'self'",
    'style-src': "'self'",
    'img-src': "'self'",
    'font-src': "'self'",
    'base-uri': "'none'",
    'form-action': "'none'",
  });
  assert.equal(pages.length, 3);
  for (const page of pages) {
    const meta = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(read(page));
    assert.deepEqual(csp(meta[1]), header, page);
  }
});

test('le HTML livré ne contient ni script en ligne, ni style, ni bouton', () => {
  for (const page of pages) {
    const html = read(page);
    assert.doesNotMatch(html, /<style|\sstyle=|\son\w+=|<button|<form|<iframe/i, page);
    for (const [, attributes, body] of html.matchAll(/<script([^>]*)>([^<]*)/g)) {
      assert.match(attributes, /src="page\.js"/);
      assert.equal(body, '');
    }
    assert.match(html, /name="referrer" content="no-referrer"/);
  }
  assert.doesNotMatch(read('i/index.html'), /<a[\s>]/);
  assert.match(read('i/index.html'), /name="robots" content="noindex"/);
});

test('aucune écriture de HTML ni appel réseau dans le script de la page', () => {
  for (const file of ['page.js', 'invite.js', 'drawings.js', 'labels.js']) {
    assert.doesNotMatch(
      read(`i/${file}`),
      /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\b|fetch\(|XMLHttpRequest|sendBeacon|URLSearchParams/,
      file,
    );
  }
});

test('assetlinks.json : la release seulement, empreinte au format attendu', () => {
  const [link, ...others] = JSON.parse(read('.well-known/assetlinks.json'));
  assert.deepEqual(others, []);
  assert.deepEqual(link.relation, ['delegate_permission/common.handle_all_urls']);
  assert.equal(link.target.namespace, 'android_app');
  assert.equal(link.target.package_name, 'dev.oldtown.android');
  assert.equal(link.target.sha256_cert_fingerprints.length, 1);
  assert.match(link.target.sha256_cert_fingerprints[0], /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
});

test('les tests et les consignes ne sont pas servis', () => {
  const toml = fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8');
  for (const hidden of ['/tests/*', '/CLAUDE.md', '/publish.mjs']) {
    assert.ok(
      toml.includes(`from = "${hidden}"\nto = "/404.html"\nstatus = 404\nforce = true`),
      hidden,
    );
  }
});

test("l'APK et l'extension proposées sont celles de la version du dépôt", () => {
  const cargo = fs.readFileSync(path.join(ROOT, 'Cargo.toml'), 'utf8');
  assert.equal(VERSION, /^version = "(.+)"$/m.exec(cargo)[1]);
  assert.ok(APK_URL.endsWith(`/releases/download/v${VERSION}/oldtown-v${VERSION}.apk`));
  assert.ok(XPI_URL.endsWith(`/releases/download/v${VERSION}/oldtown.xpi`));
});

test('les Firefox installés cherchent leurs mises à jour sur ce site', () => {
  const manifest = path.join(ROOT, 'apps/extension/manifest.firefox.json');
  const { gecko } = JSON.parse(fs.readFileSync(manifest, 'utf8')).browser_specific_settings;
  assert.equal(gecko.update_url, `https://${PAGE_HOST}${UPDATES_PATH}`);
});

test('police et signe identiques à ceux du dépôt', () => {
  const same = (a, b) => assert.ok(fs.readFileSync(a).equals(fs.readFileSync(b)), b);
  same(
    path.join(SITE, 'fonts/dm-sans.ttf'),
    path.join(ROOT, 'apps/extension/public/fonts/dm-sans.ttf'),
  );
  const shape = (svg) => [...svg.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]);
  const brand = (file) => fs.readFileSync(path.join(ROOT, 'design/brand', file), 'utf8');
  assert.deepEqual(shape(read('img/signe.svg')), shape(brand('archivolte-signe.svg')));
  assert.deepEqual(shape(read('img/icone.svg')), shape(brand('archivolte-petit-icone.svg')));
});

test('couleurs : jetons dans la feuille, palette dans les images, aucun effet', () => {
  assert.doesNotMatch(
    read('style.css'),
    /#[0-9a-f]{3,8}\b|rgb|gradient|shadow|animation|transition/i,
  );
  const tokens = fs.readFileSync(path.join(ROOT, 'design/tokens.json'), 'utf8').toLowerCase();
  for (const file of served.filter((name) => name.endsWith('.svg'))) {
    for (const [color] of read(file).matchAll(/#[0-9a-f]{3,8}\b/gi)) {
      assert.ok(tokens.includes(`"${color.toLowerCase()}"`), `${file} ${color}`);
    }
  }
});

test('aucun commentaire', () => {
  for (const file of files.filter((name) => /\.m?js$/.test(name))) {
    assert.deepEqual(comments(read(file)), [], file);
  }
  for (const file of served.filter((name) => /\.(css|html|svg)$/.test(name))) {
    assert.doesNotMatch(read(file), /\/\*|<!--/, file);
  }
  for (const file of ['_headers', '../../netlify.toml']) assert.doesNotMatch(read(file), /#/, file);
});

test('QR code : taille et motifs de repérage', () => {
  const qr = qrcode(0, 'M');
  qr.addData('https://exemple.org/i/#s=wss://relais.exemple.net');
  qr.make();
  const count = qr.getModuleCount();
  assert.equal((count - 17) % 4, 0);
  for (const [row, col] of [
    [0, 0],
    [0, count - 7],
    [count - 7, 0],
  ]) {
    const line = (r) =>
      Array.from({ length: 7 }, (_, i) => Number(qr.isDark(row + r, col + i))).join('');
    assert.equal(line(0), '1111111');
    assert.equal(line(1), '1000001');
    assert.equal(line(3), '1011101');
  }
});
