import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { IDBFactory } from 'fake-indexeddb';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { Engine, HISTORY_LEN, NO_RECIPIENT } from '../src/background/engine';
import {
  FORWARD_COPIES,
  type ForwardHost,
  type ForwardPlan,
  type ForwardStep,
  Forwarding,
  type Pace,
  forwardParts,
  forwardPlan,
} from '../src/background/forwarding';
import { IndexedDbKeySource, SecretStore } from '../src/background/secrets';
import { type FileView, type Item, filesOf, userChannel } from '../src/shared/api';
import { OtFailure } from '../src/shared/failure';
import { Cli, MemFiles, MemoryKV, Relay, eventually as within, loadWasm } from './support';

const eventually: typeof within = (what, check, timeout = 6_000) => within(what, check, timeout);

const ALICE = 'user:u-alice';
const LAPTOP = 'd-laptop';

const file = (id: string, over: Partial<FileView> = {}): FileView => ({
  blobId: id,
  name: `${id}.jpg`,
  mime: 'image/jpeg',
  size: 10,
  ...over,
});

const item = (msgId: string, at: number, over: Partial<Item> = {}): Item => ({
  msgId,
  from: 'd-bob',
  fromName: 'Bob',
  createdAt: new Date(at).toISOString(),
  kind: over.files ? 'post' : 'text',
  body: '',
  to: [],
  ...over,
});

const history = [
  item('m3', 30, { body: 'après' }),
  item('m2', 20, { body: 'Les photos', files: [file('a'), file('b')] }),
  item('m1', 10, { body: 'avant' }),
];

function counter(): () => string {
  let n = 0;
  return () => String(++n);
}

describe('plan d’un transfert', () => {
  it('une photo seule part sans le texte de son message', () => {
    const [one] = forwardParts([{ msgId: 'm2', blobIds: ['b'] }], history);
    expect(one).toMatchObject({ name: 'b.jpg', files: [{ blobId: 'b' }] });
    expect(one?.text).toBeUndefined();
    const [whole] = forwardParts([{ msgId: 'm2' }], history);
    expect(whole).toMatchObject({ name: '2 photos', text: 'Les photos' });
  });

  it('un message part sans sa citation, et le plan sait d’où il vient', () => {
    const reply = { msgId: 'm1', from: 'd-bob', excerpt: 'avant' };
    const [part] = forwardParts([{ msgId: 'm9' }], [item('m9', 1, { body: 'Oui !', reply })]);
    expect(part).toEqual({ msgId: 'm9', name: 'Message', text: 'Oui !', files: [] });
  });

  it('le nom d’un fichier seul n’est pas un texte', () => {
    const old = item('m9', 1, { kind: 'file', body: 'a.jpg', file: file('a') });
    const [part] = forwardParts([{ msgId: 'm9' }], [old]);
    expect(part?.text).toBeUndefined();
    expect(part?.files.map((f) => f.blobId)).toEqual(['a']);
  });

  it('vignettes et durées suivent', () => {
    const video = file('v', { mime: 'video/mp4', thumb: 'UklG', durationMs: 42 });
    const [part] = forwardParts([{ msgId: 'm9' }], [item('m9', 1, { files: [video] })]);
    expect(part?.files).toMatchObject([{ thumb: 'UklG', durationMs: 42 }]);
  });

  it('un message sorti de l’historique, ou un fichier inconnu, reste au plan sans contenu', () => {
    const parts = forwardParts(
      [{ msgId: 'm0' }, { msgId: 'm1' }, { msgId: 'm2', blobIds: ['a', 'z'] }],
      history,
    );
    expect(parts.map((p) => [p.text, p.files.length])).toEqual([
      [undefined, 0],
      ['avant', 0],
      [undefined, 0],
    ]);
  });

  it('chaque destinataire a ses propres sources, puis la note', () => {
    const parts = forwardParts([{ msgId: 'm3' }, { msgId: 'm2' }, { msgId: 'm1' }], history);
    const plan = forwardPlan(parts, [ALICE, LAPTOP, ALICE], ' Regarde ', counter());
    const shown = plan.steps.map((s) => [s.to, plan.messages[s.message]?.text]);
    expect(shown).toEqual(
      [ALICE, LAPTOP].flatMap((to) =>
        ['avant', 'Les photos', 'après', 'Regarde'].map((t) => [to, t]),
      ),
    );
    const paths = plan.steps.flatMap((s) => s.paths);
    expect(paths).toHaveLength(4);
    expect(new Set(paths).size).toBe(4);
    expect(paths.every((p) => p.startsWith(`${FORWARD_COPIES}/`))).toBe(true);
    expect(forwardPlan(parts, [ALICE], '  ').steps).toHaveLength(3);
  });
});

