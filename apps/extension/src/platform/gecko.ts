import type { PanelMessage, Reply } from '../shared/api';
import type { PageData, Platform } from './index';

declare const browser: {
  commands: { openShortcutSettings(): Promise<void> };
  sidebarAction: { open(): Promise<void> };
};

const PANEL_READY_MS = 5_000;
const PANEL_RETRY_MS = 50;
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
  filePanel: () => {
    if (!chrome.extension.getViews({ type: 'popup' }).includes(window)) return undefined;
    let here: number | undefined;
    void currentWindow().then((id) => (here = id));
    return async (draft) => {
      if (!hasPanel(here)) await browser.sidebarAction.open();
      await handOver({ target: 'panel', windowId: await currentWindow(), ...draft });
      window.close();
    };
  },
  openMessages: () => browser.sidebarAction.open(),
  openShortcuts: () => browser.commands.openShortcutSettings(),
  browserName: () => 'Firefox',
  mayRead: (data) => chrome.permissions.contains(consent(data)),
  askToRead: (data) => chrome.permissions.request(consent(data)),
};

function consent(data: PageData): chrome.permissions.Permissions {
  return { data_collection: [CONSENT[data]] } as chrome.permissions.Permissions;
}

async function currentWindow(): Promise<number> {
  return (await chrome.windows.getCurrent()).id as number;
}

function hasPanel(windowId: number | undefined): boolean {
  const type = 'sidebar' as 'popup';
  return windowId !== undefined && chrome.extension.getViews({ type, windowId }).length > 0;
}

async function handOver(message: PanelMessage): Promise<void> {
  const until = Date.now() + PANEL_READY_MS;
  while ((await chrome.runtime.sendMessage(message)) !== true) {
    if (Date.now() > until) throw new Error('le volet ne répond pas');
    await new Promise((resolve) => setTimeout(resolve, PANEL_RETRY_MS));
  }
}
