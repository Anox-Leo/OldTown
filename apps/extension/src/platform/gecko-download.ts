import { saveName } from '../shared/files';

const CANCELED = 'Download canceled by the user';
const REFUSED_EXTENSION = /\.(desktop|lnk|local|scf|url)$/i;

export async function geckoDownload(url: string, name: string): Promise<number | undefined> {
  try {
    return await chrome.downloads.download({ url, filename: downloadName(name) });
  } catch (e) {
    if (e instanceof Error && e.message === CANCELED) return undefined;
    throw e;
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
