import { createHash, createHmac, randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const API = 'https://addons.mozilla.org/api/v5/addons/';
const GUID = 'extension@oldtown';
const POLL_MS = 10_000;
const DEADLINE_MS = 15 * 60_000;
const REQUEST_MS = 60_000;
const FIXED_NAME = 'oldtown.xpi';
const UPDATES = 'firefox-updates.json';
const PREVIOUS_MS = 2 * 60_000;

type Bytes = Uint8Array<ArrayBuffer>;

export interface MozillaKeys {
  issuer: string;
  secret: string;
}

export interface Submission {
  version: string;
  zip: Bytes;
  source: Bytes;
}

export interface SignDeps {
  fetch: typeof fetch;
  wait(ms: number): Promise<unknown>;
  now(): number;
  log(line: string): void;
}

export interface ReleaseFile {
  name: string;
  data: Bytes;
}

interface Answer {
  status: number;
  body: Bytes;
}

interface Upload {
  uuid: string;
  processed: boolean;
  valid: boolean;
  validation?: { messages?: { type?: string; message?: string }[] };
}

interface Version {
  source?: string | null;
  approval_notes?: string | null;
  file: { status: 'public' | 'disabled' | 'unreviewed'; url: string; hash: string };
}

const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const sha256 = (data: Bytes) => `sha256:${createHash('sha256').update(data).digest('hex')}`;
const text = ({ body }: Answer) => Buffer.from(body).toString();

export function token({ issuer, secret }: MozillaKeys, now: number): string {
  const iat = Math.floor(now / 1000);
  const claims = { iss: issuer, jti: randomUUID(), iat, exp: iat + 240 };
  const body = `${base64url({ alg: 'HS256', typ: 'JWT' })}.${base64url(claims)}`;
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}

function form(fields: Record<string, string | File>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

function json<T>(what: string, answer: Answer): T {
  if (answer.status >= 400) throw new Error(`${what} : HTTP ${answer.status} ${text(answer)}`);
  return JSON.parse(text(answer)) as T;
}

async function insist(
  who: string,
  ask: () => Promise<Response>,
  until: number,
  deps: SignDeps,
): Promise<Answer> {
  for (;;) {
    let reason: string;
    try {
      const response = await ask();
      const body = new Uint8Array(await response.arrayBuffer());
      if (response.status !== 429 && response.status < 500) {
        return { status: response.status, body };
      }
      reason = `HTTP ${response.status}`;
    } catch (e) {
      reason = String(e);
    }
    if (deps.now() >= until) throw new Error(`${who} injoignable : ${reason}`);
    await deps.wait(POLL_MS);
  }
}

export async function sign(
  { version, zip, source }: Submission,
  keys: MozillaKeys,
  deps: SignDeps,
): Promise<Bytes> {
  const until = deps.now() + DEADLINE_MS;
  const versionUrl = `addon/${GUID}/versions/v${version}/`;
  const print = sha256(zip);

  const request = (url: string, init: RequestInit = {}) => {
    const ask = () =>
      deps.fetch(new URL(url, API), {
        ...init,
        signal: AbortSignal.timeout(REQUEST_MS),
        headers: { ...init.headers, Authorization: `JWT ${token(keys, deps.now())}` },
      });
    return insist('Mozilla', ask, until, deps);
  };

  const poll = async <T, R>(what: string, url: string, done: (state: T) => R | undefined) => {
    for (;;) {
      const found = done(json<T>(what, await request(url)));
      if (found !== undefined) return found;
      if (deps.now() >= until) throw new Error(`${what} : toujours rien après 15 minutes`);
      await deps.wait(POLL_MS);
    }
  };

  const submit = async (): Promise<Version> => {
    const upload = form({ channel: 'unlisted', upload: new File([zip], 'oldtown-firefox.zip') });
    const { uuid } = json<Upload>(
      'envoi',
      await request('upload/', { method: 'POST', body: upload }),
    );
    await poll('validation', `upload/${uuid}/`, (state: Upload) => {
      if (state.processed && !state.valid) {
        const errors = state.validation?.messages?.filter((m) => m.type === 'error') ?? [];
        throw new Error(`paquet refusé : ${errors.map((m) => m.message).join(' ; ')}`);
      }
      return state.processed || undefined;
    });
    const notes = `Build instructions: apps/extension/BUILD-FIREFOX.md in the source archive. Submitted package: ${print}`;
    const created = await request(`addon/${GUID}/`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: { upload: uuid, approval_notes: notes } }),
    });
    deps.log(`${version} envoyée à Mozilla.`);
    if (created.status === 409) return json<Version>('version', await request(versionUrl));
    return json<{ version: Version }>('version', created).version;
  };

  const known = await request(versionUrl);
  if (known.status !== 404) deps.log(`${version} est déjà chez Mozilla : reprise.`);
  const sent = known.status === 404 ? await submit() : json<Version>('état', known);
  if (!sent.approval_notes?.includes(print)) {
    throw new Error('ce numéro est déjà pris chez Mozilla par un autre paquet, il en faut un neuf');
  }
  if (!sent.source) {
    const body = form({ source: new File([source], 'oldtown-source.zip') });
    json('code source', await request(versionUrl, { method: 'PATCH', body }));
  }

  const file = await poll('signature', versionUrl, (state: Version) => {
    if (state.file.status === 'disabled') throw new Error('version refusée par Mozilla');
    return state.file.status === 'public' ? state.file : undefined;
  });
  if (new URL(file.url).origin !== new URL(API).origin) throw new Error('adresse inattendue');
  const { status, body: xpi } = await request(file.url);
  if (status !== 200) throw new Error(`téléchargement : HTTP ${status}`);
  if (sha256(xpi) !== file.hash)
    throw new Error('le fichier signé ne correspond pas à son empreinte');
  deps.log(`${version} signée par Mozilla.`);
  return xpi;
}