function fakeHost(over: Partial<ForwardHost> = {}, pace?: Partial<Pace>) {
  const log: string[] = [];
  let stored: ForwardPlan | undefined;
  let chain: Promise<unknown> = Promise.resolve();
  const host: ForwardHost = {
    write: (task) => {
      const run = chain.then(task);
      chain = run.catch(() => undefined);
      return run;
    },
    history: async () => history,
    save: async (plan) => void (stored = structuredClone(plan)),
    online: () => true,
    seal: async (message, step) => {
      if (!message.text && message.files.length === 0)
        throw new OtFailure('file_unreadable', 'absent');
      return {
        item: item(step.id, 1, { outgoing: true, to: [step.to], body: message.text ?? '' }),
        envs: [JSON.stringify({ msg_id: step.id })],
      };
    },
    commit: async (sealed) => void log.push(`${sealed.item.to?.[0]} ${sealed.item.body}`),
    withdraw: async (i) => void log.push(`retiré ${i.body}`),
    settle: async (i) => void log.push(`soldé ${i.body}`),
    limited: () => false,
    informed: () => true,
    release: () => undefined,
    erase: async () => undefined,
    abandon: async () => undefined,
    prune: () => undefined,
    changed: () => undefined,
    stayAwake: vi.fn(),
    log: () => undefined,
    ...over,
  };
  const forwarding = new Forwarding(host, pace);
  const settled = () => eventually('au repos', () => !forwarding.busy() || undefined);
  return { host, forwarding, log, settled, stored: () => stored };
}

