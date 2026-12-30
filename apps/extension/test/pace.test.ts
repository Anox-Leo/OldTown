import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { Engine } from '../src/background/engine';
import { IndexedDbKeySource } from '../src/background/secrets';
import { userChannel } from '../src/shared/api';
import { Cli, MemFiles, MemoryKV, Relay, eventually, loadWasm } from './support';

const FAST = { backoffInitial: 50, backoffMax: 300, pingEvery: 200, idleTimeout: 2_000 };
const PER_MINUTE = 60;
const COUNT = 64;

const open = () =>
  Engine.open({
    kv: new MemoryKV(),
    keys: new IndexedDbKeySource(new IDBFactory()),
    files: new MemFiles(),
    anyNetwork: true,
    timing: FAST,
    relayAllowed: async () => true,
    forwardPace: { burst: 1_000, slowedMs: 3_000 },
  });

describe('limite d’envois d’un vrai relais', () => {
  let relay: Relay;
  let alice: Engine;
  let bob: Engine;
  const before = process.env['OT_USER_SEND_RATE'];

  beforeAll(async () => {
    loadWasm();
    process.env['OT_USER_SEND_RATE'] = String(PER_MINUTE);
    relay = await Relay.start();
    const phone = new Cli(relay, 'telephone');
    await phone.setupGroup();
    await phone.run('admin', 'init');
    alice = await open();
    const state = await alice.setupOffer(relay.url, 'alice-chrome');
    if (state.pending?.kind !== 'offer') throw new Error('offre attendue');
    await phone.run('pair', 'sponsor', state.pending.text);
    const me = await eventually('annuaire lu', () => alice.state().me);
    const invitation = await alice.invite('Bob', [me]);
    bob = await open();
    await bob.setupInvite(invitation.link, 'bob-chrome');
    await eventually(
      'Bob a rejoint',
      () => (bob.state().people.length === 2 && !!alice.person(invitation.user)) || undefined,
    );
    const toBob = userChannel(invitation.user);
    for (let i = 0; i < COUNT; i++) await alice.send(`message ${i}`, toBob);
    await eventually(
      'tout chez Bob',
      async () => (await bob.history()).length === COUNT || undefined,
    );
  }, 90_000);

  afterAll(async () => {
    if (before === undefined) delete process.env['OT_USER_SEND_RATE'];
    else process.env['OT_USER_SEND_RATE'] = before;
    alice?.close();
    bob?.close();
    await relay?.dispose();
  });

  it('un transfert trop rapide attend et finit seul, sans doublon ni échec', async () => {
    const items = (await bob.history()).map(({ msgId }) => ({ msgId }));
    const seen = new Map<string, number>();
    alice.onChange((p) => {
      if (p.type === 'item' && p.item.fromUser)
        seen.set(p.item.body, (seen.get(p.item.body) ?? 0) + 1);
    });
    let rested = false;
    let failed = false;
    bob.onChange((p) => {
      if (p.type !== 'state') return;
      rested ||= !bob.transferring() && seen.size < COUNT;
      failed ||= p.state.transfers.some((t) => t.error !== undefined);
    });
    await bob.forward(items, [userChannel(alice.state().me as string)], '');
    await eventually('tout arrive', () => seen.size === COUNT || undefined, 25_000);
    await eventually('plan vide', async () =>
      (await bob.history()).every((i) => !i.pending) ? true : undefined,
    );
    expect([...seen.values()].every((n) => n === 1)).toBe(true);
    expect([rested, failed]).toEqual([true, false]);
  });
});
