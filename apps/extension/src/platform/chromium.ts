import type { Platform } from './index';
import { filePath, fileUrl } from '../shared/files';

const BRANDS: Readonly<Record<string, string>> = {
  Opera: 'Opera',
  'Microsoft Edge': 'Edge',
  Vivaldi: 'Vivaldi',
};

interface Brands {
  userAgentData?: { brands: { brand: string }[] };
}

function browserName(): string {
  if ('brave' in navigator) return 'Brave';
  const brands = (navigator as Navigator & Brands).userAgentData?.brands ?? [];
  return brands.map((b) => BRANDS[b.brand]).find(Boolean) ?? 'Chrome';
}

export const chromium: Platform = {
  fileTab: (blobId, name) => fileUrl(blobId, name),
  fileSource: ({ blobId, name }) => filePath(blobId, name).slice(1),
  downloadLink: (blobId, name) => filePath(blobId, name, true).slice(1),
  linkDownloads: true,
  filePanel: () => undefined,
  openMessages: () => chrome.action.openPopup(),
  openShortcuts: async () => {
    await chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
  },
  browserName,
  mayRead: async () => true,
  askToRead: async () => true,
};
