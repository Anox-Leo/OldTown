import { copyFileSync, writeFileSync } from 'node:fs';
import { type Server, createServer } from 'node:net';
import path from 'node:path';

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
  approve(offer: string): Promise<void>;
  send(to: string, text: string): Promise<void>;
  sendFile(to: string, file: string): Promise<void>;
  sendCode(to: string, code: string, verified: boolean): Promise<void>;
  pairComputer(): Promise<Pick<Phone, 'send'>>;
  dispose(): Promise<void>;
}

function samples(dir: string): Samples {
  const at = (name: string) => path.join(dir, name);
  const files = {
    image: at('photo été.png'),
    text: at('notes été.txt'),
    archive: at('archive.zip'),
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

export async function startPhone(): Promise<Phone> {
  const relay = await Relay.start();
  const cli = new Cli(relay, 'telephone');
  await cli.setupGroup();
  const send = (from: Cli) => async (to: string, text: string) =>
    void (await from.run('send', '--to', to, text));
  return {
    relayUrl: relay.url,
    samples: samples(relay.dir),
    approve: async (offer) => void (await cli.run('pair', 'sponsor', offer)),
    send: send(cli),
    sendFile: async (to, file) => void (await cli.run('send', '--to', to, '--file', file)),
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
    pairComputer: async () => {
      const { code, done } = await cli.pairNew();
      const computer = new Cli(relay, 'ordinateur');
      await computer.run('pair', 'join', code, '--server', relay.url, '--name', 'ordinateur');
      await done;
      return { send: send(computer) };
    },
    dispose: () => relay.dispose(),
  };
}
