import { IDBFactory } from 'fake-indexeddb';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { RelayClient } from '../src/background/client';
import { Engine, HISTORY_LEN } from '../src/background/engine';
import { FORWARD_COPIES } from '../src/background/forwarding';
import { IndexedDbKeySource } from '../src/background/secrets';
import {
  type Item,
  type PostFileRequest,
  type Push,
  type Quote,
  filesOf,
  userChannel,
} from '../src/shared/api';
import type { Core } from '../src/wasm/ot_wasm.js';
import { Cli, MemFiles, MemoryKV, Relay, eventually as within, loadWasm } from './support';

const eventually: typeof within = (what, check, timeout = 6_000) => within(what, check, timeout);
const FAST = { backoffInitial: 50, backoffMax: 300, pingEvery: 200, idleTimeout: 2_000 };
const TRANSFER = { chunkSize: 64 * 1024, retryInitial: 20, retryMax: 200 };
const PHOTO = new Uint8Array(150_000).fill(7);

interface Frame {
  t: string;
  code?: string;
  env?: { msg_id: string; to: string[] };
}
type Gate = (method: string, path: string) => Promise<void> | undefined;

class Browser {
  kv = new MemoryKV();
  files = new MemFiles();
  engine!: Engine;
  pushes: Push[] = [];
  refuseNext = false;
  refuse?: (env: { msg_id: string; to: string[] }) => boolean;
  held?: (() => void)[];
  cutBeforeAccepted = false;
  gate: Gate = () => undefined;
  private readonly idb = new IDBFactory();

  async open(): Promise<void> {
    this.pushes = [];
    this.engine = await Engine.open({
      kv: this.kv,
      keys: new IndexedDbKeySource(this.idb),
      files: this.files,
      anyNetwork: true,
      timing: FAST,
      transferTiming: TRANSFER,
      relayAllowed: async () => true,
      fetch: async (input, init) => {
        await this.gate(init?.method ?? 'GET', new URL(String(input)).pathname);
        return fetch(input, init);
      },
      webSocket: (url) => this.socket(url),
      log: process.env['OT_TEST_LOG']
        ? (m, e) => console.warn(`[engine] ${m}`, e ?? '')
        : undefined,
    });
    this.engine.onChange((p) => this.pushes.push(p));
  }

  private socket(url: string): WebSocket {
    const ws = new WebSocket(url);
    let handler: ((e: MessageEvent) => void) | null = null;
    ws.addEventListener('message', (event) => {
      const frame = JSON.parse(String(event.data)) as Frame;
      if (frame.t === 'accepted' && this.cutBeforeAccepted) {
        this.cutBeforeAccepted = false;
        ws.close();
        return;
      }
      handler?.(event);
    });
    Object.defineProperty(ws, 'onmessage', { set: (h) => (handler = h) });
    const send = ws.send.bind(ws);
    ws.send = (data) => {
      const frame = JSON.parse(String(data)) as Frame;
      if (frame.t !== 'send' || !frame.env) return send(data);
      if (this.held) return void this.held.push(() => ws.send(data));
      if (!this.refuseNext && !this.refuse?.(frame.env)) return send(data);
      this.refuseNext = false;
      const ref = frame.env.msg_id;
      const error = { v: 1, t: 'error', ref, code: 'not_allowed', message: 'non' };
      handler?.(new MessageEvent('message', { data: JSON.stringify(error) }));
    };
    return ws;
  }

  get core(): Core {
    return (this.engine as unknown as { core: Core }).core;
  }

  patch<K extends 'process' | 'sealPost' | 'sealReply'>(
    name: K,
    change: (json: string) => string,
  ): () => void {
    const core = this.core as unknown as Record<K, (...args: unknown[]) => string>;
    const original = core[name].bind(core);
    core[name] = (...args) => change(original(...args));
    return () => void (core[name] = original);
  }

  get client(): RelayClient {
    return (this.engine as unknown as { client: RelayClient }).client;
  }

  get unsent(): string[] {
    interface Step {
      sealed?: { envs: string[] };
    }
    const { forwarding } = this.engine as unknown as { forwarding: { plan: { steps: Step[] } } };
    return forwarding.plan.steps.flatMap((s) => s.sealed?.envs ?? []);
  }

  get id(): string {
    return this.engine.state().device?.id ?? '';
  }

  find(body: string): Promise<Item | undefined> {
    return this.engine.history().then((all) => all.find((i) => i.body === body));
  }

  got(body: string): Promise<Item> {
    return eventually(`${body} reçu`, () => this.find(body));
  }

  lost(body: string): Promise<boolean> {
    return eventually(`${body} supprimé`, async () => !(await this.find(body)));
  }

  keys(): string[] {
    return (JSON.parse(this.core.files()) as { blob_id: string }[]).map((f) => f.blob_id);
  }

  copies(): string[] {
    return [...this.files.files.keys()].filter((k) => k.startsWith(`${FORWARD_COPIES}/`));
  }

  photo(name: string): PostFileRequest[] {
    const path = `outgoing/${name}`;
    this.files.files.set(path, PHOTO.slice());
    return [{ path, name, mime: 'image/jpeg', size: PHOTO.length }];
  }

  hold(when: (method: string, path: string) => boolean) {
    let release = (): void => undefined;
    let reach = (): void => undefined;
    const reached = new Promise<void>((resolve) => (reach = resolve));
    const open = new Promise<void>((resolve) => (release = resolve));
    this.gate = (method, path) => {
      if (!when(method, path)) return undefined;
      reach();
      return open;
    };
    return { reached, release };
  }

  snapshot() {
    const kv = new MemoryKV();
    const files = new MemFiles();
    for (const [k, v] of this.kv.items) kv.items.set(k, structuredClone(v));
    for (const [k, v] of this.files.files) files.files.set(k, v.slice());
    return { kv, files };
  }

  async restartFrom(saved: ReturnType<Browser['snapshot']>): Promise<void> {
    this.engine.close();
    this.gate = () => undefined;
    this.kv = saved.kv;
    this.files = saved.files;
    await this.open();
  }

  online(): Promise<boolean> {
    return eventually('connecté', () => this.engine.state().connection === 'online');
  }
}

const quoteOf = (item: Item, excerpt = item.body): Quote => ({
  msgId: item.msgId,
  from: item.from,
  excerpt,
});

