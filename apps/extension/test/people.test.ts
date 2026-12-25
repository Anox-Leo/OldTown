import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { Engine } from '../src/background/engine';
import { IndexedDbKeySource } from '../src/background/secrets';
import {
  type Item,
  type Push,
  alertsOnArrival,
  channelOf,
  inChannel,
  userChannel,
} from '../src/shared/api';
import { Cli, MemFiles, MemoryKV, Relay, eventually, loadWasm } from './support';

const FAST = { backoffInitial: 50, backoffMax: 300, pingEvery: 200, idleTimeout: 2_000 };
const files = new MemFiles();

function profile() {
  return { kv: new MemoryKV(), keys: new IndexedDbKeySource(new IDBFactory()) };
}

function open(browser = profile(), anyNetwork = true): Promise<Engine> {
  return Engine.open({
    anyNetwork,
    ...browser,
    files,
    relayAllowed: async () => true,
    timing: FAST,
    log: process.env['OT_TEST_LOG'] ? (m, e) => console.warn(`[engine] ${m}`, e ?? '') : undefined,
  });
}

async function pairWith(phone: Cli, engine: Engine, relay: Relay, name: string): Promise<void> {
  const state = await engine.setupOffer(relay.url, name, 'desktop');
  if (state.pending?.kind !== 'offer') throw new Error('offre attendue');
  await phone.run('pair', 'sponsor', state.pending.text);
  await eventually('groupe adopté', () => engine.state().phase === 'ready' || undefined);
}

async function received(
  cli: Cli,
  pred: (m: Record<string, unknown>) => boolean,
): Promise<Record<string, unknown>> {
  const listen = cli.listen();
  try {
    return await eventually('message reçu par la CLI', () => listen.messages.find(pred), 30_000);
  } finally {
    listen.stop();
  }
}

