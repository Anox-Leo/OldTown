import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { type Server, createServer } from 'node:net';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { Cli, Relay, eventually } from '../test/processes';

export const TEXT = 'Voilà un texte accentué, reçu depuis un téléphone : é è à ç œ.';

export interface Samples {
  image: string;
  text: string;
  archive: string;
}

export interface Phone {
  readonly relayUrl: string;
  readonly samples: Samples;
  file(name: string, content: string | Uint8Array): string;
  approve(offer: string): Promise<void>;
  send(to: string, text: string): Promise<void>;
  sendFile(to: string, file: string): Promise<void>;
  expire(blobId: string): void;
  relayFrozen<T>(act: () => Promise<T>): Promise<T>;
  sendCode(to: string, code: string, verified: boolean): Promise<void>;
  receivedText(text: string, act: () => Promise<void>): Promise<void>;
  receivedFile(name: string, act: () => Promise<void>): Promise<Buffer>;
  pairComputer(): Promise<Pick<Phone, 'send' | 'sendFile'>>;
  dispose(): Promise<void>;
}

function samples(dir: string): Samples {
  const at = (name: string) => path.join(dir, name);
  const files = {
    image: at('photo été.png'),
    text: at('notes été.txt'),
    archive: at('archive\u00a0n°1.zip'),
  };
  copyFileSync(path.resolve(__dirname, '../public/icons/icon-128.png'), files.image);
  writeFileSync(files.text, `${TEXT}\n`.repeat(20));
  writeFileSync(files.archive, Buffer.alloc(3000, 1));
  return files;
}

async function relayCodes(cli: Cli, to: string, socket: string, line: object): Promise<void> {
  const server: Server = createServer((client) => {
    for (const l of [{ type: 'hello', protocol: 1, daemon: 'e2e', code_ttl: 600 }, line])
      client.write(`${JSON.stringify(l)}\n`);
  });
  await new Promise<void>((resolve) => server.listen(socket, resolve));
  const bridge = cli.spawn('otp-bridge', '--to', to, '--socket', socket);
  try {
    await eventually('code relayé', () => /exemple\.net envoyé/.test(bridge.out()) || undefined);
  } finally {
    bridge.stop();
    server.close();
  }
}

async function listening<T>(
  cli: Cli,
  act: () => Promise<void>,
  heard: (messages: Record<string, unknown>[], dir: string) => T | undefined,
): Promise<T> {
  const dir = path.join(cli.home, 'recus');
  const listen = cli.listen('--download-dir', dir);
  try {
    await listen.ready;
    await act();
    return await eventually('reçu par le téléphone', () => heard(listen.messages, dir));
  } finally {
    listen.stop();
  }
}

export async function startPhone(): Promise<Phone> {
  const relay = await Relay.start();
  const cli = new Cli(relay, 'telephone');
  await cli.setupGroup();
  const sendFile = (from: Cli) => async (to: string, file: string) =>
    void (await from.run('send', '--to', to, '--file', file));
  const send = (from: Cli) => async (to: string, text: string) =>
    void (await from.run('send', '--to', to, text));
  return {
    relayUrl: relay.url,
    samples: samples(relay.dir),
    file: (name, content) => {
      const file = path.join(relay.dir, name);
      writeFileSync(file, content);
      return file;
    },
    approve: async (offer) => void (await cli.run('pair', 'sponsor', offer)),
    send: send(cli),
    sendFile: sendFile(cli),
    expire: (blobId) => {
      const db = new DatabaseSync(path.join(relay.dir, 'relay.db'));
      db.prepare('UPDATE blobs SET expires_at = 0 WHERE id = ?').run(blobId);
      db.close();
    },
    relayFrozen: (act) => relay.frozen(act),
    sendCode: (to, code, verified) =>
      relayCodes(cli, to, path.join(relay.dir, `${code}.sock`), {
        type: 'otp',
        id: `e2e-${code}`,
        code,
        display: code,
        confidence: 0.9,
        sender: { name: 'Exemple', domain: 'exemple.net' },
        sender_verified: verified,
        expires_at: new Date(Date.now() + 600_000).toISOString(),
      }),
    receivedText: (text, act) =>
      listening(cli, act, (messages) => messages.some((m) => m['body'] === text) || undefined).then(
        () => undefined,
      ),
    receivedFile: (name, act) =>
      listening(cli, act, (messages, dir) => {
        const file = path.join(dir, name);
        const announced = messages.some((m) => JSON.stringify(m).includes(name));
        return announced && existsSync(file) ? readFileSync(file) : undefined;
      }),
    pairComputer: async () => {
      const { code, done } = await cli.pairNew();
      const computer = new Cli(relay, 'ordinateur');
      await computer.run('pair', 'join', code, '--server', relay.url, '--name', 'ordinateur');
      await done;
      return { send: send(computer), sendFile: sendFile(computer) };
    },
    dispose: () => relay.dispose(),
  };
}
