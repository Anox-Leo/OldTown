import { Injectable, signal } from '@angular/core';

import type { Push } from '../shared/api';

@Injectable({ providedIn: 'root' })
export class PanelService {
  readonly here = location.pathname === '/panel.html';
  readonly seen = signal(!this.here);
  readonly attaching = signal(false);
  private readonly window: Promise<number | undefined>;

  constructor() {
    this.window = this.here ? this.follow() : Promise.resolve(undefined);
  }

  private async follow(): Promise<number | undefined> {
    const { id, focused } = await chrome.windows.getCurrent();
    this.seen.set(focused);
    chrome.windows.onFocusChanged.addListener((front) => this.seen.set(front === id));
    return id;
  }

  async accepts(push: Extract<Push, { type: 'attach' }>): Promise<boolean> {
    return this.here && push.windowId === (await this.window);
  }

  show(channel: string | undefined): void {
    if (channel === undefined) this.attaching.set(false);
    if (this.here)
      history.replaceState(null, '', `panel.html#${encodeURIComponent(channel ?? '')}`);
  }
}
