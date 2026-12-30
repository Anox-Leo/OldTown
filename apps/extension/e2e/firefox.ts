import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Builder, Key } from 'selenium-webdriver';
import { Context, type Driver, Options, ServiceBuilder } from 'selenium-webdriver/firefox';

import { eventually } from '../test/processes';
import { type Browser, CONTROL_PAGE, KEYS, type Shown, type View, type Workspace } from './browser';

const ID = 'extension@oldtown';

interface Alert {
  name: string;
  title: string;
  text: string;
}

interface Listener {
  observe(subject: null, topic: string, data: string): void;
}

interface TextInput {
  beginInputTransactionForTests(window: Window): boolean;
  keydown(event: KeyboardEvent): void;
  keyup(event: KeyboardEvent): void;
}

interface Window {
  document: Document;
  KeyboardEvent: typeof KeyboardEvent;
  focus(): void;
  synthesizeMouseEvent(type: string, x: number, y: number, event: object): void;
  SidebarController: { browser: HTMLIFrameElement; hide(): void };
  recorded?: { alerts: Map<string, Listener>; shown: Shown[] };
}

interface Panel extends HTMLElement {
  state: string;
}

interface Menu extends HTMLElement {
  menupopup: Panel & { activateItem(item: Element): void };
  openMenu(open: boolean): void;
}

type Gesture = ['mousedown' | 'mouseup', number];

interface Prompt extends HTMLElement {
  button: HTMLElement;
  secondaryButton: HTMLElement;
}

declare const Cc: Record<
  string,
  {
    getService(iid: unknown): { copyString(text: string): void };
    createInstance(iid: unknown): TextInput;
  }
>;
declare const Ci: Record<string, unknown>;
declare const ChromeUtils: { generateQI(names: string[]): unknown };
declare const Components: {
  manager: { QueryInterface(iid: unknown): { registerFactory(...args: unknown[]): void } };
};
declare const Services: {
  tm: { dispatchToMainThread(run: (value: unknown) => void): void };
  uuid: { generateUUID(): unknown };
  wm: { getEnumerator(type: string): Iterable<Window> };
};
declare const WebExtensionPolicy: {
  getByID(id: string): {
    mozExtensionHostname: string;
    extension: { terminateBackground(options: object): Promise<void> };
  } | null;
};

function recordAlerts(): void {
  const [window] = Services.wm.getEnumerator('navigator:browser');
  if (!window) throw new Error('aucune fenêtre');
  const { alerts, shown } = (window.recorded = {
    alerts: new Map<string, Listener>(),
    shown: [] as Shown[],
  });
  const service = {
    QueryInterface: ChromeUtils.generateQI(['nsIAlertsService']),
    showAlert(alert: Alert, listener: Listener) {
      alerts.set(alert.name, listener);
      shown.push({ id: alert.name, title: alert.title, message: alert.text, buttons: [] });
      listener.observe(null, 'alertshow', '');
    },
    closeAlert(name: string) {
      alerts.get(name)?.observe(null, 'alertfinished', '');
      alerts.delete(name);
    },
  };
  const registrar = Components.manager.QueryInterface(Ci['nsIComponentRegistrar']);
  registrar.registerFactory(Services.uuid.generateUUID(), '', '@mozilla.org/alerts-service;1', {
    QueryInterface: ChromeUtils.generateQI(['nsIFactory']),
    createInstance: () => service,
  });
}

function shortcutKey(space: Workspace, name: string): string {
  const manifest = JSON.parse(
    readFileSync(path.join(space.extension, 'manifest.json'), 'utf8'),
  ) as {
    commands: Record<string, { suggested_key: { default: string } }>;
  };
  return manifest.commands[name]?.suggested_key.default.split('+').at(-1) ?? '';
}

