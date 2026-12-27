import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

export const ROOT = path.resolve(__dirname, '../../..');
const run = promisify(execFile);

export function binary(name: string): string {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  return process.env['OT_BIN_DIR']
    ? path.join(process.env['OT_BIN_DIR'], exe)
    : path.join(ROOT, 'target/debug', exe);
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() =>
        typeof addr === 'object' && addr ? resolve(addr.port) : reject(new Error('port')),
      );
    });
  });
}

export async function eventually<T>(
  what: string,
  check: () => T | undefined | Promise<T | undefined>,
  timeout = 15_000,
): Promise<T> {
  const until = Date.now() + timeout;
  for (;;) {
    const v = await check();
    if (v !== undefined && v !== false) return v;
    if (Date.now() > until) throw new Error(`délai dépassé : ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

export class Relay {
  private constructor(
    readonly dir: string,
    readonly url: string,
    private proc: ChildProcess,
    readonly port: number,
  ) {}

  static async start(): Promise<Relay> {
    const dir = mkdtempSync(path.join(tmpdir(), 'ot-ext-'));
    const port = await freePort();
    const proc = spawn(
      binary('ot-server'),
      ['serve', '--db', path.join(dir, 'relay.db'), '--listen', `127.0.0.1:${port}`],
      { stdio: ['ignore', 'ignore', 'inherit'] },
    );
    const relay = new Relay(dir, `ws://127.0.0.1:${port}`, proc, port);
    await eventually('démarrage du relais', async () => {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/healthz`);
        return res.ok || undefined;
      } catch {
        return undefined;
      }
    });
    return relay;
  }

  async addDevice(name: string, publicKey: string): Promise<string> {
    const { stdout } = await run(binary('ot-server'), [
      '--db',
      path.join(this.dir, 'relay.db'),
      'device',
      'add',
      name,
      publicKey,
    ]);
    const id = stdout.split('\n')[0]?.trim();
    if (!id?.startsWith('dev_')) throw new Error(`device add : ${stdout}`);
    return id;
  }

  async renameUser(user: string, name: string): Promise<void> {
    await run(binary('ot-server'), [
      '--db',
      path.join(this.dir, 'relay.db'),
      'user',
      'rename',
      user,
      name,
    ]);
  }

  async frozen<T>(act: () => Promise<T>): Promise<T> {
    this.proc.kill('SIGSTOP');
    try {
      return await act();
    } finally {
      this.proc.kill('SIGCONT');
    }
  }

  async stop(): Promise<void> {
    if (this.proc.exitCode !== null) return;
    const exited = new Promise((r) => this.proc.once('exit', r));
    this.proc.kill();
    await exited;
  }

  async restart(): Promise<void> {
    await this.stop();
    this.proc = spawn(
      binary('ot-server'),
      ['serve', '--db', path.join(this.dir, 'relay.db'), '--listen', `127.0.0.1:${this.port}`],
      { stdio: ['ignore', 'ignore', 'inherit'] },
    );
    await eventually('redémarrage du relais', async () => {
      try {
        return (await fetch(`http://127.0.0.1:${this.port}/healthz`)).ok || undefined;
      } catch {
        return undefined;
      }
    });
  }

  async dispose(): Promise<void> {
    await this.stop();
    rmSync(this.dir, { recursive: true, force: true });
  }
}

export class Cli {
  readonly home: string;

  constructor(
    private readonly relay: Relay,
    readonly name: string,
  ) {
    this.home = path.join(relay.dir, name);
  }

  run(...args: string[]): Promise<{ stdout: string; stderr: string }> {
    return run(binary('ot'), ['--home', this.home, ...args], { timeout: 60_000 });
  }

  async setupGroup(): Promise<string> {
    const { stdout } = await this.run('init', '--server', this.relay.url, '--name', this.name);
    const pk = /Clé publique\s*:\s*(\S+)/.exec(stdout)?.[1];
    if (!pk) throw new Error(`ot init : ${stdout}`);
    const id = await this.relay.addDevice(this.name, pk);
    await this.run('init', '--device-id', id);
    await this.run('group', 'init');
    return id;
  }

  listen(...args: string[]): {
    messages: Record<string, unknown>[];
    ready: Promise<void>;
    stop(): void;
  } {
    const proc = spawn(binary('ot'), ['--home', this.home, 'listen', '--json', ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const messages: Record<string, unknown>[] = [];
    const ready = new Promise<void>((resolve, reject) => {
      let log = '';
      proc.stderr.on('data', (chunk: Buffer) => {
        process.stderr.write(chunk);
        log += chunk.toString('utf8');
        if (log.includes('connecté,')) resolve();
      });
      proc.on('exit', (code) =>
        reject(new Error(`ot listen terminé (${code}) avant la connexion`)),
      );
    });
    ready.catch(() => undefined);
    let buf = '';
    proc.stdout.on('data', (chunk: Buffer) => {
      buf += chunk.toString('utf8');
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) messages.push(JSON.parse(line) as Record<string, unknown>);
      }
    });
    return { messages, ready, stop: () => proc.kill() };
  }

  spawn(...args: string[]): { out: () => string; done: Promise<string>; stop(): void } {
    const proc = spawn(binary('ot'), ['--home', this.home, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    proc.stdout.on('data', (c: Buffer) => (out += c.toString('utf8')));
    proc.stderr.on('data', (c: Buffer) => (out += c.toString('utf8')));
    const done = new Promise<string>((resolve, reject) => {
      proc.on('exit', (code) =>
        code === 0 ? resolve(out) : reject(new Error(`ot ${args.join(' ')} : ${out}`)),
      );
    });
    done.catch(() => undefined);
    return { out: () => out, done, stop: () => proc.kill() };
  }

  async pairNew(): Promise<{ code: string; done: Promise<string> }> {
    const proc = spawn(binary('ot'), ['--home', this.home, 'pair', 'new'], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let out = '';
    const done = new Promise<string>((resolve, reject) => {
      proc.on('exit', (code) =>
        code === 0 ? resolve(out) : reject(new Error(`ot pair new : ${out}`)),
      );
    });
    proc.stdout.on('data', (c: Buffer) => (out += c.toString('utf8')));
    const code = await eventually('code d’appairage', () => /\b(ot1-\S+)/.exec(out)?.[1]);
    return { code, done };
  }
}
