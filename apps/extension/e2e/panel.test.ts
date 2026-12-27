import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { eventually } from '../test/processes';
import { type Browser, family, launch } from './browser';
import { type Phone, startPhone } from './phone';
import { Session } from './session';
import { type Site, startSite } from './site';

const NAME = 'Navigateur';
const ZONE = 'Déposez un fichier ici';
const TROMBONE = 'app-chat .composer [aria-label="Joindre des fichiers"]';

let browser: Browser;
let phone: Phone;
let computer: Pick<Phone, 'send'>;
let site: Site;
let session: Session;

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

  it('le trombone de la popup l’ouvre sur la même conversation, prêt à recevoir', async () => {
    await phone.send(NAME, 'une photo ?');
    await session.conversationInPopup('une photo ?');
    await session.tap('popup', TROMBONE);
    await session.shows('sidebar', 'telephone', 'une photo ?', ZONE, 'Choisir un fichier');
    await session.gone('popup');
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

  it('dans le volet, « Choisir un fichier » reste sur place', async () => {
    await session.tap('sidebar', TROMBONE);
    await session.shows('sidebar', 'telephone');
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
