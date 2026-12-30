import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { type Page, type Worker, chromium } from 'playwright';

import { eventually } from '../test/processes';
import {
  type Browser,
  CONTROL_PAGE,
  KEYS,
  type KeyName,
  type Shown,
  type View,
  type Workspace,
} from './browser';

const NATIVE_KEYS: Record<KeyName, number> =
  process.platform === 'darwin'
    ? { Enter: 36, Escape: 53, Space: 49, Tab: 48 }
    : { Enter: 36, Escape: 9, Space: 65, Tab: 23 };
const SHIFT = 8;

type Send = (method: string, params: object) => Promise<void>;

type Background = typeof globalThis & { shown?: Shown[] };

function record(): void {
  const background = globalThis as Background;
  if (background.shown) return;
  const shown: Shown[] = (background.shown = []);
  const create = chrome.notifications.create.bind(chrome.notifications) as (
    id: string,
    options: chrome.notifications.NotificationCreateOptions,
  ) => Promise<string>;
  const recorded: typeof create = async (id, options) => {
    await create(id, options);
    shown.push({
      id,
      title: options.title,
      message: [options.message, options.contextMessage].filter(Boolean).join('\n'),
      buttons: (options.buttons ?? []).map((b) => b.title),
    });
    return id;
  };
  chrome.notifications.create = recorded as typeof chrome.notifications.create;
}

function preferences(space: Workspace): void {
  const dir = path.join(space.profile, 'Default');
  mkdirSync(dir, { recursive: true });
  mkdirSync(space.downloads);
  const download = { default_directory: space.downloads, prompt_for_download: false };
  writeFileSync(path.join(dir, 'Preferences'), JSON.stringify({ download }));
}

