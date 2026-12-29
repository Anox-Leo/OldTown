import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { type Page, type Worker, chromium } from 'playwright';

import { eventually } from '../test/processes';
import { type Browser, CONTROL_PAGE, type Shown, type Workspace } from './browser';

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
    tap: () => Promise.reject(new Error('clic réservé à Firefox')),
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