export async function launchFirefox(space: Workspace): Promise<Browser> {
  mkdirSync(space.downloads);
  const options = new Options().addArguments('-headless');
  options.setBinary(process.env['FIREFOX_BIN'] ?? 'firefox');
  options.setPreference('browser.download.dir', space.downloads);
  options.setPreference('browser.download.folderList', 2);
  options.setPreference('security.notification_enable_delay', 0);
  const service = new ServiceBuilder(process.env['GECKODRIVER_BIN'] ?? 'geckodriver').addArguments(
    '--allow-system-access',
  );
  const driver = (await new Builder()
    .forBrowser('firefox')
    .setFirefoxOptions(options)
    .setFirefoxService(service)
    .build()) as Driver;

  const run = async <A, T>(fn: (arg: A) => T | Promise<T>, arg: A): Promise<T> =>
    (await driver.executeScript<T | null>(fn, arg)) ?? (undefined as T);

  const inBrowser = async <A, T>(fn: (arg: A) => T | Promise<T>, arg: A): Promise<T> => {
    await driver.setContext(Context.CHROME);
    try {
      return await run(fn, arg);
    } finally {
      await driver.setContext(Context.CONTENT);
    }
  };

  const settled = async (view: View): Promise<void> => {
    if (view === 'sidebar') return;
    await eventually('popup affichée', () =>
      inBrowser(() => {
        const [window] = Services.wm.getEnumerator('navigator:browser');
        const popup = window?.document.querySelector('.webextension-popup-browser');
        if (!popup) throw new Error('popup fermée');
        return popup.closest<Panel>('panel')?.state === 'open';
      }, null),
    );
  };

  const mouse = (view: View, x: number, y: number, gestures: Gesture[]): Promise<void> =>
    inBrowser(
      ({ view, x, y, gestures }) => {
        const [window] = Services.wm.getEnumerator('navigator:browser');
        const holder =
          view === 'popup' ? window?.document : window?.SidebarController.browser.contentDocument;
        const shown = holder?.querySelector(
          view === 'popup' ? '.webextension-popup-browser' : '#webext-panels-browser',
        );
        const box = shown?.getBoundingClientRect();
        const around = holder?.defaultView as unknown as Window | undefined;
        if (!box || !around) throw new Error(`${view} fermé`);
        for (const [type, clickCount] of gestures)
          around.synthesizeMouseEvent(type, box.x + x, box.y + y, { clickCount });
      },
      { view, x, y, gestures },
    );

  const goTo = (address: string): Promise<true> =>
    eventually(`onglet ${address}`, async () => {
      for (const handle of await driver.getAllWindowHandles()) {
        await driver.switchTo().window(handle);
        if ((await driver.getCurrentUrl()).startsWith(address)) return true;
      }
      return undefined;
    });

  try {
    await inBrowser(recordAlerts, null);
    await driver.installAddon(space.extension, true);
    const host = await eventually('extension installée', () =>
      inBrowser((id) => WebExtensionPolicy.getByID(id)?.mozExtensionHostname, ID),
    );
    const base = `moz-extension://${host}/`;
    await driver.get(base + CONTROL_PAGE);
    const control = await driver.getWindowHandle();

    const inTab: Browser['inTab'] = async (address, fn, arg) => {
      try {
        await goTo(address);
        return await run(fn, arg);
      } finally {
        await driver.switchTo().window(control);
      }
    };

    return {
      base,
      inPage: run,
      inTab,
      click: async (address, selector) => {
        try {
          await goTo(address);
          await driver.findElement({ css: selector }).click();
        } finally {
          await driver.switchTo().window(control);
        }
      },
      notifications: () =>
        inBrowser(() => {
          const windows = [...Services.wm.getEnumerator('navigator:browser')];
          const recorded = windows.find((w) => w.recorded)?.recorded;
          if (!recorded) throw new Error('notifications non enregistrées');
          return recorded.shown.splice(0);
        }, null),
      clickNotification: (id) =>
        inBrowser((id) => {
          const windows = [...Services.wm.getEnumerator('navigator:browser')];
          const alert = windows.find((w) => w.recorded)?.recorded?.alerts.get(id);
          if (!alert) throw new Error(`notification absente : ${id}`);
          alert.observe(null, 'alertclickcallback', '');
        }, id),
      command: (name) =>
        inBrowser(
          (key) => {
            const [window] = Services.wm.getEnumerator('navigator:browser');
            const keys = window?.document.querySelectorAll('keyset[id*="oldtown"] key') ?? [];
            const shortcut = [...keys].find((k) => k.getAttribute('key') === key);
            if (!shortcut) throw new Error(`raccourci absent : ${key}`);
            shortcut.dispatchEvent(new Event('command'));
          },
          shortcutKey(space, name),
        ),
      copy: (text) =>
        inBrowser((text) => {
          Cc['@mozilla.org/widget/clipboardhelper;1']
            ?.getService(Ci['nsIClipboardHelper'])
            .copyString(text);
        }, text),
      pasteImage: (address, png) =>
        inTab(
          address,
          async (png) => {
            const image = await (await fetch(png)).blob();
            const clipboardData = new DataTransfer();
            clipboardData.items.add(new File([image], 'image.png', { type: image.type }));
            const paste = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
            Object.defineProperty(paste, 'clipboardData', { value: clipboardData });
            document.activeElement?.dispatchEvent(paste);
          },
          png,
        ),
      tap: async (view, x, y, times) => {
        await settled(view);
        await mouse(
          view,
          x,
          y,
          Array.from({ length: times }, (_, i) => i + 1).flatMap((n): Gesture[] => [
            ['mousedown', n],
            ['mouseup', n],
          ]),
        );
      },
      hold: async (view, x, y, until) => {
        await settled(view);
        await mouse(view, x, y, [['mousedown', 1]]);
        try {
          await until();
        } finally {
          await mouse(view, x, y, [['mouseup', 1]]);
        }
      },
      strike: async (view, name, shift) => {
        await settled(view);
        await inBrowser(
          ({ key, shift }) => {
            const [window] = Services.wm.getEnumerator('navigator:browser');
            const input = Cc['@mozilla.org/text-input-processor;1']?.createInstance(
              Ci['nsITextInputProcessor'],
            );
            if (!window || !input?.beginInputTransactionForTests(window))
              throw new Error('clavier hors de portée');
            const shiftKey = { key: 'Shift', code: 'ShiftLeft', keyCode: 16 };
            const pressed = [...(shift ? [shiftKey] : []), key].map(
              (init) => new window.KeyboardEvent('', init),
            );
            for (const event of pressed) input.keydown(event);
            for (const event of pressed.reverse()) input.keyup(event);
          },
          { key: KEYS[name], shift },
        );
      },
      clickIcon: () =>
        inBrowser(() => {
          const [window] = Services.wm.getEnumerator('navigator:browser');
          const icon = window?.document.querySelector(
            '#extension_oldtown-browser-action .unified-extensions-item-action-button',
          );
          const box = icon?.getBoundingClientRect();
          if (!window || !box?.width) throw new Error('icône absente de la barre');
          const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
          for (const type of ['mousedown', 'mouseup'])
            window.synthesizeMouseEvent(type, x, y, { clickCount: 1 });
        }, null),
      closeSidebar: () =>
        inBrowser(() => {
          for (const window of Services.wm.getEnumerator('navigator:browser'))
            window.SidebarController.hide();
        }, null),
      inFrame: async (address, fn, arg) => {
        try {
          await goTo(address);
          await driver.switchTo().frame(0);
          return await run(fn, arg);
        } finally {
          await driver.switchTo().window(control);
        }
      },
      press: async (address, ...keys) => {
        try {
          await goTo(address);
          const [key = '', ...held] = keys
            .map((k) => (k === 'Control' && process.platform === 'darwin' ? 'Command' : k))
            .map((k) => (Key as unknown as Record<string, string>)[k.toUpperCase()] ?? k)
            .reverse();
          const actions = driver.actions();
          for (const k of held) actions.keyDown(k);
          actions.sendKeys(key);
          for (const k of held) actions.keyUp(k);
          await actions.perform();
        } finally {
          await driver.switchTo().window(control);
        }
      },
      menu: async (address, selector, item) => {
        await goTo(address);
        await driver
          .actions()
          .contextClick(driver.findElement({ css: selector }))
          .perform();
        await inBrowser(async (item) => {
          const until = async <T>(check: () => T | undefined): Promise<T> => {
            for (;;) {
              const found = check();
              if (found) return found;
              await new Promise((resolve) => Services.tm.dispatchToMainThread(resolve));
            }
          };
          const [window] = Services.wm.getEnumerator('navigator:browser');
          const context = window?.document.querySelector<Panel>('#contentAreaContextMenu');
          await until(() => context?.state === 'open');
          const root = await until(
            () => context?.querySelector<Menu>('menu[label*="OldTown"]') ?? undefined,
          );
          root.openMenu(true);
          const entry = await until(() =>
            [...root.querySelectorAll('menuitem')].find((m) => m.getAttribute('label') === item),
          );
          await until(() => root.menupopup.state === 'open');
          root.menupopup.activateItem(entry);
        }, item);
      },
      answer: async (accept) => {
        const press = () =>
          inBrowser((accept) => {
            for (const window of Services.wm.getEnumerator('navigator:browser')) {
              const prompt = [
                ...window.document.querySelectorAll<Prompt>('popupnotification'),
              ].find((p) => p.closest<Panel>('panel')?.state === 'open');
              if (!prompt) continue;
              window.focus();
              (accept ? prompt.button : prompt.secondaryButton).click();
              return true;
            }
            return false;
          }, accept);
        try {
          await eventually('demande de Firefox', press);
          await eventually('réponse prise en compte', async () => !(await press()));
        } finally {
          await driver.switchTo().window(control);
        }
      },
      stopBackground: () =>
        inBrowser(async (id) => {
          const extension = WebExtensionPolicy.getByID(id)?.extension;
          await extension?.terminateBackground({ ignoreDevToolsAttached: true });
        }, ID),
      backgroundStart: () =>
        run(async () => {
          const background = await chrome.runtime.getBackgroundPage();
          return background?.performance.timeOrigin ?? 0;
        }, null),
      close: () => driver.quit(),
    };
  } catch (e) {
    await driver.quit();
    throw e;
  }
}
