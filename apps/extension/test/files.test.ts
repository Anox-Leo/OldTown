import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { Engine, NO_RECIPIENT, NO_RELAY_ACCESS, keepThumbs } from '../src/background/engine';
import { IndexedDbKeySource } from '../src/background/secrets';
import { Cli, MemFiles, MemoryKV, Relay, eventually, loadWasm } from './support';

const FAST = { backoffInitial: 50, backoffMax: 300, pingEvery: 200, idleTimeout: 2_000 };
const TRANSFER = { chunkSize: 64 * 1024, retryInitial: 20, retryMax: 200 };

function sample(len: number): Uint8Array {
  const out = new Uint8Array(len);
  let x = 0x12345678;
  for (let i = 0; i < len; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    out[i] = x & 0xff;
  }
  return out;
}

describe('fichiers entre l’extension et la CLI', () => {
  let relay: Relay;
  let phone: Cli;
  let engine: Engine;
  const phoneId = () =>
    engine.state().group?.members.find((m) => m.name === 'telephone')?.device_id ?? '';
  const files = new MemFiles();
  const kv = new MemoryKV();
  const idb = new IDBFactory();
  let relayAllowed = true;
  const open = () =>
    Engine.open({
      kv,
      keys: new IndexedDbKeySource(idb),
      files,
      timing: FAST,
      transferTiming: TRANSFER,
      relayAllowed: async () => relayAllowed,
    });

  beforeAll(async () => {
    loadWasm();
    relay = await Relay.start();
    phone = new Cli(relay, 'telephone');
    await phone.setupGroup();
    engine = await open();
    const state = await engine.setupOffer(relay.url, 'chrome');
    if (state.pending?.kind !== 'offer') throw new Error('offre attendue');
    await phone.run('pair', 'sponsor', state.pending.text);
    await eventually('groupe adopté', () => engine.state().phase === 'ready' || undefined);
  });

  afterAll(async () => {
    engine?.close();
    await relay?.dispose();
  });

  it('envoie un fichier au téléphone', async () => {
    const data = sample(700_000);
    files.files.set('outgoing/a', data);
    const toAll = { path: 'outgoing/a', name: 'a', mime: '', size: data.length, to: '' };
    await expect(engine.sendFile(toAll)).rejects.toThrow(NO_RECIPIENT);
    const listen = phone.listen();
    try {
      const msgId = await engine.sendFile({
        path: 'outgoing/a',
        name: 'rapport.pdf',
        mime: 'application/pdf',
        size: data.length,
        to: phoneId(),
      });
      expect(msgId).toMatch(/^[0-9A-Z]{26}$/);
      expect(files.files.has('outgoing/a')).toBe(false);
      expect(engine.state().transfers).toEqual([]);
      const announced = await eventually('annoncé au téléphone', () =>
        listen.messages.find((m) => m['kind'] === 'file'),
      );
      expect(announced).toMatchObject({
        name: 'rapport.pdf',
        mime: 'application/pdf',
        size: 700_000,
      });
      const dir = mkdtempSync(path.join(tmpdir(), 'ot-ext-dl-'));
      await phone.run('download', String(announced['blob_id']), '--to', dir);
      expect(Buffer.compare(readFileSync(path.join(dir, 'rapport.pdf')), data)).toBe(0);
    } finally {
      listen.stop();
    }
  });

  it('envoi groupé vers un appareil sans post-v1 connu : repli en messages séparés', async () => {
    const a = sample(150_000);
    const b = sample(40_000);
    files.files.set('outgoing/p1', a);
    files.files.set('outgoing/p2', b);
    const listen = phone.listen();
    const channels = new Set<string | undefined>();
    const stop = engine.onChange(() => {
      for (const t of engine.state().transfers) channels.add(t.channel);
    });
    try {
      await engine.sendPost(
        'Les photos de dimanche',
        [
          { path: 'outgoing/p1', name: 'plage.jpg', mime: 'image/jpeg', size: a.length },
          { path: 'outgoing/p2', name: 'notes.txt', mime: 'text/plain', size: b.length },
        ],
        phoneId(),
      );
      stop();
      expect([...channels]).toEqual([phoneId()]);
      expect(files.files.has('outgoing/p1')).toBe(false);
      expect(files.files.has('outgoing/p2')).toBe(false);
      const got = await eventually('reçus par le téléphone', () =>
        listen.messages.length >= 3 ? listen.messages : undefined,
      );
      expect(got.map((m) => (m['kind'] === 'text' ? m['body'] : m['name']))).toEqual([
        'Les photos de dimanche',
        'plage.jpg',
        'notes.txt',
      ]);
      const dir = mkdtempSync(path.join(tmpdir(), 'ot-ext-post-'));
      await phone.run('download', String(got[2]?.['blob_id']), '--to', dir);
      expect(Buffer.compare(readFileSync(path.join(dir, 'notes.txt')), b)).toBe(0);
    } finally {
      listen.stop();
    }
    const sent = (await engine.history()).filter((i) => i.outgoing && i.kind === 'post');
    expect(sent.map((i) => [i.body, i.files?.map((f) => f.name)])).toEqual([
      ['Les photos de dimanche', ['plage.jpg', 'notes.txt']],
    ]);
  });

  it('garde une copie chiffrée des photos envoyées, servie sans le relais', async () => {
    const data = sample(200_000);
    files.files.set('outgoing/q1', data);
    files.files.set('outgoing/q2', sample(10_000));
    await engine.sendPost(
      '',
      [
        { path: 'outgoing/q1', name: 'mer.jpg', mime: 'image/jpeg', size: data.length },
        { path: 'outgoing/q2', name: 'mer.pdf', mime: 'application/pdf', size: 10_000 },
      ],
      phoneId(),
    );
    expect([...files.files.keys()].filter((k) => k.startsWith('outgoing/'))).toEqual([]);
    const item = (await engine.history()).find((i) => i.files?.[0]?.name === 'mer.jpg');
    expect(item?.files?.map((f) => f.cached)).toEqual([true, undefined]);
    const blobId = item?.files?.[0]?.blobId ?? '';
    await engine.pruneCache();
    const copies = [...files.files].filter(([k]) => k.startsWith(`cache/${blobId}/`));
    expect(copies).toHaveLength(Math.ceil(data.length / TRANSFER.chunkSize));
    const probe = Buffer.from(data.slice(1000, 1064));
    for (const [, c] of copies) expect(Buffer.from(c).includes(probe)).toBe(false);
    const res = await engine.fileResponse(blobId, { download: false, range: null });
    expect(res.status).toBe(200);
    expect(Buffer.compare(Buffer.from(await res.arrayBuffer()), data)).toBe(0);
  });

  it('retire les vignettes en partant de la dernière', () => {
    expect(keepThumbs(['a', undefined, 'b', 'c'], 1)).toEqual([
      'a',
      undefined,
      undefined,
      undefined,
    ]);
    expect(keepThumbs(['a', 'b'], 4)).toEqual(['a', 'b']);
  });

  it('sert un texte en annonçant son encodage', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ot-ext-txt-'));
    const src = path.join(dir, 'été.txt');
    writeFileSync(src, 'Voilà, reçu : é è ç œ');
    await phone.run('send', '--to', 'chrome', '--file', src);
    const item = await eventually('texte copié', async () =>
      (await engine.history()).find((i) => i.body === 'été.txt' && i.file?.cached),
    );
    expect(item.file?.mime).toBe('text/plain');
    const res = await engine.fileResponse(item.file?.blobId ?? '', {
      download: false,
      range: null,
    });
    expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(res.headers.get('content-security-policy')).toBe('sandbox');
    expect(await res.text()).toBe('Voilà, reçu : é è ç œ');
  });

  it('reçoit un fichier : copie chiffrée d’office, servi en clair par son adresse', async () => {
    const data = sample(300_000);
    const dir = mkdtempSync(path.join(tmpdir(), 'ot-ext-up-'));
    const src = path.join(dir, 'photo été.jpg');
    writeFileSync(src, data);
    await phone.run('send', '--to', 'chrome', '--file', src);
    const item = await eventually('copie complète et vérifiée', async () =>
      (await engine.history()).find((i) => i.body === 'photo été.jpg' && i.file?.cached),
    );
    expect(item).toMatchObject({ kind: 'file', fromName: 'telephone' });
    expect(item.file).toMatchObject({ mime: 'image/jpeg', size: 300_000 });
    const blobId = item.file?.blobId ?? '';

    const cached = [...files.files.entries()].filter(([k]) => k.startsWith(`cache/${blobId}/`));
    expect(cached.length).toBeGreaterThan(0);
    const probe = Buffer.from(data.slice(1000, 1064));
    for (const [, c] of cached) expect(Buffer.from(c).includes(probe)).toBe(false);

    const res = await engine.fileResponse(blobId, { download: false, range: null });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(res.headers.get('content-disposition')).toMatch(/^inline; filename\*=UTF-8''photo%20/);
    expect(res.headers.get('content-security-policy')).toBe('sandbox');
    expect(Buffer.compare(Buffer.from(await res.arrayBuffer()), data)).toBe(0);

    const part = await engine.fileResponse(blobId, { download: true, range: 'bytes=1000-1999' });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 1000-1999/300000');
    expect(part.headers.get('content-disposition')).toMatch(/^attachment;/);
    expect(Buffer.compare(Buffer.from(await part.arrayBuffer()), data.slice(1000, 2000))).toBe(0);

    const unknown = await engine.fileResponse('blob_01J9Z3R7XK2M4N6P8Q0R2S4T6V', {
      download: false,
      range: null,
    });
    expect(unknown.status).toBe(404);
    expect(JSON.stringify(await engine.history())).not.toMatch(/"key"|nonce/);
  });

  it('reprend un envoi interrompu sans tout relire', async () => {
    const data = sample(1_000_000);
    const chunks = Math.ceil(data.length / TRANSFER.chunkSize);
    files.files.set('outgoing/b', data);
    files.reads = 0;
    files.failAfter = chunks + Math.floor(chunks / 2);
    const file = {
      path: 'outgoing/b',
      name: 'b.bin',
      mime: '',
      size: data.length,
      to: phoneId(),
    };
    await expect(engine.sendFile(file)).rejects.toThrow('service worker arrêté');
    expect(engine.state().transfers[0]?.error).toContain('arrêté');
    expect(engine.state().transfers[0]?.errorKind).toBe('interrupted');
    expect(engine.state().transfers[0]?.channel).toBe(phoneId());

    engine.close();
    files.reads = 0;
    files.failAfter = Infinity;
    engine = await open();
    await eventually('envoi repris et terminé', () => !files.files.has('outgoing/b') || undefined);
    expect(files.reads).toBeGreaterThan(0);
    expect(files.reads).toBeLessThan(chunks);
    const listen = phone.listen();
    try {
      await eventually('annoncé au téléphone', () =>
        listen.messages.find((m) => m['name'] === 'b.bin'),
      );
    } finally {
      listen.stop();
    }
  });

  it('sans accès au relais, un fichier reçu attend l’autorisation puis se copie', async () => {
    relayAllowed = false;
    await engine.refreshRelayAccess();
    expect(engine.state().relayAccess).toBe(false);
    const data = sample(100_000);
    const dir = mkdtempSync(path.join(tmpdir(), 'ot-ext-perm-'));
    const src = path.join(dir, 'attente.png');
    writeFileSync(src, data);
    await phone.run('send', '--to', 'chrome', '--file', src);
    const waiting = await eventually('fichier en attente d’accès', async () =>
      (await engine.history()).find((i) => i.body === 'attente.png' && i.file?.error),
    );
    expect(waiting.file?.error).toBe(NO_RELAY_ACCESS);
    expect(waiting.file?.errorKind).toBe('relay_access');
    files.files.set('outgoing/c', sample(10));
    const blocked = { path: 'outgoing/c', name: 'c', mime: '', size: 10, to: phoneId() };
    await expect(engine.sendFile(blocked)).rejects.toMatchObject({
      kind: 'relay_access',
      message: NO_RELAY_ACCESS,
    });
    files.files.delete('outgoing/c');

    relayAllowed = true;
    await engine.refreshRelayAccess();
    const done = await eventually('copié après l’autorisation', async () =>
      (await engine.history()).find((i) => i.body === 'attente.png' && i.file?.cached),
    );
    const res = await engine.fileResponse(done.file?.blobId ?? '', {
      download: false,
      range: null,
    });
    expect(Buffer.compare(Buffer.from(await res.arrayBuffer()), data)).toBe(0);
  });

  it('deux demandes du même fichier attendent la même réception', async () => {
    relayAllowed = false;
    await engine.refreshRelayAccess();
    const src = path.join(mkdtempSync(path.join(tmpdir(), 'ot-ext-two-')), 'double.png');
    writeFileSync(src, sample(300_000));
    await phone.run('send', '--to', 'chrome', '--file', src);
    const { msgId } = await eventually('fichier en attente d’accès', async () =>
      (await engine.history()).find((i) => i.body === 'double.png' && i.file?.error),
    );
    relayAllowed = true;
    const first = engine.cacheFile(msgId);
    await engine.cacheFile(msgId);
    const file = (await engine.item(msgId))?.file;
    expect(file).toMatchObject({ cached: true });
    expect(file?.error).toBeUndefined();
    await first;
  });

  it('ni nom de fichier ni contenu en clair dans le profil', async () => {
    const raw = JSON.stringify([...kv.items.entries()]);
    for (const needle of ['rapport.pdf', 'photo été', 'b.bin', 'attente.png']) {
      expect(raw).not.toContain(needle);
    }
    for (const key of kv.items.keys()) {
      expect(
        ['device', 'recipient', 'outbox', 'seen'].includes(key) || key.startsWith('secret:'),
      ).toBe(true);
    }
  });
});