describe('répondre et supprimer, entre extensions et contre un vrai relais', () => {
  let relay: Relay;
  let phone: Cli;
  let carol: Cli;
  const alice = new Browser();
  const laptop = new Browser();
  const bob = new Browser();
  let aliceUser = '';
  let toBob = '';
  let toCarol = '';
  let toAlice = '';

  const pair = async (browser: Browser, name: string) => {
    await browser.open();
    const state = await browser.engine.setupOffer(relay.url, name);
    if (state.pending?.kind !== 'offer') throw new Error('offre attendue');
    await phone.run('pair', 'sponsor', state.pending.text);
    await eventually('annuaire lu', () => browser.engine.state().me);
  };

  const deletes = (from: Browser, user?: string) => {
    try {
      const id = '01J9Z3Q5RT8YB6ZK4C2D7E9F1G';
      return JSON.parse(from.core.sealDelete(JSON.stringify([id]), user)).length === 1;
    } catch {
      return false;
    }
  };

  const steal = async (ids: string[]) => {
    const envs = JSON.parse(bob.core.sealDelete(JSON.stringify(ids), aliceUser)) as unknown[];
    for (const env of envs) await bob.client.queue(JSON.stringify(env));
  };

  const everywhere = async (from: Browser, body: string, to: string) => {
    await from.engine.send(body, to);
    return Promise.all([alice, laptop, bob].map((b) => b.got(body)));
  };

  beforeAll(async () => {
    loadWasm();
    relay = await Relay.start();
    phone = new Cli(relay, 'telephone');
    await phone.setupGroup();
    await relay.renameUser('owner', 'Alice');
    await phone.run('admin', 'init');
    await pair(alice, 'alice-chrome');
    await pair(laptop, 'alice-portable');
    aliceUser = alice.engine.state().me as string;
    toAlice = userChannel(aliceUser);
    const forBob = await alice.engine.invite('Bob', [aliceUser]);
    toBob = userChannel(forBob.user);
    await bob.open();
    await bob.engine.setupInvite(forBob.link, 'bob-chrome');
    const forCarol = await alice.engine.invite('Carole', [aliceUser]);
    toCarol = userChannel(forCarol.user);
    carol = new Cli(relay, 'carole-cli');
    await carol.run('invite', 'join', forCarol.link, '--name', 'carole-cli');
    await eventually(
      'chacun connaît les capacités des autres',
      () =>
        deletes(alice, forBob.user) &&
        deletes(laptop, forBob.user) &&
        deletes(bob, aliceUser) &&
        deletes(alice) &&
        deletes(laptop) &&
        alice.engine.state().people.some((p) => p.user === forCarol.user && p.devices.length > 0),
      30_000,
    );
  }, 120_000);

  afterEach(() => {
    for (const b of [alice, laptop, bob]) {
      b.gate = () => undefined;
      b.refuseNext = false;
      b.refuse = undefined;
      b.held = undefined;
      b.cutBeforeAccepted = false;
    }
  });

  afterAll(async () => {
    for (const b of [alice, laptop, bob]) b.engine?.close();
    await relay?.dispose();
  });

  it('une réponse avec du texte montre sa citation chez l’autre et sur mes appareils', async () => {
    await bob.engine.send('On part à 8 h ?', toAlice);
    const asked = await alice.got('On part à 8 h ?');
    const reply = quoteOf(asked);
    await alice.engine.send('Oui !', toBob, reply);
    for (const b of [alice, laptop, bob]) expect((await b.got('Oui !')).reply).toEqual(reply);
    expect(reply.from).toBe(bob.id);
    const link = 'https://exemple.net/plan';
    await alice.engine.send(link, toBob, reply);
    expect(await bob.got(link)).toMatchObject({ kind: 'link', reply });
  });

  it('une réponse avec une photo aussi', async () => {
    const [asked] = await everywhere(bob, 'Tu as une photo ?', toAlice);
    const reply = quoteOf(asked as Item);
    await alice.engine.sendPost('Tiens', alice.photo('toit.jpg'), toBob, reply);
    for (const b of [alice, laptop, bob]) {
      const post = await b.got('Tiens');
      expect(post).toMatchObject({ kind: 'post', reply });
      expect(filesOf(post).map((f) => f.name)).toEqual(['toit.jpg']);
    }
  });

  it('entre mes appareils aussi', async () => {
    await laptop.engine.send('la liste', alice.id);
    const asked = await alice.got('la liste');
    await alice.engine.send('complétée', laptop.id, quoteOf(asked));
    expect((await laptop.got('complétée')).reply).toEqual(quoteOf(asked));
  });

  it('la CLI lit une réponse, sans montrer la citation', async () => {
    await carol.run('send', '--to-user', 'Alice', 'Tu viens ?');
    const asked = await alice.got('Tu viens ?');
    const listen = carol.listen();
    try {
      await listen.ready;
      await alice.engine.send('Je viens', toCarol, quoteOf(asked));
      const got = await eventually('reçu par Carole', () =>
        listen.messages.find((m) => (m['body'] ?? m['text']) === 'Je viens'),
      );
      expect(got['kind']).toBe('text');
      expect(JSON.stringify(got)).not.toContain('Tu viens ?');
    } finally {
      listen.stop();
    }
    expect((await alice.got('Je viens')).reply).toEqual(quoteOf(asked));
    await eventually('accepté', async () => (await alice.got('Je viens')).pending === false);
  });

  it('un envoi de fichiers interrompu repart avec sa réponse', async () => {
    const [asked] = await everywhere(bob, 'Et l’autre photo ?', toAlice);
    const { reached, release } = alice.hold((method) => method === 'PUT');
    const reply = quoteOf(asked as Item);
    const sending = alice.engine.sendPost('La voici', alice.photo('cave.jpg'), toBob, reply);
    sending.catch(() => undefined);
    await reached;
    const saved = alice.snapshot();
    await alice.restartFrom(saved);
    release();
    expect(await bob.got('La voici')).toMatchObject({ kind: 'post', reply });
    expect((await alice.got('La voici')).reply).toEqual(reply);
  });

  it('un message transféré part sans sa citation', async () => {
    const oui = await alice.got('Oui !');
    expect(oui.reply).toBeDefined();
    await alice.engine.forward([{ msgId: oui.msgId }], [laptop.id], '');
    const copy = await eventually('transféré', async () =>
      (await laptop.engine.history()).find((i) => i.body === 'Oui !' && !i.toUser),
    );
    expect(copy.reply).toBeUndefined();
  });

  it('pour moi : effacé ici et sur mes appareils, pas chez l’autre', async () => {
    const [mine] = await everywhere(bob, 'pour moi seulement', toAlice);
    await alice.engine.deleteMessages([mine?.msgId ?? ''], false, toBob);
    expect(await alice.find('pour moi seulement')).toBeUndefined();
    await laptop.lost('pour moi seulement');
    await bob.engine.send('après', toAlice);
    await alice.got('après');
    expect(await bob.find('pour moi seulement')).toBeDefined();
    const deleted = laptop.pushes.filter((p) => p.type === 'deleted');
    expect(deleted.at(-1)).toEqual({ type: 'deleted', ids: [mine?.msgId] });
  });

  it('pour moi, hors connexion : effacé ici tout de suite, mes appareils suivent au retour', async () => {
    const [mine] = await everywhere(alice, 'même hors ligne', toBob);
    await relay.stop();
    await eventually('coupé', () => alice.engine.state().connection === 'offline');
    await alice.engine.deleteMessages([mine?.msgId ?? ''], false, toBob);
    expect(await alice.find('même hors ligne')).toBeUndefined();
    await relay.restart();
    await laptop.lost('même hors ligne');
    await Promise.all([alice, laptop, bob].map((b) => b.online()));
    expect(await bob.find('même hors ligne')).toBeDefined();
  });

  it('pour tous : effacé chez l’autre, ici et sur mes appareils ; les citations se vident', async () => {
    const [mine] = await everywhere(alice, 'une bêtise', toBob);
    await bob.engine.send('Ah bon ?', toAlice, quoteOf(mine as Item));
    for (const b of [alice, laptop, bob]) await b.got('Ah bon ?');
    await alice.engine.deleteMessages([mine?.msgId ?? ''], true, toBob);
    expect(await alice.find('une bêtise')).toBeUndefined();
    for (const b of [alice, laptop, bob]) {
      await b.lost('une bêtise');
      expect((await b.got('Ah bon ?')).reply).toEqual({ ...quoteOf(mine as Item), excerpt: '' });
    }
    expect(alice.kv.items.has('secret:deletions.json')).toBe(false);
  });

  it('pour tous, un message d’une autre personne : refusé avant de partir', async () => {
    const [his] = await everywhere(bob, 'le message de Bob', toAlice);
    const ask = alice.engine.deleteMessages([his?.msgId ?? ''], true, toBob);
    await expect(ask).rejects.toThrow('seuls mes messages');
    expect(await alice.find('le message de Bob')).toBeDefined();
  });

  it('pour tous, refusé par le relais : rien n’est effacé et l’erreur remonte', async () => {
    const [mine] = await everywhere(alice, 'refusé', toBob);
    alice.refuseNext = true;
    const ask = alice.engine.deleteMessages([mine?.msgId ?? ''], true, toBob);
    await expect(ask).rejects.toMatchObject({ kind: 'not_linked' });
    for (const b of [alice, laptop, bob]) expect(await b.find('refusé')).toBeDefined();
    expect(alice.engine.state().deleting).toEqual([]);
    expect(alice.kv.items.has('secret:deletions.json')).toBe(false);
  });

  it('pour tous, vers un appareil qui ne sait pas supprimer : rien n’est effacé', async () => {
    await alice.engine.send('trop tôt', toCarol);
    const mine = await alice.got('trop tôt');
    const ask = alice.engine.deleteMessages([mine.msgId], true, toCarol);
    await expect(ask).rejects.toMatchObject({ kind: 'recipient_outdated' });
    expect(await alice.find('trop tôt')).toBeDefined();
    expect(alice.engine.state().deleting).toEqual([]);
  });

  it('pour tous, hors connexion : échec tout de suite, rien dans la file', async () => {
    const [mine] = await everywhere(alice, 'coupé avant', toBob);
    await eventually('file vide', () => alice.engine.state().pendingSends === 0);
    await relay.stop();
    await eventually('coupé', () => alice.engine.state().connection === 'offline');
    const ask = alice.engine.deleteMessages([mine?.msgId ?? ''], true, toBob);
    await expect(ask).rejects.toMatchObject({ kind: 'offline' });
    expect(alice.engine.state().pendingSends).toBe(0);
    expect(alice.kv.items.has('secret:deletions.json')).toBe(false);
    await relay.restart();
    await Promise.all([alice, laptop, bob].map((b) => b.online()));
    await bob.engine.send('on se retrouve', toAlice);
    await alice.got('on se retrouve');
    expect(await bob.find('coupé avant')).toBeDefined();
    expect(await alice.find('coupé avant')).toBeDefined();
  });

  it('pour tous, coupé juste avant l’accusé : la demande rend la main, ici suit au retour', async () => {
    const [mine] = await everywhere(alice, 'coupé pendant', toBob);
    const id = mine?.msgId ?? '';
    const seen: string[][] = [];
    alice.engine.onChange((p) => {
      if (p.type === 'state' && p.state.deleting?.length) seen.push(p.state.deleting);
    });
    alice.cutBeforeAccepted = true;
    await alice.engine.deleteMessages([id], true, toBob);
    expect(seen).toContainEqual([id]);
    await bob.lost('coupé pendant');
    await alice.lost('coupé pendant');
    await eventually('plus rien en attente', () => alice.engine.state().deleting?.length === 0);
    expect(alice.kv.items.has('secret:deletions.json')).toBe(false);
  });

  it.each([
    ['avant le départ', (items: Record<string, unknown>) => 'outbox' in items, 'avant'],
    ['avant l’accusé', (items: Record<string, unknown>) => 'outbox' in items, 'après'],
    [
      'entre l’accusé et l’effacement',
      (items: Record<string, unknown>) => (items['outbox'] as unknown[] | undefined)?.length === 0,
      'après',
    ],
  ])('pour tous, arrêté %s : l’effacement d’ici suit au réveil', async (when, at, side) => {
    const body = `arrêté ${when}`;
    const [mine] = await everywhere(alice, body, toBob);
    await eventually('file vide', () => alice.engine.state().pendingSends === 0);
    let saved: ReturnType<Browser['snapshot']> | undefined;
    const { kv } = alice;
    const set = kv.set.bind(kv);
    kv.set = async (items) => {
      const now = at(items) && !saved;
      if (now && side === 'avant') saved = alice.snapshot();
      await set(items);
      if (now && side === 'après') saved = alice.snapshot();
    };
    await alice.engine.deleteMessages([mine?.msgId ?? ''], true, toBob);
    if (!saved) throw new Error('rien rangé');
    expect(saved.kv.items.has('secret:deletions.json')).toBe(true);
    await alice.restartFrom(saved);
    expect(await alice.find(body)).toBeDefined();
    expect(alice.engine.state().deleting).toEqual([mine?.msgId]);
    await alice.lost(body);
    await bob.lost(body);
    await eventually('plus rien en attente', () => !alice.kv.items.has('secret:deletions.json'));
  });

  it('une autre personne ne supprime que ses messages, ni les miens, ni ceux d’un tiers', async () => {
    const [sent] = await everywhere(alice, 'mon envoi à Bob', toBob);
    const [copied] = await everywhere(laptop, 'mon envoi du portable', toBob);
    await laptop.engine.sendPost('entre nous', laptop.photo('privée.jpg'), alice.id);
    const between = await alice.got('entre nous');
    await carol.run('send', '--to-user', 'Alice', 'le mot de Carole');
    const third = await alice.got('le mot de Carole');
    const [his] = await everywhere(bob, 'à moi, Bob', toAlice);
    const [file] = filesOf(between);
    await alice.engine.cacheFile(between.msgId, file?.blobId);
    const kept = [sent, copied, between, third].map((i) => i?.msgId ?? '');
    alice.pushes = [];
    await steal([...kept, his?.msgId ?? '']);
    await alice.lost('à moi, Bob');
    await laptop.lost('à moi, Bob');
    const left = (await alice.engine.history()).map((i) => i.msgId);
    expect(left).toEqual(expect.arrayContaining(kept));
    expect(alice.pushes.filter((p) => p.type === 'deleted')).toEqual([
      { type: 'deleted', ids: [his?.msgId] },
    ]);
    expect(kept.some((id) => alice.engine.wasErased(id))).toBe(false);
    expect(await alice.files.listCache()).toContain(file?.blobId);
    const options = { download: false, range: null };
    const response = await alice.engine.fileResponse(file?.blobId ?? '', options);
    expect((await response.arrayBuffer()).byteLength).toBe(PHOTO.length);
  });

  it('la copie locale et la clé partent avec le message, reçu comme envoyé', async () => {
    await bob.engine.sendPost('photo de Bob', bob.photo('a.jpg'), toAlice);
    const [his] = await Promise.all([alice, laptop].map((b) => b.got('photo de Bob')));
    const blob = filesOf(his as Item)[0]?.blobId ?? '';
    await alice.engine.cacheFile(his?.msgId ?? '', blob);
    expect(await alice.files.listCache()).toContain(blob);
    expect(await bob.files.listCache()).toContain(blob);
    expect([alice.keys(), bob.keys()].every((k) => k.includes(blob))).toBe(true);
    await bob.engine.deleteMessages([his?.msgId ?? ''], true, toAlice);
    await alice.lost('photo de Bob');
    for (const b of [alice, bob]) {
      await eventually('copie effacée', async () => !(await b.files.listCache()).includes(blob));
      await eventually('clé oubliée', () => !b.keys().includes(blob));
    }
    const response = await alice.engine.fileResponse(blob, { download: false, range: null });
    expect(response.status).toBe(404);
  });

  it('une réception en cours ne recrée pas la copie', async () => {
    const { reached, release } = alice.hold((m, path) => m === 'GET' && path.includes('/chunks/'));
    await bob.engine.sendPost('trop lente', bob.photo('lente.jpg'), toAlice);
    const his = await alice.got('trop lente');
    const blob = filesOf(his)[0]?.blobId ?? '';
    const receiving = alice.engine.cacheFile(his.msgId, blob);
    await reached;
    await bob.engine.deleteMessages([his.msgId], true, toAlice);
    await alice.lost('trop lente');
    release();
    await receiving;
    await eventually('réception finie', () => !alice.engine.transferring());
    expect(await alice.files.listCache()).not.toContain(blob);
    expect(alice.engine.state().transfers).toEqual([]);
  });

  const files = (from: Browser) => async () => ({
    copies: (await from.files.listCache()).sort(),
    keys: from.keys().sort(),
  });
  const transfersOf = (from: Browser) =>
    from.engine.state().transfers.map((t) => [t.channel, t.name, t.errorKind]);
  const planOver = (from: Browser) =>
    eventually(
      'plan fini',
      () => !from.engine.transferring() && !from.kv.items.has('secret:forwards.json'),
    );

  it.each([
    ['pour moi', false],
    ['pour moi, puis redémarré', true],
  ])(
    'supprimé ici %s, son transfert arrive entier, puis plus rien ne reste',
    async (when, stop) => {
      const name = `transfert ${when}`;
      const before = await files(alice)();
      await bob.engine.sendPost(name, bob.photo(`${name}.jpg`), toAlice);
      const his = await alice.got(name);
      const blob = filesOf(his)[0]?.blobId ?? '';
      await alice.engine.cacheFile(his.msgId, blob);
      await bob.engine.send(`mot ${when}`, toAlice);
      const word = await alice.got(`mot ${when}`);
      const { reached, release } = alice.hold((method) => method === 'PUT');
      const chosen = [{ msgId: his.msgId }, { msgId: word.msgId }];
      await alice.engine.forward(chosen, [laptop.id, toBob], '');
      await reached;
      await alice.engine.deleteMessages([his.msgId, word.msgId], false, toBob);
      expect(await alice.find(name)).toBeUndefined();
      await alice.engine.pruneCache();
      expect(await alice.files.listCache()).toContain(blob);
      expect(alice.keys()).toContain(blob);
      if (stop) await alice.restartFrom(alice.snapshot());
      release();
      await planOver(alice);
      const arrived = async (b: Browser, body: string) =>
        (await b.engine.history()).filter((i) => i.body === body && i.from === alice.id);
      for (const b of [laptop, bob])
        for (const body of [name, `mot ${when}`])
          await eventually(`${body} transféré`, async () => (await arrived(b, body)).length > 0);
      const sent = (await alice.engine.history()).filter((i) => i.body === name);
      expect(sent.map((i) => i.outgoing)).toEqual([true, true]);
      const own = sent.flatMap((i) => filesOf(i).map((f) => f.blobId));
      await eventually('copie et clé parties', async () => {
        const { copies, keys } = await files(alice)();
        return !copies.includes(blob) && !keys.includes(blob);
      });
      const after = await files(alice)();
      expect(after.copies).toEqual([...before.copies, ...own].sort());
      expect(alice.copies()).toEqual([]);
    },
  );

  it('supprimé ici puis par son auteur : ce qui n’est pas parti échoue à la vue de tous', async () => {
    await bob.engine.sendPost('retiré deux fois', bob.photo('double.jpg'), toAlice);
    const his = await alice.got('retiré deux fois');
    const blob = filesOf(his)[0]?.blobId ?? '';
    await alice.engine.cacheFile(his.msgId, blob);
    const { reached, release } = alice.hold((method) => method === 'PUT');
    await alice.engine.forward([{ msgId: his.msgId }], [laptop.id, toCarol], '');
    await reached;
    await alice.engine.deleteMessages([his.msgId], false, toBob);
    await bob.engine.deleteMessages([his.msgId], true, toAlice);
    await eventually('clé retirée', () => !alice.keys().includes(blob));
    release();
    await eventually('au repos', () => !alice.engine.transferring());
    expect(transfersOf(alice)).toEqual([[toCarol, 'double.jpg', 'file_expired']]);
    await alice.engine.cancelUpload(alice.engine.state().transfers[0]?.id ?? '');
    await planOver(alice);
    await eventually('copie retirée', async () => !(await files(alice)()).copies.includes(blob));
  });

  it('supprimé pour tous pendant son transfert : le transfert arrive quand même', async () => {
    await alice.engine.sendPost('ma photo', alice.photo('mienne.jpg'), toBob);
    const mine = await alice.got('ma photo');
    await eventually('acceptée', async () => (await alice.got('ma photo')).pending === false);
    const blob = filesOf(mine)[0]?.blobId ?? '';
    const { reached, release } = alice.hold((method) => method === 'PUT');
    await alice.engine.forward([{ msgId: mine.msgId }], [laptop.id], '');
    await reached;
    await alice.engine.deleteMessages([mine.msgId], true, toBob);
    await bob.lost('ma photo');
    release();
    await planOver(alice);
    await eventually('arrivée', async () =>
      (await laptop.engine.history()).some((i) => i.body === 'ma photo' && !i.toUser),
    );
    await eventually('copie et clé parties', async () => {
      const { copies, keys } = await files(alice)();
      return !copies.includes(blob) && !keys.includes(blob);
    });
  });

  it.each(['sans arrêt', 'après un redémarrage'])(
    'supprimé ici puis transfert annulé en pleine réception, %s : ni copie, ni clé',
    async (when) => {
      const name = `annulé ${when}`;
      const isChunk = (m: string, path: string) => m === 'GET' && path.includes('/chunks/');
      const first = alice.hold(isChunk);
      await bob.engine.sendPost(name, bob.photo(`${name}.jpg`), toAlice);
      const his = await alice.got(name);
      const blob = filesOf(his)[0]?.blobId ?? '';
      await alice.engine.forward([{ msgId: his.msgId }], [laptop.id], '');
      await first.reached;
      await alice.engine.deleteMessages([his.msgId], false, toBob);
      let { release } = first;
      if (when !== 'sans arrêt') {
        await alice.restartFrom(alice.snapshot());
        const again = alice.hold(isChunk);
        release = again.release;
        await again.reached;
      }
      expect(alice.keys()).toContain(blob);
      const [view] = alice.engine.state().transfers.filter((t) => t.direction === 'up');
      await alice.engine.cancelUpload(view?.id ?? '');
      release();
      await planOver(alice);
      await eventually('rien ne reste', async () => {
        const { copies, keys } = await files(alice)();
        return !copies.includes(blob) && !keys.includes(blob);
      });
      expect(alice.engine.state().transfers).toEqual([]);
      expect(alice.copies()).toEqual([]);
    },
  );

  it.each(['l’auteur', 'un autre de mes appareils'])(
    'supprimé par %s : le texte part, le fichier échoue à la vue de tous, puis s’annule',
    async (who) => {
      const name = `retiré par ${who}`;
      await bob.engine.sendPost(name, bob.photo(`${who}.jpg`), toAlice);
      const his = await alice.got(name);
      const blob = filesOf(his)[0]?.blobId ?? '';
      await alice.engine.cacheFile(his.msgId, blob);
      await bob.engine.send(`texte ${who}`, toAlice);
      const text = await alice.got(`texte ${who}`);
      const { reached, release } = alice.hold((method) => method === 'PUT');
      const ids = [his.msgId, text.msgId];
      await alice.engine.forward(
        ids.map((msgId) => ({ msgId })),
        [laptop.id, toCarol],
        '',
      );
      await reached;
      expect(alice.copies()).toHaveLength(1);
      if (who === 'l’auteur') await bob.engine.deleteMessages(ids, true, toAlice);
      else await laptop.engine.deleteMessages(ids, false, toBob);
      await alice.lost(name);
      release();
      await eventually('au repos', () => !alice.engine.transferring());
      const file = `${who}.jpg`;
      expect(transfersOf(alice)).toEqual([
        [laptop.id, file, 'file_expired'],
        [toCarol, file, 'file_expired'],
      ]);
      expect(alice.copies()).toEqual([]);
      await eventually('copie retirée', async () => !(await files(alice)()).copies.includes(blob));
      expect(alice.keys()).not.toContain(blob);
      const outgoing = (await alice.engine.history()).filter((i) => i.outgoing);
      expect(outgoing.filter((i) => i.body === `texte ${who}`)).toHaveLength(2);
      expect(outgoing.filter((i) => i.body === name)).toEqual([]);
      await alice.restartFrom(alice.snapshot());
      await alice.online();
      expect(transfersOf(alice)).toHaveLength(2);
      for (const t of alice.engine.state().transfers) await alice.engine.cancelUpload(t.id);
      expect(alice.engine.state().transfers).toEqual([]);
      await planOver(alice);
    },
  );

  it.each(['en cours', 'repris après un arrêt'])(
    'une réponse avec photo %s part sans l’extrait du message supprimé entre-temps',
    async (when) => {
      const secret = `regret ${when}`;
      const [his] = await everywhere(bob, secret, toAlice);
      const { reached, release } = alice.hold((method) => method === 'PUT');
      const body = `vu ${when}`;
      const reply = quoteOf(his as Item);
      const sending = alice.engine.sendPost(body, alice.photo('c.jpg'), toBob, reply);
      sending.catch(() => undefined);
      await reached;
      await bob.engine.deleteMessages([his?.msgId ?? ''], true, toAlice);
      await alice.lost(secret);
      if (when !== 'en cours') await alice.restartFrom(alice.snapshot());
      release();
      const blank = { ...reply, excerpt: '' };
      expect((await alice.got(body)).reply).toEqual(blank);
      expect((await laptop.got(body)).reply).toEqual(blank);
    },
  );

  it('un identifiant réemployé par une autre personne ne prend pas la place de mon envoi', async () => {
    const [mine] = await everywhere(alice, 'le mien', toBob);
    const id = mine?.msgId ?? '';
    const shown = alice.pushes.length;
    const stop = alice.patch('process', (out) => {
      const forged = JSON.parse(out) as { events: { type: string; msg_id?: string }[] };
      for (const e of forged.events) if (e.type === 'post' || e.type === 'message') e.msg_id = id;
      return JSON.stringify(forged);
    });
    await bob.engine.sendPost('faux', bob.photo('fausse.jpg'), toAlice);
    await bob.engine.send('faux aussi', toAlice);
    await laptop.got('faux aussi');
    const blob = filesOf(await laptop.got('faux'))[0]?.blobId ?? '';
    await eventually('offre oubliée', () => !alice.keys().includes(blob));
    stop();
    await steal([id]);
    await bob.engine.send('fin de l’essai', toAlice);
    await alice.got('fin de l’essai');
    expect(await alice.engine.item(id)).toMatchObject({ body: 'le mien', outgoing: true });
    const pushed = alice.pushes.slice(shown).filter((p) => p.type === 'item');
    expect(pushed.map((p) => p.item.body)).toEqual(['fin de l’essai']);
    expect(await alice.files.listCache()).not.toContain(blob);
    expect(alice.engine.state().lostItems).toBe(0);
  });

  it('le même élément rejoué par son auteur reste accepté', async () => {
    const [his] = await everywhere(bob, 'rejoué', toAlice);
    const stop = alice.patch('process', (out) => {
      const again = JSON.parse(out) as { events: { type: string; msg_id?: string }[] };
      for (const e of again.events) if (e.type === 'message') e.msg_id = his?.msgId;
      return JSON.stringify(again);
    });
    await bob.engine.send('rejoué, corrigé', toAlice);
    expect((await alice.got('rejoué, corrigé')).msgId).toBe(his?.msgId);
    stop();
  });

  it.each(['sans arrêt', 'après un redémarrage'])(
    'supprimé par un de mes appareils avant d’arriver ici : jamais rangé, clé comprise, %s',
    async (when) => {
      const body = `en retard ${when}`;
      bob.held = [];
      const sending = bob.engine.sendPost(body, bob.photo('retard.jpg'), toAlice);
      await sending;
      const sent = await bob.got(body);
      const blob = filesOf(sent)[0]?.blobId ?? '';
      await laptop.engine.deleteMessages([sent.msgId], false, toBob);
      await eventually('ici aussi', () => alice.engine.wasErased(sent.msgId));
      if (when !== 'sans arrêt') {
        await alice.restartFrom(alice.snapshot());
        await alice.online();
      }
      const late = bob.held;
      bob.held = undefined;
      for (const go of late) go();
      await bob.engine.send(`suite ${when}`, toAlice);
      await alice.got(`suite ${when}`);
      expect(await alice.find(body)).toBeUndefined();
      expect(alice.pushes.some((p) => p.type === 'item' && p.item.body === body)).toBe(false);
      await eventually('clé oubliée', () => !alice.keys().includes(blob));
    },
  );

  it('après un redémarrage, une réponse à un message supprimé ne montre pas son extrait', async () => {
    const [his] = await everywhere(bob, 'à oublier', toAlice);
    await alice.engine.deleteMessages([his?.msgId ?? ''], false, toBob);
    await alice.restartFrom(alice.snapshot());
    await alice.online();
    await bob.engine.send('je me cite', toAlice, quoteOf(his as Item));
    expect((await alice.got('je me cite')).reply?.excerpt).toBe('');
    const stored = JSON.stringify([...alice.kv.items]);
    expect(stored).not.toContain('à oublier');
  });

  it('une autre personne ne peut pas supprimer d’avance un message absent d’ici', async () => {
    bob.held = [];
    await bob.engine.send('annoncé supprimé', toAlice);
    const { msgId } = await bob.got('annoncé supprimé');
    const late = bob.held;
    bob.held = undefined;
    await steal([msgId]);
    await bob.engine.send('jalon', toAlice);
    await alice.got('jalon');
    expect(alice.engine.wasErased(msgId)).toBe(false);
    for (const go of late) go();
    await alice.got('annoncé supprimé');
  });

  it.each(['sans arrêt', 'après un redémarrage'])(
    'une réponse en plusieurs enveloppes reste en attente tant que l’une n’est pas passée, %s',
    async (when) => {
      const [his] = await everywhere(bob, `question ${when}`, toAlice);
      const body = `refusée en partie ${when}`;
      const refused: string[] = [];
      alice.refuse = (env) => {
        if (env.to.includes(bob.id)) return false;
        refused.push(env.msg_id);
        return true;
      };
      const stop = alice.patch('sealReply', (out) => {
        const plain = JSON.parse(alice.core.sealText(body, [laptop.id])) as unknown;
        return JSON.stringify([...(JSON.parse(out) as unknown[]), plain]);
      });
      await alice.engine.send(body, toBob, quoteOf(his as Item));
      stop();
      await eventually('file vide', () => alice.engine.state().pendingSends === 0);
      if (when !== 'sans arrêt') await alice.restartFrom(alice.snapshot());
      expect(refused).toHaveLength(1);
      expect((await alice.got(body)).pending).toBe(true);
      await bob.got(body);
      alice.refuse = undefined;
      await eventually('annuaire relu', () => alice.engine.state().people.length > 1);
      const fine = `passée ${when}`;
      await alice.engine.send(fine, toBob, quoteOf(his as Item));
      await eventually('tout accepté', async () => (await alice.got(fine)).pending === false);
    },
  );

  it.each([
    ['la première', 0],
    ['la seconde', 1],
  ])(
    'transfert en deux enveloppes, %s refusée : gardé, puis seul le reste repart',
    async (_, n) => {
      const name = `double-${n}`;
      await bob.engine.sendPost(name, bob.photo(`${name}.jpg`), toAlice);
      const his = await alice.got(name);
      await alice.engine.cacheFile(his.msgId, filesOf(his)[0]?.blobId);
      const sent: string[] = [];
      const watch = (refusedAt?: number) => (env: { msg_id: string }) =>
        sent.push(env.msg_id) - 1 === refusedAt;
      let twin: string[] = [];
      const seal = alice.core.sealPost.bind(alice.core);
      alice.core.sealPost = (json) => {
        const envs = [...JSON.parse(seal(json)), ...JSON.parse(seal(json))] as { msg_id: string }[];
        twin = envs.map((e) => e.msg_id);
        return JSON.stringify(envs);
      };
      const failed = () => alice.engine.state().transfers.filter((t) => t.error !== undefined);
      const start = async () => {
        sent.length = 0;
        alice.refuse = watch(n);
        await alice.engine.forward([{ msgId: his.msgId }], [laptop.id], '');
        await eventually('refus vu', () => failed().length === 1);
        await eventually('accusé noté', () => alice.unsent.length === 1);
        expect(sent).toEqual(twin);
        expect(await alice.engine.item(twin[0] ?? '')).toMatchObject({ pending: true });
      };
      await start();
      alice.refuse = watch();
      await alice.engine.retryUpload(failed()[0]?.id ?? '');
      await eventually('accepté', async () => {
        const item = await alice.engine.item(twin[0] ?? '');
        return item?.pending === false;
      });
      expect(sent).toEqual([...twin, twin[n]]);
      expect(failed()).toEqual([]);
      await start();
      await alice.engine.cancelUpload(failed()[0]?.id ?? '');
      expect(await alice.engine.item(twin[0] ?? '')).toMatchObject({ pending: false });
      alice.core.sealPost = seal;
    },
  );

  it('transfert refusé partout puis annulé : l’élément est retiré, sa copie et sa clé aussi', async () => {
    await bob.engine.sendPost('refus total', bob.photo('total.jpg'), toAlice);
    const his = await alice.got('refus total');
    await alice.engine.cacheFile(his.msgId, filesOf(his)[0]?.blobId);
    const before = await alice.files.listCache();
    const keys = alice.keys().sort();
    const late: (() => void)[] = (alice.held = []);
    await alice.engine.forward([{ msgId: his.msgId }], [laptop.id], '');
    await eventually('prêt à partir', () => late.length === 1 && !alice.engine.transferring());
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await alice.files.listCache()).toHaveLength(before.length + 1);
    alice.held = undefined;
    alice.refuse = () => true;
    for (const go of late) go();
    const failed = () => alice.engine.state().transfers.find((t) => t.error !== undefined);
    const view = await eventually('refus vu', failed);
    await eventually('copie de l’envoi retirée', async () => {
      return (await alice.files.listCache()).sort().join() === before.sort().join();
    });
    await eventually('et sa clé', () => alice.keys().sort().join() === keys.join());
    await alice.engine.cancelUpload(view.id);
    expect((await alice.engine.history()).filter((i) => i.body === 'refus total')).toHaveLength(1);
  });

  it('transfert de deux photos abandonné pendant la seconde : rien ne reste de la première', async () => {
    const two = [...bob.photo('une.jpg'), ...bob.photo('deux.jpg')];
    await bob.engine.sendPost('deux photos', two, toAlice);
    const his = await alice.got('deux photos');
    for (const f of filesOf(his)) await alice.engine.cacheFile(his.msgId, f.blobId);
    const before = (await alice.files.listCache()).sort();
    const keys = alice.keys().sort();
    const blobs = new Set<string>();
    const { reached, release } = alice.hold((method, path) => {
      const blob = /blobs\/([^/]+)\/chunks/.exec(path)?.[1];
      if (method !== 'PUT' || !blob) return false;
      blobs.add(blob);
      return blobs.size === 2;
    });
    await alice.engine.forward([{ msgId: his.msgId }], [laptop.id], '');
    await reached;
    expect(await alice.files.listCache()).toHaveLength(before.length + 1);
    const [view] = alice.engine.state().transfers;
    await alice.engine.cancelUpload(view?.id ?? '');
    release();
    await eventually('rien ne traîne', async () => {
      return (await alice.files.listCache()).sort().join() === before.join();
    });
    await eventually('ni clé', () => alice.keys().sort().join() === keys.join());
  });

  it('ni contenu ni identifiant de message supprimé en clair dans le stockage', async () => {
    const [mine] = await everywhere(alice, 'très privé', toBob);
    alice.cutBeforeAccepted = true;
    await alice.engine.deleteMessages([mine?.msgId ?? ''], true, toBob);
    const stored = JSON.stringify([...alice.kv.items].filter(([k]) => k.startsWith('secret:')));
    expect(stored).not.toContain('très privé');
    expect(stored).not.toContain(mine?.msgId);
    await alice.lost('très privé');
  });

  it('un message sorti de mon historique : son auteur vide ses citations, pas celles des autres', async () => {
    const [his] = await everywhere(bob, 'mon code est 4521', toAlice);
    await carol.run('send', '--to-user', 'Alice', 'le secret de Carole');
    const hers = await alice.got('le secret de Carole');
    await alice.engine.send('noté, Bob', toBob, quoteOf(his as Item));
    await alice.engine.send('noté, Carole', toBob, quoteOf(hers));
    for (let i = 0; i < HISTORY_LEN - 2; i++) await alice.engine.send(`plein ${i}`, laptop.id);
    await eventually('originaux sortis', async () => !(await alice.find('mon code est 4521')));
    expect(await alice.find('le secret de Carole')).toBeUndefined();
    const excerpts = async () =>
      Promise.all(
        ['noté, Bob', 'noté, Carole'].map(async (b) => (await alice.got(b)).reply?.excerpt),
      );
    expect(await excerpts()).toEqual(['mon code est 4521', 'le secret de Carole']);
    await steal([his?.msgId ?? '', hers.msgId]);
    await eventually('citation vidée', async () => (await excerpts())[0] === '');
    expect(await excerpts()).toEqual(['', 'le secret de Carole']);
    expect(alice.engine.wasErased(his?.msgId ?? '')).toBe(false);
    expect(alice.pushes.filter((p) => p.type === 'unquoted')).toHaveLength(1);
  });

  describe('au réveil, avant la lecture de l’annuaire', () => {
    const asleep = async () => {
      await eventually('file vide', () => alice.engine.state().pendingSends === 0);
      await relay.stop();
      await eventually('coupé', () => alice.engine.state().connection === 'offline');
      await alice.restartFrom(alice.snapshot());
    };
    const back = async () => {
      await relay.restart();
      await Promise.all([alice, laptop, bob].map((b) => b.online()));
    };
    const atBob = async (body: string) =>
      (await bob.engine.history()).filter((i) => i.body === body && i.from === alice.id);
    const oneAtBob = async (body: string) => {
      await eventually(`${body} chez Bob`, async () => (await atBob(body)).length > 0);
      await planOver(alice);
      expect(await atBob(body)).toHaveLength(1);
    };

    it('un texte transféré à une personne attend, puis part une fois', async () => {
      const [his] = await everywhere(bob, 'réveil transféré', toAlice);
      await asleep();
      await alice.engine.forward([{ msgId: his?.msgId ?? '' }], [toBob], 'réveil note');
      expect(transfersOf(alice)).toEqual([
        [toBob, 'Message', 'offline'],
        [toBob, 'Message', 'offline'],
      ]);
      await alice.restartFrom(alice.snapshot());
      expect(transfersOf(alice)).toHaveLength(2);
      await back();
      await oneAtBob('réveil note');
      await oneAtBob('réveil transféré');
      expect(transfersOf(alice)).toEqual([]);
    });

    it('un message à une personne attend aussi, et s’annule', async () => {
      await asleep();
      await alice.engine.send('réveil direct', toBob);
      await alice.engine.send('réveil annulé', toBob);
      expect(transfersOf(alice)).toHaveLength(2);
      await alice.engine.cancelUpload(alice.engine.state().transfers[1]?.id ?? '');
      await back();
      await oneAtBob('réveil direct');
      expect(await atBob('réveil annulé')).toEqual([]);
      expect((await alice.got('réveil direct')).toUser).toBe(toBob.slice('user:'.length));
    });

    it('relais joignable, dès l’ouverture : tout part sans erreur', async () => {
      const [his] = await everywhere(bob, 'ouverture transférée', toAlice);
      await alice.restartFrom(alice.snapshot());
      await alice.engine.forward([{ msgId: his?.msgId ?? '' }], [toBob], '');
      await alice.engine.send('ouverture directe', toBob);
      await oneAtBob('ouverture transférée');
      await oneAtBob('ouverture directe');
    });

    it.each(['hors connexion', 'relais joignable'])(
      'supprimé pour moi, %s : mes appareils suivent',
      async (when) => {
        const [mine] = await everywhere(alice, `réveil supprimé, ${when}`, toBob);
        if (when === 'hors connexion') await asleep();
        else await alice.restartFrom(alice.snapshot());
        await alice.engine.deleteMessages([mine?.msgId ?? ''], false, toBob);
        expect(await alice.find(`réveil supprimé, ${when}`)).toBeUndefined();
        if (when === 'hors connexion') {
          await alice.restartFrom(alice.snapshot());
          await back();
        }
        await laptop.lost(`réveil supprimé, ${when}`);
        await eventually('plus rien à dire', () => !alice.kv.items.has('secret:untold.json'));
        expect(await bob.find(`réveil supprimé, ${when}`)).toBeDefined();
      },
    );

    it('une réponse à mon portable garde sa citation, avec ou sans photo', async () => {
      await laptop.engine.send('réveil liste', alice.id);
      const reply = quoteOf(await alice.got('réveil liste'));
      await asleep();
      await alice.engine.send('réveil complété', laptop.id, reply);
      const photo = alice.photo('reveil.jpg');
      await alice.engine
        .sendPost('réveil photo', photo, laptop.id, reply)
        .catch((e: unknown) => expect(e).toMatchObject({ kind: 'offline' }));
      expect(transfersOf(alice)).toEqual([
        [laptop.id, 'reveil.jpg', 'offline'],
        [laptop.id, 'Message', 'offline'],
      ]);
      await back();
      expect((await laptop.got('réveil complété')).reply).toEqual(reply);
      expect((await laptop.got('réveil photo')).reply).toEqual(reply);
      expect((await alice.got('réveil complété')).reply).toEqual(reply);
      await planOver(alice);
    });

    it('le message cité supprimé pendant l’attente : son extrait ne part pas', async () => {
      await laptop.engine.send('réveil effacé', alice.id);
      const asked = await alice.got('réveil effacé');
      await asleep();
      await alice.engine.send('réveil sans extrait', laptop.id, quoteOf(asked));
      await alice.engine.deleteMessages([asked.msgId], false, laptop.id);
      await back();
      const got = await laptop.got('réveil sans extrait');
      expect(got.reply).toEqual({ ...quoteOf(asked), excerpt: '' });
    });
  });

  it('pour tous, la file ne s’écrit pas : l’erreur remonte et rien ne part plus tard', async () => {
    const [mine] = await everywhere(alice, 'disque plein', toBob);
    await eventually('file vide', () => alice.engine.state().pendingSends === 0);
    const { kv } = alice;
    const set = kv.set.bind(kv);
    kv.set = async (items) => {
      if ('outbox' in items) throw new Error('disque plein');
      return set(items);
    };
    try {
      const ask = alice.engine.deleteMessages([mine?.msgId ?? ''], true, toBob);
      await expect(ask).rejects.toThrow('disque plein');
    } finally {
      kv.set = set;
    }
    expect(alice.engine.state()).toMatchObject({ pendingSends: 0, deleting: [] });
    expect(kv.items.has('secret:deletions.json')).toBe(false);
    alice.client.stop();
    await alice.client.start();
    await alice.online();
    await bob.engine.send('toujours là ?', toAlice);
    await alice.got('toujours là ?');
    await alice.engine.send('oui', toBob);
    await bob.got('oui');
    for (const b of [alice, laptop, bob]) expect(await b.find('disque plein')).toBeDefined();
  });
});
