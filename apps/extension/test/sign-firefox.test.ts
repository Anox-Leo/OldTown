import { createHash, createHmac } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { main, token } from '../scripts/sign-firefox.mjs';

const API = 'https://addons.mozilla.org/api/v5/addons/';
const GITHUB = 'https://github.com/exemple/oldtown/releases/latest/download/';
const KEYS = { issuer: 'user:1:2', secret: 'secret-mozilla' };
const SECRETS = { AMO_JWT_ISSUER: KEYS.issuer, AMO_JWT_SECRET: KEYS.secret };
const VERSION = 'addon/extension@oldtown/versions/v1.5.0/';
const SIGNED = new Uint8Array([5, 6, 7]);
const SIGNED_URL = 'https://addons.mozilla.org/firefox/downloads/file/9/oldtown.xpi';
const hash = (data: Uint8Array) => `sha256:${createHash('sha256').update(data).digest('hex')}`;
const status = (code: number, text = '') => new Response(text, { status: code });

const ZIP = new Uint8Array([1]);
const SOURCE = new Uint8Array([2]);
const waiting = {
  source: 'archive',
  approval_notes: `Submitted package: ${hash(ZIP)}`,
  file: { status: 'unreviewed', url: '', hash: '' },
};
const signed = { ...waiting, file: { status: 'public', url: SIGNED_URL, hash: hash(SIGNED) } };
const cut = () =>
  new Response(
    new ReadableStream({
      pull(stream) {
        stream.error(new TypeError('corps coupé'));
      },
    }),
  );
const old = new Uint8Array([1, 2]);
const oldList = {
  addons: {
    'extension@oldtown': {
      updates: [{ version: '1.4.0', update_link: 'https://exemple.net', update_hash: hash(old) }],
    },
  },
};

const usual = {
  [`GET ${VERSION}`]: [status(404), waiting, signed],
  'POST upload/': [{ uuid: 'u1', processed: false, valid: false }],
  'GET upload/u1/': [
    { uuid: 'u1', processed: false, valid: false },
    { uuid: 'u1', processed: true, valid: true },
  ],
  'PUT addon/extension@oldtown/': [{ version: { ...waiting, source: null } }],
  [`PATCH ${VERSION}`]: [waiting],
  [`GET ${SIGNED_URL}`]: [new Response(SIGNED)],
};
const previous = {
  [`GET ${GITHUB}oldtown.xpi`]: [new Response(old)],
  [`GET ${GITHUB}firefox-updates.json`]: [oldList],
};

let dir: string;
beforeEach(() => void (dir = mkdtempSync(path.join(tmpdir(), 'signature-'))));
afterEach(() => rmSync(dir, { recursive: true }));

function mozilla(answers: Record<string, unknown[]>) {
  const calls: string[] = [];
  const lines: string[] = [];
  const sent: Record<string, RequestInit | undefined> = {};
  const left = Object.fromEntries(Object.entries(answers).map(([k, v]) => [k, [...v]]));
  const start = 1_800_000_000_000;
  let clock = start;
  const fake: typeof fetch = async (input, init) => {
    const url = String(input);
    const call = `${init?.method ?? 'GET'} ${url.replace(API, '')}`;
    calls.push(call);
    sent[call] = init;
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    const authorization = new Headers(init?.headers).get('authorization');
    if (url.startsWith('https://github.com/')) expect(authorization).toBeNull();
    else expect(authorization).toMatch(/^JWT [\w-]+\.[\w-]+\.[\w-]+$/);
    const queue = left[call] ?? [];
    const next = queue.length > 1 ? queue.shift() : queue[0];
    if (next === undefined) throw new Error(`appel inattendu : ${call}`);
    if (next instanceof Error) throw next;
    if (typeof next === 'function') return (next as () => Response)();
    return next instanceof Response ? next.clone() : Response.json(next);
  };
  const run = async (env: Record<string, string> = SECRETS) => {
    const [zip, source, out] = ['paquet.zip', 'source.zip', 'release'].map((n) =>
      path.join(dir, n),
    ) as [string, string, string];
    writeFileSync(zip, ZIP);
    writeFileSync(source, SOURCE);
    mkdirSync(out, { recursive: true });
    await main(
      [zip, source, '1.5.0', out],
      { GITHUB_REPOSITORY: 'exemple/oldtown', ...env },
      {
        fetch: fake,
        wait: async (ms) => (clock += ms),
        now: () => clock,
        log: (line) => lines.push(line),
      },
    );
    return Object.fromEntries(
      readdirSync(out).map((name) => [name, new Uint8Array(readFileSync(path.join(out, name)))]),
    );
  };
  return { calls, lines, sent, run, minutes: () => (clock - start) / 60_000 };
}

