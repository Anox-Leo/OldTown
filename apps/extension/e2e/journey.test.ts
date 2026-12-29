import { readFileSync } from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Item } from '../src/shared/api';
import { eventually } from '../test/processes';
import { type Browser, family, launch } from './browser';
import { type Phone, TEXT, startPhone } from './phone';
import { Session } from './session';
import { type Site, startSite } from './site';

const NAME = 'Navigateur';
const chromium = family === 'chromium';

let browser: Browser;
let phone: Phone;
let site: Site;
let session: Session;
let telephone = '';

beforeAll(async () => {
  phone = await startPhone();
  site = await startSite();
  browser = await launch();
  session = new Session(browser);
});

afterAll(async () => {
  site?.close();
  await Promise.allSettled([browser?.close(), phone?.dispose()]);
});

async function filled(code: string): Promise<void> {
  await eventually(`code ${code} rempli`, async () => {
    const value = await browser.inPage(async (url) => {
      const tab = (await chrome.tabs.query({})).find((t) => t.url === url);
      const [read] = await chrome.scripting.executeScript({
        target: { tabId: tab?.id ?? 0 },
        func: () => document.querySelector('input')?.value,
      });
      return read?.result;
    }, site.at('code'));
    return value === code || undefined;
  });
}

describe(`parcours, ${family}`, () => {
  it('l’installation ouvre l’accueil', async () => {
    expect(await session.tab('welcome.html')).toBe('welcome.html');
  });

  it('se relie à un téléphone', async () => {
    const state = await session.pair(phone, NAME);
    expect(state.group?.members.map((m) => m.name).sort()).toEqual([NAME, 'telephone']);
    expect(state.relayAccess).toBe(true);
    telephone = state.group?.members.find((m) => m.name === 'telephone')?.device_id ?? '';
  });

  it('avertit d’un texte reçu quand on regarde les réglages', async () => {
    await session.showOwn('options.html');
    await phone.send(NAME, 'bonjour été');
    expect(await session.notified()).toMatchObject({ title: 'telephone', message: 'bonjour été' });
  });

  it('enregistre un fichier reçu sous son nom', async () => {
    await phone.sendFile(NAME, phone.samples.archive);
    const name = path.basename(phone.samples.archive);
    const item = await session.received((i) => i.file?.name === name && !!i.file.cached);
    expect((await session.notified()).message).toContain(`📎 ${name}`);
    await session.ask({ type: 'download-all', msgId: item.msgId });
    const saved = await session.downloaded(chromium ? name : name.replace('\u00a0', ' '));
    expect(saved.url).toMatch(/^blob:/);
    expect(readFileSync(saved.path)).toEqual(readFileSync(phone.samples.archive));
  });

  it('un lien reçu s’ouvre, onglets OldTown oubliés derrière', async () => {
    await session.show(site.at('travail'));
    await phone.send(NAME, site.at('lien'));
    expect(await session.tab(site.at('lien'))).toBe(site.at('lien'));
    expect(await browser.notifications()).toEqual([]);
    await session.closeTab(site.at('lien'));
  });

  it('un texte reçu ouvre la popup sur sa conversation', async () => {
    await session.show(site.at('travail'));
    await phone.send(NAME, 'pour la popup');
    expect(await session.conversationInPopup('pour la popup')).toBe(true);
    expect(await browser.notifications()).toEqual([]);
    await session.closePopup();
  });

  it('le clic sur la notification d’un lien l’ouvre', async () => {
    await session.showOwn('options.html');
    await phone.send(NAME, site.at('clic'));
    const { id, message } = await session.notified();
    expect(message).toBe(`${site.at('clic')}\nCliquer pour ouvrir`);
    await browser.clickNotification(id);
    expect(await session.tab(site.at('clic'))).toBe(site.at('clic'));
    await session.closeTab(site.at('clic'));
  });

  it('envoie un texte', async () => {
    const text = 'depuis le navigateur, été';
    await phone.receivedText(text, () => session.ask({ type: 'send', text, to: telephone }));
    await session.received((i) => i.body === text && i.pending === false);
  });

  it('un fichier déposé dans la conversation part', async () => {
    await session.showOwn('index.html');
    const drop = () =>
      session.dropInChat('envoi été.txt', 'data:text/plain,contenu%20%C3%A9t%C3%A9');
    const content = await phone.receivedFile('envoi été.txt', drop);
    expect(content.toString('utf8')).toBe('contenu été');
    const sent = await session.received((i) => !!i.outgoing && !!i.files && i.pending === false);
    expect(sent.files?.map((f) => f.name)).toEqual(['envoi été.txt']);
    await session.closeTab(`${browser.base}index.html`);
  });

  it('une image collée part ; un texte collé reste un texte', async () => {
    await session.showOwn('index.html');
    await session.openChat();
    const chat = `${browser.base}index.html`;
    const field = 'app-chat textarea';
    const composer = () =>
      browser.inTab(
        chat,
        (field) => ({
          text: document.querySelector<HTMLTextAreaElement>(field)?.value,
          files: document.querySelectorAll('app-chat .pend').length,
        }),
        field,
      );
    await browser.copy('collé depuis un mail');
    await browser.click(chat, field);
    await browser.press(chat, 'Control', 'v');
    await eventually('texte collé', async () => (await composer()).text === 'collé depuis un mail');
    expect((await composer()).files).toBe(0);
    await browser.press(chat, 'Control', 'a');
    await browser.press(chat, 'Delete');
    await browser.pasteImage(chat, `${browser.base}icons/icon-128.png`);
    await eventually('image collée', async () => (await composer()).files === 1);
    expect((await composer()).text).toBe('');
    const send = () => browser.click(chat, 'app-chat button[aria-label="Envoyer"]');
    const image = await phone.receivedFile('image.png', send);
    expect(image.subarray(1, 4).toString()).toBe('PNG');
    expect(image.readUInt32BE(16)).toBe(128);
    await session.closeTab(chat);
  });

  it('un fichier reçu se transfère, sans laisser de copie en clair', async () => {
    const content = Buffer.alloc(3 * 1024 * 1024 + 7, 'transfert');
    await phone.sendFile(NAME, phone.file('à transférer.bin', content));
    const item = await session.received((i) =>
      [i.file, ...(i.files ?? [])].some((f) => f?.name === 'à transférer.bin' && !!f.cached),
    );
    const note = 'transféré avec une note';
    const forward = () =>
      session.ask<void>({
        type: 'forward',
        items: [{ msgId: item.msgId }],
        to: [telephone],
        note,
      });
    const got = await phone.receivedFile('à transférer.bin', forward);
    expect(got.equals(content)).toBe(true);
    await session.received((i) => i.body === note && !!i.outgoing && i.pending === false);
    const left = await browser.inPage(async () => {
      const root = await navigator.storage.getDirectory();
      const outgoing = await root.getDirectoryHandle('outgoing');
      const copies = await outgoing.getDirectoryHandle('forward');
      const names: string[] = [];
      for await (const name of (copies as unknown as { keys(): AsyncIterable<string> }).keys())
        names.push(name);
      return names;
    }, null);
    expect(left).toEqual([]);
  });

  it('un code reçu est annoncé, puis rempli par le raccourci', async () => {
    await session.show(site.at('code'));
    await phone.sendCode(NAME, '482913', true);
    const { title, message, buttons } = await session.notified();
    expect(title).toBe('Code 482913');
    expect(message).toContain('Exemple (exemple.net)');
    expect(buttons).toEqual(chromium ? ['Remplir les codes d’office'] : []);
    await browser.command('fill-otp');
    await filled('482913');
  });

  it('un code non rempli propose de les remplir d’office', async () => {
    await phone.sendCode(NAME, '246801', true);
    const { id, message, buttons } = await session.notified();
    const offer = 'emplir les codes d’office';
    expect([message, ...buttons].join('\n')).toContain(offer);
    if (chromium) {
      expect(buttons).toEqual([`R${offer}`]);
      return;
    }
    await browser.clickNotification(id);
    const page = 'send.html?grant=otp';
    await session.agree(page, true);
    await session.closed(page);
  });

  it.skipIf(chromium)('accès donné, le clic remplit le code annoncé, pas le dernier', async () => {
    await session.show(site.at('code'));
    await phone.sendCode(NAME, '975310', true);
    const { id, message } = await session.notified();
    expect(message).toMatch(/Cliquer pour le remplir$/);
    await phone.sendCode(NAME, '333444', false);
    expect((await session.notified()).title).toBe('Code 333444');
    await browser.clickNotification(id);
    await filled('975310');
  });

  it('le raccourci envoie la page, après l’accord de Mozilla sur Firefox', async () => {
    await session.ask({ type: 'set-recipient', to: telephone });
    await session.show(site.at('page'));
    const sent = (i: { body: string; outgoing?: boolean }) =>
      i.body === site.at('page') && !!i.outgoing;
    await browser.command('send-page');
    if (!chromium) {
      const page = 'send.html?page=';
      await session.agree(page, false);
      const status = () =>
        browser.inTab(
          browser.base + page,
          () => document.querySelector('#status')?.textContent,
          null,
        );
      await eventually('refus dit', async () => (await status()) === 'Rien n’est parti.');
      expect((await session.ask<Item[]>({ type: 'history' })).some(sent)).toBe(false);
      await session.agree(page, true);
      await session.closed(page);
    }
    await session.received(sent);
  });

  it.skipIf(chromium).each([
    ['un lien', 'a', 'websiteContent', (i: Item) => i.body === site.at('cible')],
    ['une image', 'img', 'websiteContent', (i: Item) => i.file?.name === 'image.png'],
    ['la page', 'h1', 'browsingActivity', (i: Item) => i.body === site.at('menu')],
  ])('le clic droit envoie %s, après l’accord de Mozilla', async (_, selector, data, match) => {
    await browser.inPage(async () => {
      const data_collection = ['browsingActivity', 'websiteContent'];
      await chrome.permissions.remove({ data_collection } as chrome.permissions.Permissions);
    }, null);
    await session.show(site.at('menu'));
    const sent = (i: Item) => !!i.outgoing && match(i);
    const send = async (accept: boolean) => {
      await browser.menu(site.at('menu'), selector, 'telephone');
      await browser.answer(accept);
    };
    await send(false);
    expect((await session.notified()).message).toBe(
      'Rien n’est parti : l’envoi n’a pas été autorisé.',
    );
    expect((await session.ask<Item[]>({ type: 'history' })).some(sent)).toBe(false);
    await send(true);
    await session.received(sent);
    const granted = await browser.inPage(
      async () => (await chrome.permissions.getAll()) as { data_collection?: string[] },
      null,
    );
    expect(granted.data_collection).toContain(data);
    expect(granted.data_collection).not.toContain(
      data === 'websiteContent' ? 'browsingActivity' : 'websiteContent',
    );
  });

  it.skipIf(chromium)('envoi raté : le clic sur la notification le renvoie', async () => {
    const full = (fails: boolean) =>
      browser.inPage(async (fails) => {
        const page = (await chrome.runtime.getBackgroundPage()) as unknown as {
          chrome: typeof chrome;
          set?: typeof chrome.storage.local.set;
        };
        const { local } = page.chrome.storage;
        page.set ??= local.set;
        local.set = fails ? () => Promise.reject(new Error('disque plein')) : page.set;
      }, fails);
    await browser.copy('à renvoyer');
    await full(true);
    await browser.command('send-clipboard');
    const { id, message } = await session.notified();
    await full(false);
    expect(message).toMatch(/Cliquer pour réessayer$/);
    await phone.receivedText('à renvoyer', () => browser.clickNotification(id));
  });

  it('l’expéditeur non vérifié d’un code est signalé', async () => {
    await phone.sendCode(NAME, '135790', false);
    expect((await session.notified()).message).toContain('Expéditeur non vérifié');
  });

  it('l’arrière-plan arrêté repart et reprend les messages', async () => {
    await session.showOwn('options.html');
    const before = await browser.backgroundStart();
    await browser.stopBackground();
    await phone.send(NAME, 'pendant la veille');
    await session.ready();
    const { msgId } = await session.received((i) => i.body === 'pendant la veille');
    expect(await browser.backgroundStart()).toBeGreaterThan(before);
    await session.displayed(msgId);
    await browser.notifications();
  });

  it.runIf(chromium)('un fichier reçu s’ouvre à son adresse, texte accentué lisible', async () => {
    for (const file of [phone.samples.image, phone.samples.text]) {
      await session.showOwn('options.html');
      await phone.sendFile(NAME, file);
      const name = path.basename(file);
      const item = await session.received((i) => i.file?.name === name && !!i.file.cached);
      await browser.clickNotification((await session.notified()).id);
      const address = `f/${item.file?.blobId}/${encodeURIComponent(name)}`;
      expect(await session.tab(`f/${item.file?.blobId}`)).toBe(address);
      const shown = await browser.inTab(
        browser.base + address,
        () => ({
          type: document.contentType,
          width: document.images[0]?.naturalWidth ?? 0,
          text: document.body.innerText,
        }),
        null,
      );
      if (file === phone.samples.image) expect(shown).toMatchObject({ width: 128 });
      else expect(shown.text).toContain(TEXT);
      await session.closeTab(browser.base + address);
    }
  });

  it('popup ouverte sur une conversation : rien ne la remplace', async () => {
    const computer = await phone.pairComputer();
    await eventually('second appareil', async () =>
      (await session.state()).group?.members.some((m) => m.name === 'ordinateur'),
    );
    await browser.notifications();
    await session.show(site.at('travail'));
    await phone.send(NAME, 'du téléphone');
    await session.conversationInPopup('du téléphone');
    await computer.send(NAME, 'de l’ordinateur');
    await computer.send(NAME, site.at('ordinateur'));
    await session.received((i) => i.body === site.at('ordinateur'));
    expect(await session.conversationInPopup('du téléphone')).toBe(true);
    expect(await session.tabs()).not.toContain(site.at('ordinateur'));
    expect(await browser.notifications()).toEqual([]);
    await session.closePopup();
  });

  it('le raccourci envoie le presse-papiers, et dit s’il est vide', async () => {
    await session.showOwn('options.html');
    await session.ask({ type: 'set-recipient', to: telephone });
    await browser.copy('collé été');
    await browser.command('send-clipboard');
    await session.received((i) => i.body === 'collé été' && !!i.outgoing);
    await browser.copy(' ');
    await browser.command('send-clipboard');
    expect(await session.notified()).toMatchObject({ title: 'Rien à envoyer' });
  });

  it.runIf(chromium)('« Enregistrer sous » d’un fichier reçu repart d’une copie', async () => {
    const name = path.basename(phone.samples.text);
    const { file } = await session.received((i) => i.file?.name === name);
    const before = (await session.downloads()).length;
    await browser.inPage(
      (url) => void chrome.downloads.download({ url }).catch(() => undefined),
      `${browser.base}f/${file?.blobId}/${encodeURIComponent(name)}`,
    );
    const urls = await eventually('copie enregistrée', async () => {
      const all = await session.downloads();
      return all.length > before && all.every((url) => url.startsWith('blob:')) && all;
    });
    expect(urls).toHaveLength(before + 1);
  });

  it('les réglages ouvrent la page des raccourcis', async () => {
    await session.showOwn('options.html');
    await browser.inTab(
      `${browser.base}options.html`,
      () => {
        const buttons = [...document.querySelectorAll('button')];
        buttons.find((b) => /raccourci/i.test(b.innerText))?.click();
      },
      null,
    );
    const page = chromium ? 'chrome://extensions/shortcuts' : 'about:addons';
    expect(await browser.inTab(page, () => location.href, null)).toBe(page);
  });
});
