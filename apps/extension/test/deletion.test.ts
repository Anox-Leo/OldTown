import { afterEach, describe, expect, it, vi } from 'vitest';

import { unlessErased } from '../src/background/arrival';
import { type Deletion, type DeletionHost, Deletions } from '../src/background/deletions';
import type { Item } from '../src/shared/api';
import { deletedIds, mayDelete, withoutMessages } from '../src/shared/deletion';
import { OtFailure } from '../src/shared/failure';

const item = (msgId: string, over: Partial<Item> = {}): Item => ({
  msgId,
  from: 'dev_x',
  fromName: 'X',
  createdAt: '2026-12-29T10:00:00Z',
  kind: 'text',
  body: msgId,
  ...over,
});

const mine = item('envoi', { outgoing: true, toUser: 'u-bob' });
const copy = item('copie', { toUser: 'u-bob' });
const fromBob = item('bob', { fromUser: 'u-bob' });
const fromCarol = item('carole', { fromUser: 'u-carol' });
const fromLaptop = item('portable');
const service = item('service', { fromUser: 'u-codes', fromService: true });
const all = [mine, copy, fromBob, fromCarol, fromLaptop, service];

describe('qui peut supprimer quoi (note 0100)', () => {
  const allowed = (by: Parameters<typeof mayDelete>[1]) =>
    all.filter((i) => mayDelete(i, by)).map((i) => i.msgId);

  it('un de mes appareils : tout', () => {
    expect(allowed({})).toEqual(all.map((i) => i.msgId));
  });

  it('une autre personne ou un service : seulement les siens', () => {
    expect(allowed({ fromUser: 'u-bob' })).toEqual(['bob']);
    expect(allowed({ fromUser: 'u-codes', fromService: true })).toEqual(['service']);
    expect(allowed({ fromUser: 'u-inconnu' })).toEqual([]);
  });

  it('une origine incomplète ne vaut jamais un de mes appareils', () => {
    expect(allowed({ fromUser: '' })).toEqual([]);
    expect(allowed({ fromService: true })).toEqual([]);
    expect(mayDelete({ ...mine, fromUser: 'u-bob' }, { fromUser: 'u-bob' })).toBe(false);
  });

  it('un message absent d’ici n’est jamais au crédit d’une autre personne', () => {
    const ids = ['bob', 'envoi', 'sorti'];
    expect([...deletedIds(ids, all, { fromUser: 'u-bob' })]).toEqual(['bob']);
    expect([...deletedIds(ids, all, {})]).toEqual(ids);
  });

  it('le message part, et les réponses qui le citaient perdent son extrait', () => {
    const reply = { msgId: 'bob', from: 'dev_bob', excerpt: 'On part à 8 h ?' };
    const other = { msgId: 'carole', from: 'dev_carol', excerpt: 'Et le pain ?' };
    const left = withoutMessages(
      [fromBob, { ...mine, reply }, { ...copy, reply: other }, fromCarol],
      new Set(['bob']),
    );
    expect(left.map((i) => [i.msgId, i.reply?.excerpt])).toEqual([
      ['envoi', ''],
      ['copie', 'Et le pain ?'],
      ['carole', undefined],
    ]);
  });
});