describe('déroulé d’un transfert', () => {
  const all = [{ msgId: 'm3' }, { msgId: 'm2' }, { msgId: 'm1' }];

  it('les destinataires sont servis l’un après l’autre, puis la note', async () => {
    const { host, forwarding, log, settled } = fakeHost();
    await forwarding.add(all, [ALICE, LAPTOP], ' Regarde ');
    expect(forwarding.busy()).toBe(true);
    await settled();
    expect(log).toEqual(
      [ALICE, LAPTOP].flatMap((to) =>
        ['avant', 'Les photos', 'après', 'Regarde'].map((t) => `${to} ${t}`),
      ),
    );
    expect(host.stayAwake).toHaveBeenCalled();
  });

  it('un message absent est signalé à chacun, les autres partent', async () => {
    const { forwarding, log, settled } = fakeHost();
    await forwarding.add([{ msgId: 'm0' }, { msgId: 'm1' }], [ALICE, LAPTOP], '');
    await settled();
    expect(log).toEqual([`${ALICE} avant`, `${LAPTOP} avant`]);
    expect(forwarding.views().map((v) => [v.channel, v.errorKind])).toEqual([
      [ALICE, 'file_unreadable'],
      [LAPTOP, 'file_unreadable'],
    ]);
  });

  it('chaque étape quitte le plan une fois acceptée par le relais, pas avant', async () => {
    const { forwarding, settled, stored } = fakeHost();
    await forwarding.add([{ msgId: 'm1' }], [ALICE], '');
    await settled();
    const [step] = stored()?.steps as ForwardStep[];
    expect(step?.sealed).toBeDefined();
    await forwarding.accepted(step?.id ?? '');
    expect(stored()).toBeUndefined();
  });

  it('refusé par le relais : retiré de la conversation, signalé, puis réessayé en neuf', async () => {
    const { forwarding, log, settled, stored } = fakeHost();
    await forwarding.add([{ msgId: 'm1' }], [ALICE], '');
    await settled();
    const id = stored()?.steps[0]?.id ?? '';
    await forwarding.refused(id, new OtFailure('not_linked', 'hors réseau'));
    expect(forwarding.views()).toMatchObject([
      { id, name: 'Message', channel: ALICE, errorKind: 'not_linked' },
    ]);
    expect(stored()?.steps[0]?.sealed).toBeUndefined();
    await forwarding.retry(id);
    await settled();
    expect(log).toEqual([`${ALICE} avant`, 'retiré avant', `${ALICE} avant`]);
    expect(forwarding.views()).toEqual([]);
  });

  it('coupé en plein envoi : il attend la connexion au lieu d’échouer, puis repart', async () => {
    let online = true;
    const base = fakeHost().host;
    const { forwarding, log, settled } = fakeHost({
      online: () => online,
      seal: (message, step, run) => {
        if (online && log.length === 0) {
          log.push('coupure');
          online = false;
          return Promise.reject(new OtFailure('interrupted', 'relais injoignable'));
        }
        return base.seal(message, step, run);
      },
    });
    await forwarding.add([{ msgId: 'm2' }], [ALICE], '');
    await settled();
    expect(forwarding.views()).toMatchObject([{ name: '2 photos', errorKind: 'offline' }]);
    online = true;
    await forwarding.run();
    expect(log).toEqual(['coupure', `${ALICE} Les photos`]);
  });

  it('arrière-plan arrêté pendant la copie : l’erreur n’est pas rangée, il repart au réveil', async () => {
    let stopping = () => undefined as void;
    const broken = new Promise<void>((resolve) => (stopping = resolve));
    const before = fakeHost({
      seal: async () => {
        stopping();
        throw new DOMException('WritableFileStream closed', 'AbortError');
      },
    });
    await before.forwarding.add([{ msgId: 'm2' }], [ALICE], '');
    await broken;
    await new Promise((resolve) => setTimeout(resolve, 200));
    const saved = before.stored() as ForwardPlan;
    before.forwarding.close();
    expect(saved.steps).toMatchObject([{ to: ALICE }]);
    expect(saved.steps[0]?.errorKind).toBeUndefined();

    const after = fakeHost();
    after.forwarding.load(saved);
    await after.forwarding.run();
    expect(after.log).toEqual([`${ALICE} Les photos`]);
  });

  it('une vraie erreur de copie finit par se voir, sauf si on annule avant', async () => {
    const seal = () => Promise.reject(new Error('disque plein'));
    const { forwarding, settled } = fakeHost({ seal }, { doubtMs: 50 });
    await forwarding.add([{ msgId: 'm2' }], [ALICE], '');
    await settled();
    const [view] = forwarding.views();
    expect(view).toMatchObject({ error: 'disque plein', errorKind: 'interrupted' });
    await forwarding.retry(view?.id ?? '');
    await forwarding.cancel(view?.id ?? '');
    await settled();
    expect(forwarding.views()).toEqual([]);
  });

  it('annuler un message en échec le retire du plan', async () => {
    const { forwarding, settled, stored } = fakeHost();
    await forwarding.add([{ msgId: 'm0' }], [ALICE], '');
    await settled();
    await forwarding.cancel(forwarding.views()[0]?.id ?? '');
    expect([forwarding.views(), stored(), forwarding.busy()]).toEqual([[], undefined, false]);
  });

  function gated(over: Partial<ForwardHost> = {}) {
    let reach = (): void => undefined;
    const reached = new Promise<void>((resolve) => (reach = resolve));
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const base = fakeHost().host;
    const host = fakeHost({
      seal: async (message, step, run) => {
        if (message.files.length === 0) return base.seal(message, step, run);
        reach();
        await gate;
        return base.seal(message, step, run);
      },
      ...over,
    });
    return { ...host, reached, release };
  }
  const everything = [ALICE, LAPTOP].flatMap((to) =>
    ['avant', 'Les photos', 'après'].map((t) => `${to} ${t}`),
  );

  it('supprimé ici : tout le plan continue, ses fichiers retenus jusqu’à la fin', async () => {
    const { forwarding, log, settled, stored, reached, release } = gated();
    await forwarding.add(all, [ALICE, LAPTOP], '');
    await reached;
    await forwarding.forget(new Set(['m2', 'm3']), false);
    expect(forwarding.blobIds()).toEqual(['a', 'b']);
    release();
    await settled();
    expect(log).toEqual(everything);
    for (const { id } of [...(stored()?.steps ?? [])]) await forwarding.accepted(id);
    expect([stored(), forwarding.blobIds()]).toEqual([undefined, []]);
  });

  it('suppression reçue : les textes partent, les fichiers échouent à la vue de tous', async () => {
    const erased: string[] = [];
    const { forwarding, log, settled, stored, reached, release } = gated({
      erase: async (p) => void erased.push(p),
    });
    await forwarding.add(all, [ALICE, LAPTOP], '');
    await reached;
    await forwarding.forget(new Set(['m2', 'm3']), true);
    expect(forwarding.blobIds()).toEqual([]);
    release();
    await settled();
    expect(log).toEqual(everything.filter((l) => !l.endsWith('Les photos')));
    expect(new Set(erased.filter((p) => p !== FORWARD_COPIES)).size).toBe(4);
    const failed = forwarding.views();
    expect(failed.map((v) => [v.channel, v.name, v.errorKind])).toEqual([
      [ALICE, '2 photos', 'file_expired'],
      [LAPTOP, '2 photos', 'file_expired'],
    ]);
    await forwarding.retry(failed[0]?.id ?? '');
    await settled();
    expect(forwarding.views()).toHaveLength(2);
    for (const { id } of failed) await forwarding.cancel(id);
    expect(forwarding.views()).toEqual([]);
    expect(JSON.stringify(stored())).not.toContain('photos');
  });

  it('suppression reçue après le scellé : il part ; refusé, il ne se réessaie plus', async () => {
    const { forwarding, log, settled, stored } = fakeHost();
    await forwarding.add([{ msgId: 'm2' }], [ALICE], '');
    await settled();
    await forwarding.forget(new Set(['m2']), true);
    expect(log).toEqual([`${ALICE} Les photos`]);
    expect([forwarding.blobIds(), forwarding.views()]).toEqual([[], []]);
    expect(JSON.stringify(stored()?.messages)).not.toContain('Les photos');
    const id = stored()?.steps[0]?.id ?? '';
    await forwarding.refused(id, new OtFailure('not_linked', 'hors réseau'));
    await forwarding.retry(id);
    await settled();
    expect(forwarding.views()).toMatchObject([{ errorKind: 'file_expired' }]);
    expect(log).toHaveLength(2);
  });

  it('le transfert lui-même supprimé ne revient pas dans la conversation', async () => {
    const { forwarding, settled, stored } = fakeHost();
    await forwarding.add([{ msgId: 'm1' }], [ALICE], '');
    await settled();
    await forwarding.forget(new Set([stored()?.steps[0]?.sealed?.item.msgId ?? '']), false);
    expect(stored()).toBeUndefined();
  });

  it('en plusieurs enveloppes, un refus garde l’élément et ne renvoie que le reste', async () => {
    const sent: string[][] = [];
    const twins = ['e1', 'e2'];
    const { forwarding, log, settled, stored } = fakeHost({
      seal: async (message) => ({
        item: item('e1', 1, { outgoing: true, body: message.text ?? '', awaited: twins }),
        envs: twins.map((msg_id) => JSON.stringify({ msg_id })),
      }),
      commit: async ({ envs }) => void sent.push(envs.map((e) => JSON.parse(e).msg_id)),
    });
    await forwarding.add([{ msgId: 'm1' }], [ALICE], '');
    await settled();
    await forwarding.refused('e2', new OtFailure('not_linked', 'hors réseau'));
    await forwarding.accepted('e1');
    expect(log).toEqual([]);
    const [view] = forwarding.views();
    expect(view).toMatchObject({ errorKind: 'not_linked' });
    await forwarding.retry(view?.id ?? '');
    await settled();
    expect(sent).toEqual([twins, ['e2']]);
    await forwarding.refused('e2', new OtFailure('not_linked', 'hors réseau'));
    await forwarding.cancel(view?.id ?? '');
    expect([log, stored()]).toEqual([['soldé avant'], undefined]);
  });

  it('trop vite pour le relais : il se repose sans être occupé, puis renvoie le même message', async () => {
    const { forwarding, log, settled, stored } = fakeHost({}, { slowedMs: 60 });
    await forwarding.add([{ msgId: 'm1' }], [ALICE], '');
    await settled();
    const id = stored()?.steps[0]?.id ?? '';
    const slow = new OtFailure('quota', 'trop d’envois');
    await forwarding.refused(id, slow, true);
    await forwarding.run();
    expect([forwarding.busy(), forwarding.views(), log.length]).toEqual([false, [], 1]);
    await eventually('reparti', () => log.length === 2 || undefined);
    expect(log).toEqual([`${ALICE} avant`, `${ALICE} avant`]);
    expect(stored()?.steps[0]?.sealed).toBeDefined();
  });

  it('refusé sans fin : il s’arrête et propose Réessayer', async () => {
    const { forwarding, log, settled, stored } = fakeHost({}, { slowedMs: 5 });
    await forwarding.add([{ msgId: 'm1' }], [ALICE], '');
    await settled();
    const id = stored()?.steps[0]?.id ?? '';
    const slow = () => forwarding.refused(id, new OtFailure('quota', 'trop d’envois'), true);
    for (let sent = 1; sent <= 5; sent++) {
      await eventually(`envoi ${sent}`, () => log.length === sent || undefined);
      await slow();
    }
    await eventually('dernier envoi', () => log.length === 6 || undefined);
    await slow();
    expect(forwarding.views()).toMatchObject([{ errorKind: 'interrupted' }]);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(log).toHaveLength(6);
    await forwarding.retry(id);
    await eventually('réessayé', () => log.length === 7 || undefined);
  });

  it('un gros transfert s’espace de lui-même, sauf pour l’admin, sans rester occupé', async () => {
    const pace = { burst: 2, perMinute: 1_200, restMs: 100 };
    const free = fakeHost({ limited: () => false }, pace);
    await free.forwarding.add(all, [ALICE, LAPTOP], '');
    await free.settled();
    expect(free.log).toHaveLength(6);
    const paced = fakeHost({ limited: () => true }, pace);
    await paced.forwarding.add(all, [ALICE, LAPTOP], '');
    await paced.settled();
    expect(paced.log).toHaveLength(2);
    expect(paced.forwarding.busy()).toBe(false);
    await eventually('tout est parti', () => paced.log.length === 6 || undefined);
    expect(paced.log).toEqual(free.log);
    paced.forwarding.close();
  });

  it('plan impossible à ranger : la demande échoue et rien ne part', async () => {
    const { forwarding, log } = fakeHost({ save: () => Promise.reject(new Error('plein')) });
    await expect(forwarding.add(all, [ALICE], '')).rejects.toThrow('plein');
    expect([forwarding.busy(), forwarding.views(), log]).toEqual([false, [], []]);
  });

  it('échec impossible à ranger : il se voit quand même, sans boucle', async () => {
    let full = false;
    const { forwarding, settled } = fakeHost({
      save: async () => {
        if (full) throw new Error('plein');
        full = true;
      },
    });
    await forwarding.add([{ msgId: 'm0' }], [ALICE], '');
    await settled();
    expect(forwarding.views()).toMatchObject([{ errorKind: 'file_unreadable' }]);
  });
});

