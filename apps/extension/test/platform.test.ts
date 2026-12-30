import { type Mock, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { failedAlert, foreignOtpAlert, itemAlert, otpAlert } from '../src/background/alerts';
import type { Alert, BackgroundHost, BackgroundPlatform } from '../src/platform/background';
import { chromium } from '../src/platform/chromium';
import { chromiumBackground } from '../src/platform/chromium-background';
import { gecko } from '../src/platform/gecko';
import { geckoBackground } from '../src/platform/gecko-background';
import { downloadName } from '../src/platform/gecko-download';
import type { Item, OtpView } from '../src/shared/api';
import { userError } from '../src/shared/user-error';

const BLOB = 'blob_01ARZ3NDEKTSV4RRFFQ69G5FAV';

const views: { type: string; view: unknown; windowId?: number }[] = [];

const event = () => {
  const listeners: ((arg: unknown) => void)[] = [];
  return {
    addListener: (l: (arg: unknown) => void) => listeners.push(l),
    fire: (arg: unknown) => listeners.forEach((l) => l(arg)),
  };
};

function browser(
  sendMessage: Mock<(message?: unknown) => Promise<unknown>> = vi.fn(async () => null),
) {
  const onCreated = event();
  const onChanged = event();
  const onClicked = event();
  const onButtonClicked = event();
  const onIcon = event();
  const session = new Map<string, unknown>();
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
    request: vi.fn(async () => true),
    contains: vi.fn(async () => false),
    platformInfo: vi.fn(async () => ({})),
    sidebar: vi.fn(async () => undefined),
    toggle: vi.fn(async () => undefined),
    setPopup: vi.fn<(to: { popup: string }) => Promise<void>>(async () => undefined),
    openPopup: vi.fn<(where?: { windowId?: number }) => Promise<void>>(async () => undefined),
    sendMessage,
  };
  vi.stubGlobal('chrome', {
    runtime: {
      getURL: (p: string) => `chrome-extension://x/${p}`,
      getContexts: async () => [],
      sendMessage,
      getPlatformInfo: calls.platformInfo,
      ContextType: { OFFSCREEN_DOCUMENT: 'OFFSCREEN_DOCUMENT' },
    },
    offscreen: {
      createDocument: calls.createDocument,
      Reason: { CLIPBOARD: 'CLIPBOARD', BLOBS: 'BLOBS' },
    },
    notifications: { create: calls.notify, onClicked, onButtonClicked },
    action: { setPopup: calls.setPopup, openPopup: calls.openPopup, onClicked: onIcon },
    permissions: { request: calls.request, contains: calls.contains },
    storage: {
      session: {
        get: async (key: string) => ({ [key]: session.get(key) }),
        set: async (items: object) =>
          Object.entries(items).forEach(([key, value]) => session.set(key, value)),
        remove: async (key: string) => void session.delete(key),
      },
    },
    tabs: { create: calls.tab },
    windows: { getCurrent: async () => ({ id: 4 }) },
    extension: {
      getViews: ({ type, windowId }: { type: string; windowId?: number }) =>
        views
          .filter((v) => v.type === type && (windowId === undefined || v.windowId === windowId))
          .map((v) => v.view),
    },
    downloads: {
      download: calls.download,
      cancel: calls.cancel,
      erase: calls.erase,
      onCreated,
      onChanged,
    },
  });
  vi.stubGlobal('browser', {
    commands: { openShortcutSettings: calls.shortcuts },
    sidebarAction: { open: calls.sidebar, toggle: calls.toggle },
  });
  vi.stubGlobal('self', { addEventListener: calls.fetch });
  vi.stubGlobal('navigator', { storage: { persist } });
  return { ...calls, onCreated, onChanged, onClicked, onButtonClicked, onIcon, session };
}

function host(over: Partial<BackgroundHost> = {}): BackgroundHost {
  return {
    file: async () => new Response('contenu'),
    during: (t) => t,
    log: vi.fn(),
    opened: vi.fn(async () => undefined),
    acted: vi.fn(async () => undefined),
    ...over,
  };
}

function shown(notify: ReturnType<typeof browser>['notify']): Record<string, unknown> {
  return (notify.mock.calls as unknown[][])[0]?.[1] as Record<string, unknown>;
}

