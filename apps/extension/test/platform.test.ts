import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Alert, BackgroundHost } from '../src/platform/background';
import { chromium } from '../src/platform/chromium';
import { chromiumBackground } from '../src/platform/chromium-background';
import { gecko } from '../src/platform/gecko';
import { downloadName, geckoBackground } from '../src/platform/gecko-background';

const BLOB = 'blob_01ARZ3NDEKTSV4RRFFQ69G5FAV';

const event = () => {
  const listeners: ((arg: unknown) => void)[] = [];
  return {
    addListener: (l: (arg: unknown) => void) => listeners.push(l),
    fire: (arg: unknown) => listeners.forEach((l) => l(arg)),
  };
};

function browser(sendMessage = vi.fn(async (): Promise<unknown> => null)) {
  const onCreated = event();
  const onChanged = event();
  const persist = vi.fn(async () => true);
  const calls = {
    persist,
    notify: vi.fn(async () => 'id'),
    download: vi.fn(async () => 7),
    cancel: vi.fn(async () => undefined),
    erase: vi.fn(async () => []),
    tab: vi.fn(async () => undefined),
    createDocument: vi.fn(async () => undefined),
    shortcuts: vi.fn(async () => undefined),
    fetch: vi.fn(),
    sendMessage,
  };
  vi.stubGlobal('chrome', {
    runtime: {
      getURL: (p: string) => `chrome-extension://x/${p}`,
      getContexts: async () => [],
      sendMessage,
      ContextType: { OFFSCREEN_DOCUMENT: 'OFFSCREEN_DOCUMENT' },
    },
    offscreen: {
      createDocument: calls.createDocument,
      Reason: { CLIPBOARD: 'CLIPBOARD', BLOBS: 'BLOBS' },
    },
    notifications: { create: calls.notify },
    tabs: { create: calls.tab },
    downloads: {
      download: calls.download,
      cancel: calls.cancel,
      erase: calls.erase,
      onCreated,
      onChanged,
    },
  });
  vi.stubGlobal('browser', { commands: { openShortcutSettings: calls.shortcuts } });
  vi.stubGlobal('self', { addEventListener: calls.fetch });
  vi.stubGlobal('navigator', { storage: { persist } });
  return { ...calls, onCreated, onChanged };
}

function host(over: Partial<BackgroundHost> = {}): BackgroundHost {
  return { file: async () => new Response('contenu'), during: (t) => t, log: vi.fn(), ...over };
}

function shown(notify: ReturnType<typeof browser>['notify']): Record<string, unknown> {
  return (notify.mock.calls as unknown[][])[0]?.[1] as Record<string, unknown>;
}

const base: Alert = { title: 'Alice', message: 'Bonjour' };

