import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { eventually } from '../test/processes';
import { type Browser, family, launch } from './browser';
import { type Phone, startPhone } from './phone';
import { Session } from './session';
import { type Site, startSite } from './site';

const NAME = 'Navigateur';
const ZONE = 'ou le déposer ici';
const TROMBONE = 'app-chat .composer [aria-label="Joindre des fichiers"]';

let browser: Browser;
let phone: Phone;
let computer: Pick<Phone, 'send' | 'sendFile'>;
let site: Site;
let session: Session;

const chosen = () =>
  browser.inPage(() => {
    const [panel] = chrome.extension.getViews({ type: 'sidebar' as 'popup' });
    const picker = panel?.document.querySelector<HTMLInputElement>('input[type="file"]');
    if (!picker) throw new Error('champ de fichier absent');
    const before = Number(picker.dataset['clicks'] ?? 0);
    if (!picker.dataset['clicks']) {
      picker.dataset['clicks'] = '0';
      picker.addEventListener('click', (event) => {
        event.preventDefault();
        picker.dataset['clicks'] = String(Number(picker.dataset['clicks']) + 1);
      });
    }
    return before;
  }, null);

const head = async () => (await session.shown('sidebar'))?.split('\n')[1];

async function dropInPanel(name: string, content: string): Promise<void> {
  await browser.inPage(
    ({ name, content }) => {
      const [panel] = chrome.extension.getViews({ type: 'sidebar' as 'popup' });
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([content], name, { type: 'text/plain' }));
      const drop = new DragEvent('drop', { dataTransfer, bubbles: true });
      panel?.document.querySelector('app-chat .attach')?.dispatchEvent(drop);
    },
    { name, content },
  );
  await session.shows('sidebar', 'TXT');
  await session.tap('sidebar', 'app-chat [aria-label="Envoyer"]');
}

