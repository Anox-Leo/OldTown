import { IDBFactory } from 'fake-indexeddb';
import { type Mock, afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { type Item, POPUP_PORT, type Push, type Request, type StateView } from '../src/shared/api';

const engine = vi.hoisted(() => ({
  listeners: [] as ((push: unknown) => void)[],
  erased: new Set<string>(),
  history: [] as unknown[],
  state: {} as unknown,
  deleteMessages: vi.fn(async () => undefined),
  send: vi.fn(async () => 'id'),
  sendPost: vi.fn(async () => 'id'),
}));

vi.mock('../src/wasm/ot_wasm.js', async (original) => ({
  ...(await original<object>()),
  default: async () => undefined,
}));

vi.mock('../src/background/engine', () => ({
  Engine: {
    open: async () => ({
      onChange: (l: (push: unknown) => void) => engine.listeners.push(l),
      state: () => engine.state,
      history: async () => engine.history,
      wasErased: (id: string) => engine.erased.has(id),
      person: (user: string) => (user === 'u-bob' ? { name: 'Bob' } : undefined),
      setRecipient: async () => undefined,
      ensureConnected: () => undefined,
      deleteMessages: engine.deleteMessages,
      send: engine.send,
      sendPost: engine.sendPost,
    }),
  },
}));

type Listener = (...args: unknown[]) => unknown;
const event = () => {
  const listeners: Listener[] = [];
  return {
    addListener: (l: Listener) => listeners.push(l),
    fire: (...args: unknown[]) => listeners.map((l) => l(...args)),
  };
};

const item = (over: Partial<Item> = {}): Item => ({
  msgId: 'm1',
  from: 'dev_bob',
  fromName: 'Pixel',
  createdAt: new Date().toISOString(),
  kind: 'text',
  body: 'coucou',
  fromUser: 'u-bob',
  to: ['dev_me'],
  ...over,
});

describe('service worker : messages supprimés', () => {
  const shown = new Set<string>();
  const onStartup = event();
  const onMessage = event();
  const onConnect = event();
  let views: () => Promise<unknown[]>;
  let create: Mock<(id: string, options: { message: string }) => Promise<string>>;
  let badge: Mock<(details: { text: string }) => Promise<void>>;
  const push = (p: Push) => engine.listeners.forEach((l) => l(p));

  beforeAll(async () => {
    create = vi.fn(async (id: string) => {
      shown.add(id);
      return id;
    });
    badge = vi.fn(async () => undefined);
    const clear = async (id: string) => shown.delete(id);
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('self', { addEventListener: () => undefined });
    vi.stubGlobal('chrome', {
      runtime: {
        id: 'x',
        getURL: (p: string) => `chrome-extension://x/${p}`,
        getManifest: () => ({ version: '1' }),
        getContexts: () => views(),
        ContextType: { POPUP: 'POPUP', SIDE_PANEL: 'SIDE_PANEL', TAB: 'TAB' },
        onUpdateAvailable: event(),
        onInstalled: event(),
        onStartup,
        onConnect,
        onMessage,
      },
      permissions: { onAdded: event(), onRemoved: event(), contains: async () => true },
      alarms: { create: async () => undefined, onAlarm: event() },
      notifications: {
        create,
        clear,
        getAll: async () => Object.fromEntries([...shown].map((id) => [id, true])),
        onClicked: event(),
        onButtonClicked: event(),
      },
      downloads: { onCreated: event(), onChanged: event() },
      contextMenus: {
        create: () => undefined,
        removeAll: async () => undefined,
        onClicked: event(),
      },
      commands: { onCommand: event() },
      windows: { getLastFocused: async () => ({ id: 1, focused: false }) },
      tabs: { query: async () => [] },
      action: {
        setBadgeText: badge,
        setBadgeBackgroundColor: async () => undefined,
        setBadgeTextColor: async () => undefined,
      },
    });
    engine.state = {
      phase: 'ready',
      connection: 'online',
      device: { id: 'dev_me' },
      group: { members: [] },
      people: [{ user: 'u-bob', name: 'Bob', role: 'member', muted: false, devices: [] }],
      opened: {},
      admin: false,
    } as unknown as StateView;
    await import('../src/background/main');
    onStartup.fire();
    await vi.waitFor(() => expect(engine.listeners).toHaveLength(1));
  });

  beforeEach(() => {
    shown.clear();
    engine.erased.clear();
    engine.history = [];
    views = async () => [];
    create.mockClear();
    badge.mockClear();
  });

  afterAll(() => vi.unstubAllGlobals());

  it('la notification déjà affichée part, et la pastille se recompte', async () => {
    engine.history = [item()];
    push({ type: 'item', item: item() });
    await vi.waitFor(() => expect([...shown]).toEqual(['m1']));
    await vi.waitFor(() => expect(badge).toHaveBeenLastCalledWith({ text: '1' }));
    engine.history = [];
    engine.erased.add('m1');
    push({ type: 'deleted', ids: ['m1'] });
    await vi.waitFor(() => expect([...shown]).toEqual([]));
    await vi.waitFor(() => expect(badge).toHaveBeenLastCalledWith({ text: '' }));
  });

  it.each([
    ['un message', item()],
    [
      'un code',
      item({
        kind: 'otp',
        fromUser: undefined,
        otp: {
          display: '123',
          senderName: 'Banque',
          senderDomain: 'exemple.net',
          verified: false,
          expiresAt: Date.now() + 60_000,
        },
      }),
    ],
  ])('%s supprimé pendant qu’il s’affiche ne laisse pas de notification', async (_, arriving) => {
    let look: (() => void) | undefined;
    views = () => new Promise((resolve) => (look = () => resolve([])));
    push({ type: 'item', item: arriving });
    await vi.waitFor(() => expect(look).toBeDefined());
    engine.erased.add('m1');
    push({ type: 'deleted', ids: ['m1'] });
    await new Promise((r) => setTimeout(r, 20));
    look?.();
    await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect([...shown]).toEqual([]));
  });

  it('un refus arrivé sans page ouverte se dit par une notification', async () => {
    push({
      type: 'delete-refused',
      user: 'u-bob',
      error: 'non',
      kind: 'recipient_outdated',
    });
    await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(create.mock.calls[0]?.[1].message).toBe("Bob doit d'abord mettre OldTown à jour.");
  });

  it('un refus se dit aussi derrière un onglet qu’on ne regarde pas, même sans connaître le nom', async () => {
    const url = 'chrome-extension://x/options.html';
    const onDisconnect = event();
    onConnect.fire({
      name: POPUP_PORT,
      sender: { id: 'x', url },
      onMessage: event(),
      onDisconnect,
      postMessage: () => undefined,
      disconnect: () => undefined,
    });
    views = async () => [{ contextType: 'TAB', documentUrl: url, tabId: 7, windowId: 1 }];
    push({ type: 'delete-refused', user: 'u-inconnu', error: 'non', kind: 'recipient_outdated' });
    await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(create.mock.calls[0]?.[1].message).toBe(
      "Cette personne doit d'abord mettre OldTown à jour.",
    );
    onDisconnect.fire();
  });

  it('la popup demande : suppression et réponse arrivent entières au moteur', async () => {
    const reply = { msgId: 'm1', from: 'dev_bob', excerpt: 'coucou' };
    const sender = { id: 'x', url: 'chrome-extension://x/index.html' };
    const ask = (request: Request) =>
      new Promise((resolve) => onMessage.fire(request, sender, resolve));
    await ask({ type: 'delete', ids: ['m1'], everyone: true, channel: 'user:u-bob' });
    await ask({ type: 'send', text: 'Oui !', to: 'user:u-bob', reply });
    await ask({ type: 'send-post', text: '', files: [], to: 'user:u-bob', reply });
    expect(engine.deleteMessages).toHaveBeenCalledExactlyOnceWith(['m1'], true, 'user:u-bob');
    expect(engine.send).toHaveBeenCalledExactlyOnceWith('Oui !', 'user:u-bob', reply);
    expect(engine.sendPost).toHaveBeenCalledExactlyOnceWith('', [], 'user:u-bob', reply);
  });
});