const received = { blobId: BLOB, name: 'a.pdf', mime: 'application/pdf', size: 2_000 };
const base: Alert = { title: 'Alice', message: 'Bonjour' };

beforeEach(() => void browser());
afterEach(() => {
  views.length = 0;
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

  it('un fichier à enregistrer passe par son adresse, dans un onglet en arrière-plan', async () => {
    const { tab } = browser();
    expect(chromium.linkDownloads).toBe(true);
    expect(chromium.downloadLink(BLOB, 'a.zip')).toBe(`f/${BLOB}/a.zip?dl=1`);
    expect(chromium.fileSource(received)).toBe(`f/${BLOB}/a.pdf`);
    await chromiumBackground.download(BLOB, 'a.zip');
    expect(tab).toHaveBeenCalledWith({
      url: `chrome-extension://x/f/${BLOB}/a.zip?dl=1`,
      active: false,
    });
  });

  it.each([
    [
      'Chrome',
      { userAgentData: { brands: [{ brand: 'Not)A;Brand' }, { brand: 'Google Chrome' }] } },
    ],
    ['Chrome', {}],
    ['Brave', { brave: {}, userAgentData: { brands: [{ brand: 'Brave' }] } }],
    ['Opera', { userAgentData: { brands: [{ brand: 'Chromium' }, { brand: 'Opera' }] } }],
    ['Edge', { userAgentData: { brands: [{ brand: 'Chromium' }, { brand: 'Microsoft Edge' }] } }],
    ['Vivaldi', { userAgentData: { brands: [{ brand: 'Vivaldi' }, { brand: 'Chromium' }] } }],
  ])('se nomme %s', (name, navigator) => {
    vi.stubGlobal('navigator', navigator);
    expect(chromium.browserName()).toBe(name);
  });

  it('ni appel de maintien, ni accord de Mozilla à demander', async () => {
    const { platformInfo, request } = browser();
    chromiumBackground.stayAwake();
    expect(await chromium.mayRead('address')).toBe(true);
    expect(await chromium.askToRead('content')).toBe(true);
    expect([platformInfo.mock.calls, request.mock.calls]).toEqual([[], []]);
  });

  it('les fichiers se choisissent dans la popup, sans volet', () => {
    expect(chromium.filePanel()).toBeUndefined();
  });

  it('les messages s’ouvrent dans la popup', async () => {
    const { openPopup, setPopup } = browser();
    await chromium.openMessages();
    await chromiumBackground.openPopup(4);
    expect(openPopup.mock.calls).toEqual([[], [{ windowId: 4 }]]);
    expect(setPopup).not.toHaveBeenCalled();
  });

  it('page des raccourcis', async () => {
    const { tab } = browser();
    await chromium.openShortcuts();
    expect(tab).toHaveBeenCalledWith({ url: 'chrome://extensions/shortcuts' });
  });

  it('un fichier disparu n’est pas enregistré', async () => {
    const { download } = browser();
    await chromiumBackground.saveFiles([{ blobId: BLOB, name: 'a.zip' }]);
    expect(download).not.toHaveBeenCalled();
  });

  it('un fichier enregistré garde un nom sûr, puis son adresse est libérée', async () => {
    const b = browser(vi.fn(async () => 'blob:copie'));
    chromiumBackground.start(host());
    await chromiumBackground.saveFiles([{ blobId: BLOB, name: 'a/b.zip' }]);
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
      chromiumBackground.saveFiles([{ blobId: BLOB, name: 'a.zip' }]),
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

  it('chaque appel de maintien passe par une API, ce que Firefox compte', () => {
    const { platformInfo } = browser();
    geckoBackground.stayAwake();
    geckoBackground.stayAwake();
    expect(platformInfo).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['address', 'browsingActivity'],
    ['content', 'websiteContent'],
  ] as const)('l’accord de Mozilla est le premier appel : %s', async (data, asked) => {
    const { request, contains } = browser();
    request.mockResolvedValueOnce(false);
    const refused = gecko.askToRead(data);
    expect(request.mock.calls).toEqual([[{ data_collection: [asked] }]]);
    expect(await refused).toBe(false);
    expect(await gecko.askToRead(data)).toBe(true);
    expect(await gecko.mayRead(data)).toBe(false);
    expect(contains.mock.calls).toEqual([[{ data_collection: [asked] }]]);
  });

  it('l’avertissement passe en tête, l’indication à la fin', async () => {
    const { notify } = browser();
    await geckoBackground.notify('a', { ...base, warning: 'Attention', hint: 'Cliquer' });
    expect(shown(notify)['message']).toBe('Attention\nBonjour\nCliquer');
  });

  const draft = { channel: 'user:alice', text: 'le toit', files: [] };

  it('depuis la popup, le volet s’ouvre d’abord, puis reçoit le brouillon', async () => {
    const calls: string[] = [];
    const answers = [null, undefined, true];
    const { sidebar, sendMessage } = browser(
      vi.fn(async (message?: unknown) => {
        calls.push(JSON.stringify(message));
        return answers.shift();
      }),
    );
    const popup = { close: () => calls.push('fermée') };
    vi.stubGlobal('window', popup);
    expect(gecko.filePanel()).toBeUndefined();
    views.push({ type: 'popup', view: popup });
    sidebar.mockImplementation(async () => void calls.push('volet'));
    const opened = gecko.filePanel()?.(draft);
    expect(calls).toEqual(['volet']);
    await opened;
    const handed = JSON.stringify({ target: 'panel', windowId: 4, ...draft });
    expect(sendMessage).toHaveBeenCalledTimes(3);
    expect(calls).toEqual(['volet', handed, handed, handed, 'fermée']);
  });

  it('un volet déjà ouvert dans cette fenêtre n’est pas rechargé', async () => {
    const { sidebar } = browser(vi.fn(async () => true));
    const popup = { close: vi.fn() };
    vi.stubGlobal('window', popup);
    views.push({ type: 'popup', view: popup }, { type: 'sidebar', view: {}, windowId: 9 });
    const hand = gecko.filePanel();
    await Promise.resolve();
    await hand?.(draft);
    expect(sidebar).toHaveBeenCalledOnce();
    views.push({ type: 'sidebar', view: {}, windowId: 4 });
    await hand?.(draft);
    expect(sidebar).toHaveBeenCalledOnce();
    expect(popup.close).toHaveBeenCalledTimes(2);
  });

  it('un volet muet : la popup garde le brouillon et le dit', async () => {
    vi.useFakeTimers();
    try {
      browser();
      const popup = { close: vi.fn() };
      vi.stubGlobal('window', popup);
      views.push({ type: 'popup', view: popup });
      const failed = expect(gecko.filePanel()?.(draft)).rejects.toThrow('ne répond pas');
      await vi.advanceTimersByTimeAsync(6_000);
      await failed;
      expect(popup.close).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('volet refusé : la popup reste ouverte, rien n’est demandé', async () => {
    const { sidebar, sendMessage } = browser();
    const close = vi.fn();
    const popup = { close };
    vi.stubGlobal('window', popup);
    views.push({ type: 'popup', view: popup });
    sidebar.mockRejectedValue(new Error('sans geste'));
    await expect(gecko.filePanel()?.(draft)).rejects.toThrow('sans geste');
    expect(sendMessage).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  });

  it('l’icône ouvre et ferme le volet ; une page peut l’ouvrir', async () => {
    const { onIcon, toggle, sidebar } = browser();
    geckoBackground.start(host());
    onIcon.fire('icône');
    expect(toggle).toHaveBeenCalledOnce();
    await gecko.openMessages();
    expect(sidebar).toHaveBeenCalledOnce();
  });

  it('la popup d’un message reçu ne reste pas attachée à l’icône', async () => {
    const { openPopup, setPopup } = browser();
    await geckoBackground.openPopup(4);
    expect(openPopup).toHaveBeenCalledExactlyOnceWith({ windowId: 4 });
    openPopup.mockRejectedValue(new Error('fenêtre fermée'));
    await expect(geckoBackground.openPopup()).rejects.toThrow('fenêtre fermée');
    const set = setPopup.mock.calls.map(([to]) => to.popup);
    expect(set).toEqual(['index.html', '', 'index.html', '']);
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
    await geckoBackground.saveFiles([{ blobId: BLOB, name: 'a/b.zip' }]);
    expect(b.download).toHaveBeenCalledWith({ url: 'blob:copie', filename: 'a_b.zip' });
    expect(revoke).not.toHaveBeenCalled();
    b.onChanged.fire({ id: 7, state: { current: 'complete' } });
    expect(revoke).toHaveBeenCalledWith('blob:copie');
  });

  it('un fichier reçu s’ouvre dans la visionneuse, et s’enregistre sans onglet', async () => {
    const b = browser();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:copie');
    geckoBackground.start(host());
    expect(gecko.linkDownloads).toBe(false);
    expect(gecko.fileTab(BLOB, 'a.pdf')).toBe(`chrome-extension://x/view.html#${BLOB}`);
    expect(gecko.downloadLink(BLOB, 'a.pdf')).toBe(`view.html#${BLOB}`);
    await geckoBackground.download(BLOB, 'a.zip');
    expect(b.download).toHaveBeenCalledWith({ url: 'blob:copie', filename: 'a.zip' });
    expect(b.tab).not.toHaveBeenCalled();
  });

  it('une image de la conversation prend le type annoncé, jamais celui du contenu', async () => {
    const content = new Blob(['<svg/>'], { type: 'image/svg+xml' });
    const send = vi.fn(async (): Promise<unknown> => ({ ok: true, value: content }));
    browser(send);
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:image');
    const source = gecko.fileSource({ ...received, mime: 'image/PNG' });
    expect(send).not.toHaveBeenCalled();
    expect(typeof source === 'function' && (await source())).toBe('blob:image');
    expect(send).toHaveBeenCalledWith({ type: 'file', blobId: BLOB });
    expect((create.mock.calls[0]?.[0] as Blob).type).toBe('image/png');
    send.mockResolvedValue({ ok: false, error: 'disparu', kind: 'file_expired' });
    await expect((source as () => Promise<string>)()).rejects.toThrow('disparu');
  });

  it('un fichier disparu n’est pas enregistré', async () => {
    const { download } = browser();
    geckoBackground.start(host({ file: async () => new Response('', { status: 404 }) }));
    const save = geckoBackground.saveFiles([{ blobId: BLOB, name: 'a.zip' }]);
    await expect(save).rejects.toMatchObject({ kind: 'file_expired' });
    expect(download).not.toHaveBeenCalled();
  });

  it('un fichier illisible, demandé par une notification, en donne une autre', async () => {
    const { download, notify } = browser();
    const file = () => Promise.reject(new Error('illisible'));
    geckoBackground.start(host({ file }));
    await geckoBackground.download(BLOB, 'a.zip');
    expect(download).not.toHaveBeenCalled();
    expect(shown(notify)['title']).toBe('OldTown : enregistrement impossible');
  });

  it('un fichier illisible n’arrête pas les suivants', async () => {
    const { download } = browser();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:copie');
    const file = vi
      .fn<BackgroundHost['file']>()
      .mockRejectedValueOnce(new Error('illisible'))
      .mockResolvedValue(new Response('contenu'));
    geckoBackground.start(host({ file }));
    const both = ['a.zip', 'b.zip'].map((name) => ({ blobId: BLOB, name }));
    await expect(geckoBackground.saveFiles(both)).rejects.toThrow('illisible');
    expect(download.mock.calls).toEqual([[{ url: 'blob:copie', filename: 'b.zip' }]]);
  });

  it('un téléchargement refusé libère l’adresse', async () => {
    const b = browser();
    b.download.mockRejectedValue(new Error('refusé'));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:copie');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockReturnValue();
    geckoBackground.start(host());
    await expect(geckoBackground.saveFiles([{ blobId: BLOB, name: 'a.zip' }])).rejects.toThrow(
      'refusé',
    );
    expect(revoke).toHaveBeenCalledWith('blob:copie');
  });

  it('annuler la fenêtre d’enregistrement n’est pas une panne, et libère l’adresse', async () => {
    const b = browser();
    b.download.mockRejectedValue(new Error('Download canceled by the user'));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:copie');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockReturnValue();
    geckoBackground.start(host());
    await geckoBackground.saveFiles([{ blobId: BLOB, name: 'a.zip' }]);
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

const text: Item = {
  msgId: 'm1',
  from: 'dev_a',
  fromName: 'téléphone',
  createdAt: '2026-12-01T17:14:52Z',
  kind: 'text',
  body: 'Bonjour',
};
const link: Item = { ...text, kind: 'link', body: 'https://exemple.net/' };
const file: Item = {
  ...text,
  kind: 'file',
  body: '',
  file: received,
};
const otp: OtpView = {
  display: '482 913',
  senderName: 'Exemple',
  senderDomain: 'exemple.net',
  verified: true,
  expiresAt: 0,
};
const failed = failedAlert(
  userError('internal', { place: 'send', admin: false, device: 'computer' }),
);
const foreign = foreignOtpAlert('Alice · téléphone', 'Alice', otp);

describe('§ 5.4 : une notification, un clic', () => {
  const clickOn = async (platform: BackgroundPlatform, alert: Alert, button = false) => {
    const b = browser();
    const started = host();
    platform.start(started);
    await platform.notify('m1', alert);
    (button ? b.onButtonClicked : b.onClicked).fire('m1');
    await vi.waitFor(() =>
      expect(
        vi.mocked(started.opened).mock.calls.length + vi.mocked(started.acted).mock.calls.length,
      ).toBe(1),
    );
    const { message, buttons, contextMessage } = shown(b.notify);
    return {
      last: String(message).split('\n').at(-1),
      buttons,
      contextMessage,
      opened: vi.mocked(started.opened).mock.calls,
      acted: vi.mocked(started.acted).mock.calls,
    };
  };

  it.each([
    ['texte', itemAlert('x', text), 'Bonjour', undefined],
    ['lien', itemAlert('x', link), 'Cliquer pour ouvrir', undefined],
    ['fichier', itemAlert('x', file), 'Cliquer pour ouvrir', undefined],
    [
      'code rempli',
      otpAlert(otp, { filled: true }),
      'Exemple (exemple.net) : rempli dans la page.',
      undefined,
    ],
    [
      'code non rempli, accès aux sites non donné',
      otpAlert(otp, { grant: true }),
      'Cliquer pour remplir les codes d’office',
      'grant-otp',
    ],
    ['code non rempli, accès donné', otpAlert(otp), 'Cliquer pour le remplir', 'fill-otp'],
    ['code d’une autre personne', foreign, 'Code de Alice : 482 913', undefined],
    ['envoi raté', failed, 'Cliquer pour réessayer', 'retry'],
  ])('Firefox, %s', async (_, alert, last, action) => {
    const clicked = await clickOn(geckoBackground, alert);
    expect(clicked).toMatchObject({
      last,
      buttons: undefined,
      opened: action ? [] : [['m1']],
      acted: action ? [['m1', action]] : [],
    });
  });

  it('Firefox, code non vérifié : avertissement en tête, le clic ouvre OldTown', async () => {
    const alert = otpAlert({ ...otp, verified: false }, { grant: true });
    const { opened, acted } = await clickOn(geckoBackground, alert);
    expect([opened, acted]).toEqual([[['m1']], []]);
    const { notify } = browser();
    await geckoBackground.notify('m1', alert);
    expect(shown(notify)['message']).toMatch(/^Expéditeur non vérifié/);
  });

  it('Firefox : l’action survit à l’arrêt de l’arrière-plan et ne sert qu’une fois', async () => {
    const { onClicked, session } = browser();
    await geckoBackground.notify('m1', failed);
    expect(session.size).toBe(1);
    const restarted = host();
    geckoBackground.start(restarted);
    onClicked.fire('m1');
    await vi.waitFor(() => expect(restarted.acted).toHaveBeenCalledWith('m1', 'retry'));
    expect(session.size).toBe(0);
    onClicked.fire('m1');
    await vi.waitFor(() => expect(restarted.opened).toHaveBeenCalledWith('m1'));
  });

  it.each([
    ['texte', itemAlert('x', text), undefined, undefined],
    ['lien', itemAlert('x', link), 'Cliquer pour ouvrir', undefined],
    ['code rempli', otpAlert(otp, { filled: true }), undefined, undefined],
    ['accès non donné', otpAlert(otp, { grant: true }), undefined, 'Remplir les codes d’office'],
    ['accès donné', otpAlert(otp), undefined, undefined],
    ['envoi raté', failed, undefined, 'Réessayer'],
  ])('Chromium, %s : le clic ouvre, le bouton agit', async (_, alert, contextMessage, title) => {
    const click = await clickOn(chromiumBackground, alert);
    expect(click).toMatchObject({ opened: [['m1']], acted: [], contextMessage });
    expect(click.buttons).toEqual(title && [{ title }]);
    if (!title) return;
    expect((await clickOn(chromiumBackground, alert, true)).acted).toEqual([['m1']]);
  });
});
