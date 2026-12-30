import type { AlertAction, BackgroundHost, BackgroundPlatform, SavedFile } from './background';
import { geckoDownload } from './gecko-download';
import { SAVE_FAILED } from '../background/alerts';
import { OtFailure } from '../shared/failure';
import { FILE_GONE } from '../shared/files';

declare const browser: { sidebarAction: { toggle(): Promise<void> } };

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
    chrome.action.onClicked.addListener(() => {
      void browser.sidebarAction.toggle().catch((e: unknown) => started.log('volet', e));
    });
    chrome.notifications.onClicked.addListener((id) => {
      void clicked(started, id).catch((e: unknown) => started.log('notification', e));
    });
  },

  stayAwake: () => void chrome.runtime.getPlatformInfo(),

  async openPopup(windowId) {
    await chrome.action.setPopup({ popup: 'index.html' });
    try {
      await chrome.action.openPopup(windowId === undefined ? {} : { windowId });
    } finally {
      await chrome.action.setPopup({ popup: '' });
    }
  },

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

  async saveFiles(files) {
    const failures: unknown[] = [];
    for (const file of files) await save(file).catch((e: unknown) => failures.push(e));
    if (failures.length > 0) throw failures[0];
  },

  async download(blobId, name) {
    try {
      await save({ blobId, name });
    } catch (e) {
      host?.log('enregistrement d’un fichier reçu', e);
      await geckoBackground.notify(crypto.randomUUID(), SAVE_FAILED);
    }
  },
};

async function clicked(host: BackgroundHost, id: string): Promise<void> {
  const key = ACTION_KEY + id;
  const action = (await chrome.storage.session.get(key))[key] as AlertAction | undefined;
  if (!action) return host.opened(id);
  await chrome.storage.session.remove(key);
  await host.acted(id, action);
}

async function save({ blobId, name }: SavedFile): Promise<void> {
  const file = await host?.file(blobId, { download: true, range: null });
  if (!file?.ok) throw new OtFailure('file_expired', FILE_GONE);
  const url = URL.createObjectURL(await file.blob());
  let id: number | undefined;
  try {
    id = await geckoDownload(url, name);
  } finally {
    if (id === undefined) URL.revokeObjectURL(url);
    else saving.set(id, url);
  }
}