const FAST = { backoffInitial: 50, backoffMax: 300, pingEvery: 200, idleTimeout: 2_000 };
const CHUNK = 64 * 1024;
const TRANSFER = { chunkSize: CHUNK, retryInitial: 20, retryMax: 200 };

function sample(len: number, seed = 1): Uint8Array {
  const out = new Uint8Array(len);
  let x = 0x12345678 ^ seed;
  for (let i = 0; i < len; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    out[i] = x & 0xff;
  }
  return out;
}

class WatchedFiles extends MemFiles {
  most = 0;
  breakWrites = false;

  copies(): string[] {
    return [...this.files.keys()].filter((k) => k.startsWith(`${FORWARD_COPIES}/`));
  }

  override async create(p: string) {
    const sink = await super.create(p);
    return {
      ...sink,
      write: async (data: Uint8Array) => {
        await sink.write(data);
        this.most = Math.max(this.most, this.copies().length);
        if (this.breakWrites) throw new Error('disque plein');
      },
    };
  }
}

type Step = (method: string, url: string) => Promise<Response | undefined> | undefined;

describe('transfert contre un vrai relais', () => {
  let relay: Relay;
  let phone: Cli;
  let bob: Cli;
  let bobChannel = '';
  let engine: Engine;
  let kv = new MemoryKV();
  let files = new WatchedFiles();
  const idb = new IDBFactory();
  let relayAllowed = true;
  let intercept: Step = () => undefined;
  let refuseNext = false;
  const requests: string[] = [];
  const awake = vi.fn();
  const engines: Engine[] = [];

  const phoneId = () =>
    engine.state().group?.members.find((m) => m.name === 'telephone')?.device_id ?? '';
  const count = (start: string) => requests.filter((r) => r.startsWith(start)).length;
  const failures = () => engine.state().transfers.filter((t) => t.error !== undefined);
  const idle = () =>
    eventually(
      'transferts finis',
      () =>
        (!engine.transferring() &&
          engine.state().transfers.length === 0 &&
          engine.state().pendingSends === 0 &&
          !kv.items.has('secret:forwards.json')) ||
        undefined,
    );

  async function open(): Promise<Engine> {
    const opened = await Engine.open({
      kv,
      keys: new IndexedDbKeySource(idb),
      files,
      timing: FAST,
      transferTiming: TRANSFER,
      relayAllowed: async () => relayAllowed,
      stayAwake: awake,
      fetch: async (input, init) => {
        const { pathname } = new URL(String(input));
        const method = init?.method ?? 'GET';
        requests.push(`${method} ${pathname}`);
        return (await intercept(method, pathname)) ?? fetch(input, init);
      },
      webSocket: (url) => {
        const ws = new WebSocket(url);
        const send = ws.send.bind(ws);
        ws.send = (data) => {
          const frame = JSON.parse(String(data)) as { t: string; env?: { msg_id: string } };
          if (!refuseNext || frame.t !== 'send') return send(data);
          refuseNext = false;
          const error = {
            v: 1,
            t: 'error',
            ref: frame.env?.msg_id,
            code: 'not_allowed',
            message: 'hors réseau',
          };
          ws.onmessage?.(new MessageEvent('message', { data: JSON.stringify(error) }));
        };
        return ws;
      },
      log: process.env['OT_TEST_LOG']
        ? (m, e) => console.warn(`[engine] ${m}`, e ?? '')
        : undefined,
    });
    engines.push(opened);
    return opened;
  }

  function snapshot() {
    const copy = { kv: new MemoryKV(), files: new WatchedFiles() };
    for (const [k, v] of kv.items) copy.kv.items.set(k, structuredClone(v));
    for (const [k, v] of files.files) copy.files.files.set(k, v.slice());
    return copy;
  }

  async function restartFrom(saved: ReturnType<typeof snapshot>): Promise<void> {
    engine.close();
    intercept = () => undefined;
    kv = saved.kv;
    files = saved.files;
    requests.length = 0;
    engine = await open();
  }

  async function received(name: string, data: Uint8Array): Promise<Item> {
    const src = path.join(mkdtempSync(path.join(tmpdir(), 'ot-ext-fwd-')), name);
    writeFileSync(src, data);
    await phone.run('send', '--to', 'chrome', '--file', src);
    return eventually(`${name} copié`, async () =>
      (await engine.history()).find((i) => filesOf(i).some((f) => f.name === name && f.cached)),
    );
  }

  async function receivedText(body: string): Promise<Item> {
    await phone.run('send', '--to', 'chrome', body);
    return eventually(`${body} reçu`, async () =>
      (await engine.history()).find((i) => i.body === body),
    );
  }

  function held(when: (method: string, path: string) => boolean) {
    let release = (): void => undefined;
    let reach = (): void => undefined;
    const reached = new Promise<void>((resolve) => (reach = resolve));
    const gate = new Promise<void>((resolve) => (release = resolve));
    intercept = async (method, url) => {
      if (!when(method, url)) return undefined;
      reach();
      await gate;
      return undefined;
    };
    return { reached, release };
  }

  async function listening<T>(
    cli: Cli,
    task: (messages: Record<string, unknown>[]) => Promise<T>,
  ): Promise<T> {
    const listen = cli.listen();
    try {
      await listen.ready;
      return await task(listen.messages);
    } finally {
      listen.stop();
    }
  }

  const textOf = (m: Record<string, unknown>) => m['text'] ?? m['body'] ?? m['name'];

  beforeAll(async () => {
    loadWasm();
    relay = await Relay.start();
    phone = new Cli(relay, 'telephone');
    await phone.setupGroup();
    await relay.renameUser('owner', 'Alice');
    await phone.run('admin', 'init');
    engine = await open();
    const state = await engine.setupOffer(relay.url, 'chrome');
    if (state.pending?.kind !== 'offer') throw new Error('offre attendue');
    await phone.run('pair', 'sponsor', state.pending.text);
    await eventually('annuaire lu', () => engine.state().me);
    const invitation = await engine.invite('Bob', [engine.state().me as string]);
    bob = new Cli(relay, 'bob-cli');
    await bob.run('invite', 'join', invitation.link, '--name', 'bob-cli');
    bobChannel = userChannel(invitation.user);
    await eventually(
      'Bob dans l’annuaire',
      () =>
        engine.state().people.some((p) => p.user === invitation.user && p.devices.length > 0) ||
        undefined,
    );
  }, 120_000);

  afterEach(() => {
    intercept = () => undefined;
    refuseNext = false;
    relayAllowed = true;
  });

  afterAll(async () => {
    for (const e of engines) e.close();
    await relay?.dispose();
  });

  it('texte, fichier et note partent dans l’ordre, à deux destinataires', async () => {
    const data = sample(300_000);
    const first = await receivedText('avant');
    const photo = await received('plage.jpg', data);
    const last = await receivedText('après');
    await engine.setRecipient('ailleurs');
    files.most = 0;
    const blobs = new Set<string>();
    const engineNow = engine;
    const stop = engine.onChange(() => {
      for (const t of engineNow.state().transfers) if (t.channel) blobs.add(t.channel);
    });
    await listening(phone, (onPhone) =>
      listening(bob, async (atBob) => {
        await engine.forward(
          [last, photo, first].map((i) => ({ msgId: i.msgId })),
          [bobChannel, phoneId()],
          ' Regarde ',
        );
        expect(engine.transferring()).toBe(true);
        for (const got of [atBob, onPhone]) {
          const mine = () =>
            got.filter((m) => got === atBob || m['to_user'] === undefined || m['to_user'] === null);
          await eventually('tout est reçu', () => mine().some((m) => textOf(m) === 'Regarde'));
        }
        expect(atBob.map((m) => m['kind'])).toEqual(['text', 'post', 'text', 'text']);
        expect(atBob.map(textOf)).toEqual(['avant', undefined, 'après', 'Regarde']);
        const [sent] = atBob[1]?.['files'] as { blob_id: string; name: string }[];
        expect(sent?.name).toBe('plage.jpg');
        const dir = mkdtempSync(path.join(tmpdir(), 'ot-ext-fwd-dl-'));
        await bob.run('download', String(sent?.blob_id), '--to', dir);
        expect(Buffer.compare(readFileSync(path.join(dir, 'plage.jpg')), data)).toBe(0);
      }),
    );
    await idle();
    stop();
    expect([...blobs].sort()).toEqual([bobChannel, phoneId()].sort());
    expect(files.most).toBe(1);
    expect(files.copies()).toEqual([]);
    expect(engine.state().recipient).toBe('ailleurs');
    expect(awake).toHaveBeenCalled();
    const posts = (await engine.history()).filter((i) => i.outgoing && i.kind === 'post');
    expect(posts.map((i) => i.pending)).toEqual([false, false]);
    expect(new Set(posts.flatMap((i) => filesOf(i).map((f) => f.blobId))).size).toBe(2);
  }, 30_000);

  it('un fichier pas encore copié ici est téléchargé une seule fois', async () => {
    const data = sample(200_000, 2);
    relayAllowed = false;
    await engine.refreshRelayAccess();
    const src = path.join(mkdtempSync(path.join(tmpdir(), 'ot-ext-fwd-')), 'loin.bin');
    writeFileSync(src, data);
    await phone.run('send', '--to', 'chrome', '--file', src);
    const far = await eventually('annoncé', async () =>
      (await engine.history()).find((i) =>
        filesOf(i).some((f) => f.name === 'loin.bin' && f.error),
      ),
    );
    await engine.forward([{ msgId: far.msgId }], [bobChannel, phoneId()], '');
    await eventually('accès demandé', () => failures().length === 2 || undefined);
    expect(failures().map((t) => t.errorKind)).toEqual(['relay_access', 'relay_access']);
    expect(engine.transferring()).toBe(false);
    requests.length = 0;
    relayAllowed = true;
    await engine.refreshRelayAccess();
    await idle();
    const blob = filesOf(far)[0]?.blobId ?? '';
    expect(count(`GET /v1/blobs/${blob}/chunks/`)).toBe(Math.ceil(data.length / (1 << 20)));
    expect(filesOf((await engine.item(far.msgId)) as Item)[0]?.cached).toBe(true);
    expect(files.copies()).toEqual([]);
  }, 30_000);

  it('un fichier expiré n’arrête pas les autres ; Réessayer et Annuler marchent', async () => {
    const src = path.join(mkdtempSync(path.join(tmpdir(), 'ot-ext-fwd-')), 'vieux.bin');
    writeFileSync(src, sample(100_000, 3));
    let gone = true;
    intercept = async (method, url) =>
      gone && method === 'GET' && url.includes('/chunks/')
        ? new Response('{}', { status: 404 })
        : undefined;
    await phone.run('send', '--to', 'chrome', '--file', src);
    const old = await eventually('expiré', async () =>
      (await engine.history()).find((i) =>
        filesOf(i).some((f) => f.name === 'vieux.bin' && f.error),
      ),
    );
    const text = await receivedText('toujours là');
    await listening(bob, async (atBob) => {
      await engine.forward(
        [{ msgId: old.msgId }, { msgId: text.msgId }],
        [bobChannel, phoneId()],
        '',
      );
      await eventually('le texte part', () => atBob.some((m) => textOf(m) === 'toujours là'));
    });
    await eventually(
      'deux échecs',
      () => (failures().length === 2 && !engine.transferring()) || undefined,
    );
    expect(failures()).toMatchObject([
      { channel: bobChannel, errorKind: 'file_expired', name: 'vieux.bin' },
      { channel: phoneId(), errorKind: 'file_expired', name: 'vieux.bin' },
    ]);
    const saved = snapshot();
    await restartFrom(saved);
    expect(failures().map((t) => t.errorKind)).toEqual(['file_expired', 'file_expired']);
    await eventually('reconnecté', () => engine.state().connection === 'online' || undefined);
    const [atBob, atPhone] = failures();
    await engine.cancelUpload(atPhone?.id ?? '');
    expect(failures()).toHaveLength(1);
    gone = false;
    await listening(bob, async (messages) => {
      await engine.retryUpload(atBob?.id ?? '');
      await eventually('reparti', () => messages.some((m) => m['kind'] === 'post'));
    });
    await idle();
    expect(files.copies()).toEqual([]);
  }, 30_000);

  it('refusé par le relais : l’échec se voit chez le destinataire, puis repart', async () => {
    const text = await receivedText('refusé une fois');
    refuseNext = true;
    await engine.forward([{ msgId: text.msgId }], [bobChannel], '');
    await eventually('refus vu', () => failures().length === 1 || undefined);
    expect(failures()).toMatchObject([{ channel: bobChannel, errorKind: 'not_linked' }]);
    const sent = async () =>
      (await engine.history()).filter((i) => i.outgoing && i.body === 'refusé une fois');
    expect(await sent()).toEqual([]);
    await engine.retryUpload(failures()[0]?.id ?? '');
    await idle();
    expect((await sent()).map((i) => i.pending)).toEqual([false]);
  }, 30_000);

  it('annulé pendant l’envoi : copie effacée, dépôt retiré, la suite part', async () => {
    const photo = await received('annulée.jpg', sample(400_000, 4));
    const { reached, release } = held((method) => method === 'PUT');
    await engine.forward([{ msgId: photo.msgId }], [bobChannel], 'la suite');
    await reached;
    expect(files.copies()).toHaveLength(1);
    const [view] = engine.state().transfers;
    requests.length = 0;
    await engine.cancelUpload(view?.id ?? '');
    expect(files.copies()).toEqual([]);
    await eventually('la note part sans attendre', async () =>
      (await engine.history()).some((i) => i.outgoing && i.body === 'la suite'),
    );
    release();
    await idle();
    expect(count('DELETE /v1/blobs/')).toBeGreaterThan(0);
    expect(files.copies()).toEqual([]);
    expect(count('POST /v1/blobs')).toBe(0);
    const posts = (await engine.history()).flatMap(filesOf);
    expect(posts.filter((f) => f.name === 'annulée.jpg')).toHaveLength(1);
  }, 30_000);

  it('copie impossible : effacée, signalée, puis refaite sur Réessayer', async () => {
    const photo = await received('disque.jpg', sample(200_000, 5));
    files.breakWrites = true;
    await engine.forward([{ msgId: photo.msgId }], [bobChannel], '');
    await eventually('échec', () => failures().length === 1 || undefined);
    expect(files.copies()).toEqual([]);
    files.breakWrites = false;
    await engine.retryUpload(failures()[0]?.id ?? '');
    await idle();
  }, 30_000);

  it('une copie locale altérée ne part pas ; Réessayer la redemande au relais', async () => {
    const photo = await received('altérée.jpg', sample(100_000, 6));
    const key = `cache/${filesOf(photo)[0]?.blobId}/0`;
    const chunk = files.files.get(key) as Uint8Array;
    files.files.set(
      key,
      chunk.map((b, i) => (i === 9 ? b ^ 1 : b)),
    );
    await engine.forward([{ msgId: photo.msgId }], [bobChannel], '');
    await eventually('échec', () => failures().length === 1 || undefined);
    expect(files.copies()).toEqual([]);
    expect(failures()[0]?.errorKind).toBe('file_corrupt');
    await engine.retryUpload(failures()[0]?.id ?? '');
    await idle();
  }, 30_000);

  it('l’original sorti de l’historique pendant le transfert part quand même à tous', async () => {
    const photo = await received('évincée.jpg', sample(200_000, 7));
    const blob = filesOf(photo)[0]?.blobId ?? '';
    const { reached, release } = held((method) => method === 'PUT');
    await engine.forward([{ msgId: photo.msgId }], [bobChannel, phoneId()], '');
    await reached;
    for (let i = 0; i < HISTORY_LEN; i++) await engine.send(`remplissage ${i}`, phoneId());
    await engine.pruneCache();
    expect(await engine.item(photo.msgId)).toBeUndefined();
    expect(await files.listCache()).toContain(blob);
    const saved = snapshot();
    release();
    await restartFrom(saved);
    await engine.pruneCache();
    expect(await files.listCache()).toContain(blob);
    await idle();
    const sent = (await engine.history()).flatMap(filesOf).filter((f) => f.name === 'évincée.jpg');
    expect(sent).toHaveLength(2);
    await eventually('source libérée', async () => !(await files.listCache()).includes(blob));
  }, 30_000);

  it('arrêté au milieu d’un dépôt : copie balayée, dépôt repris, un seul message', async () => {
    const data = sample(CHUNK * 12, 8);
    const photo = await received('longue.jpg', data);
    let puts = 0;
    const { reached, release } = held((method) => method === 'PUT' && ++puts > 6);
    await engine.forward([{ msgId: photo.msgId }], [bobChannel], '');
    await reached;
    files.files.set('outgoing/en-cours-dans-la-popup', new Uint8Array(3));
    await eventually('six morceaux déposés', () => puts >= 10 || undefined);
    const saved = snapshot();
    expect([...saved.files.files.keys()].some((k) => k.startsWith(FORWARD_COPIES))).toBe(true);
    await listening(bob, async (atBob) => {
      await restartFrom(saved);
      release();
      const got = () => atBob.filter((m) => JSON.stringify(m['files'])?.includes('longue.jpg'));
      await eventually('reçu', () => got().length > 0);
      await idle();
      await new Promise((r) => setTimeout(r, 300));
      expect(got()).toHaveLength(1);
    });
    expect(count('PUT ')).toBeLessThan(12);
    expect(files.copies()).toEqual([]);
    expect(files.files.has('outgoing/en-cours-dans-la-popup')).toBe(true);
    files.files.delete('outgoing/en-cours-dans-la-popup');
  }, 30_000);

  it('arrêté juste avant l’accusé du relais : le même message repart, reçu une fois', async () => {
    const text = await receivedText('une seule fois');
    let saved: ReturnType<typeof snapshot> | undefined;
    const set = kv.set.bind(kv);
    kv.set = async (items) => {
      const sending = 'outbox' in items && (items['outbox'] as string[]).length > 0;
      if (sending && !saved) saved = snapshot();
      await set(items);
    };
    await listening(bob, async (atBob) => {
      await engine.forward([{ msgId: text.msgId }], [bobChannel], '');
      await idle();
      if (!saved) throw new Error('rien rangé avant l’envoi');
      await restartFrom(saved);
      expect(kv.items.has('secret:forwards.json')).toBe(true);
      await idle();
      await new Promise((r) => setTimeout(r, 300));
      expect(atBob.filter((m) => textOf(m) === 'une seule fois')).toHaveLength(1);
    });
    const sent = (await engine.history()).filter((i) => i.outgoing && i.body === 'une seule fois');
    expect(sent.map((i) => i.pending)).toEqual([false]);
  }, 30_000);

  it('hors connexion : le transfert attend sans bloquer les mises à jour, puis part', async () => {
    const photo = await received('patiente.jpg', sample(100_000, 9));
    await relay.stop();
    await eventually('coupé', () => engine.state().connection === 'offline' || undefined);
    await engine.forward([{ msgId: photo.msgId }], [bobChannel], 'et un mot');
    await eventually('en attente', () => !engine.transferring() || undefined);
    expect(engine.state().transfers).toMatchObject([
      { channel: bobChannel, name: 'patiente.jpg', errorKind: 'offline' },
    ]);
    expect(files.copies()).toEqual([]);
    const raw = JSON.stringify([...kv.items.entries()]);
    for (const secret of ['patiente.jpg', 'et un mot']) expect(raw).not.toContain(secret);
    await relay.restart();
    await listening(bob, (atBob) =>
      eventually('tout part', () => atBob.some((m) => textOf(m) === 'et un mot')),
    );
    await idle();
  }, 30_000);

  it('sans destinataire ni message, rien ne part', async () => {
    await expect(engine.forward([{ msgId: 'x' }], [], '')).rejects.toThrow(NO_RECIPIENT);
    await expect(engine.forward([{ msgId: 'x' }], [''], '')).rejects.toThrow(NO_RECIPIENT);
    await expect(engine.forward([], [bobChannel], 'note')).rejects.toMatchObject({
      kind: 'nothing_to_send',
    });
  });

  it('un plan illisible ne coûte pas les clés de l’appareil', async () => {
    const saved = snapshot();
    const secrets = new SecretStore(saved.kv, new IndexedDbKeySource(idb));
    await secrets.put('forwards.json', new TextEncoder().encode('{"steps":'));
    await restartFrom(saved);
    expect(engine.state().phase).toBe('ready');
    expect(engine.state().connectionKind).not.toBe('keys_lost');
    expect(engine.state().transfers).toEqual([]);
  });

  it('oublier l’appareil au milieu : ni copie en clair, ni plan', async () => {
    const photo = await received('oubliée.jpg', sample(200_000, 10));
    const { reached, release } = held((method) => method === 'PUT');
    await engine.forward([{ msgId: photo.msgId }], [bobChannel, phoneId()], 'jamais');
    await reached;
    expect(files.copies()).toHaveLength(1);
    await engine.forget();
    expect(files.copies()).toEqual([]);
    expect(engine.state().transfers).toEqual([]);
    release();
    await eventually('arrêté', () => !engine.transferring() || undefined);
    await new Promise((r) => setTimeout(r, 200));
    expect(files.copies()).toEqual([]);
    expect([...kv.items.keys()].filter((k) => k.startsWith('secret:'))).toEqual([]);
    expect(await engine.history()).toEqual([]);
  }, 30_000);
});
