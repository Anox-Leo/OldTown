import { MAX_THUMB_BYTES, isPhoto, isVideo } from '../shared/post';

const SIDES = [256, 192, 128];
const QUALITIES = [0.85, 0.75, 0.65, 0.55, 0.45, 0.35, 0.25];
const VIDEO_TIMEOUT_MS = 5_000;

export interface Preview {
  thumb?: string;
  durationMs?: number;
}

function base64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

async function webp(
  source: CanvasImageSource,
  width: number,
  height: number,
): Promise<string | undefined> {
  for (const side of SIDES) {
    const scale = Math.min(1, side / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, w, h);
    for (const quality of QUALITIES) {
      const blob = await canvas.convertToBlob({ type: 'image/webp', quality });
      if (blob.type !== 'image/webp') return undefined;
      if (blob.size <= MAX_THUMB_BYTES) return base64(new Uint8Array(await blob.arrayBuffer()));
    }
  }
  return undefined;
}

async function photo(file: Blob): Promise<Preview> {
  const bitmap = await createImageBitmap(file);
  try {
    return { thumb: await webp(bitmap, bitmap.width, bitmap.height) };
  } finally {
    bitmap.close();
  }
}

function video(file: Blob): Promise<Preview> {
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.muted = true;
  v.preload = 'metadata';
  const done = new Promise<Preview>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('vidéo illisible')), VIDEO_TIMEOUT_MS);
    v.onerror = () => {
      clearTimeout(timer);
      reject(new Error('vidéo illisible'));
    };
    v.onloadedmetadata = () => {
      v.currentTime = Math.min(0.1, v.duration / 2 || 0);
    };
    v.onseeked = () => {
      clearTimeout(timer);
      const durationMs = Number.isFinite(v.duration) ? Math.round(v.duration * 1000) : undefined;
      webp(v, v.videoWidth, v.videoHeight).then((thumb) => resolve({ thumb, durationMs }), reject);
    };
  });
  v.src = url;
  return done.finally(() => {
    v.removeAttribute('src');
    URL.revokeObjectURL(url);
  });
}

export async function preview(file: Blob): Promise<Preview> {
  try {
    if (isPhoto(file.type)) return await photo(file);
    if (isVideo(file.type)) return await video(file);
  } catch {
    return {};
  }
  return {};
}
