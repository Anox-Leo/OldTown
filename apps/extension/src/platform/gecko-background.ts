import type { BackgroundHost, BackgroundPlatform } from './background';
import { saveName } from '../shared/files';

const saving = new Map<number, string>();
let host: BackgroundHost | undefined;

export const geckoBackground: BackgroundPlatform = {
  start(started) {
    host = started;
    chrome.downloads.onChanged.addListener((delta) => {
      const url = saving.get(delta.id);
      const state = delta.state?.current;
      if (!url || !state || state === 'in_progress') return;
      saving.delete(delta.id);
      URL.revokeObjectURL(url);
    });
  },

  readClipboard: () => navigator.clipboard.readText(),

  async notify(id, { title, message, hint, warning }) {
    await chrome.notifications.create(id, {
      type: 'basic',
      iconUrl: 'icons/icon-128.png',
      title,
      message: [warning, message, hint].filter(Boolean).join('\n'),
    });
  },

  async saveFile(blobId, name) {
    const file = await host?.file(blobId, { download: true, range: null });
    if (!file?.ok) return;
    const url = URL.createObjectURL(await file.blob());
    try {
      saving.set(await chrome.downloads.download({ url, filename: saveName(name) }), url);
    } catch (e) {
      URL.revokeObjectURL(url);
      throw e;
    }
  },
};
