export const PHOTO_SIDE = 256;
export const MAX_PHOTO_BYTES = 32 * 1024;
export const PHOTO_QUALITIES = [0.85, 0.75, 0.6, 0.45, 0.3, 0.15];
export const MAX_ZOOM = 4;

export interface Size {
  width: number;
  height: number;
}

export interface Crop {
  zoom: number;
  x: number;
  y: number;
}

export interface Square {
  sx: number;
  sy: number;
  side: number;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export function cropSide(image: Size, zoom: number): number {
  return Math.min(image.width, image.height) / clamp(zoom, 1, MAX_ZOOM);
}

export function centered(image: Size): Crop {
  return { zoom: 1, x: image.width / 2, y: image.height / 2 };
}

export function clampCrop(image: Size, crop: Crop): Crop {
  const zoom = clamp(crop.zoom, 1, MAX_ZOOM);
  const half = cropSide(image, zoom) / 2;
  return {
    zoom,
    x: clamp(crop.x, half, image.width - half),
    y: clamp(crop.y, half, image.height - half),
  };
}

export function dragged(image: Size, crop: Crop, dx: number, dy: number, viewport: number): Crop {
  const scale = cropSide(image, crop.zoom) / viewport;
  return clampCrop(image, { ...crop, x: crop.x - dx * scale, y: crop.y - dy * scale });
}

export function zoomed(image: Size, crop: Crop, zoom: number): Crop {
  return clampCrop(image, { ...crop, zoom });
}

export function square(image: Size, crop: Crop): Square {
  const c = clampCrop(image, crop);
  const side = cropSide(image, c.zoom);
  return { sx: c.x - side / 2, sy: c.y - side / 2, side };
}