describe('extension, appareil de l’admin', () => {
  let relay: Relay;
  let phone: Cli;
  let phoneId: string;
  let engine: Engine;
  let bob: Cli;
  let bobUser = '';
  const pushes: Push[] = [];
  const browser = profile();

  beforeAll(async () => {
    loadWasm();
    relay = await Relay.start();
    phone = new Cli(relay, 'alice-phone');
    phoneId = await phone.setupGroup();
    await relay.renameUser('owner', 'Alice');
    await phone.run('admin', 'init');
    engine = await open(browser);
    engine.onChange((p) => pushes.push(p));
  }, 60_000);

  afterAll(async () => {
    engine?.close();
    await relay?.dispose();
  });

  it('adopte la racine publiée par le téléphone et lit l’annuaire', async () => {
    await pairWith(phone, engine, relay, 'alice-chrome');
    const state = await eventually('annuaire lu', () => {
      const s = engine.state();
      const mine = s.people[0]?.devices.find((d) => d.device_id === s.device?.id);
      return s.me && s.people[0]?.devices.length === 2 && mine?.up_to_date ? s : undefined;
    });
    expect(state.admin).toBe(true);
    expect(state.rootMissing).toBeUndefined();
    const kind = await eventually('catégorie déclarée', () => {
      const s = engine.state();
      return s.people[0]?.devices.find((d) => d.device_id === s.device?.id)?.kind;
    });
    expect(kind).toBe('desktop');
    expect(state.people.map((p) => p.name)).toEqual(['Alice']);
    await expect(engine.adminInit()).rejects.toThrow(/déjà publié/);
  }, 60_000);

  it('invite Bob, qui rejoint par la CLI ; l’extension le certifie', async () => {
    const me = engine.state().me as string;
    const invitation = await engine.invite('Bob', [me]);
    expect(invitation.link).toMatch(/^https:\/\/[^/]+\/i\/#s=.+&h=Alice&g=Bob$/);
    expect(invitation.code).toMatch(/^ot2-/);
    expect(invitation.qr.modules.length).toBe(invitation.qr.size ** 2);
    bob = new Cli(relay, 'bob-cli');
    await bob.run('invite', 'join', invitation.link, '--name', 'bob-cli');
    const joined = pushes.find((p) => p.type === 'person-joined');
    expect(joined).toMatchObject({ type: 'person-joined', name: 'Bob', deviceName: 'bob-cli' });
    bobUser = invitation.user;
    await eventually(
      'Bob dans l’annuaire',
      () =>
        engine.state().people.some((p) => p.user === bobUser && p.devices.length > 0) || undefined,
    );
    const users = await engine.users();
    expect(users.find((u) => u.id === bobUser)?.links).toContain(me);
  }, 90_000);

  it('au démarrage, la copie d’un envoi à Bob reste à Bob et ne notifie pas', async () => {
    engine.close();
    const link = 'https://example.org/pour-bob';
    await phone.run('send', '--to-user', 'Bob', link);
    engine = await open(browser);
    engine.onChange((p) => pushes.push(p));
    engine.ensureConnected();
    const pushed = await eventually('copie reçue', () =>
      pushes.find((p) => p.type === 'item' && p.item.body === link),
    );
    const { item } = pushed as Extract<Push, { type: 'item' }>;
    expect(item.toUser).toBe(bobUser);
    expect(alertsOnArrival(item, true)).toBe(false);
  }, 60_000);

  it('écrit à Bob et reçoit sa réponse dans sa conversation', async () => {
    const listen = bob.listen();
    try {
      await new Promise((r) => setTimeout(r, 500));
      await engine.send('bonjour Bob', userChannel(bobUser));
      const got = await eventually('reçu par Bob', () =>
        listen.messages.find((m) => m['body'] === 'bonjour Bob'),
      );
      expect(got['from_user_name']).toBe('Alice');
    } finally {
      listen.stop();
    }
    const sent = (await engine.history()).find((i) => i.body === 'bonjour Bob') as Item;
    expect(sent.toUser).toBe(bobUser);
    expect(channelOf(sent, engine.state().device?.id)).toBe(userChannel(bobUser));

    await bob.run('send', '--to-user', 'Alice', 'merci');
    const reply = await eventually('réponse de Bob', async () =>
      (await engine.history()).find((i) => i.body === 'merci'),
    );
    expect(reply.fromUser).toBe(bobUser);
    expect(reply.fromName).toBe('bob-cli');
    expect(inChannel(reply, userChannel(bobUser), engine.state().device?.id)).toBe(true);
    const copy = await received(phone, (m) => m['body'] === 'bonjour Bob');
    expect(copy['from_name']).toBe('alice-chrome');
  }, 90_000);

  it('choisit sa photo puis la retire', async () => {
    const photo = 'UklGRhAAAABXRUJQVlA4IAQAAAAAAAAA';
    await engine.setPhoto(photo);
    expect(engine.photos().mine).toBe(photo);
    expect(pushes.some((p) => p.type === 'photos' && p.photos.mine === photo)).toBe(true);
    await expect(engine.setPhoto(btoa('pas du webp'))).rejects.toThrow(/WebP/);
    await engine.setPhoto(undefined);
    expect(engine.photos().mine).toBeUndefined();
  }, 60_000);

  it('envoie à Bob un texte et deux fichiers en un seul message', async () => {
    const webp = new Uint8Array(64);
    webp.set(new TextEncoder().encode('RIFF'), 0);
    webp.set(new TextEncoder().encode('WEBP'), 8);
    const thumb = Buffer.from(webp).toString('base64');
    files.files.set('outgoing/p1', new Uint8Array(3000).fill(1));
    files.files.set('outgoing/p2', new Uint8Array(2000).fill(2));
    const listen = bob.listen();
    try {
      await new Promise((r) => setTimeout(r, 500));
      await engine.sendPost(
        'Les photos de dimanche',
        [
          { path: 'outgoing/p1', name: 'plage.jpg', mime: 'image/jpeg', size: 3000, thumb },
          { path: 'outgoing/p2', name: 'notes.txt', mime: 'text/plain', size: 2000 },
        ],
        userChannel(bobUser),
      );
      const post = await eventually('reçu par Bob', () =>
        listen.messages.find((m) => m['kind'] === 'post'),
      );
      expect(post['text']).toBe('Les photos de dimanche');
      expect(
        (post['files'] as { name: string; thumb: boolean }[]).map((f) => [f.name, f.thumb]),
      ).toEqual([
        ['plage.jpg', true],
        ['notes.txt', false],
      ]);
    } finally {
      listen.stop();
    }
  }, 90_000);

  it('reçoit de Bob un texte et deux fichiers en un seul élément', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ot-ext-bob-'));
    writeFileSync(path.join(dir, 'a.txt'), 'premier');
    writeFileSync(path.join(dir, 'b.txt'), 'second');
    await bob.run(
      'send',
      '--to-user',
      'Alice',
      '--file',
      path.join(dir, 'a.txt'),
      '--file',
      path.join(dir, 'b.txt'),
      'deux fichiers',
    );
    const post = await eventually('envoi groupé reçu', async () =>
      (await engine.history()).find((i) => i.kind === 'post' && !i.outgoing),
    );
    expect(post.body).toBe('deux fichiers');
    expect(post.fromUser).toBe(bobUser);
    expect(post.files?.map((f) => f.name)).toEqual(['a.txt', 'b.txt']);
  }, 90_000);

  it('règle le réseau, renomme et coupe un lien', async () => {
    const me = engine.state().me as string;
    await engine.renameUser(bobUser, 'Robert');
    await eventually(
      'nom re-signé',
      () => engine.state().people.find((p) => p.user === bobUser)?.name === 'Robert' || undefined,
    );
    await engine.linkSet(bobUser, me, false);
    const users = await engine.users();
    expect(users.find((u) => u.id === bobUser)?.links).not.toContain(me);
    await engine.linkSet(bobUser, me, true);
  }, 60_000);

  it('règle un de ses appareils, puis retire le téléphone (rotation, re-certification)', async () => {
    await engine.updateDevice(phoneId, { kind: 'phone' });
    await eventually(
      'nature relue',
      () =>
        engine
          .state()
          .people.find((p) => p.user === engine.state().me)
          ?.devices.find((d) => d.device_id === phoneId)?.kind === 'phone' || undefined,
    );
    await engine.renameDevice(phoneId, 'alice-tel');
    expect(engine.state().group?.members.find((m) => m.device_id === phoneId)?.name).toBe(
      'alice-tel',
    );
    await eventually(
      'nouveau nom relu',
      () =>
        engine
          .state()
          .people.find((p) => p.user === engine.state().me)
          ?.devices.find((d) => d.device_id === phoneId)?.name === 'alice-tel' || undefined,
    );
    await expect(engine.renameDevice(phoneId, 'alice-chrome')).rejects.toMatchObject({
      code: 'name_taken',
    });
    const epoch = engine.state().group?.epoch ?? 0;
    await engine.removeDevice(phoneId);
    expect(engine.state().group?.epoch).toBeGreaterThan(epoch);
    expect(engine.state().group?.members.map((m) => m.name)).toEqual(['alice-chrome']);
    await eventually('téléphone hors de l’annuaire', () => {
      const alice = engine.state().people.find((p) => p.user === engine.state().me);
      return alice && !alice.devices.some((d) => d.device_id === phoneId) ? true : undefined;
    });
    expect(engine.state().alerts.filter((a) => a.kind !== 'keys_changed')).toEqual([]);
    const seen = await bob.run('users');
    expect(seen.stdout).toContain('Alice (admin)');
    expect(seen.stdout).toContain('alice-chrome');
    expect(seen.stdout).not.toContain('alice-tel');
  }, 90_000);

  it('révoque Robert', async () => {
    await engine.revokeUser(bobUser);
    await eventually('Robert hors de l’annuaire', () =>
      engine.state().people.some((p) => p.user === bobUser) ? undefined : true,
    );
  }, 60_000);
});

