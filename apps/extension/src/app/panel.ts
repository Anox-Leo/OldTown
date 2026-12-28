import { Injectable, signal } from '@angular/core';

import type { HandedDraft, PanelMessage } from '../shared/api';

@Injectable({ providedIn: 'root' })
export class PanelService {
  readonly here = location.pathname === '/panel.html';
  readonly seen = signal(!this.here);
  readonly attaching = signal(false);
  private window?: number;

  constructor() {
    if (this.here) void this.follow();
  }

  private async follow(): Promise<void> {
    const { id, focused } = await chrome.windows.getCurrent();
    this.window = id;
    this.seen.set(focused);
    chrome.windows.onFocusChanged.addListener((front) => this.seen.set(front === id));
  }

  onDraft(take: (draft: HandedDraft) => void): void {
    if (!this.here) return;
    chrome.runtime.onMessage.addListener((message: Partial<PanelMessage>, sender, reply) => {
      if (message.target !== 'panel' || message.windowId !== this.window) return;
      if (!sender.url?.startsWith(chrome.runtime.getURL(''))) return;
      take(message as PanelMessage);
      reply(true);
    });
  }

  show(channel: string | undefined): void {
    if (channel === undefined) this.attaching.set(false);
    if (this.here)
      history.replaceState(null, '', `panel.html#${encodeURIComponent(channel ?? '')}`);
  }
}
