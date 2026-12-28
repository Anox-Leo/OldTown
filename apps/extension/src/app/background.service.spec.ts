import { TestBed } from '@angular/core/testing';

import type { Push } from '../shared/api';
import { BackgroundService } from './background.service';
import { Drafts } from './draft';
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

  it('le volet reprend le brouillon de la popup de sa fenêtre, une seule fois', async () => {
    history.replaceState(null, '', '/panel.html');
    const listeners: ((message: object, sender: object, reply: () => void) => void)[] = [];
    Object.assign(chrome, {
      windows: {
        getCurrent: async () => ({ id: 1, focused: true }),
        onFocusChanged: { addListener: () => undefined },
      },
    });
    Object.assign(chrome.runtime, {
      getURL: () => 'moz-extension://moi/',
      onMessage: { addListener: (l: (typeof listeners)[number]) => listeners.push(l) },
    });
    const hand = (over: object, url = 'moz-extension://moi/index.html') => {
      const reply = vi.fn();
      const files = [new File(['x'], 'plan.pdf', { type: 'application/pdf' })];
      const message = { target: 'panel', windowId: 1, channel: 'user:bob', text: 'le toit', files };
      for (const l of listeners) l({ ...message, ...over }, { url }, reply);
      return reply;
    };
    const bg = TestBed.inject(BackgroundService);
    const { attaching } = TestBed.inject(PanelService);
    const draft = TestBed.inject(Drafts).of('user:bob');
    history.replaceState(null, '', '/');
    bg.connect();
    expect(hand({})).not.toHaveBeenCalled();
    ports[0]?.close();
    await vi.advanceTimersByTimeAsync(250);
    expect(hand({ windowId: 2 })).not.toHaveBeenCalled();
    expect(hand({ target: 'autre' })).not.toHaveBeenCalled();
    expect(hand({}, 'https://exemple.net/')).not.toHaveBeenCalled();
    expect(bg.openChat()).toBeUndefined();
    expect(attaching()).toBe(false);
    draft.text.set('déjà là');
    expect(hand({})).toHaveBeenCalledExactlyOnceWith(true);
    expect(bg.openChat()).toBe('user:bob');
    expect(attaching()).toBe(true);
    expect(draft.text()).toBe('déjà là\nle toit');
    expect(draft.files().map((f) => f.file.name)).toEqual(['plan.pdf']);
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