export async function launchChromium(space: Workspace): Promise<Browser> {
  preferences(space);
  const context = await chromium.launchPersistentContext(space.profile, {
    channel: 'chromium',
    headless: true,
    viewport: { width: 900, height: 760 },
    args: [`--disable-extensions-except=${space.extension}`, `--load-extension=${space.extension}`],
    ignoreDefaultArgs: ['--disable-extensions'],
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const worker = async (): Promise<Worker> => {
    const w = await eventually('service worker', () => context.serviceWorkers().at(-1));
    await w.evaluate(record);
    return w;
  };
  const base = new URL('/', (await worker()).url()).href;
  const control = await context.newPage();
  await control.goto(base + CONTROL_PAGE);
  const session = await context.newCDPSession(control);
  await session.send('Browser.setDownloadBehavior', { behavior: 'default' });

  const run = <A, T>(page: Page, fn: (arg: A) => T | Promise<T>, arg: A): Promise<T> =>
    page.evaluate(fn as (arg: unknown) => T | Promise<T>, arg);

  const pageAt = (address: string): Promise<Page> =>
    eventually(`onglet ${address}`, () => context.pages().find((p) => p.url().startsWith(address)));

  const inPopup = async (view: View, act: (send: Send) => Promise<void>): Promise<void> => {
    if (view !== 'popup') throw new Error('volet réservé à Firefox');
    const { targetInfos } = await session.send('Target.getTargets');
    const popup = targetInfos.find((t) => t.url === `${base}index.html` && !t.attached);
    if (!popup) throw new Error('popup fermée');
    const { sessionId } = await session.send('Target.attachToTarget', {
      targetId: popup.targetId,
      flatten: false,
    });
    const answers = new Map<number, unknown>();
    const listen = (heard: { sessionId: string; message: string }) => {
      const { id, error } = JSON.parse(heard.message) as { id?: number; error?: unknown };
      if (heard.sessionId === sessionId && id !== undefined) answers.set(id, error);
    };
    let last = 0;
    const gone = async () =>
      (await session.send('Target.getTargets')).targetInfos.every(
        (t) => t.targetId !== popup.targetId,
      );
    const unlessGone = async (call: () => Promise<unknown>): Promise<void> => {
      if (await gone()) return;
      try {
        await call();
      } catch (e) {
        await eventually('popup fermée', gone, 1_000).catch(() => Promise.reject(e as Error));
      }
    };
    session.on('Target.receivedMessageFromTarget', listen);
    try {
      await act(async (method, params) => {
        const id = ++last;
        const message = JSON.stringify({ id, method, params });
        await unlessGone(() => session.send('Target.sendMessageToTarget', { sessionId, message }));
        await eventually(method, async () => answers.has(id) || (await gone()));
        const error = answers.get(id);
        if (error) throw new Error(`${method} : ${JSON.stringify(error)}`);
      });
    } finally {
      session.off('Target.receivedMessageFromTarget', listen);
      await unlessGone(() => session.send('Target.detachFromTarget', { sessionId }));
    }
  };

  const mouse = (send: Send, type: string, x: number, y: number, clickCount: number) =>
    send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount });

  return {
    base,
    inPage: (fn, arg) => run(control, fn, arg),
    inTab: async (address, fn, arg) => {
      const page = await pageAt(address);
      await page.waitForLoadState();
      return run(page, fn, arg);
    },
    click: async (address, selector) => (await pageAt(address)).click(selector),
    notifications: async () =>
      (await worker()).evaluate(() => (globalThis as Background).shown?.splice(0) ?? []),
    clickNotification: async (id) => {
      await (
        await worker()
      ).evaluate((id) => {
        const { onClicked } = chrome.notifications as unknown as {
          onClicked: { dispatch(id: string): void };
        };
        onClicked.dispatch(id);
      }, id);
    },
    command: async (name) => {
      await (
        await worker()
      ).evaluate(async (name) => {
        const declared = (await chrome.commands.getAll()).find((c) => c.name === name);
        if (!declared?.shortcut) throw new Error(`raccourci absent : ${name}`);
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        const { onCommand } = chrome.commands as unknown as {
          onCommand: { dispatch(name: string, tab?: chrome.tabs.Tab): void };
        };
        onCommand.dispatch(name, tab);
      }, name);
    },
    copy: async (text) => {
      const page = await pageAt(`${base}options.html`);
      await run(page, (text) => navigator.clipboard.writeText(text), text);
    },
    pasteImage: async (address, png) => {
      const page = await pageAt(address);
      await run(
        page,
        async (png) => {
          const image = await (await fetch(png)).blob();
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': image })]);
        },
        png,
      );
      await page.keyboard.press('ControlOrMeta+v');
    },
    tap: (view, x, y, times) =>
      inPopup(view, async (send) => {
        for (let n = 1; n <= times; n++)
          for (const type of ['mousePressed', 'mouseReleased']) await mouse(send, type, x, y, n);
      }),
    hold: (view, x, y, until) =>
      inPopup(view, async (send) => {
        await mouse(send, 'mousePressed', x, y, 1);
        try {
          await until();
        } finally {
          await mouse(send, 'mouseReleased', x, y, 1);
        }
      }),
    strike: (view, name, shift) =>
      inPopup(view, async (send) => {
        const { key, code, keyCode, text } = KEYS[name];
        const params = {
          key,
          code,
          windowsVirtualKeyCode: keyCode,
          nativeVirtualKeyCode: NATIVE_KEYS[name],
          modifiers: shift ? SHIFT : 0,
        };
        await send('Input.dispatchKeyEvent', { type: 'keyDown', ...params, text });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', ...params });
      }),
    clickIcon: () => Promise.reject(new Error('icône hors de portée dans Chromium')),
    closeSidebar: () => Promise.reject(new Error('volet réservé à Firefox')),
    inFrame: async (address, fn, arg) => {
      const frame = (await pageAt(address)).frames()[1];
      if (!frame) throw new Error(`cadre absent : ${address}`);
      return frame.evaluate(fn as (arg: unknown) => ReturnType<typeof fn>, arg);
    },
    press: async (address, ...keys) =>
      (await pageAt(address)).keyboard.press(
        keys.map((k) => (k === 'Control' ? 'ControlOrMeta' : k)).join('+'),
      ),
    menu: () => Promise.reject(new Error('menu hors de portée de Playwright')),
    answer: () => Promise.reject(new Error('demande hors de portée de Playwright')),
    stopBackground: async () => {
      await session.send('ServiceWorker.enable');
      await session.send('ServiceWorker.stopAllWorkers');
    },
    backgroundStart: async () => (await worker()).evaluate(() => performance.timeOrigin),
    close: () => context.close(),
  };
}
