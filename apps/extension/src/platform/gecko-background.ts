import type { BackgroundHost, BackgroundPlatform } from './background';
import { saveName } from '../shared/files';

const REFUSED_EXTENSION = /\.(desktop|lnk|local|scf|url)$/i;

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
    const url = await copyOf(blobId);
    if (!url) return;
    try {
      saving.set(await chrome.downloads.download({ url, filename: downloadName(name) }), url);
    } catch (e) {
      URL.revokeObjectURL(url);
      throw e;
    }
  },
};

async function copyOf(blobId: string): Promise<string | undefined> {
  try {
    const file = await host?.file(blobId, { download: true, range: null });
    return file?.ok ? URL.createObjectURL(await file.blob()) : undefined;
  } catch (e) {
    host?.log('lecture d’un fichier reçu', e);
    return undefined;
  }
}

export function downloadName(name: string): string {
  const clean = saveName(name)
    .replace(/[\p{Cf}\p{Cs}\p{Co}\p{Cn}]/gu, '')
    .replace(/[\s\p{Z}]/gu, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
    .replace(/\.[^.]*$/, (extension) => extension.replaceAll(' ', ''));
  return clean.replace(REFUSED_EXTENSION, '$&_') || 'fichier';
}
