import type { Reply } from '../shared/api';
import type { PageData, Platform } from './index';

declare const browser: {
  commands: { openShortcutSettings(): Promise<void> };
  sidebarAction: { open(): Promise<void> };
};

const CONSENT: Record<PageData, string> = {
  address: 'browsingActivity',
  content: 'websiteContent',
};

export const gecko: Platform = {
  fileTab: (blobId) => chrome.runtime.getURL(`view.html#${blobId}`),
  fileSource:
    ({ blobId, mime }) =>
    async () => {
      const reply = (await chrome.runtime.sendMessage({ type: 'file', blobId })) as Reply<Blob>;
      if (!reply.ok) throw new Error(reply.error);
      return URL.createObjectURL(new Blob([reply.value], { type: mime.toLowerCase() }));
    },
  downloadLink: (blobId) => `view.html#${blobId}`,
  linkDownloads: false,
  filePanel: () =>
    chrome.extension.getViews({ type: 'popup' }).includes(window) ? attachInPanel : undefined,
  openShortcuts: () => browser.commands.openShortcutSettings(),
  browserName: () => 'Firefox',
  mayRead: (data) => chrome.permissions.contains(consent(data)),
  askToRead: (data) => chrome.permissions.request(consent(data)),
};

function consent(data: PageData): chrome.permissions.Permissions {
  return { data_collection: [CONSENT[data]] } as chrome.permissions.Permissions;
}

async function attachInPanel(channel: string): Promise<void> {
  await browser.sidebarAction.open();
  const { id: windowId } = await chrome.windows.getCurrent();
  await chrome.runtime.sendMessage({ type: 'attach', channel, windowId });
  window.close();
}