beforeEach(() => void browser());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Chromium', () => {
  it('l’indication ou l’avertissement va sous le message, l’action devient un bouton', async () => {
    const { notify } = browser();
    await chromiumBackground.notify('a', { ...base, hint: 'Cliquer pour ouvrir' });
    expect(notify).toHaveBeenLastCalledWith('a', {
      type: 'basic',
      iconUrl: 'icons/icon-128.png',
      ...base,
      contextMessage: 'Cliquer pour ouvrir',
    });
    await chromiumBackground.notify('b', { ...base, warning: 'Attention', action: 'grant-otp' });
    expect(notify).toHaveBeenLastCalledWith(
      'b',
      expect.objectContaining({
        contextMessage: 'Attention',
        buttons: [{ title: 'Remplir les codes d’office' }],
      }),
    );
    await chromiumBackground.notify('c', { ...base, action: 'retry' });
    expect(notify).toHaveBeenLastCalledWith(
      'c',
      expect.objectContaining({ buttons: [{ title: 'Réessayer' }] }),
    );
  });

  it('un fichier reçu s’ouvre à son adresse', () => {
    expect(chromium.fileTab(BLOB, 'été.pdf')).toBe(
      `chrome-extension://x/f/${BLOB}/${encodeURIComponent('été.pdf')}`,
    );
  });

  it('Brave se reconnaît, les autres sont « Chrome »', () => {
    expect(chromium.browserName()).toBe('Chrome');
    vi.stubGlobal('navigator', { brave: {} });
    expect(chromium.browserName()).toBe('Brave');
  });

  it('page des raccourcis', async () => {
    const { tab } = browser();
    await chromium.openShortcuts();
    expect(tab).toHaveBeenCalledWith({ url: 'chrome://extensions/shortcuts' });
  });

  it('un fichier disparu n’est pas enregistré', async () => {
    const { download } = browser();
    await chromiumBackground.saveFile(BLOB, 'a.zip');
    expect(download).not.toHaveBeenCalled();
  });

  it('un fichier enregistré garde un nom sûr, puis son adresse est libérée', async () => {
    const b = browser(vi.fn(async () => 'blob:copie'));
    chromiumBackground.start(host());
    await chromiumBackground.saveFile(BLOB, 'a/b.zip');
    expect(b.download).toHaveBeenCalledWith({ url: 'blob:copie', filename: 'a_b.zip' });
    b.onChanged.fire({ id: 7, state: { current: 'in_progress' } });
    expect(b.sendMessage).toHaveBeenCalledTimes(1);
    b.onChanged.fire({ id: 7, state: { current: 'complete' } });
    await vi.waitFor(() =>
      expect(b.sendMessage).toHaveBeenLastCalledWith({
        target: 'offscreen',
        type: 'revoke',
        url: 'blob:copie',
      }),
    );
  });

  it('« Enregistrer sous » d’un fichier reçu repart d’une copie', async () => {
    const b = browser(vi.fn(async () => 'blob:copie'));
    chromiumBackground.start(host());
    b.onCreated.fire({ id: 3, url: 'https://exemple.net/f/autre' });
    b.onCreated.fire({ id: 4, url: `chrome-extension://x/f/${BLOB}/a.pdf?dl=1` });
    await vi.waitFor(() =>
      expect(b.download).toHaveBeenCalledWith({
        url: 'blob:copie',
        filename: 'a.pdf',
        saveAs: true,
      }),
    );
    expect(b.cancel.mock.calls).toEqual([[4]]);
    expect(b.erase.mock.calls).toEqual([[{ id: 4 }]]);
    expect(b.sendMessage).toHaveBeenCalledWith({
      target: 'offscreen',
      type: 'blob',
      url: `chrome-extension://x/f/${BLOB}/a.pdf`,
    });
  });

  it('« Enregistrer sous » d’un fichier disparu le dit', async () => {
    const b = browser();
    chromiumBackground.start(host());
    b.onCreated.fire({ id: 4, url: `chrome-extension://x/f/${BLOB}/a.pdf` });
    await vi.waitFor(() =>
      expect(shown(b.notify)).toMatchObject({
        title: 'OldTown : enregistrement impossible',
        message: 'Ce fichier n’est plus disponible.',
      }),
    );
    expect(b.download).not.toHaveBeenCalled();
  });

  it('deux demandes simultanées ne créent qu’un document offscreen', async () => {
    const b = browser(vi.fn(async () => 'blob:copie'));
    await Promise.all([
      chromiumBackground.saveFile(BLOB, 'a.zip'),
      chromiumBackground.readClipboard(),
    ]);
    expect(b.createDocument).toHaveBeenCalledOnce();
  });

  it('le service worker sert les seules adresses de fichiers', async () => {
    const b = browser();
    const file = vi.fn(async () => new Response('contenu'));
    chromiumBackground.start(host({ file }));
    const [, serve] = b.fetch.mock.calls[0] as [string, (e: unknown) => void];
    const respondWith = vi.fn();
    const ask = (url: string) =>
      serve({ request: new Request(url, { headers: { range: 'bytes=0-1' } }), respondWith });
    ask('chrome-extension://x/index.html');
    ask(`https://exemple.net/f/${BLOB}/a.pdf`);
    expect(respondWith).not.toHaveBeenCalled();
    ask(`chrome-extension://x/f/${BLOB}/a.pdf?dl=1`);
    expect(file).toHaveBeenCalledWith(BLOB, { download: true, range: 'bytes=0-1' });
    expect(respondWith).toHaveBeenCalledOnce();
  });

  it('un fichier illisible répond par une erreur, et la journalise', async () => {
    const b = browser();
    const broken = host({ file: () => Promise.reject(new Error('illisible')) });
    chromiumBackground.start(broken);
    const [, serve] = b.fetch.mock.calls[0] as [string, (e: unknown) => void];
    const respondWith = vi.fn();
    serve({ request: new Request(`chrome-extension://x/f/${BLOB}/a.pdf`), respondWith });
    const response = (await respondWith.mock.calls[0]?.[0]) as Response;
    expect([response.status, await response.text()]).toEqual([500, 'Fichier indisponible.']);
    expect(broken.log).toHaveBeenCalledOnce();
  });
});