describe('signature par Mozilla', () => {
  it('s’annonce par un jeton de quatre minutes, jamais deux fois le même', () => {
    const [head, claims, signature] = token(KEYS, 1_800_000_000_000).split('.');
    const expected = createHmac('sha256', KEYS.secret).update(`${head}.${claims}`);
    expect(signature).toBe(expected.digest('base64url'));
    const read = JSON.parse(Buffer.from(claims ?? '', 'base64url').toString());
    expect(read).toMatchObject({ iss: 'user:1:2', iat: 1_800_000_000, exp: 1_800_000_240 });
    expect(token(KEYS, 1_800_000_000_000)).not.toContain(claims);
  });

  it('envoie le paquet et ses sources, attend, et prépare trois fichiers', async () => {
    const m = mozilla(usual);
    const files = await m.run();
    expect(m.calls).toEqual([
      `GET ${VERSION}`,
      'POST upload/',
      'GET upload/u1/',
      'GET upload/u1/',
      'PUT addon/extension@oldtown/',
      `PATCH ${VERSION}`,
      `GET ${VERSION}`,
      `GET ${VERSION}`,
      `GET ${SIGNED_URL}`,
    ]);
    const upload = m.sent['POST upload/']?.body as FormData;
    expect(upload.get('channel')).toBe('unlisted');
    const packed = upload.get('upload') as File;
    expect(packed.name).toMatch(/\.zip$/);
    expect(await packed.bytes()).toEqual(ZIP);
    const source = (m.sent[`PATCH ${VERSION}`]?.body as FormData).get('source') as File;
    expect(source.name).toMatch(/\.zip$/);
    expect(await source.bytes()).toEqual(SOURCE);
    const put = m.sent['PUT addon/extension@oldtown/'];
    expect(new Headers(put?.headers).get('content-type')).toBe('application/json');
    const { version } = JSON.parse(put?.body as string);
    expect(version.upload).toBe('u1');
    expect(version.approval_notes).toContain(hash(ZIP));
    expect(files['oldtown.xpi']).toEqual(SIGNED);
    expect(files['oldtown-firefox-v1.5.0.xpi']).toEqual(SIGNED);
    expect(JSON.parse(Buffer.from(files['firefox-updates.json'] ?? []).toString())).toEqual({
      addons: {
        'extension@oldtown': {
          updates: [
            {
              version: '1.5.0',
              update_link:
                'https://github.com/exemple/oldtown/releases/download/v1.5.0/oldtown-firefox-v1.5.0.xpi',
              update_hash: hash(SIGNED),
            },
          ],
        },
      },
    });
  });

  it('reprend une version déjà envoyée, sans la renvoyer', async () => {
    const m = mozilla({
      [`GET ${VERSION}`]: [waiting, signed],
      [`GET ${SIGNED_URL}`]: usual[`GET ${SIGNED_URL}`] ?? [],
    });
    expect(Object.keys(await m.run())).toHaveLength(3);
    expect(m.calls.filter((c) => !c.startsWith('GET'))).toEqual([]);
    expect(m.lines[0]).toContain('déjà chez Mozilla');
  });

  it('complète une version envoyée sans ses sources', async () => {
    const m = mozilla({ ...usual, [`GET ${VERSION}`]: [{ ...waiting, source: null }, signed] });
    expect(Object.keys(await m.run())).toHaveLength(3);
    expect(m.calls.filter((c) => !c.startsWith('GET'))).toEqual([`PATCH ${VERSION}`]);
  });

  it('patiente pendant une coupure ou un « trop de demandes »', async () => {
    const broken = [
      new TypeError('coupure'),
      status(404),
      new TypeError('coupure'),
      cut,
      status(503),
      status(429),
      signed,
    ];
    const m = mozilla({
      ...usual,
      [`GET ${VERSION}`]: broken,
      'POST upload/': [status(502), { uuid: 'u1' }],
      [`GET ${SIGNED_URL}`]: [cut, new Response(SIGNED)],
    });
    expect((await m.run())['oldtown.xpi']).toEqual(SIGNED);
  });

  it('retrouve une version enregistrée dont la réponse s’est perdue', async () => {
    const m = mozilla({
      ...usual,
      [`GET ${VERSION}`]: [status(404), { ...waiting, source: null }, signed],
      'PUT addon/extension@oldtown/': [cut, status(409, 'Version 1.5.0 already exists.')],
    });
    expect((await m.run())['oldtown.xpi']).toEqual(SIGNED);
    expect(m.calls.filter((c) => c.startsWith('PATCH'))).toHaveLength(1);
  });

  it('abandonne au bout de 15 minutes, pas avant', async () => {
    const m = mozilla({ ...usual, ...previous, [`GET ${VERSION}`]: [status(404), waiting] });
    await m.run();
    expect(m.minutes()).toBeGreaterThanOrEqual(15);
    expect(m.minutes()).toBeLessThan(16);
  });

  it.each([
    ['trop lente', { [`GET ${VERSION}`]: [status(404), waiting] }, 'rien après 15 minutes'],
    [
      'refusée à la validation',
      {
        'GET upload/u1/': [
          {
            uuid: 'u1',
            processed: true,
            valid: false,
            validation: {
              messages: [
                { type: 'error', message: 'manifeste\ninvalide' },
                { type: 'warning', message: 'détail' },
              ],
            },
          },
        ],
      },
      'paquet refusé : manifeste invalide',
    ],
    [
      'refusée à la relecture',
      { [`GET ${VERSION}`]: [status(404), { ...waiting, file: { status: 'disabled' } }] },
      'refusée par Mozilla',
    ],
    ['aux clés refusées', { [`GET ${VERSION}`]: [status(401, 'clé')] }, 'HTTP 401 clé'],
    [
      'injoignable',
      { [`GET ${VERSION}`]: [new TypeError('réseau')] },
      'injoignable : TypeError: réseau',
    ],
    [
      'au numéro déjà pris par un autre paquet',
      { [`GET ${VERSION}`]: [{ ...signed, approval_notes: `Submitted package: ${hash(old)}` }] },
      'déjà pris chez Mozilla par un autre paquet',
    ],
    [
      'au fichier abîmé',
      { [`GET ${SIGNED_URL}`]: [new Response(new Uint8Array([9]))] },
      'ne correspond pas à son empreinte',
    ],
    [
      'servie d’ailleurs',
      {
        [`GET ${VERSION}`]: [
          status(404),
          { ...signed, file: { ...signed.file, url: 'https://exemple.net/a.xpi' } },
        ],
      },
      'adresse inattendue',
    ],
  ])('%s : la release reprend la version précédente', async (_name, answers, reason) => {
    const m = mozilla({ ...usual, ...answers, ...previous });
    const files = await m.run();
    expect(Object.keys(files).sort()).toEqual(['firefox-updates.json', 'oldtown.xpi']);
    expect(files['oldtown.xpi']).toEqual(old);
    expect(JSON.parse(Buffer.from(files['firefox-updates.json'] ?? []).toString())).toEqual(
      oldList,
    );
    const warning = m.lines.find((line) => line.startsWith('::warning'));
    expect(warning).toContain(reason);
    expect(m.lines.join('\n')).not.toContain(KEYS.secret);
  });

  it('ni signature ni version précédente : aucun fichier Firefox', async () => {
    const m = mozilla({
      [`GET ${VERSION}`]: [status(401)],
      [`GET ${GITHUB}oldtown.xpi`]: [status(404)],
    });
    expect(await m.run()).toEqual({});
  });

  it('sans clés : Mozilla n’est jamais appelée, la version précédente reste', async () => {
    const first = mozilla({ [`GET ${GITHUB}oldtown.xpi`]: [status(404)] });
    expect(await first.run({})).toEqual({});
    expect(first.lines.join()).not.toContain('::warning');
    const later = mozilla(previous);
    expect(Object.keys(await later.run({})).sort()).toEqual([
      'firefox-updates.json',
      'oldtown.xpi',
    ]);
    expect([...first.calls, ...later.calls].every((c) => c.startsWith(`GET ${GITHUB}`))).toBe(true);
  });

  it('une clé sans l’autre arrête tout, avant toute publication', async () => {
    const m = mozilla(previous);
    await expect(m.run({ AMO_JWT_ISSUER: 'user:1:2' })).rejects.toThrow(/vont ensemble/);
    await expect(m.run({ AMO_JWT_SECRET: 'x', AMO_JWT_ISSUER: '' })).rejects.toThrow(/ensemble/);
    expect(m.calls).toEqual([]);
  });

  it('GitHub se coupe puis répond : la version précédente est reprise', async () => {
    const m = mozilla({
      [`GET ${VERSION}`]: [status(401)],
      [`GET ${GITHUB}oldtown.xpi`]: [cut, status(502), new Response(old)],
      [`GET ${GITHUB}firefox-updates.json`]: [new TypeError('coupure'), oldList],
    });
    expect((await m.run())['oldtown.xpi']).toEqual(old);
  });

  it.each([
    ['injoignable', { [`GET ${GITHUB}oldtown.xpi`]: [status(502)] }],
    ['incomplète', { [`GET ${GITHUB}firefox-updates.json`]: [status(404)] }],
    ['incohérente', { [`GET ${GITHUB}oldtown.xpi`]: [new Response(SIGNED)] }],
  ])('version précédente %s : la release s’arrête, à relancer', async (_name, answers) => {
    const m = mozilla({ [`GET ${VERSION}`]: [status(401)], ...previous, ...answers });
    await expect(m.run()).rejects.toThrow(/précédente/);
    expect(m.minutes()).toBeLessThan(5);
  });
});
