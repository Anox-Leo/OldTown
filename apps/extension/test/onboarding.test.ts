import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DESCRIPTION,
  INVITE_LIFE_MS,
  inviteOver,
  nameAttempts,
  opensWelcome,
  relayAddress,
} from '../src/shared/onboarding';
import { openWelcome } from '../src/shared/welcome-tab';

const manifest = JSON.parse(
  readFileSync(path.resolve(__dirname, '../manifest.json'), 'utf8'),
) as Record<string, unknown>;

describe('adresse recopiée', () => {
  it.each([
    ['relais.exemple.net', 'wss://relais.exemple.net'],
    [' relais.exemple.net:7878/ ', 'wss://relais.exemple.net:7878'],
    ['https://relais.exemple.net', 'wss://relais.exemple.net'],
    ['HTTPS://relais.exemple.net/', 'wss://relais.exemple.net'],
    ['http://127.0.0.1:7878', 'ws://127.0.0.1:7878'],
    ['wss://relais.exemple.net', 'wss://relais.exemple.net'],
    ['ws://127.0.0.1:7878', 'ws://127.0.0.1:7878'],
    ['ftp://relais.exemple.net', 'ftp://relais.exemple.net'],
    ['  ', ''],
  ])('%s → %s', (typed, address) => expect(relayAddress(typed)).toBe(address));
});

describe('nom déjà pris', () => {
  it('quatre essais numérotés', () => {
    expect(nameAttempts(' Chrome Linux ')).toEqual([
      'Chrome Linux',
      'Chrome Linux 2',
      'Chrome Linux 3',
      'Chrome Linux 4',
    ]);
  });

  it('la base est raccourcie pour tenir en 64 caractères', () => {
    const [first, second] = nameAttempts('é'.repeat(64));
    expect([...(first ?? '')]).toHaveLength(64);
    expect(second).toBe(`${'é'.repeat(62)} 2`);
    expect([...(nameAttempts('😀'.repeat(64))[3] ?? '')]).toHaveLength(64);
  });
});

describe('invitation en attente', () => {
  it('finie après 48 heures, jamais sans date', () => {
    expect(inviteOver(0, INVITE_LIFE_MS - 1)).toBe(false);
    expect(inviteOver(0, INVITE_LIFE_MS)).toBe(true);
    expect(inviteOver(undefined, INVITE_LIFE_MS)).toBe(false);
  });
});

describe('onglet d’accueil', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('à l’installation seulement, si aucun appareil n’est configuré', () => {
    expect(opensWelcome('install', 'unconfigured')).toBe(true);
    expect(opensWelcome('install', 'ready')).toBe(false);
    expect(opensWelcome('install', 'pairing')).toBe(false);
    expect(opensWelcome('update', 'unconfigured')).toBe(false);
    expect(opensWelcome('chrome_update', 'unconfigured')).toBe(false);
  });

  function browser(open: string[]) {
    const create = vi.fn(async () => undefined);
    const update = vi.fn(async () => undefined);
    vi.stubGlobal('chrome', {
      runtime: {
        getURL: (p: string) => `chrome-extension://x/${p}`,
        getContexts: async () =>
          open.map((documentUrl, i) => ({ documentUrl, tabId: i + 1, windowId: 9 })),
      },
      tabs: { create, update },
      windows: { update: async () => undefined },
    });
    return { create, update };
  }

  it('ouvert une fois, puis retrouvé', async () => {
    const first = browser(['chrome-extension://x/options.html']);
    await openWelcome();
    expect(first.create).toHaveBeenCalledWith({ url: 'chrome-extension://x/welcome.html' });
    const second = browser([
      'chrome-extension://x/options.html',
      'chrome-extension://x/welcome.html',
    ]);
    await openWelcome();
    expect(second.create).not.toHaveBeenCalled();
    expect(second.update).toHaveBeenCalledWith(2, { active: true });
  });
});

describe('manifeste', () => {
  it('aucune permission ajoutée', () => {
    expect(manifest['permissions']).toEqual([
      'activeTab',
      'alarms',
      'clipboardRead',
      'contextMenus',
      'downloads',
      'notifications',
      'offscreen',
      'scripting',
      'storage',
    ]);
    expect(manifest['optional_host_permissions']).toEqual(['<all_urls>']);
    expect(Object.keys(manifest)).not.toContain('host_permissions');
    expect(Object.keys(manifest)).not.toContain('optional_permissions');
  });

  it('la description est celle de l’accueil et tient dans la fiche', () => {
    const description = String(manifest['description']);
    expect(description.replace("'", '’')).toBe(DESCRIPTION);
    expect(description.length).toBeLessThanOrEqual(132);
  });
});