interface Updates {
  addons: Record<
    string,
    { updates: { version: string; update_link: string; update_hash: string }[] }
  >;
}

export function updates(version: string, xpi: Bytes, repository: string): Updates {
  const update_link = `https://github.com/${repository}/releases/download/v${version}/oldtown-firefox-v${version}.xpi`;
  return {
    addons: { [GUID]: { updates: [{ version, update_link, update_hash: sha256(xpi) }] } },
  };
}

export async function previous(repository: string, deps: SignDeps): Promise<ReleaseFile[]> {
  const until = deps.now() + PREVIOUS_MS;
  const files: ReleaseFile[] = [];
  for (const name of [FIXED_NAME, UPDATES]) {
    const url = `https://github.com/${repository}/releases/latest/download/${name}`;
    const ask = () => deps.fetch(url, { signal: AbortSignal.timeout(REQUEST_MS) });
    const { status, body } = await insist('release précédente', ask, until, deps);
    if (status === 404 && files.length === 0) {
      deps.log('Aucune version Firefox précédente à reprendre.');
      return [];
    }
    if (status !== 200) throw new Error(`release précédente, ${name} : HTTP ${status}`);
    files.push({ name, data: body });
  }
  const [xpi, list] = files as [ReleaseFile, ReleaseFile];
  const { addons } = JSON.parse(Buffer.from(list.data).toString()) as Updates;
  const [last] = addons[GUID]?.updates ?? [];
  if (last?.update_hash !== sha256(xpi.data)) {
    throw new Error('release précédente : le XPI ne correspond pas à son empreinte');
  }
  deps.log(`Version Firefox ${last.version} reprise de la release précédente.`);
  return files;
}

export async function releaseFiles(
  submission: Submission,
  keys: MozillaKeys | undefined,
  repository: string,
  deps: SignDeps,
): Promise<ReleaseFile[]> {
  if (!keys) {
    deps.log('Pas de clés Mozilla : rien n’est envoyé.');
    return previous(repository, deps);
  }
  const { version } = submission;
  let xpi: Bytes;
  try {
    xpi = await sign(submission, keys, deps);
  } catch (e) {
    const reason = String(e instanceof Error ? e.message : e).replace(/\s+/g, ' ');
    deps.log(`::warning title=Firefox::${version} non signée : ${reason.slice(0, 500)}`);
    return previous(repository, deps);
  }
  const list = `${JSON.stringify(updates(version, xpi, repository), null, 2)}\n`;
  return [
    { name: `oldtown-firefox-v${version}.xpi`, data: xpi },
    { name: FIXED_NAME, data: xpi },
    { name: UPDATES, data: new Uint8Array(Buffer.from(list)) },
  ];
}

export async function main(
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  deps: SignDeps,
): Promise<void> {
  const [zip, source, version, out] = args;
  const { AMO_JWT_ISSUER: issuer, AMO_JWT_SECRET: secret, GITHUB_REPOSITORY: repository } = env;
  if (!zip || !source || !version || !out || !repository) {
    throw new Error('usage : sign-firefox.mts <paquet.zip> <source.zip> <version> <dossier>');
  }
  if (!issuer !== !secret) throw new Error('AMO_JWT_ISSUER et AMO_JWT_SECRET vont ensemble');
  const read = async (file: string) => new Uint8Array(await readFile(file));
  const submission = { version, zip: await read(zip), source: await read(source) };
  const keys = issuer && secret ? { issuer, secret } : undefined;
  for (const { name, data } of await releaseFiles(submission, keys, repository, deps)) {
    await writeFile(path.join(out, name), data);
  }
}

if (import.meta.main) {
  const log = (line: string) => console.log(line);
  await main(process.argv.slice(2), process.env, { fetch, wait: sleep, now: Date.now, log });
}
