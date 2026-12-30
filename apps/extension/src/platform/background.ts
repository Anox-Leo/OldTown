import type { FileView } from '../shared/api';
import { chromiumBackground } from './chromium-background';
import { geckoBackground } from './gecko-background';

declare const GECKO: boolean;

export type AlertAction = 'grant-otp' | 'fill-otp' | 'retry';

export interface Alert {
  title: string;
  message: string;
  hint?: string;
  warning?: string;
  action?: AlertAction;
}

export type SavedFile = Pick<FileView, 'blobId' | 'name'>;

export interface BackgroundHost {
  file(blobId: string, options: { download: boolean; range: string | null }): Promise<Response>;
  during<T>(task: Promise<T>): Promise<T>;
  log(message: string, error?: unknown): void;
  opened(id: string): Promise<void>;
  acted(id: string, action?: AlertAction): Promise<void>;
}

export interface BackgroundPlatform {
  start(host: BackgroundHost): void;
  stayAwake(): void;
  openPopup(windowId?: number): Promise<void>;
  readClipboard(): Promise<string>;
  notify(id: string, alert: Alert): Promise<void>;
  saveFiles(files: readonly SavedFile[]): Promise<void>;
  download(blobId: string, name: string): Promise<void>;
}

export const background: BackgroundPlatform = GECKO ? geckoBackground : chromiumBackground;
