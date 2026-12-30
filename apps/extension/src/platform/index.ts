import type { FileView, HandedDraft } from '../shared/api';
import { chromium } from './chromium';
import { gecko } from './gecko';

declare const GECKO: boolean;

export type PageData = 'address' | 'content';

export interface Platform {
  fileTab(blobId: string, name: string): string;
  fileSource(file: FileView): string | (() => Promise<string>);
  downloadLink(blobId: string, name: string): string;
  linkDownloads: boolean;
  filePanel(): ((draft: HandedDraft) => Promise<void>) | undefined;
  openMessages(): Promise<void>;
  openShortcuts(): Promise<void>;
  browserName(): string;
  mayRead(data: PageData): Promise<boolean>;
  askToRead(data: PageData): Promise<boolean>;
}

export const platform: Platform = GECKO ? gecko : chromium;
