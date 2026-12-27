import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';

import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { Engine, NO_RECIPIENT } from '../src/background/engine';
import { IndexedDbKeySource } from '../src/background/secrets';
import { type Item, channelOf } from '../src/shared/api';
import { Cli, MemoryKV, Relay, binary, eventually, loadWasm } from './support';

const FAST = { backoffInitial: 50, backoffMax: 300, pingEvery: 200, idleTimeout: 2_000 };

interface Profile {
  kv: MemoryKV;
  idb: IDBFactory;
}

function profile(): Profile {
  return { kv: new MemoryKV(), idb: new IDBFactory() };
}

const stayAwake = vi.fn();

function open(p: Profile): Promise<Engine> {
  const keys = new IndexedDbKeySource(p.idb);
  return Engine.open({ kv: p.kv, keys, timing: FAST, stayAwake });
}

describe('extension contre ot-server', () => {
  let relay: Relay;
  let phone: Cli;
  const chrome = profile();
  let engine: Engine;
  const idOf = (name: string) =>
    engine.state().group?.members.find((m) => m.name === name)?.device_id ?? '';

  beforeAll(async () => {
    loadWasm();
    relay = await Relay.start();
    phone = new Cli(relay, 'telephone');
    await phone.setupGroup();
  });

  afterAll(async () => {
    engine?.close();
    await relay?.dispose();
  });

  it('rejoint le groupe par QR inversé', async () => {
    engine = await open(chrome);
    const state = await engine.setupOffer(relay.url, 'chrome');
    expect(state.phase).toBe('pairing');
    if (state.pending?.kind !== 'offer') throw new Error('offre attendue');
    expect(state.pending.text).toMatch(/^oldtown:\/\/sponsor\?o=/);
    expect(state.pending.qr.modules.length).toBe(state.pending.qr.size ** 2);

    await phone.run('pair', 'sponsor', state.pending.text);
    await eventually('groupe adopté', () => engine.state().phase === 'ready' || undefined);
    const group = engine.state().group;
    expect(group?.members.map((m) => m.name).sort()).toEqual(['chrome', 'telephone']);
    expect(engine.state().pending).toBeUndefined();
    await eventually('offre effacée', () =>
      chrome.kv.items.has('secret:pending_offer.json') ? undefined : true,
    );
  });

  it('envoie et reçoit', async () => {
    const listen = phone.listen();
    try {
      await eventually('connexion', () => engine.state().connection === 'online' || undefined);
      await listen.ready;
      await expect(engine.send('à tous', '')).rejects.toThrow(NO_RECIPIENT);
      await engine.send('https://exemple.org/page', idOf('telephone'));
      const got = await eventually('reçu par le téléphone', () => listen.messages[0]);
      expect(got).toMatchObject({
        kind: 'link',
        body: 'https://exemple.org/page',
        from_name: 'chrome',
      });
      const sent = await eventually('envoi accepté', async () =>
        (await engine.history()).find((i) => i.outgoing && i.pending === false),
      );
      expect(sent).toMatchObject({
        kind: 'link',
        body: 'https://exemple.org/page',
        to: [idOf('telephone')],
      });
      expect(channelOf(sent, engine.state().device?.id)).toBe(idOf('telephone'));
    } finally {
      listen.stop();
    }

    const items: Item[] = [];
    engine.onChange((p) => p.type === 'item' && items.push(p.item));
    await phone.run('send', '--to', 'chrome', 'bonjour depuis le téléphone');
    const item = await eventually('reçu par l’extension', () => items[0]);
    expect(item).toMatchObject({
      kind: 'text',
      body: 'bonjour depuis le téléphone',
      fromName: 'telephone',
    });
    expect((await engine.history())[0]?.body).toBe('bonjour depuis le téléphone');
    expect(item.to).toEqual([idOf('chrome')]);
    expect(channelOf(item, engine.state().device?.id)).toBe(idOf('telephone'));
  });

  it('réessaie un élément que le stockage refuse, puis signale sa perte', async () => {
    const set = chrome.kv.set.bind(chrome.kv);
    let refusals = 2;
    const spy = vi.spyOn(chrome.kv, 'set').mockImplementation(async (items) => {
      if ('secret:history.json' in items && refusals-- > 0) throw new Error('quota dépassé');
      return set(items);
    });
    try {
      await phone.run('send', '--to', 'chrome', 'rangé au troisième essai');
      await eventually(
        'rangé malgré deux refus',
        async () =>
          (await engine.history()).some((i) => i.body === 'rangé au troisième essai') || undefined,
      );
      expect(engine.state().lostItems).toBe(0);

      refusals = Infinity;
      await phone.run('send', '--to', 'chrome', 'jamais rangé');
      await eventually('perte signalée', () => engine.state().lostItems === 1 || undefined);
      expect((await engine.history()).some((i) => i.body === 'jamais rangé')).toBe(false);
      await eventually('perte rangée', () => chrome.kv.items.has('secret:lost.json') || undefined);
      engine.close();
      engine = await open(chrome);
      expect(engine.state().lostItems).toBe(1);

      refusals = 0;
      await phone.run('send', '--to', 'chrome', 'la session continue');
      await eventually(
        'reçu après la perte',
        async () =>
          (await engine.history()).some((i) => i.body === 'la session continue') || undefined,
      );
      await engine.dismissLostItems();
      expect(engine.state().lostItems).toBe(0);
      expect(chrome.kv.items.has('secret:lost.json')).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  it('reçoit un code relayé par ot otp-bridge (note 0045)', async () => {
    const socket = path.join(relay.dir, 'otp-relay.sock');
    const expires = new Date(Date.now() + 10 * 60_000);
    const line = JSON.stringify({
      type: 'otp',
      id: 'e2e',
      code: '482913',
      display: 'G-482913',
      confidence: 1,
      sender: { name: 'Google', address: 'noreply@google.com', domain: 'google.com' },
      sender_verified: true,
      expires_at: expires.toISOString(),
    });
    const server = createServer((c) => c.write(`${line}\n`));
    await new Promise<void>((r) => server.listen(socket, r));
    const items: Item[] = [];
    engine.onChange((p) => p.type === 'item' && items.push(p.item));
    const bridge = spawn(
      binary('ot'),
      ['--home', phone.home, 'otp-bridge', '--to', 'chrome', '--socket', socket],
      { stdio: 'ignore' },
    );
    try {
      const item = await eventually('code reçu', () => items.find((i) => i.kind === 'otp'));
      expect(item).toMatchObject({
        body: '482913',
        fromName: 'telephone',
        otp: {
          display: 'G-482913',
          senderName: 'Google',
          senderDomain: 'google.com',
          verified: true,
          expiresAt: Math.floor(expires.getTime() / 1000) * 1000,
        },
      });
      expect(channelOf(item, engine.state().device?.id)).toBe(item.from);
    } finally {
      bridge.kill();
      server.close();
    }
  });

  it('rien de lisible dans le profil Chrome', async () => {
    const raw = JSON.stringify([...chrome.kv.items.entries()]);
    expect(raw).not.toContain('bonjour depuis le téléphone');
    expect(raw).not.toContain('exemple.org');
    for (const key of chrome.kv.items.keys()) {
      expect(
        ['device', 'recipient', 'outbox', 'seen'].includes(key) || key.startsWith('secret:'),
      ).toBe(true);
    }
  });

  it('reprend après un redémarrage du service worker, sans doublon', async () => {
    engine.close();
    await phone.run('send', '--to', 'chrome', 'pendant l’arrêt');
    engine = await open(chrome);
    expect(engine.state().phase).toBe('ready');
    await eventually(
      'message en attente reçu',
      async () => (await engine.history()).some((i) => i.body === 'pendant l’arrêt') || undefined,
    );
    const bodies = (await engine.history()).map((i) => i.body);
    expect(bodies.filter((b) => b === 'bonjour depuis le téléphone')).toHaveLength(1);
  });

  it('garde les envois hors ligne et les envoie au retour du relais', async () => {
    await relay.stop();
    await eventually('déconnexion', () => engine.state().connection !== 'online' || undefined);
    stayAwake.mockClear();
    await eventually('maintien hors ligne', () => stayAwake.mock.calls.length > 2 || undefined);
    await engine.send('écrit hors ligne', idOf('telephone'));
    expect(engine.state().pendingSends).toBe(1);
    await relay.restart();
    await eventually('envoi accepté', () => engine.state().pendingSends === 0 || undefined);
    const listen = phone.listen();
    try {
      const got = await eventually('reçu par le téléphone', () =>
        listen.messages.find((m) => m['body'] === 'écrit hors ligne'),
      );
      expect(got['from_name']).toBe('chrome');
    } finally {
      listen.stop();
    }
  });

  it('reste connecté grâce aux ping', async () => {
    await eventually('connexion', () => engine.state().connection === 'online' || undefined);
    const drops: string[] = [];
    engine.onChange((p) => {
      if (p.type === 'state' && p.state.connection !== 'online') drops.push(p.state.connection);
    });
    stayAwake.mockClear();
    await new Promise((r) => setTimeout(r, 4_000));
    expect(drops).toEqual([]);
    expect(stayAwake.mock.calls.length).toBeGreaterThan(10);
  });

  it('rejoint le groupe avec un code collé', async () => {
    const other = profile();
    const second = await open(other);
    try {
      const invitation = await phone.pairNew();
      await second.setupCode(invitation.code, relay.url, 'chrome-pro');
      expect(second.state().pending).toEqual({ kind: 'join' });
      await eventually('groupe adopté', () => second.state().phase === 'ready' || undefined);
      await invitation.done;
      expect(second.state().group?.members).toHaveLength(3);
      await eventually('demande effacée', () =>
        other.kv.items.has('secret:pending_join.json') ? undefined : true,
      );
    } finally {
      second.close();
    }
  });

  it('un nom déjà pris est numéroté, avec le même code', async () => {
    const other = profile();
    const twin = await open(other);
    try {
      const invitation = await phone.pairNew();
      await twin.setupCode(invitation.code, relay.url, 'chrome');
      expect(twin.state().device?.name).toBe('chrome 2');
      await eventually('groupe adopté', () => twin.state().phase === 'ready' || undefined);
      await invitation.done;
    } finally {
      twin.close();
    }
  });

  it('un code invalide est refusé sans rien garder', async () => {
    const other = profile();
    const third = await open(other);
    await expect(third.setupCode('ot1-pas-un-code', relay.url, 'x')).rejects.toThrow();
    expect(third.state().phase).toBe('unconfigured');
    third.close();
  });

  it('un QR inversé expiré n’est plus affiché ni retenté', async () => {
    const other = profile();
    const lonely = await open(other);
    try {
      await lonely.setupOffer(relay.url, 'sans-parrain');
      expect(lonely.state().pending?.kind).toBe('offer');
      vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 11 * 60_000 });
      const state = lonely.state();
      expect(state.phase).toBe('pairing');
      expect(state.pending).toBeUndefined();
    } finally {
      vi.useRealTimers();
      lonely.close();
    }
  });

  it('des secrets illisibles n’empêchent pas d’oublier l’appareil', async () => {
    const other = profile();
    const broken = await open(other);
    await broken.setupOffer(relay.url, 'cassé');
    broken.close();
    other.idb = new IDBFactory();
    const reopened = await open(other);
    expect(reopened.state().phase).toBe('unconfigured');
    expect(reopened.state().connectionError).toMatch(/illisibles/);
    const fresh = await reopened.forget();
    expect(fresh.phase).toBe('unconfigured');
    expect([...other.kv.items.keys()].filter((k) => k.startsWith('secret:'))).toEqual([]);
    reopened.close();
  });

  it('un appareil retiré le sait et ne se reconnecte plus', async () => {
    await eventually('connexion', () => engine.state().connection === 'online' || undefined);
    await phone.run('device', 'revoke', 'chrome');
    await eventually('refus du relais', () =>
      engine.state().connection === 'auth_failed' ? true : undefined,
    );
  });

  it('oublier l’appareil efface tout', async () => {
    await engine.forget();
    expect(engine.state().phase).toBe('unconfigured');
    expect([...chrome.kv.items.keys()].filter((k) => k !== 'recipient')).toEqual([]);
  });
});
