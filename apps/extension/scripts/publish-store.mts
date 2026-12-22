import { createSign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const API = 'https://chromewebstore.googleapis.com';
const SCOPE = 'https://www.googleapis.com/auth/chromewebstore';
const POLL_MS = 5_000;
const POLLS = 60;

export interface ServiceAccountKey {
  client_email: string;
  private_key: string;
  token_uri: string;
}

export interface StoreItem {
  publisherId: string;
  extensionId: string;
}

interface Revision {
  state?: string;
  distributionChannels?: { crxVersion?: string }[];
}

interface Status {
  publishedItemRevisionStatus?: Revision;
  submittedItemRevisionStatus?: Revision;
  lastAsyncUploadState?: string;
  takenDown?: boolean;
}

export interface PublishDeps {
  fetch: typeof fetch;
  wait(ms: number): Promise<unknown>;
  log(line: string): void;
}

const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

export function assertion(key: ServiceAccountKey, now: number): string {
  const iat = Math.floor(now / 1000);
  const claims = {
    iss: key.client_email,
    scope: SCOPE,
    aud: key.token_uri,
    iat,
    exp: iat + 3600,
  };
  const body = `${base64url({ alg: 'RS256', typ: 'JWT' })}.${base64url(claims)}`;
  const signature = createSign('RSA-SHA256').update(body).sign(key.private_key, 'base64url');
  return `${body}.${signature}`;
}

async function json<T>(what: string, response: Response): Promise<T> {
  const text = await response.text();
  if (!response.ok) throw new Error(`${what} : HTTP ${response.status} ${text}`);
  return (text ? JSON.parse(text) : {}) as T;
}

async function accessToken(key: ServiceAccountKey, deps: PublishDeps): Promise<string> {
  const response = await deps.fetch(key.token_uri, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: assertion(key, Date.now()),
    }),
  });
  if (!response.ok) throw new Error(`jeton refusé : HTTP ${response.status}`);
  return ((await response.json()) as { access_token: string }).access_token;
}

function holds(revision: Revision | undefined, version: string): boolean {
  return revision?.distributionChannels?.some((c) => c.crxVersion === version) ?? false;
}

export async function publish(
  zip: Uint8Array<ArrayBuffer>,
  version: string,
  item: StoreItem,
  key: ServiceAccountKey,
  deps: PublishDeps,
): Promise<void> {
  const token = await accessToken(key, deps);
  const name = `publishers/${item.publisherId}/items/${item.extensionId}`;
  const call = async <T,>(what: string, url: string, init: RequestInit = {}): Promise<T> =>
    json<T>(
      what,
      await deps.fetch(url, { ...init, headers: { Authorization: `Bearer ${token}` } }),
    );
  const status = () => call<Status>('état', `${API}/v2/${name}:fetchStatus`);

  const before = await status();
  if (before.takenDown) throw new Error('extension retirée par Google : voir le tableau de bord');
  if (holds(before.publishedItemRevisionStatus, version)) {
    deps.log(`${version} est déjà publiée.`);
    return;
  }
  const submitted = before.submittedItemRevisionStatus;
  if (submitted?.state === 'PENDING_REVIEW') {
    if (holds(submitted, version)) {
      deps.log(`${version} est déjà en cours d'examen.`);
      return;
    }
    await call('annulation', `${API}/v2/${name}:cancelSubmission`, { method: 'POST' });
    deps.log("version précédente retirée de l'examen.");
  }

  const upload = await call<{ uploadState?: string }>('envoi', `${API}/upload/v2/${name}:upload`, {
    method: 'POST',
    body: zip,
  });
  let state = upload.uploadState;
  for (let poll = 0; state === 'IN_PROGRESS' && poll < POLLS; poll += 1) {
    await deps.wait(POLL_MS);
    state = (await status()).lastAsyncUploadState;
  }
  if (state !== 'SUCCEEDED') throw new Error(`envoi : ${state ?? 'état inconnu'}`);

  const result = await call<{ state?: string }>('publication', `${API}/v2/${name}:publish`, {
    method: 'POST',
  });
  if (!['PENDING_REVIEW', 'PUBLISHED'].includes(result.state ?? '')) {
    throw new Error(`publication : ${result.state ?? 'état inconnu'}`);
  }
  deps.log(`${version} envoyée au Web Store : ${result.state}.`);
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`variable ${name} manquante`);
  return value;
}

if (import.meta.main) {
  const [path, version] = process.argv.slice(2);
  if (!path || !version) throw new Error('usage : publish-store.mts <paquet.zip> <version>');
  await publish(
    new Uint8Array(await readFile(path)),
    version,
    { publisherId: required('CWS_PUBLISHER_ID'), extensionId: required('CWS_EXTENSION_ID') },
    JSON.parse(required('CWS_SERVICE_ACCOUNT_KEY')) as ServiceAccountKey,
    { fetch, wait: sleep, log: (line) => console.log(line) },
  );
}
