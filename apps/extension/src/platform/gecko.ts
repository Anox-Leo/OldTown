import type { PageData, Platform } from './index';

declare const browser: { commands: { openShortcutSettings(): Promise<void> } };

const CONSENT: Record<PageData, string> = {
  address: 'browsingActivity',
  content: 'websiteContent',
};

export const gecko: Platform = {
  fileTab: (blobId) => chrome.runtime.getURL(`view.html#${blobId}`),
  openShortcuts: () => browser.commands.openShortcutSettings(),
  browserName: () => 'Firefox',
  mayRead: (data) => chrome.permissions.contains(consent(data)),
  askToRead: (data) => chrome.permissions.request(consent(data)),
};

function consent(data: PageData): chrome.permissions.Permissions {
  return { data_collection: [CONSENT[data]] } as chrome.permissions.Permissions;
}
