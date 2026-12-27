import { TestBed } from '@angular/core/testing';

import type { Push } from '../shared/api';
import { BackgroundService } from './background.service';
import { PanelService } from './panel';

class FakePort {
  private readonly messages: ((push: Push) => void)[] = [];
  private readonly closings: (() => void)[] = [];
  readonly onMessage = { addListener: (f: (push: Push) => void) => this.messages.push(f) };
  readonly onDisconnect = { addListener: (f: () => void) => this.closings.push(f) };
  push(push: Push): void {
    for (const f of this.messages) f(push);
  }
  close(): void {
    for (const f of this.closings) f();
  }
}

describe('connexion au service worker', () => {
  const ports: FakePort[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    ports.length = 0;
    vi.stubGlobal('chrome', {
      runtime: {
        connect: () => {
          const port = new FakePort();
          ports.push(port);
          return port;
        },
        sendMessage: async () => ({ ok: true, value: undefined }),
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('ouvre la conversation demandée à l’ouverture', () => {
    const bg = TestBed.inject(BackgroundService);
    bg.connect();
    ports[0]?.push({ type: 'open', channel: 'user:bob' });
    expect(bg.openChat()).toBe('user:bob');
  });

  it('le volet suit le trombone de sa fenêtre, même après une reconnexion', async () => {
    history.replaceState(null, '', '/panel.html');
    Object.assign(chrome, {
      windows: {
        getCurrent: async () => ({ id: 1, focused: true }),
        onFocusChanged: { addListener: () => undefined },
      },
    });
    const bg = TestBed.inject(BackgroundService);
    const { attaching } = TestBed.inject(PanelService);
    history.replaceState(null, '', '/');
    bg.connect();
    ports[0]?.close();
    vi.advanceTimersByTime(250);
    ports[1]?.push({ type: 'attach', channel: 'user:bob', windowId: 2 });
    await vi.advanceTimersByTimeAsync(0);
    expect(bg.openChat()).toBeUndefined();
    expect(attaching()).toBe(false);
    ports[1]?.push({ type: 'attach', channel: 'user:bob', windowId: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(bg.openChat()).toBe('user:bob');
    expect(attaching()).toBe(true);
  });

  it('ne change pas de conversation après une reconnexion', () => {
    const bg = TestBed.inject(BackgroundService);
    bg.connect();
    ports[0]?.close();
    vi.advanceTimersByTime(250);
    expect(ports).toHaveLength(2);
    ports[1]?.push({ type: 'open', channel: 'user:bob' });
    expect(bg.openChat()).toBeUndefined();
  });
});
