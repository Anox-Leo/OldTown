import { TestBed } from '@angular/core/testing';

import type { Item, Push, StateView } from '../shared/api';
import { BackgroundService } from './background.service';
import { Drafts } from './draft';
import { BriefMessages } from './errors';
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

  const openPanel = () => {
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
    return hand;
  };

  it('ouvre la conversation demandée à l’ouverture', () => {
    const bg = TestBed.inject(BackgroundService);
    bg.connect();
    ports[0]?.push({ type: 'open', channel: 'user:bob' });
    expect(bg.openChat()).toBe('user:bob');
  });

  it('le volet reprend le brouillon de la popup de sa fenêtre, une seule fois', async () => {
    const hand = openPanel();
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

  it('la réponse remise remplace celle du volet pour cette conversation, sinon rien ne change', async () => {
    const hand = openPanel();
    const quote = (msgId: string) => ({ msgId, from: 'dev_bob', excerpt: 'On part à 8 h ?' });
    const bg = TestBed.inject(BackgroundService);
    const drafts = TestBed.inject(Drafts);
    history.replaceState(null, '', '/');
    bg.connect();
    await vi.advanceTimersByTimeAsync(0);
    drafts.of('user:carole').reply.set(quote('c1'));
    hand({ reply: quote('m1') });
    expect(drafts.of('user:bob').reply()).toEqual(quote('m1'));
    hand({});
    expect(drafts.of('user:bob').reply()).toEqual(quote('m1'));
    hand({ reply: quote('m2') });
    expect(drafts.of('user:bob').reply()).toEqual(quote('m2'));
    expect(drafts.of('user:carole').reply()).toEqual(quote('c1'));
  });

  it('un message supprimé quitte la liste, les citations, sans toucher aux brouillons', async () => {
    const quote = { msgId: 'm1', from: 'dev_bob', excerpt: 'On part à 8 h ?' };
    const item = (msgId: string, over: Partial<Item> = {}): Item => ({
      msgId,
      from: 'dev_bob',
      fromName: 'Pixel',
      createdAt: '2026-12-29T10:00:00Z',
      kind: 'text',
      body: msgId,
      ...over,
    });
    const bg = TestBed.inject(BackgroundService);
    const drafts = TestBed.inject(Drafts);
    bg.connect();
    await vi.advanceTimersByTimeAsync(0);
    bg.items.set([item('m2', { reply: quote }), item('m1')]);
    drafts.of('user:bob').reply.set(quote);
    drafts.of('user:bob').text.set('Oui !');
    ports[0]?.push({ type: 'deleted', ids: ['m1'] });
    expect(bg.items().map((i) => [i.msgId, i.reply?.excerpt])).toEqual([['m2', '']]);
    expect(drafts.of('user:bob').text()).toBe('Oui !');
  });

  it('un message sorti d’ici, supprimé par son auteur : seules ses citations se vident', () => {
    const bg = TestBed.inject(BackgroundService);
    const quoting = (msgId: string, from: string) =>
      ({ msgId, reply: { msgId: 'm1', from, excerpt: 'secret' } }) as Item;
    bg.connect();
    bg.items.set([quoting('m2', 'dev_bob'), quoting('m3', 'dev_carol')]);
    ports[0]?.push({ type: 'unquoted', quoted: { ids: ['m1'], from: ['dev_bob'] } });
    expect(bg.items().map((i) => i.reply?.excerpt)).toEqual(['', 'secret']);
  });

  it('l’historique n’est dit lu qu’une fois reçu', async () => {
    let answer: (reply: object) => void = () => undefined;
    const sendMessage = (request: { type: string }) =>
      request.type === 'history'
        ? new Promise((resolve) => (answer = resolve))
        : Promise.resolve({ ok: true, value: undefined });
    Object.assign(chrome.runtime, { sendMessage });
    const bg = TestBed.inject(BackgroundService);
    bg.connect();
    await vi.advanceTimersByTimeAsync(0);
    expect(bg.loaded()).toBe(false);
    answer({ ok: false, error: 'plus tard', kind: 'internal' });
    await vi.advanceTimersByTimeAsync(0);
    expect(bg.loaded()).toBe(false);
    void bg.refreshHistory();
    answer({ ok: true, value: [] });
    await vi.advanceTimersByTimeAsync(0);
    expect(bg.loaded()).toBe(true);
  });

  it('un refus arrivé après coup se dit, avec le nom de la personne', () => {
    const bg = TestBed.inject(BackgroundService);
    const bob = { user: 'u-bob', name: 'Bob', role: 'member', muted: false, devices: [] };
    bg.connect();
    bg.state.set({ people: [bob], admin: false } as unknown as StateView);
    ports[0]?.push({
      type: 'delete-refused',
      user: 'u-bob',
      error: 'refusé',
      kind: 'recipient_outdated',
    });
    expect(TestBed.inject(BriefMessages).current()?.error.text).toBe(
      "Bob doit d'abord mettre OldTown à jour.",
    );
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
