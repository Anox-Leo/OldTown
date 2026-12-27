import { chromiumBackground } from './chromium-background';
import { geckoBackground } from './gecko-background';

declare const GECKO: boolean;

export interface Alert {
  title: string;
  message: string;
  hint?: string;
  warning?: string;
  action?: 'grant-otp' | 'retry';
}

export interface BackgroundHost {
  file(blobId: string, options: { download: boolean; range: string | null }): Promise<Response>;
  during<T>(task: Promise<T>): Promise<T>;
  log(message: string, error?: unknown): void;
}

export interface BackgroundPlatform {
  start(host: BackgroundHost): void;
  readClipboard(): Promise<string>;
  notify(id: string, alert: Alert): Promise<void>;
  saveFile(blobId: string, name: string): Promise<void>;
}

export const background: BackgroundPlatform = GECKO ? geckoBackground : chromiumBackground;