describe('Firefox', () => {
  it('jamais de bouton ni de contextMessage, même vides : la notification serait refusée', async () => {
    const { notify } = browser();
    await geckoBackground.notify('a', { ...base, action: 'retry' });
    expect(Object.keys(shown(notify)).sort()).toEqual(['iconUrl', 'message', 'title', 'type']);
  });

  it('l’avertissement passe en tête, l’indication à la fin', async () => {
    const { notify } = browser();
    await geckoBackground.notify('a', { ...base, warning: 'Attention', hint: 'Cliquer' });
    expect(shown(notify)['message']).toBe('Attention\nBonjour\nCliquer');
  });

  it('page des raccourcis et nom', async () => {
    const { shortcuts } = browser();
    await gecko.openShortcuts();
    expect(shortcuts).toHaveBeenCalledOnce();
    expect(gecko.browserName()).toBe('Firefox');
  });

  it('un fichier enregistré garde son nom, puis son adresse est libérée', async () => {
    const b = browser();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:copie');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockReturnValue();
    geckoBackground.start(host());
    await geckoBackground.saveFile(BLOB, 'a/b.zip');
    expect(b.download).toHaveBeenCalledWith({ url: 'blob:copie', filename: 'a_b.zip' });
    expect(revoke).not.toHaveBeenCalled();
    b.onChanged.fire({ id: 7, state: { current: 'complete' } });
    expect(revoke).toHaveBeenCalledWith('blob:copie');
  });

  it('un fichier disparu n’est pas enregistré', async () => {
    const { download } = browser();
    geckoBackground.start(host({ file: async () => new Response('', { status: 404 }) }));
    await geckoBackground.saveFile(BLOB, 'a.zip');
    expect(download).not.toHaveBeenCalled();
  });

  it('un fichier illisible n’arrête pas les suivants', async () => {
    const { download } = browser();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:copie');
    const file = vi
      .fn<BackgroundHost['file']>()
      .mockRejectedValueOnce(new Error('illisible'))
      .mockResolvedValue(new Response('contenu'));
    const started = host({ file });
    geckoBackground.start(started);
    for (const name of ['a.zip', 'b.zip']) await geckoBackground.saveFile(BLOB, name);
    expect(download.mock.calls).toEqual([[{ url: 'blob:copie', filename: 'b.zip' }]]);
    expect(started.log).toHaveBeenCalledOnce();
  });

  it('un téléchargement refusé libère l’adresse', async () => {
    const b = browser();
    b.download.mockRejectedValue(new Error('refusé'));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:copie');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockReturnValue();
    geckoBackground.start(host());
    await expect(geckoBackground.saveFile(BLOB, 'a.zip')).rejects.toThrow('refusé');
    expect(revoke).toHaveBeenCalledWith('blob:copie');
  });

  it.each([
    ['photo été.jpg', 'photo été.jpg'],
    ['Screenshot 3.45.12\u202fPM.png', 'Screenshot 3.45.12 PM.png'],
    ['Facture n°\u00a012.pdf', 'Facture n° 12.pdf'],
    ['a\u200bb\u202ec.txt', 'abc.txt'],
    ['1. Plan', '1.Plan'],
    ['fin. ', 'fin'],
    ['.\u200b.', 'fichier'],
    ['site.url', 'site.url_'],
    ['appli.LNK ', 'appli.LNK_'],
    ['a/b.zip', 'a_b.zip'],
  ])('Firefox refuse un nom qu’il corrigerait : %j devient %j', (name, expected) => {
    expect(downloadName(name)).toBe(expected);
  });

  it('demande un stockage durable au démarrage', () => {
    const { persist } = browser();
    geckoBackground.start(host());
    expect(persist).toHaveBeenCalledOnce();
  });
});
