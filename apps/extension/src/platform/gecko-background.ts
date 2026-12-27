import type { AlertAction, BackgroundHost, BackgroundPlatform } from './background';
import { geckoDownload } from './gecko-download';

const CLICK: Record<AlertAction, string> = {
  'grant-otp': 'Cliquer pour remplir les codes d’office',
  'fill-otp': 'Cliquer pour le remplir',
  retry: 'Cliquer pour réessayer',
};
const ACTION_KEY = 'action:';

const saving = new Map<number, string>();
let host: BackgroundHost | undefined;

export const geckoBackground: BackgroundPlatform = {
  start(started) {
    host = started;
    void navigator.storage
      .persist()
      .catch((e: unknown) => started.log('stockage durable refusé', e));
    chrome.downloads.onChanged.addListener((delta) => {
      const url = saving.get(delta.id);
      const state = delta.state?.current;
      if (!url || !state || state === 'in_progress') return;
      saving.delete(delta.id);
      URL.revokeObjectURL(url);
    });
    chrome.notifications.onClicked.addListener((id) => {
      void clicked(started, id).catch((e: unknown) => started.log('notification', e));
    });
  },

  stayAwake: () => void chrome.runtime.getPlatformInfo(),

  readClipboard: () => navigator.clipboard.readText(),

  async notify(id, { title, message, hint, warning, action }) {
    if (action) await chrome.storage.session.set({ [ACTION_KEY + id]: action });
    await chrome.notifications.create(id, {
      type: 'basic',
      iconUrl: 'icons/icon-128.png',
      title,
      message: [warning, message, action ? CLICK[action] : hint].filter(Boolean).join('\n'),
    });
  },

  async saveFile(blobId, name) {
    const url = await copyOf(blobId);
    if (!url) return;
    let id: number | undefined;
    try {
      id = await geckoDownload(url, name);
    } finally {
      if (id === undefined) URL.revokeObjectURL(url);
      else saving.set(id, url);
    }
  },

  download: (blobId, name) => geckoBackground.saveFile(blobId, name),
};

async function clicked(host: BackgroundHost, id: string): Promise<void> {
  const key = ACTION_KEY + id;
  const action = (await chrome.storage.session.get(key))[key] as AlertAction | undefined;
  if (!action) return host.opened(id);
  await chrome.storage.session.remove(key);
  await host.acted(id, action);
}

async function copyOf(blobId: string): Promise<string | undefined> {
  try {
    const file = await host?.file(blobId, { download: true, range: null });
    return file?.ok ? URL.createObjectURL(await file.blob()) : undefined;
  } catch (e) {
    host?.log('lecture d’un fichier reçu', e);
    return undefined;
  }
}
