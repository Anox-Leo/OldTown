import { afterAll, beforeAll, expect, it } from 'vitest';

import { eventually } from '../test/processes';
import { type Browser, family, launch } from './browser';
import { type Phone, startPhone } from './phone';
import { Session } from './session';

const IDLE = Number(process.env['E2E_IDLE_SECONDS'] ?? 45) * 1000;

const withoutAlarm = !process.env['E2E_WITH_ALARM'];

let browser: Browser;
let phone: Phone;

beforeAll(async () => {
  phone = await startPhone();
  browser = await launch();
});

afterAll(async () => {
  await Promise.allSettled([browser?.close(), phone?.dispose()]);
});

let session: Session;

it('se relie', async () => {
  session = new Session(browser);
  await session.tab('welcome.html');
  await session.pair(phone, 'Navigateur');
  await session.closeTab(`${browser.base}welcome.html`);
});

it('arrêté, l’arrière-plan se réveille seul et montre le message', async () => {
  const received = () =>
    browser.inPage(async () => {
      const { seen = [] } = await chrome.storage.local.get<{ seen?: string[] }>('seen');
      return seen.length;
    }, null);
  const before = await received();
  await browser.stopBackground();
  await phone.send('Navigateur', 'pendant la veille');
  await eventually('réveil par l’alarme', async () => (await received()) > before, 70_000);
  await eventually('message montré', async () => {
    const notified = () => browser.inPage(async () => chrome.notifications.getAll(), null);
    return (await session.popup('pendant la veille')) || Object.keys(await notified()).length > 0;
  });
  await session.closePopup();
}, 100_000);

it(
  `${family} : la connexion tient sans activité ni alarme`,
  async () => {
    await session.ready();
    if (withoutAlarm) await browser.inPage(() => chrome.alarms.clearAll(), null);
    const before = await browser.backgroundStart();
    await new Promise((resolve) => setTimeout(resolve, IDLE));
    expect(await browser.backgroundStart()).toBe(before);
    expect((await session.state()).connection).toBe('online');
  },
  IDLE + 30_000,
);