describe('extension invitée', () => {
  let relay: Relay;
  let alice: Cli;
  let engine: Engine;

  beforeAll(async () => {
    loadWasm();
    relay = await Relay.start();
    alice = new Cli(relay, 'alice-laptop');
    await alice.setupGroup();
    await relay.renameUser('owner', 'Alice');
    await alice.run('admin', 'init');
    engine = await open();
  }, 60_000);

  afterAll(async () => {
    engine?.close();
    await relay?.dispose();
  });

  it('rejoint par le lien, est certifiée et écrit à l’admin', async () => {
    const invite = alice.spawn('admin', 'invite', 'Carol', '--link', 'Alice');
    const link = await eventually(
      'lien d’invitation',
      () => /^ +(https:\/\/\S+\/i\/#\S+)/m.exec(invite.out())?.[1],
    );
    const official = await open(profile(), false);
    await expect(official.setupInvite(link, 'carol-chrome')).rejects.toMatchObject({
      kind: 'bad_code',
    });
    official.close();
    const before = Date.now();
    const state = await engine.setupInvite(`Clique sur ce lien : « ${link} ».`, 'carol-chrome');
    expect(state.phase).toBe('pairing');
    expect(state.pending).toEqual({ kind: 'invite', host: 'Alice', since: expect.any(Number) });
    const since = state.pending?.kind === 'invite' ? (state.pending.since ?? 0) : 0;
    expect(since).toBeGreaterThanOrEqual(before);
    expect(since).toBeLessThanOrEqual(Date.now());
    await invite.done;
    const ready = await eventually(
      'certifiée',
      () => {
        const s = engine.state();
        return s.phase === 'ready' && s.me && s.people.length === 2 ? s : undefined;
      },
      60_000,
    );
    expect(ready.admin).toBe(false);
    expect(ready.device?.invited).toBeUndefined();
    expect(ready.device?.welcomed).toBe(true);
    const aliceUser = ready.people.find((p) => p.role === 'admin')?.user as string;
    expect(ready.people.find((p) => p.user === ready.me)?.name).toBe('Carol');

    const listen = alice.listen();
    try {
      await new Promise((r) => setTimeout(r, 500));
      await engine.send('bonjour Alice', userChannel(aliceUser));
      const got = await eventually('reçu par Alice', () =>
        listen.messages.find((m) => m['body'] === 'bonjour Alice'),
      );
      expect(got['from_user_name']).toBe('Carol');
    } finally {
      listen.stop();
    }
  }, 120_000);
});