describe.runIf(family === 'firefox')('volet de Firefox', () => {
  beforeAll(async () => {
    [phone, site, browser] = await Promise.all([startPhone(), startSite(), launch()]);
    session = new Session(browser);
    await session.tab('welcome.html');
    await session.pair(phone, NAME);
    computer = await phone.pairComputer();
    await session.show(site.at('travail'));
  });

  afterAll(async () => {
    site?.close();
    await Promise.allSettled([browser?.close(), phone?.dispose()]);
  });

  it('ne s’ouvre pas à l’installation', async () => {
    expect(await session.shown('sidebar')).toBeUndefined();
  });

  it('la fin de l’installation ouvre les messages dans le volet', async () => {
    await browser.click(`${browser.base}welcome.html`, 'app-done .primary');
    await session.shows('sidebar', 'telephone');
    await browser.closeSidebar();
    await session.gone('sidebar');
  });

  it('l’icône ouvre le volet puis le ferme, même arrière-plan arrêté', async () => {
    await session.show(site.at('travail'));
    await browser.stopBackground();
    await browser.clickIcon();
    await session.shows('sidebar', 'telephone');
    expect(await session.shown('popup')).toBeUndefined();
    await browser.clickIcon();
    await session.gone('sidebar');
  });

  it('volet ouvert par l’icône : le trombone ouvre le sélecteur en un clic', async () => {
    await browser.clickIcon();
    await session.tapOn('sidebar', '.band-item', 'telephone');
    await eventually('conversation', async () => (await session.shown('sidebar'))?.startsWith('#'));
    const before = await chosen();
    await session.tap('sidebar', TROMBONE);
    await eventually('sélecteur demandé', async () => (await chosen()) === before + 1);
    expect(await session.shown('sidebar')).not.toContain(ZONE);
    await browser.clickIcon();
    await session.gone('sidebar');
  });

  it('le trombone de la popup l’ouvre sur la même conversation, prêt à recevoir', async () => {
    await phone.send(NAME, 'une photo ?');
    await session.conversationInPopup('une photo ?');
    await session.write('popup', 'voici le toit', 'icons/icon-128.png');
    await session.tap('popup', TROMBONE, 2);
    await session.shows('sidebar', 'telephone', 'une photo ?', ZONE, 'Choisir un fichier');
    await session.gone('popup');
  });

  it('un clic dans la zone ouvre le sélecteur, puis Entrée le rouvre', async () => {
    const before = await chosen();
    await session.tap('sidebar', 'app-chat .zone');
    await eventually('sélecteur demandé', async () => (await chosen()) === before + 1);
    await session.strike('sidebar', 'Enter');
    await eventually('sélecteur redemandé', async () => (await chosen()) === before + 2);
  });

  it('ce qui était écrit et joint dans la popup suit, et part du volet', async () => {
    await eventually('brouillon repris', async () => (await session.composer('sidebar')).files);
    expect(await session.composer('sidebar')).toEqual({ text: 'voici le toit', files: 1 });
    const send = () => session.tap('sidebar', 'app-chat [aria-label="Envoyer"]');
    const image = await phone.receivedFile('toit.png', send);
    expect(image.subarray(1, 4).toString()).toBe('PNG');
    expect(image.readUInt32BE(16)).toBe(128);
    await session.received((i) => !!i.outgoing && JSON.stringify(i).includes('voici le toit'));
  });

  it('un fichier déposé dans le volet part, et la zone disparaît', async () => {
    const drop = () => dropInPanel('envoi été.txt', 'contenu été');
    expect((await phone.receivedFile('envoi été.txt', drop)).toString('utf8')).toBe('contenu été');
    expect(await session.shown('sidebar')).not.toContain(ZONE);
  });

  it('sur cette conversation : un lien s’ouvre', async () => {
    await phone.send(NAME, site.at('lien'));
    expect(await session.tab(site.at('lien'))).toBe(site.at('lien'));
    await session.shows('sidebar', site.at('lien'));
    expect(await browser.notifications()).toEqual([]);
    await session.closeTab(site.at('lien'));
  });

  it('sur cette conversation : un texte s’affiche, rien d’autre ne bouge', async () => {
    await session.show(site.at('travail'));
    await phone.send(NAME, 'lu dans le volet');
    await session.shows('sidebar', 'telephone', 'lu dans le volet');
  });

  it('sur cette conversation : un code n’est pas annoncé', async () => {
    await phone.sendCode(NAME, '112233', true);
    await session.shows('sidebar', 'telephone', '112233');
    expect(await browser.notifications()).toEqual([]);
  });

  it('sur une autre : une image est annoncée, sans onglet', async () => {
    const before = await session.tabs();
    await computer.sendFile(NAME, phone.samples.image);
    expect((await session.notified()).title).toBe('ordinateur');
    expect(await session.tabs()).toEqual(before);
  });

  it('sur une autre : un texte est annoncé, lui seul, et le volet reste où il est', async () => {
    const before = (await session.shown('sidebar'))?.split('\n')[0];
    await computer.send(NAME, 'depuis l’ordinateur');
    expect(await session.notified()).toMatchObject({
      title: 'ordinateur',
      message: 'depuis l’ordinateur',
    });
    expect(await session.shown('popup')).toBeUndefined();
    const after = await session.shown('sidebar');
    expect(after?.split('\n')[0]).toBe(before);
    expect(after).not.toContain('depuis l’ordinateur');
  });

  it('sur une autre : un lien s’ouvre', async () => {
    await computer.send(NAME, site.at('autre'));
    expect(await session.tab(site.at('autre'))).toBe(site.at('autre'));
    expect(await browser.notifications()).toEqual([]);
    await session.closeTab(site.at('autre'));
  });

  it('réglages regardés, volet ouvert : un lien est annoncé, pas ouvert', async () => {
    await session.showOwn('options.html');
    await computer.send(NAME, site.at('annonce'));
    expect((await session.notified()).message).toContain(site.at('annonce'));
    expect(await session.tabs()).not.toContain(site.at('annonce'));
    await session.show(site.at('travail'));
  });

  it('dans le volet, le trombone ouvre le sélecteur de fichiers', async () => {
    const before = await chosen();
    await session.tap('sidebar', TROMBONE);
    await eventually('sélecteur demandé', async () => (await chosen()) === before + 1);
    expect(await head()).toContain('telephone');
  });

  it('le trombone d’une autre conversation garde ce qui s’écrit dans le volet', async () => {
    await session.write('sidebar', 'pour le téléphone', 'icons/icon-48.png');
    await session.openPopup();
    await session.shows('popup', 'ordinateur');
    const [index] = await browser.inPage(() => {
      const [popup] = chrome.extension.getViews({ type: 'popup' });
      const names = [...(popup?.document.querySelectorAll('.band-item') ?? [])];
      return [names.findIndex((e) => e.textContent?.includes('ordinateur'))];
    }, null);
    await session.tap('popup', `.band li:nth-child(${Number(index) + 1}) .band-item`);
    await session.shows('popup', 'autre');
    await session.tap('popup', TROMBONE);
    await session.shows('sidebar', site.at('autre'), ZONE);
    expect(await session.composer('sidebar')).toEqual({ text: '', files: 0 });
    await session.tap('sidebar', 'app-chat [aria-label="Retour"]');
    await phone.send(NAME, 'alors ?');
    await session.notified();
    await browser.inPage(() => {
      const [panel] = chrome.extension.getViews({ type: 'sidebar' as 'popup' });
      const items = [...(panel?.document.querySelectorAll<HTMLElement>('.band-item') ?? [])];
      items.find((e) => e.textContent?.includes('telephone'))?.click();
    }, null);
    await session.shows('sidebar', 'telephone', 'alors ?');
    expect(await session.composer('sidebar')).toEqual({ text: 'pour le téléphone', files: 1 });
  });

  it('l’arrière-plan redémarré sait encore ce que le volet montre', async () => {
    await browser.stopBackground();
    await eventually('volet relié', async () => (await session.state()).connection === 'online');
    await phone.send(NAME, 'après le réveil');
    await session.shows('sidebar', 'après le réveil');
    await computer.send(NAME, 'autre après le réveil');
    expect((await session.notified()).message).toBe('autre après le réveil');
  });

  it('volet fermé : un texte ouvre de nouveau la popup', async () => {
    await browser.closeSidebar();
    await session.gone('sidebar');
    await phone.send(NAME, 'pour la popup');
    expect(await session.conversationInPopup('pour la popup')).toBe(true);
    await session.closePopup();
  });
});
