import type { AlertAction, BackgroundHost, BackgroundPlatform } from './background';
import { SAVE_FAILED } from '../background/alerts';
import type { OffscreenMessage } from '../shared/api';
import { fileUrl, parseFilePath, saveName } from '../shared/files';
import { actionLabel } from '../shared/user-error';

declare const self: ServiceWorkerGlobalScope;

const saving = new Map<number, string>();
let creatingOffscreen: Promise<void> | undefined;

export const chromiumBackground: BackgroundPlatform = {
  start(host) {
    self.addEventListener('fetch', (event) => serveFile(host, event));
    chrome.downloads.onCreated.addListener((item) => {
      if (!item.url.startsWith(chrome.runtime.getURL(''))) return;
      const file = parseFilePath(new URL(item.url));
      if (!file) return;
      void host
        .during(rescueDownload(item.id, item.url, file.name))
        .catch((e: unknown) => host.log('enregistrement d’un fichier reçu', e));
    });
    chrome.downloads.onChanged.addListener((delta) => {
      const url = saving.get(delta.id);
      const state = delta.state?.current;
      if (!url || !state || state === 'in_progress') return;
      saving.delete(delta.id);
      void offscreen({ target: 'offscreen', type: 'revoke', url }).catch(() => undefined);
    });
    chrome.notifications.onClicked.addListener((id) => {
      void host.opened(id).catch((e: unknown) => host.log('notification', e));
    });
    chrome.notifications.onButtonClicked.addListener((id) => {
      void host.acted(id).catch((e: unknown) => host.log('bouton d’une notification', e));
    });
  },

  stayAwake: () => undefined,

  openPopup: (windowId) => chrome.action.openPopup(windowId === undefined ? {} : { windowId }),

  async readClipboard() {
    return (await offscreen<string | null>({ target: 'offscreen', type: 'read' })) ?? '';
  },

  async notify(id, { title, message, hint, warning, action }) {
    const button = action && buttonOf(action);
    await chrome.notifications.create(id, {
      type: 'basic',
      iconUrl: 'icons/icon-128.png',
      title,
      message,
      contextMessage: warning ?? hint,
      ...(button ? { buttons: [{ title: button }] } : {}),
    });
  },

  async saveFiles(files) {
    for (const { blobId, name } of files) {
      const url = await blobUrl(fileUrl(blobId, name));
      if (url) await save({ url, filename: saveName(name) });
    }
  },

  async download(blobId, name) {
    await chrome.tabs.create({ url: fileUrl(blobId, name, true), active: false });
  },
};

function buttonOf(action: AlertAction): string | undefined {
  if (action === 'fill-otp') return undefined;
  return action === 'retry' ? actionLabel('retry') : 'Remplir les codes d’office';
}

function serveFile(host: BackgroundHost, event: FetchEvent): void {
  const url = new URL(event.request.url);
  if (url.origin !== new URL(chrome.runtime.getURL('')).origin) return;
  const file = parseFilePath(url);
  if (!file) return;
  const range = event.request.headers.get('range');
  event.respondWith(
    host.file(file.blobId, { download: file.download, range }).catch((err: unknown) => {
      host.log('fichier reçu', err);
      return new Response('Fichier indisponible.', {
        status: 500,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }),
  );
}

async function rescueDownload(id: number, url: string, name: string): Promise<void> {
  await chrome.downloads.cancel(id).catch(() => undefined);
  await chrome.downloads.erase({ id });
  const source = new URL(url);
  source.search = '';
  const copy = await blobUrl(source.href);
  if (!copy) {
    await chromiumBackground.notify(crypto.randomUUID(), SAVE_FAILED);
    return;
  }
  await save({ url: copy, filename: name, saveAs: true });
}

async function save(options: chrome.downloads.DownloadOptions): Promise<void> {
  saving.set(await chrome.downloads.download(options), options.url);
}

function blobUrl(url: string): Promise<string | null> {
  return offscreen<string | null>({ target: 'offscreen', type: 'blob', url });
}

async function offscreen<T>(message: OffscreenMessage): Promise<T> {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [chrome.runtime.getURL('offscreen.html')],
  });
  if (contexts.length === 0) {
    creatingOffscreen ??= chrome.offscreen
      .createDocument({
        url: 'offscreen.html',
        reasons: [chrome.offscreen.Reason.CLIPBOARD, chrome.offscreen.Reason.BLOBS],
        justification: 'Lire le presse-papiers pour un raccourci, ou enregistrer un fichier reçu',
      })
      .finally(() => (creatingOffscreen = undefined));
    await creatingOffscreen;
  }
  return (await chrome.runtime.sendMessage(message)) as T;
}
