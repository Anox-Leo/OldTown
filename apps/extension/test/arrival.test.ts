import { describe, expect, it } from 'vitest';

import {
  type View,
  type Watched,
  isRead,
  onArrival,
  watchedPage,
  watchedPanel,
} from '../src/background/arrival';

const ORIGIN = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
const view = (page: string, tabId: number, windowId = 1): View => ({
  documentUrl: `${ORIGIN}/${page}`,
  tabId,
  windowId,
});
const popup = view('index.html', -1);
const tab = view;
const panel = (channel: string, windowId = 1) =>
  view(`panel.html#${encodeURIComponent(channel)}`, -1, windowId);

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
    expect(watchedPage([{ tabId: 3, windowId: 1 }], 3)).toBeUndefined();
  });
});

describe('volet ouvert à côté de la page', () => {
  it('n’est pas une page de messages : il ne retient pas les liens', () => {
    expect(watchedPage([panel('dev_a')], 7)).toBeUndefined();
    expect(watchedPage([panel('dev_a'), popup], 7)).toBe('messages');
  });

  it('dit quelle conversation il montre', () => {
    expect(watchedPanel([panel('dev_a')], 1)).toBe('dev_a');
    expect(watchedPanel([panel('user:alice/dev_é')], 1)).toBe('user:alice/dev_é');
    expect(watchedPanel([panel('')], 1)).toBe('');
    expect(watchedPanel([view('panel.html', -1)], 1)).toBe('');
  });

  it('ne compte que dans la fenêtre qui est devant', () => {
    expect(watchedPanel([panel('dev_a', 2)], 1)).toBeUndefined();
    expect(watchedPanel([panel('dev_a', 2), panel('dev_b', 1)], 1)).toBe('dev_b');
    expect(watchedPanel([panel('dev_a')], undefined)).toBeUndefined();
    expect(watchedPanel([popup, tab('options.html', 3)], 1)).toBeUndefined();
  });
});

describe('arrivée d’un message (note 0098, specs § 5.3)', () => {
  const link = { recent: true, inTab: true };
  const text = { recent: true, inTab: false };

  it.each<[string, Watched, string, string]>([
    ['popup', { page: 'messages' }, 'stay', 'stay'],
    ['popup, volet derrière', { page: 'messages', panel: 'other' }, 'stay', 'stay'],
    ['volet, sur cette conversation', { panel: 'same' }, 'open', 'stay'],
    ['volet, sur une autre', { panel: 'other' }, 'open', 'notify'],
    ['accueil regardé', { page: 'welcome' }, 'notify', 'notify'],
    ['réglages regardés', { page: 'settings' }, 'notify', 'notify'],
    ['administration regardée', { page: 'admin' }, 'notify', 'notify'],
    [
      'réglages regardés, volet sur une autre',
      { page: 'settings', panel: 'other' },
      'notify',
      'notify',
    ],
    [
      'réglages regardés, volet sur cette conversation',
      { page: 'settings', panel: 'same' },
      'stay',
      'stay',
    ],
    ['aucune page regardée', {}, 'open', 'open'],
  ])('%s', (_, watched, onLink, onText) => {
    expect(onArrival(watched, link)).toBe(onLink);
    expect(onArrival(watched, text)).toBe(onText);
  });

  it('un message ancien n’ouvre rien', () => {
    for (const inTab of [true, false]) {
      expect(onArrival({}, { recent: false, inTab })).toBe('notify');
      expect(onArrival({ panel: 'other' }, { recent: false, inTab })).toBe('notify');
      expect(onArrival({ panel: 'same' }, { recent: false, inTab })).toBe('stay');
    }
  });

  it('un code affiché dans la popup ou dans le volet n’est pas annoncé', () => {
    expect(isRead({ page: 'messages' })).toBe(true);
    expect(isRead({ panel: 'same' })).toBe(true);
    expect(isRead({ panel: 'other' })).toBe(false);
    expect(isRead({ page: 'settings' })).toBe(false);
    expect(isRead({})).toBe(false);
  });
});
