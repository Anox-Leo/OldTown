import type { Platform } from './index';

declare const browser: { commands: { openShortcutSettings(): Promise<void> } };

export const gecko: Platform = {
  fileTab: (blobId) => chrome.runtime.getURL(`view.html#${blobId}`),
  openShortcuts: () => browser.commands.openShortcutSettings(),
  browserName: () => 'Firefox',
};
