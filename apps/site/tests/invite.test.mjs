import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import {
  androidMajor,
  appLink,
  browserFamily,
  browserName,
  escape,
  findInvite,
  isKnownNetwork,
  isOldFirefox,
  KNOWN_NETWORKS,
  networkOf,
  PAGE_HOST,
  pageLink,
  parseInvite,
  route,
  unescape,
  validCode,
  validName,
} from '../i/invite.js';
import { CODE, OTHER_NETWORK } from './fixtures.mjs';

const SHARED = new URL('../../shared/invite-links.json', import.meta.url);
const NETWORKS = new URL('../../shared/known-networks.json', import.meta.url);
const SERVER = 'wss://relais.exemple.net';
const PAGE = `https://${PAGE_HOST}/i/`;
const BASE = `s=${SERVER}&c=${CODE}`;
const BARE = { server: SERVER, code: CODE, host: null, guest: null };

test('les deux formes du lien donnent la même invitation', () => {
  const expected = { ...BARE, host: 'Alice', guest: 'Bob' };
  assert.deepEqual(findInvite(`${PAGE}#${BASE}&h=Alice&g=Bob`), expected);
  assert.deepEqual(findInvite(`oldtown://invite?${BASE}&h=Alice&g=Bob`), expected);
  assert.deepEqual(findInvite(`${PAGE}#${BASE}`), BARE);
});

test('chemin en /i ou /i/, sous un dossier, sur un autre hôte', () => {
  for (const page of [
    `https://${PAGE_HOST}/i`,
    'https://exemple.org/i/',
    'https://exemple.org/depot/i/',
    'https://exemple.org/i/?source=message',
  ]) {
    assert.deepEqual(findInvite(`${page}#${BASE}`), BARE, page);
  }
  for (const page of [
    'http://exemple.org/i/',
    'https://exemple.org/',
    'https://exemple.org/joli',
    'https:///i/',
  ]) {
    assert.equal(findInvite(`${page}#${BASE}`), null, page);
  }
});

test('un message entier, ponctuation autour du lien', () => {
  const link = `${PAGE}#${BASE}&h=Alice&g=Bob`;
  for (const text of [
    `Je t'invite sur OldTown.\nClique sur ce lien : ${link}`,
    `« ${link} »`,
    `<${link}>.`,
    `(${link}) !`,
    `« ${link}», dit Alice`,
  ]) {
    assert.equal(findInvite(text)?.guest, 'Bob', text);
  }
  assert.equal(findInvite('Bonjour, on déjeune dimanche ?'), null);
  assert.equal(findInvite(''), null);
  assert.equal(findInvite(`${'a '.repeat(5000)}${link}`), null);
});

test('un lien coupé ou incomplet est refusé', () => {
  for (const query of [
    '',
    `c=${CODE}`,
    `s=&c=${CODE}`,
    `s=${SERVER}`,
    `s=${SERVER}&c=${CODE.slice(0, -1)}`,
    `s=${SERVER}&c=ot2-`,
    `s=${SERVER}&c=${CODE.replace('ot2-', 'ot1-')}`,
    `s=%ZZ&c=${CODE}`,
    `s=wss%3&c=${CODE}`,
    `s=%FF&c=${CODE}`,
  ]) {
    assert.equal(parseInvite(`${PAGE}#${query}`), null, query);
  }
});

test('le code suit la forme base32 du cœur', () => {
  assert.ok(validCode(CODE));
  assert.ok(validCode(CODE.toUpperCase()));
  assert.ok(!validCode(`${CODE}a`));
  assert.ok(!validCode(CODE.replace('ot2-a', 'ot2-b')));
  assert.ok(!validCode(`${CODE.slice(0, -1)}b`));
  assert.ok(!validCode(`${CODE.slice(0, -1)}1`));
});

test('seuls les réseaux connus passent, la même liste que le cœur', () => {
  assert.deepEqual(KNOWN_NETWORKS, JSON.parse(fs.readFileSync(NETWORKS, 'utf8')).anchors);
  assert.equal(networkOf(CODE), KNOWN_NETWORKS[0]);
  assert.equal(networkOf(CODE.toUpperCase()), KNOWN_NETWORKS[0]);
  assert.equal(networkOf(OTHER_NETWORK), '03'.repeat(16));
  assert.ok(isKnownNetwork(CODE));
  assert.ok(!isKnownNetwork(OTHER_NETWORK));
  assert.ok(isKnownNetwork(OTHER_NETWORK, []));
  const other = { ...BARE, code: OTHER_NETWORK };
  for (const userAgent of Object.values(UA)) {
    assert.equal(route({ invite: other, userAgent }), 'unknown');
  }
});

test('un prénom refusé disparaît, le lien reste valable', () => {
  const hosts = {
    '%C3%89lodie': 'Élodie',
    'Marie%20Lou': 'Marie Lou',
    'Marie+Lou': 'Marie+Lou',
    '%3Cb%3EAlice': '<b>Alice',
    'J.R.%20Martin': 'J.R. Martin',
    'exemple.org': null,
    'alice@exemple': null,
    'a%2Fb': null,
    'A%CC%82%CC%81lice': 'A\u0302\u0301lice',
    'A%CC%82%CC%81%CC%80lice': null,
    '%E3%85%A4': null,
    '%F0%9F%8C%B8': '🌸',
    ['a'.repeat(32)]: 'a'.repeat(32),
    ['a'.repeat(33)]: null,
    '': null,
    '%20Alice': null,
    'Alice%0A': null,
    'Alice%': null,
    'Alice%C3': null,
    'Al%C2%ADice': null,
    'Al%E2%80%AEice': null,
    'Al%E2%80%8Bice': null,
    'Al%E2%81%A6ice': null,
    'Al%D8%9Cice': null,
    '%EF%BB%BFAlice': null,
  };
  for (const [raw, host] of Object.entries(hosts)) {
    assert.deepEqual(parseInvite(`${PAGE}#${BASE}&h=${raw}`), { ...BARE, host }, raw);
  }
  assert.ok(!validName('\u0085'));
});

