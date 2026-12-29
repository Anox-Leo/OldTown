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

const MIN_RATIO = 0.75;
const MAX_RATIO = 1.6;
const VIDEO_RATIO = 16 / 9;
const WEBP_HEADER_BASE64 = 40;

export function thumbRatio(thumb: string): number | undefined {
  let head: string;
  try {
    head = atob(thumb.slice(0, WEBP_HEADER_BASE64));
  } catch {
    return undefined;
  }
  const byte = (i: number) => head.charCodeAt(i);
  if (head.length < 30 || head.slice(8, 12) !== 'WEBP') return undefined;
  const format = head.slice(12, 16);
  let size: [number, number] | undefined;
  if (format === 'VP8 ') {
    size = [(byte(26) | (byte(27) << 8)) & 0x3fff, (byte(28) | (byte(29) << 8)) & 0x3fff];
  } else if (format === 'VP8L') {
    size = [
      1 + (byte(21) | ((byte(22) & 0x3f) << 8)),
      1 + ((byte(22) >> 6) | (byte(23) << 2) | ((byte(24) & 0x0f) << 10)),
    ];
  } else if (format === 'VP8X') {
    size = [
      1 + (byte(24) | (byte(25) << 8) | (byte(26) << 16)),
      1 + (byte(27) | (byte(28) << 8) | (byte(29) << 16)),
    ];
  }
  return size && size[0] > 0 && size[1] > 0 ? size[0] / size[1] : undefined;
}

export function singleRatio(file: Pick<FileView, 'mime' | 'thumb'>): number {
  const ratio = file.thumb ? thumbRatio(file.thumb) : undefined;
  if (ratio !== undefined) return Math.min(Math.max(ratio, MIN_RATIO), MAX_RATIO);
  return isVideo(file.mime) ? VIDEO_RATIO : 1;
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
