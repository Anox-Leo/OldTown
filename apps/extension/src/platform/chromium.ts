import type { Platform } from './index';
import { fileUrl } from '../shared/files';

export const chromium: Platform = {
  fileTab: (blobId, name) => fileUrl(blobId, name),
  openShortcuts: async () => {
    await chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
  },
  browserName: () => ('brave' in navigator ? 'Brave' : 'Chrome'),
};
