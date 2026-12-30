import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { launchChromium } from './chromium';
import { launchFirefox } from './firefox';

export type Family = 'chromium' | 'firefox';

export interface Shown {
  id: string;
  title: string;
  message: string;
  buttons: string[];
}

export type View = 'popup' | 'sidebar';

export const KEYS = {
  Enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
  Escape: { key: 'Escape', code: 'Escape', keyCode: 27, text: '' },
  Space: { key: ' ', code: 'Space', keyCode: 32, text: ' ' },
  Tab: { key: 'Tab', code: 'Tab', keyCode: 9, text: '' },
} as const;

export type KeyName = keyof typeof KEYS;

export interface Browser {
  readonly base: string;
  inPage<A, T>(fn: (arg: A) => T | Promise<T>, arg: A): Promise<T>;
  inTab<A, T>(address: string, fn: (arg: A) => T | Promise<T>, arg: A): Promise<T>;
  click(address: string, selector: string): Promise<void>;
  notifications(): Promise<Shown[]>;
  clickNotification(id: string): Promise<void>;
  command(name: string): Promise<void>;
  inFrame<A, T>(address: string, fn: (arg: A) => T | Promise<T>, arg: A): Promise<T>;
  press(address: string, ...keys: string[]): Promise<void>;
  menu(address: string, selector: string, item: string): Promise<void>;
  copy(text: string): Promise<void>;
  pasteImage(address: string, png: string): Promise<void>;
  tap(view: View, x: number, y: number, times: number): Promise<void>;
  hold(view: View, x: number, y: number, until: () => Promise<unknown>): Promise<void>;
  strike(view: View, key: KeyName, shift: boolean): Promise<void>;
  clickIcon(): Promise<void>;
  closeSidebar(): Promise<void>;
  answer(accept: boolean): Promise<void>;
  stopBackground(): Promise<void>;
  backgroundStart(): Promise<number>;
  close(): Promise<void>;
}

export interface Workspace {
  extension: string;
  downloads: string;
  profile: string;
}

export const CONTROL_PAGE = 'send.html';

function chosen(name = 'chromium'): Family {
  if (name === 'chromium' || name === 'firefox') return name;
  throw new Error(`E2E_BROWSER inconnu : ${name}`);
}

export const family: Family = chosen(process.env['E2E_BROWSER']);

const app = path.resolve(__dirname, '..');

function workspace(): Workspace & { dir: string } {
  const dir = mkdtempSync(path.join(tmpdir(), 'ot-e2e-'));
  const at = (name: string) => path.join(dir, name);
  const built = family === 'firefox' ? 'dist/firefox' : 'dist/extension';
  cpSync(path.join(app, built), at('extension'), { recursive: true });
  const file = path.join(at('extension'), 'manifest.json');
  const manifest = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  writeFileSync(file, JSON.stringify({ ...manifest, host_permissions: ['http://127.0.0.1/*'] }));
  return { dir, extension: at('extension'), downloads: at('downloads'), profile: at('profile') };
}

export async function launch(): Promise<Browser> {
  const { dir, ...space } = workspace();
  const clean = () => rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  try {
    const browser = await (family === 'firefox' ? launchFirefox : launchChromium)(space);
    return {
      ...browser,
      close: async () => {
        await browser.close();
        clean();
      },
    };
  } catch (e) {
    clean();
    throw e;
  }
}
