import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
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

export class Peer {
  readonly home: string;

  constructor(
    private readonly relay: Relay,
    readonly name: string,
  ) {
    this.home = path.join(relay.dir, name);
  }

  run(...args: string[]): Promise<{ stdout: string; stderr: string }> {
    return run(binary('ot-peer'), ['--home', this.home, ...args], { timeout: 60_000 });
  }

  async setupGroup(): Promise<string> {
    const { stdout } = await this.run('init', this.relay.url, this.name);
    const id = await this.relay.addDevice(this.name, stdout.trim());
    await this.run('register', id);
    return id;
  }

  listen(...args: string[]): {
    messages: Record<string, unknown>[];
    ready: Promise<void>;
    stop(): void;
  } {
    const proc = spawn(binary('ot-peer'), ['--home', this.home, 'listen', ...args], {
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
      proc.on('exit', (code) => reject(new Error(`listen terminé (${code}) avant la connexion`)));
    });
    ready.catch(() => undefined);
    onLines(proc, (line) => messages.push(JSON.parse(line) as Record<string, unknown>));
    return { messages, ready, stop: () => proc.kill() };
  }

  async announce(...args: string[]): Promise<{ line: string; done: Promise<void> }> {
    const proc = spawn(binary('ot-peer'), ['--home', this.home, ...args], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const done = new Promise<void>((resolve, reject) => {
      proc.on('exit', (code) =>
        code === 0 ? resolve() : reject(new Error(`${args[0]} terminé (${code})`)),
      );
    });
    const line = new Promise<string>((resolve) => onLines(proc, resolve));
    return { line: await Promise.race([line, done.then(() => line)]), done };
  }
}

function onLines(proc: ChildProcess, heard: (line: string) => void): void {
  if (proc.stdout) createInterface({ input: proc.stdout }).on('line', heard);
}
