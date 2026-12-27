import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Builder } from 'selenium-webdriver';
import { Context, type Driver, Options, ServiceBuilder } from 'selenium-webdriver/firefox';

import { eventually } from '../test/processes';
import { type Browser, CONTROL_PAGE, type Shown, type Workspace } from './browser';

const ID = 'extension@oldtown';

interface Alert {
  name: string;
  title: string;
  text: string;
}

interface Listener {
  observe(subject: null, topic: string, data: string): void;
}

interface Window {
  document: Document;
  alerts?: Map<string, Listener>;
  shown?: Shown[];
}

declare const Ci: Record<string, unknown>;
declare const ChromeUtils: { generateQI(names: string[]): unknown };
declare const Components: {
  manager: { QueryInterface(iid: unknown): { registerFactory(...args: unknown[]): void } };
};
declare const Services: {
  uuid: { generateUUID(): unknown };
  wm: { getMostRecentWindow(type: string): Window };
};
declare const WebExtensionPolicy: {
  getByID(id: string): {
    mozExtensionHostname: string;
    extension: { terminateBackground(options: object): Promise<void> };
  } | null;
};

function recordAlerts(): void {
  const window = Services.wm.getMostRecentWindow('navigator:browser');
  const alerts = (window.alerts = new Map<string, Listener>());
  const shown: Shown[] = (window.shown = []);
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

  try {
    await inBrowser(recordAlerts, null);
    await driver.installAddon(space.extension, true);
    const host = await eventually('extension installée', () =>
      inBrowser((id) => WebExtensionPolicy.getByID(id)?.mozExtensionHostname, ID),
    );
    const base = `moz-extension://${host}/`;
    await driver.get(base + CONTROL_PAGE);
    const control = await driver.getWindowHandle();

    return {
      base,
      inPage: run,
      inTab: async (address, fn, arg) => {
        try {
          await eventually(`onglet ${address}`, async () => {
            for (const handle of await driver.getAllWindowHandles()) {
              await driver.switchTo().window(handle);
              if ((await driver.getCurrentUrl()).startsWith(address)) return true;
            }
            return undefined;
          });
          return await run(fn, arg);
        } finally {
          await driver.switchTo().window(control);
        }
      },
      notifications: () =>
        inBrowser(
          () => Services.wm.getMostRecentWindow('navigator:browser').shown?.splice(0) ?? [],
          null,
        ),
      clickNotification: (id) =>
        inBrowser((id) => {
          const window = Services.wm.getMostRecentWindow('navigator:browser');
          window.alerts?.get(id)?.observe(null, 'alertclickcallback', '');
        }, id),
      command: (name) =>
        inBrowser(
          (key) => {
            const { document } = Services.wm.getMostRecentWindow('navigator:browser');
            const shortcut = [...document.querySelectorAll('keyset[id*="oldtown"] key')].find(
              (k) => k.getAttribute('key') === key,
            );
            if (!shortcut) throw new Error(`raccourci absent : ${key}`);
            shortcut.dispatchEvent(new Event('command'));
          },
          shortcutKey(space, name),
        ),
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