describe('suppression pour tous : l’accusé du relais décide', () => {
  const deletion = (id: string): Deletion => ({
    env: JSON.stringify({ msg_id: id }),
    ids: [`message-${id}`],
    user: 'u-bob',
  });

  function setup(over: Partial<DeletionHost> = {}) {
    const log: string[] = [];
    let saved: readonly Deletion[] = [];
    let queued: string[] = [];
    const host: DeletionHost = {
      write: (task) => task(),
      save: async (list) => void (saved = structuredClone(list)),
      queued: async () => queued,
      queue: async (env) => {
        queued.push(env);
        log.push(`part ${env}, rangé ${saved.length}`);
      },
      erase: async (ids) => void log.push(`efface ${ids.join()}`),
      refused: (d, e) => void log.push(`refus tardif ${d.user} ${(e as Error).message}`),
      changed: () => undefined,
      log: () => undefined,
      ...over,
    };
    const deletions = new Deletions(host, 200);
    const relayTook = () => (queued = []);
    return { host, deletions, log, saved: () => saved, relayTook };
  }

  afterEach(() => vi.restoreAllMocks());

  it('rangée avant de partir, effacée ici à l’accusé seulement', async () => {
    const { deletions, log, saved } = setup();
    const sending = deletions.send(deletion('a'));
    await vi.waitFor(() => expect(log).toHaveLength(1));
    expect(log).toEqual(['part {"msg_id":"a"}, rangé 1']);
    expect(deletions.waiting()).toEqual([]);
    await deletions.accepted('un autre envoi');
    expect(log).toHaveLength(1);
    await deletions.accepted('a');
    await sending;
    expect(log.at(-1)).toBe('efface message-a');
    expect(saved()).toEqual([]);
  });

  it('refusée : rien n’est effacé, l’erreur remonte', async () => {
    const { deletions, log, saved } = setup();
    const sending = deletions.send(deletion('a'));
    const refused = expect(sending).rejects.toMatchObject({ kind: 'not_linked' });
    await vi.waitFor(() => expect(log).toHaveLength(1));
    await deletions.refused('a', new OtFailure('not_linked', 'non'));
    await refused;
    expect(log).toHaveLength(1);
    expect(saved()).toEqual([]);
  });

  it.each([
    ['coupure', (d: Deletions) => d.interrupted()],
    ['relais muet', () => undefined],
  ])('%s avant l’accusé : la demande rend la main, l’effacement suit', async (_, cut) => {
    const { deletions, log, saved } = setup();
    const sending = deletions.send(deletion('a'));
    await vi.waitFor(() => expect(log).toHaveLength(1));
    cut(deletions);
    await sending;
    expect(log).toHaveLength(1);
    expect(deletions.waiting()).toEqual(['message-a']);
    await deletions.accepted('a');
    expect(log.at(-1)).toBe('efface message-a');
    expect([deletions.waiting(), saved()]).toEqual([[], []]);
  });

  it('refus arrivé après la coupure : signalé à part', async () => {
    const { deletions, log } = setup();
    const sending = deletions.send(deletion('a'));
    await vi.waitFor(() => expect(log).toHaveLength(1));
    deletions.interrupted();
    await sending;
    await deletions.refused('a', new Error('trop tard'));
    expect(log.at(-1)).toBe('refus tardif u-bob trop tard');
    expect(deletions.waiting()).toEqual([]);
  });

  it('impossible à ranger : rien ne part', async () => {
    const { deletions, log } = setup({ save: () => Promise.reject(new Error('plein')) });
    await expect(deletions.send(deletion('a'))).rejects.toThrow('plein');
    expect([log, deletions.waiting()]).toEqual([[], []]);
  });

  it('au retour, elle ne repart que si l’envoi n’est plus dans la file', async () => {
    const { deletions, log, relayTook } = setup();
    deletions.load([deletion('a')]);
    await deletions.resume();
    await deletions.resume();
    expect(log).toHaveLength(1);
    relayTook();
    await deletions.resume();
    expect(log).toHaveLength(2);
  });

  it('acceptée mais impossible à effacer ici : gardée, puis refaite au retour', async () => {
    let full = true;
    const erased: string[] = [];
    const { deletions, log, relayTook, saved } = setup({
      erase: async (ids) => {
        if (full) throw new Error('plein');
        erased.push(...ids);
      },
    });
    const sending = deletions.send(deletion('a'));
    const failed = expect(sending).rejects.toThrow('plein');
    await vi.waitFor(() => expect(log).toHaveLength(1));
    await deletions.accepted('a');
    await failed;
    expect(deletions.waiting()).toEqual(['message-a']);
    full = false;
    relayTook();
    await deletions.resume();
    await deletions.accepted('a');
    expect([erased, saved()]).toEqual([['message-a'], []]);
  });
});

describe('notification d’un message supprimé pendant sa livraison', () => {
  const run = async (erasedAt: 'jamais' | 'avant' | 'pendant') => {
    const calls: string[] = [];
    let erased = erasedAt === 'avant';
    await unlessErased(
      () => erased,
      async () => {
        await Promise.resolve();
        if (erasedAt === 'pendant') erased = true;
        calls.push('notifie');
      },
      async () => void calls.push('retire'),
    );
    return calls;
  };

  it('jamais montrée après coup, retirée si elle l’a été', async () => {
    expect(await run('jamais')).toEqual(['notifie']);
    expect(await run('avant')).toEqual([]);
    expect(await run('pendant')).toEqual(['notifie', 'retire']);
  });
});
