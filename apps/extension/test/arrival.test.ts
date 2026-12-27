import { describe, expect, it } from 'vitest';

import { type View, onArrival, watchedPage } from '../src/background/arrival';

const ORIGIN = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
const popup: View = { documentUrl: `${ORIGIN}/index.html`, tabId: -1 };
const tab = (page: string, tabId: number): View => ({ documentUrl: `${ORIGIN}/${page}`, tabId });

describe('page OldTown regardée (note 0098)', () => {
  it('la popup ouverte est toujours regardée', () => {
    expect(watchedPage([popup], 7)).toBe('messages');
    expect(watchedPage([popup], undefined)).toBe('messages');
    expect(watchedPage([tab('options.html', 7), popup], 7)).toBe('messages');
  });

  it('un onglet ne compte que s’il est devant', () => {
    expect(watchedPage([tab('welcome.html', 3)], 3)).toBe('welcome');
    expect(watchedPage([tab('options.html#photo', 3)], 3)).toBe('settings');
    expect(watchedPage([tab('admin.html?x=1', 3)], 3)).toBe('admin');
    expect(watchedPage([tab('index.html', 3)], 3)).toBe('messages');
  });

  it('un onglet oublié ne compte pas', () => {
    const forgotten = [tab('welcome.html', 3), tab('options.html', 4), tab('index.html', 5)];
    expect(watchedPage(forgotten, 9)).toBeUndefined();
    expect(watchedPage(forgotten, undefined)).toBeUndefined();
  });

  it('un fichier reçu ou une demande d’accès n’est pas une page OldTown', () => {
    expect(watchedPage([tab('f/blob_1/photo.png', 3)], 3)).toBeUndefined();
    expect(watchedPage([tab('send.html?grant=otp', 3)], 3)).toBeUndefined();
    expect(watchedPage([{ tabId: 3 }], 3)).toBeUndefined();
  });
});

describe('arrivée d’un message (note 0098)', () => {
  it('ne bouge rien quand on lit ses messages', () => {
    expect(onArrival('messages', true)).toBe('stay');
    expect(onArrival('messages', false)).toBe('stay');
  });

  it('avertit sans rien ouvrir par-dessus une autre page OldTown', () => {
    for (const page of ['welcome', 'settings', 'admin'] as const)
      expect(onArrival(page, true)).toBe('notify');
  });

  it('ouvre ailleurs si le message est récent, avertit sinon', () => {
    expect(onArrival(undefined, true)).toBe('open');
    expect(onArrival(undefined, false)).toBe('notify');
  });
});
