import { chromium } from './chromium';
import { gecko } from './gecko';

declare const GECKO: boolean;

export interface Platform {
  fileTab(blobId: string, name: string): string;
  openShortcuts(): Promise<void>;
  browserName(): string;
}

export const platform: Platform = GECKO ? gecko : chromium;