test('paramètre inconnu ou coupé ignoré', () => {
  assert.deepEqual(parseInvite(`${PAGE}#${BASE}&x=%`), BARE);
  assert.deepEqual(parseInvite(`${PAGE}#${BASE}&g`), BARE);
});

test("le lien réécrit se relit à l'identique, en ASCII", () => {
  const invite = {
    server: 'wss://r:7878/a?b=c&d#e f',
    code: CODE,
    host: "L'Élodie +1",
    guest: '名',
  };
  for (const link of [appLink(invite), pageLink('https://exemple.org/i/', invite)]) {
    assert.match(link, /^[\x21-\x7e]+$/);
    assert.deepEqual(findInvite(link), invite);
  }
  assert.equal(escape('é &+'), '%C3%A9%20%26%2B');
  assert.equal(unescape(escape('é &+')), 'é &+');
});

const UA = {
  pixel:
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
  samsung:
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36',
  webview:
    'Mozilla/5.0 (Linux; Android 15; Pixel 9; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36',
  messenger:
    'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/143.0.0.0 Mobile Safari/537.36 [FBAN/Orca-Android;FBAV/500.0]',
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
  windows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
  opera:
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 OPR/126.0.0.0',
  firefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:153.0) Gecko/20100101 Firefox/153.0',
  oldFirefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:152.0) Gecko/20100101 Firefox/152.0',
};

test("aiguillage dans l'ordre du tableau", () => {
  const go = (userAgent, more) => route({ invite: BARE, userAgent, ...more });
  assert.equal(route({ invite: null, userAgent: UA.iphone }), 'incomplete');
  assert.equal(go(UA.iphone), 'iphone');
  assert.equal(go(`${UA.iphone} Instagram 300`), 'iphone');
  assert.equal(go(UA.mac, { maxTouchPoints: 5 }), 'iphone');
  assert.equal(go(UA.mac, { maxTouchPoints: 0 }), 'computer');
  assert.equal(go(UA.webview, { androidMajor: 11 }), 'inapp');
  assert.equal(go(UA.messenger), 'inapp');
  assert.equal(go(UA.pixel, { androidMajor: 12 }), 'old-android');
  assert.equal(go(UA.pixel, { androidMajor: 1 }), 'old-android');
  assert.equal(go(UA.pixel, { androidMajor: 13 }), 'android');
  assert.equal(go(UA.pixel, { androidMajor: 0 }), 'android');
  assert.equal(go(UA.pixel), 'android');
  assert.equal(go(UA.samsung), 'android');
  assert.equal(go(UA.windows), 'computer');
  assert.equal(go(UA.firefox), 'computer');
});

test('chaque navigateur a sa famille et son nom', () => {
  const read = (userAgent) => [browserFamily(userAgent), browserName(userAgent)];
  assert.deepEqual(read(UA.windows), ['chromium', 'Chrome']);
  assert.deepEqual(read(UA.edge), ['chromium', 'Edge']);
  assert.deepEqual(read(UA.opera), ['chromium', 'Opera']);
  assert.deepEqual(read(UA.firefox), ['firefox', 'Firefox']);
  assert.deepEqual(read(UA.oldFirefox), ['firefox', 'Firefox']);
  assert.equal(browserFamily(UA.mac), 'other');
});

test("Firefox avant l'ESR 153 est trop ancien, personne d'autre", () => {
  const old = Object.keys(UA).filter((name) => isOldFirefox(UA[name]));
  assert.deepEqual(old, ['oldFirefox']);
  assert.ok(!isOldFirefox(UA.firefox.replaceAll('153', '1000')));
});

test("version d'Android : jamais bloquante quand elle manque", async () => {
  const hints = (platformVersion) => ({ getHighEntropyValues: async () => ({ platformVersion }) });
  assert.equal(await androidMajor(hints('12.0.0')), 12);
  assert.equal(await androidMajor(hints('0.0.0')), 0);
  assert.equal(await androidMajor(hints('')), null);
  assert.equal(await androidMajor(undefined), null);
  assert.equal(await androidMajor({ getHighEntropyValues: () => new Promise(() => {}) }, 5), null);
  assert.equal(
    await androidMajor({
      getHighEntropyValues: async () => {
        throw new Error('refusé');
      },
    }),
    null,
  );
});

test(
  'cas communs avec le cœur',
  { skip: !fs.existsSync(SHARED) && 'apps/shared/invite-links.json absent' },
  () => {
    const { cases } = JSON.parse(fs.readFileSync(SHARED, 'utf8'));
    assert.ok(cases.length > 0);
    for (const { name, text, expect } of cases) assert.deepEqual(findInvite(text), expect, name);
  },
);
