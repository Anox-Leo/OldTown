import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { Peer, Relay, eventually } from '../test/processes';

export const TEXT = 'Voilà un texte accentué, reçu depuis un téléphone : é è à ç œ.';

export const OWNER = 'Alice';

export interface Samples {
  image: string;
  text: string;
  archive: string;
}

export interface Ear {
  heard(): string[][];
  raw(): string;
  file(name: string): Buffer | undefined;
  stop(): void;
}

export interface Correspondent {
  approve(offer: string): Promise<void>;
  send(to: string, text: string): Promise<void>;
  sendFile(to: string, file: string): Promise<void>;
  listen(): Promise<Ear>;
}

export interface Phone extends Correspondent {
  readonly relayUrl: string;
  readonly samples: Samples;
  file(name: string, content: string | Uint8Array): string;
  expire(blobId: string): void;
  relayFrozen<T>(act: () => Promise<T>): Promise<T>;
  sendCode(to: string, code: string, verified: boolean): Promise<void>;
  receivedText(text: string, act: () => Promise<void>): Promise<void>;
  receivedFile(name: string, act: () => Promise<void>): Promise<Buffer>;
  pairComputer(): Promise<Correspondent>;
  invite(name: string): Promise<Correspondent>;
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

interface Message {
  body?: string;
  name?: string;
  text?: string | null;
  files?: { name: string }[];
  to_user?: string;
}

function correspondent(peer: Peer, to: '--to' | '--to-user'): Correspondent {
  return {
    approve: async (offer) => void (await peer.run('sponsor', offer)),
    send: async (name, text) => void (await peer.run('send', to, name, text)),
    sendFile: async (name, file) => void (await peer.run('send', to, name, '--file', file)),
    listen: async () => {
      const dir = mkdtempSync(path.join(peer.home, 'recus-'));
      const { messages, ready, stop } = peer.listen('--download-dir', dir);
      await ready;
      return {
        heard: () =>
          (messages as Message[])
            .filter((m) => m.to_user === undefined)
            .map(({ body, name, text, files = [] }) =>
              [name, ...files.map((f) => f.name), text, body].filter((part) => part != null),
            ),
        raw: () => JSON.stringify(messages),
        file: (name) => {
          const file = path.join(dir, name);
          return existsSync(file) ? readFileSync(file) : undefined;
        },
        stop,
      };
    },
  };
}

async function listening<T>(
  peer: Peer,
  act: () => Promise<void>,
  heard: (messages: Record<string, unknown>[], dir: string) => T | undefined,
): Promise<T> {
  const dir = path.join(peer.home, 'recus');
  const listen = peer.listen('--download-dir', dir);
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
  const peer = new Peer(relay, 'telephone');
  await peer.setupGroup();
  let administers = false;
  return {
    ...correspondent(peer, '--to'),
    relayUrl: relay.url,
    samples: samples(relay.dir),
    file: (name, content) => {
      const file = path.join(relay.dir, name);
      writeFileSync(file, content);
      return file;
    },
    expire: (blobId) => {
      const db = new DatabaseSync(path.join(relay.dir, 'relay.db'));
      db.prepare('UPDATE blobs SET expires_at = 0 WHERE id = ?').run(blobId);
      db.close();
    },
    relayFrozen: (act) => relay.frozen(act),
    sendCode: async (to, code, verified) => {
      const otp = {
        code,
        display: code,
        sender_name: 'Exemple',
        sender_domain: 'exemple.net',
        sender_verified: verified,
        expires_at: Math.floor(Date.now() / 1000) + 600,
      };
      await peer.run('send-code', to, JSON.stringify(otp));
    },
    receivedText: (text, act) =>
      listening(
        peer,
        act,
        (messages) => messages.some((m) => m['body'] === text) || undefined,
      ).then(() => undefined),
    receivedFile: (name, act) =>
      listening(peer, act, (messages, dir) => {
        const file = path.join(dir, name);
        const announced = messages.some((m) => JSON.stringify(m).includes(name));
        return announced && existsSync(file) ? readFileSync(file) : undefined;
      }),
    pairComputer: async () => {
      const { line: code, done } = await peer.announce('pair');
      const computer = new Peer(relay, 'ordinateur');
      await computer.run('join', code, relay.url, 'ordinateur');
      await done;
      return correspondent(computer, '--to');
    },
    invite: async (name) => {
      if (!administers) {
        await relay.renameUser('owner', OWNER);
        await peer.run('admin-init');
        administers = true;
      }
      const { line: link, done } = await peer.announce('invite', name, OWNER);
      const person = new Peer(relay, name.toLowerCase());
      await person.run('join-invite', link, `appareil de ${name}`);
      await done;
      return correspondent(person, '--to-user');
    },
    dispose: () => relay.dispose(),
  };
}
