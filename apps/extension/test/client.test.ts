import { describe, expect, it } from 'vitest';

import { type ClientEvent, addressed } from '../src/background/client';

const FROM = { msg_id: 'm1', from: 'dev_a', created_at: '2026-12-01T17:14:52Z', seq: 1 };

describe('destinataires d’un message reçu', () => {
  it('un envoi groupé garde ses destinataires, comme un texte ou un fichier', () => {
    const to = ['dev_moi'];
    const events: ClientEvent[] = [
      { type: 'message', ...FROM, kind: 'text', body: 'x' },
      { type: 'file', ...FROM, blob_id: 'b', name: 'a.jpg', mime: 'image/jpeg', size: 1 },
      {
        type: 'post',
        ...FROM,
        files: [{ blob_id: 'b', name: 'a.jpg', mime: 'image/jpeg', size: 1 }],
      },
    ];
    for (const e of events) expect(addressed(e, to)).toMatchObject({ type: e.type, to });
  });

  it('un événement sans élément reste tel quel', () => {
    const e: ClientEvent = { type: 'group_changed', epoch: 2 };
    expect(addressed(e, ['dev_moi'])).toEqual(e);
  });
});
