import { createVerify, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { assertion, publish } from '../scripts/publish-store.mjs';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const KEY = {
  client_email: 'publish@example.org',
  private_key: privateKey,
  token_uri: 'https://oauth.example.org/token',
};
const ITEM = { publisherId: 'editeur', extensionId: 'abcdefgh' };
const live = { distributionChannels: [{ crxVersion: '1.3.1' }], state: 'PUBLISHED' };

function store(answers: Record<string, unknown[]>) {
  const calls: string[] = [];
  const lines: string[] = [];
  const fake: typeof fetch = (input, init) => {
    const url = String(input);
    const method = url === KEY.token_uri ? 'token' : (url.split(':').pop() as string);
    calls.push(method);
    if (method !== 'token') {
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer jeton');
      expect(url).toContain('/v2/publishers/editeur/items/abcdefgh:');
    }
    const answer = method === 'token' ? { access_token: 'jeton' } : answers[method]?.shift();
    if (answer instanceof Response) return Promise.resolve(answer);
    return Promise.resolve(Response.json(answer ?? {}));
  };
  const run = () =>
    publish(new Uint8Array([1]), '1.3.2', ITEM, KEY, {
      fetch: fake,
      wait: () => Promise.resolve(),
      log: (line) => lines.push(line),
    });
  return { calls, lines, run };
}

describe('publication sur le Web Store', () => {
  it('signe une demande de jeton d’une heure', () => {
    const [head, claims, signature] = assertion(KEY, 1_800_000_000_000).split('.');
    const verify = createVerify('RSA-SHA256').update(`${head}.${claims}`);
    expect(verify.verify(publicKey, signature, 'base64url')).toBe(true);
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toEqual({
      iss: KEY.client_email,
      scope: 'https://www.googleapis.com/auth/chromewebstore',
      aud: KEY.token_uri,
      iat: 1_800_000_000,
      exp: 1_800_003_600,
    });
  });

  it('envoie, attend le traitement, puis publie', async () => {
    const s = store({
      fetchStatus: [
        { publishedItemRevisionStatus: live },
        { lastAsyncUploadState: 'IN_PROGRESS' },
        { lastAsyncUploadState: 'SUCCEEDED' },
      ],
      upload: [{ uploadState: 'IN_PROGRESS' }],
      publish: [{ state: 'PENDING_REVIEW' }],
    });
    await s.run();
    expect(s.calls).toEqual([
      'token',
      'fetchStatus',
      'upload',
      'fetchStatus',
      'fetchStatus',
      'publish',
    ]);
    expect(s.lines).toEqual(['1.3.2 envoyée au Web Store : PENDING_REVIEW.']);
  });

  it('remplace une version plus ancienne encore en examen', async () => {
    const s = store({
      fetchStatus: [{ submittedItemRevisionStatus: { ...live, state: 'PENDING_REVIEW' } }],
      upload: [{ uploadState: 'SUCCEEDED' }],
      publish: [{ state: 'PENDING_REVIEW' }],
    });
    await s.run();
    expect(s.calls).toEqual(['token', 'fetchStatus', 'cancelSubmission', 'upload', 'publish']);
  });

  it.each([
    ['publiée', { publishedItemRevisionStatus: revision('PUBLISHED') }],
    ['en examen', { submittedItemRevisionStatus: revision('PENDING_REVIEW') }],
  ])('ne renvoie pas une version déjà %s', async (_, status) => {
    const s = store({ fetchStatus: [status] });
    await s.run();
    expect(s.calls).toEqual(['token', 'fetchStatus']);
  });

  it.each([
    ['retirée par Google', { fetchStatus: [{ takenDown: true }] }],
    ['envoi : FAILED', { upload: [{ uploadState: 'FAILED' }] }],
    ['envoi : HTTP 400', { upload: [new Response('version', { status: 400 })] }],
    [
      'publication : REJECTED',
      { upload: [{ uploadState: 'SUCCEEDED' }], publish: [{ state: 'REJECTED' }] },
    ],
  ])('échoue clairement : %s', async (message, answers) => {
    await expect(store(answers).run()).rejects.toThrow(message);
  });
});

function revision(state: string) {
  return { state, distributionChannels: [{ crxVersion: '1.3.2' }] };
}
