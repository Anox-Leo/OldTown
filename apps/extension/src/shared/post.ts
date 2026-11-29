import type { FileView } from './api';

export function isPhoto(mime: string): boolean {
  return mime.toLowerCase().startsWith('image/');
}

export function isVideo(mime: string): boolean {
  return mime.toLowerCase().startsWith('video/');
}

export function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

export function postSummary(files: readonly FileView[]): string {
  const n = files.length;
  const first = files[0];
  if (!first) return '';
  if (n === 1) {
    if (isVideo(first.mime))
      return first.durationMs !== undefined ? `Vidéo · ${duration(first.durationMs)}` : 'Vidéo';
    return isPhoto(first.mime) ? 'Photo' : first.name;
  }
  if (files.every((f) => isPhoto(f.mime))) return `${n} photos`;
  if (files.every((f) => isVideo(f.mime))) return `${n} vidéos`;
  if (files.every((f) => isPhoto(f.mime) || isVideo(f.mime))) return `${n} photos et vidéos`;
  return `${n} fichiers`;
}

export const MAX_POST_FILES = 32;
export const MAX_THUMB_BYTES = 6144;

export function isVisual(mime: string): boolean {
  return isPhoto(mime) || isVideo(mime);
}

export interface Mosaic {
  tiles: FileView[];
  more: number;
  others: FileView[];
}

export function mosaic(files: readonly FileView[]): Mosaic {
  const visual = files.filter((f) => isVisual(f.mime));
  return {
    tiles: visual.slice(0, 4),
    more: Math.max(visual.length - 4, 0),
    others: files.filter((f) => !isVisual(f.mime)),
  };
}
