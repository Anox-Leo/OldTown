import { randomBytes } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Item, filesOf, inChannel, userChannel } from '../src/shared/api';
import { eventually } from '../test/processes';
import { type Browser, family, launch } from './browser';
import { type Correspondent, type Ear, OWNER, type Phone, startPhone } from './phone';
import { Session } from './session';
import { type Site, startSite } from './site';

const NAME = 'Navigateur';
const chromium = family === 'chromium';
const FORWARD = 'app-selection-bar [aria-label="Transférer"]';
const REMOVE = 'app-selection-bar [aria-label="Supprimer"]';
const QUIT = 'app-selection-bar [aria-label="Quitter la sélection"]';

let browser: Browser;
let phone: Phone;
let computer: Correspondent;
let bob: Correspondent;
let site: Site;
let session: Session;
let telephone = '';
let toBob = '';

beforeAll(async () => {
  [phone, site] = await Promise.all([startPhone(), startSite()]);
  bob = await phone.invite('Bob');
  browser = await launch();
  session = new Session(browser);
  await session.tab('welcome.html');
  await session.pair(phone, NAME);
  computer = await phone.pairComputer();
  await eventually('annuaire et appareils', async () => {
    const { group, people, me } = await session.state();
    telephone = group?.members.find((m) => m.name === 'telephone')?.device_id ?? '';
    const user = people.find((p) => p.name === 'Bob')?.user;
    toBob = user ? userChannel(user) : '';
    const mine = people.find((p) => p.user === me)?.devices ?? [];
    return telephone !== '' && toBob !== '' && group?.members.length === 3 && mine.length === 3;
  });
  const { group } = await session.state();
  for (const { device_id: device } of group?.members.filter((m) => m.name !== NAME) ?? [])
    await session.ask({
      type: 'update-device',
      device,
      settings: device === telephone ? { kind: 'phone', default: true } : { kind: 'desktop' },
    });
  await session.show(site.at('travail'));
  await session.closeTab(`${browser.base}welcome.html`);
}, 120_000);

afterAll(async () => {
  site?.close();
  await Promise.allSettled([browser?.close(), phone?.dispose()]);
});

interface Hearing {
  ear: Ear;
  channel: string;
  from: number;
}

const bubble = (item: Item) => `[data-row="${item.msgId}"] .bubble`;

const received = (text: string) => session.received((i) => i.body === text && !i.outgoing);

async function fileFrom(from: Correspondent, to: string, name: string, content: Buffer) {
  await from.sendFile(to, phone.file(name, content));
  return session.received((i) => !i.outgoing && filesOf(i).some((f) => f.name === name));
}

const cached = (item: Item) =>
  session.received((i) => i.msgId === item.msgId && filesOf(i).every((f) => !!f.cached));

async function textFrom(from: Correspondent, to: string, text: string): Promise<Item> {
  await from.send(to, text);
  return received(text);
}

async function sentTo(channel: string, text: string): Promise<Item> {
  await session.ask({ type: 'send', text, to: channel });
  return session.received((i) => i.body === text && !!i.outgoing && !i.pending);
}

async function heard({ ear, from }: Hearing, expected: string[][]): Promise<void> {
  const now = () => ear.heard().slice(from);
  await eventually('messages reçus', () => now().length >= expected.length, 30_000).catch(
    () => undefined,
  );
  expect(now()).toEqual(expected);
}

const sameFile = ({ ear }: Hearing, name: string, content: Buffer) =>
  eventually(`${name}, octet pour octet`, () => ear.file(name)?.equals(content));

const nothingLeft = () =>
  eventually('transfert terminé', async () => {
    const { transfers, pendingSends } = await session.state();
    return transfers.length === 0 && pendingSends === 0 && !(await session.forwarding());
  });

async function hearing(
  channels: string[],
  act: (...hearings: Hearing[]) => Promise<void>,
): Promise<void> {
  const hearings: Hearing[] = [];
  try {
    for (const channel of channels) {
      const ear = await (channel === toBob ? bob : phone).listen();
      const hearing = { ear, channel, from: 0 };
      hearings.push(hearing);
      const start = randomBytes(8).toString('hex');
      await session.ask({ type: 'send', text: start, to: channel });
      hearing.from = await eventually('écoute à jour', () => {
        const at = ear.heard().findIndex((parts) => parts.includes(start));
        return at < 0 ? undefined : at + 1;
      });
    }
    await act(...hearings);
  } finally {
    for (const { ear } of hearings) ear.stop();
  }
}

async function onlyOnce(expected: string[][], ...hearings: Hearing[]): Promise<void> {
  await nothingLeft();
  for (const { channel } of hearings) await session.ask({ type: 'send', text: 'fin', to: channel });
  for (const hearing of hearings) await heard(hearing, [...expected, ['fin']]);
}

describe(`sélection, ${family}`, () => {
  let link: Item;
  let archive: Item;
  let mine: Item;

  beforeAll(async () => {
    link = await textFrom(bob, OWNER, site.at('lien'));
    archive = await fileFrom(bob, OWNER, 'plans.zip', randomBytes(3000));
    mine = await sentTo(toBob, 'Bien reçu !');
    await session.openPopupOn('Bob');
  }, 60_000);

  it('l’appui long coche un lien sans l’ouvrir, un clic coche alors un fichier', async () => {
    const tabs = await session.tabs();
    await session.hold('popup', bubble(link), () => session.selected('popup', link.msgId));
    await session.selected('popup', link.msgId);
    await session.tap('popup', bubble(archive));
    await session.selected('popup', link.msgId, archive.msgId);
    await session.tap('popup', bubble(link));
    await session.selected('popup', archive.msgId);
    await session.tap('popup', QUIT);
    await session.selected('popup');
    expect(await session.tabs()).toEqual(tabs);
    expect(await session.downloads()).toEqual([]);
    await session.tap('popup', bubble(link));
    expect(await session.tab(site.at('lien'))).toBe(site.at('lien'));
    expect(await session.tabs()).toHaveLength(tabs.length + 1);
    await session.closeTab(site.at('lien'));
  });

  it('entrée par la case, puis tout au clavier : cocher, barre, modal, sortie', async () => {
    await session.show(site.at('travail'));
    await session.openPopupOn('Bob');
    const box = (item: Item) => `[data-row="${item.msgId}"] [role="checkbox"]`;
    await session.pick('popup', mine);
    await session.reach('popup', box(link), 'backward');
    await session.strike('popup', 'Space');
    await session.selected('popup', link.msgId, mine.msgId);
    await session.reach('popup', REMOVE, 'backward');
    await session.strike('popup', 'Enter');
    expect(await session.modal('popup')).toEqual({
      title: 'Supprimer 2 messages ?',
      choices: ['Annuler', 'Pour moi'],
    });
    await eventually('focus dans le modal', async () =>
      ['Annuler', 'Pour moi'].includes((await session.selecting('popup'))?.focus ?? ''),
    );
    await session.reach('popup', 'dialog button:first-child', 'forward');
    await session.strike('popup', 'Enter');
    await session.modalClosed('popup');
    await session.selected('popup', link.msgId, mine.msgId);
    await session.reach('popup', QUIT, 'backward');
    await session.strike('popup', 'Enter');
    expect((await session.selected('popup')).focus).toBe(link.msgId);
  });

  it('« Pour tous » n’est proposé que pour mes messages à une personne', async () => {
    const choices = async (name: string, ...items: Item[]) => {
      await session.openPopupOn(name);
      await session.pick('popup', ...items);
      await session.tap('popup', REMOVE);
      const modal = await session.modal('popup');
      await session.tap('popup', 'dialog button:first-child');
      await session.modalClosed('popup');
      return modal;
    };
    const title = 'Supprimer ce message ?';
    expect(await choices('Bob', mine)).toEqual({
      title,
      choices: ['Annuler', 'Pour moi', 'Pour tous'],
    });
    expect(await choices('Bob', link)).toEqual({ title, choices: ['Annuler', 'Pour moi'] });
    const own = await sentTo(telephone, 'entre mes appareils');
    expect(await choices('telephone', own)).toEqual({ title, choices: ['Annuler', 'Supprimer'] });
  });

  it.runIf(chromium)('Échap ferme le modal, puis la sélection, puis la popup', async () => {
    await session.openPopupOn('Bob');
    await session.pick('popup', mine);
    await session.tap('popup', REMOVE);
    await session.modal('popup');
    await session.strike('popup', 'Escape');
    await session.modalClosed('popup');
    await session.selected('popup', mine.msgId);
    await session.strike('popup', 'Escape');
    await session.selected('popup');
    await session.pick('popup', mine);
    await session.tap('popup', FORWARD);
    await session.shows('popup', 'Transférer', 'Mes appareils');
    await session.strike('popup', 'Escape');
    await session.selected('popup', mine.msgId);
    await session.strike('popup', 'Escape');
    await session.selected('popup');
    await session.strike('popup', 'Escape');
    await session.gone('popup');
  });

  it.skipIf(chromium)('Firefox ferme sa popup sur Échap, sans le dire à la page', async () => {
    await session.openPopupOn('Bob');
    await session.pick('popup', mine);
    await browser.inPage(() => {
      const [popup] = chrome.extension.getViews({ type: 'popup' });
      document.title = '';
      popup?.addEventListener('keydown', (e) => (document.title += `${e.key} `), true);
    }, null);
    await session.strike('popup', 'Tab');
    const keys = () => browser.inPage(() => document.title.trim(), null);
    await eventually('Tab vu par la page', async () => (await keys()) === 'Tab');
    await session.strike('popup', 'Escape');
    await session.gone('popup');
    expect(await keys()).toBe('Tab');
  });

  it.skipIf(chromium)('dans le volet, Échap ferme le modal, puis la sélection', async () => {
    await session.openPopupOn('Bob');
    await session.tap('popup', 'app-chat .composer [aria-label="Joindre des fichiers"]');
    await session.shows('sidebar', 'Bob', 'Bien reçu !');
    await session.gone('popup');
    await session.pick('sidebar', mine);
    await session.tap('sidebar', REMOVE);
    await session.modal('sidebar');
    await session.strike('sidebar', 'Escape');
    await session.modalClosed('sidebar');
    await session.selected('sidebar', mine.msgId);
    await session.strike('sidebar', 'Escape');
    await session.selected('sidebar');
    await session.strike('sidebar', 'Escape');
    await session.shows('sidebar', 'Bob', 'Bien reçu !');
    await browser.closeSidebar();
    await session.gone('sidebar');
  });
});

describe(`transfert, ${family}`, () => {
  const content = randomBytes(3 * 1024 * 1024 + 7);
  let text: Item;
  let file: Item;

  beforeAll(async () => {
    await session.show(site.at('travail'));
    text = await textFrom(computer, NAME, 'Voici les plans, été compris.');
    file = await cached(await fileFrom(computer, NAME, 'plans été.bin', content));
  }, 60_000);

  const parts = (note: string) => [[text.body], ['plans été.bin'], [note]];

  it('un texte et un fichier partent vers deux destinataires, avec une note', async () => {
    await hearing([toBob, telephone], async (...both) => {
      await session.openPopupOn('ordinateur');
      await session.pick('popup', file, text);
      await session.forward('popup', 'Qu’en penses-tu ?', 'Bob', 'telephone');
      await session.shows('popup', 'Transféré à 2 conversations', 'ordinateur');
      expect((await session.selecting('popup'))?.count).toBe(0);
      await onlyOnce(parts('Qu’en penses-tu ?'), ...both);
      for (const who of both) await sameFile(who, 'plans été.bin', content);
      expect(await session.forwardCopies()).toEqual([]);
    });
  });

  it('popup fermée pendant le dépôt : tout arrive, sans copie en clair', async () => {
    await hearing([toBob, telephone], async (...both) => {
      await session.openPopupOn('ordinateur');
      await session.pick('popup', text, file);
      await phone.relayFrozen(async () => {
        await session.forward('popup', 'popup fermée', 'Bob', 'telephone');
        await session.shows('popup', 'Transféré à 2 conversations');
        await session.closePopup();
        await session.gone('popup');
        expect((await session.state()).transfers.map((t) => t.channel)).toEqual([toBob, telephone]);
        await eventually('copie en cours', async () => (await session.forwardCopies()).length > 0);
      });
      await onlyOnce(parts('popup fermée'), ...both);
      for (const who of both) await sameFile(who, 'plans été.bin', content);
      expect(await session.shown('popup')).toBeUndefined();
      expect(await session.forwardCopies()).toEqual([]);
    });
  });

  it('arrière-plan arrêté au milieu : tout arrive une seule fois au réveil', async () => {
    await hearing([toBob, telephone], async (...both) => {
      await session.openPopupOn('ordinateur');
      await session.pick('popup', text, file);
      const started = await browser.backgroundStart();
      await phone.relayFrozen(async () => {
        await session.forward('popup', 'après le réveil', 'Bob', 'telephone');
        await session.shows('popup', 'Transféré à 2 conversations');
        await session.closePopup();
        await session.gone('popup');
        await eventually('copie en cours', async () => (await session.forwardCopies()).length > 0);
        await browser.stopBackground();
      });
      await session.ready();
      expect(await browser.backgroundStart()).toBeGreaterThan(started);
      await onlyOnce(parts('après le réveil'), ...both);
      for (const who of both) await sameFile(who, 'plans été.bin', content);
      expect(await session.forwardCopies()).toEqual([]);
    });
  });

  it('un fichier expiré : le texte part, l’échec reste chez le destinataire', async () => {
    const said = await textFrom(bob, OWNER, 'La photo du toit arrive.');
    const photo = await fileFrom(bob, OWNER, 'toit.bin', randomBytes(5000));
    const [{ blobId, cached } = { blobId: '', cached: undefined }] = filesOf(photo);
    expect(cached).toBeUndefined();
    phone.expire(blobId);
    await hearing([telephone], async (there) => {
      await session.openPopupOn('Bob');
      await session.pick('popup', said, photo);
      await session.forward('popup', '', 'telephone');
      await session.shows('popup', 'Transféré à telephone');
      const failed = await eventually('échec', async () => {
        const { transfers } = await session.state();
        return transfers.every((t) => t.errorKind) && transfers.length > 0 && transfers;
      });
      expect(failed).toMatchObject([
        { name: 'toit.bin', channel: telephone, errorKind: 'file_expired' },
      ]);
      const errors = () =>
        browser.inPage(() => {
          const [popup] = chrome.extension.getViews({ type: 'popup' });
          const shown = popup?.document.querySelectorAll<HTMLElement>('app-error-state') ?? [];
          return [...shown].map((e) => e.querySelector('.msg')?.textContent);
        }, null);
      expect(await errors()).toEqual([]);
      await session.openPopupOn('telephone');
      await session.shows('popup', said.body, 'toit.bin', 'Fichier expiré');
      expect(await errors()).toEqual(['Fichier expiré']);
      await session.tap('popup', 'app-error-state [aria-label="Fermer"]');
      await nothingLeft();
      await eventually('échec retiré', async () => (await errors()).length === 0);
      await onlyOnce([[said.body]], there);
    });
    const { device } = await session.state();
    const there = (await session.ask<Item[]>({ type: 'history' })).filter((i) =>
      inChannel(i, telephone, device?.id),
    );
    expect(there.flatMap(filesOf).map((f) => f.name)).not.toContain('toit.bin');
  });

  it('un envoi sans copie ici ne se transfère pas, et le dit', async () => {
    await session.openPopupOn('Bob');
    await session.drop('popup', 'notes.bin', 'des notes', 'application/octet-stream');
    await session.tap('popup', 'app-chat .composer [aria-label="Envoyer"]');
    const sent = await session.received(
      (i) => !!i.outgoing && !i.pending && filesOf(i).some((f) => f.name === 'notes.bin'),
    );
    await session.pick('popup', sent);
    const disabled = await browser.inPage((selector) => {
      const [popup] = chrome.extension.getViews({ type: 'popup' });
      return popup?.document.querySelector(selector)?.getAttribute('aria-disabled');
    }, FORWARD);
    expect(disabled).toBe('true');
    await session.tap('popup', FORWARD);
    await session.shows('popup', "Ce fichier n'est plus disponible.");
    await session.selected('popup', sent.msgId);
    expect((await session.state()).transfers).toEqual([]);
    await session.closePopup();
  });
});

describe(`réponse, ${family}`, () => {
  const PAPERCLIP = 'app-chat .composer [aria-label="Joindre des fichiers"]';
  let asked: Item;

  beforeAll(async () => {
    await session.show(site.at('travail'));
    asked = await textFrom(bob, OWNER, 'On part à 8 h ?');
    await eventually(
      'une seconde plus tard',
      () => Date.now() - Date.parse(asked.createdAt) > 1000,
    );
    for (let i = 1; i <= 5; i++) await sentTo(toBob, `Étape ${i}\n\nun détour\n\npar le lac`);
  }, 60_000);

  const quote = () => ({ msgId: asked.msgId, from: asked.from, excerpt: asked.body });

  it('la réponse porte la citation, qui mène au message ; un appareil sans citations reçoit le texte seul', async () => {
    await hearing([toBob], async (there) => {
      await session.openPopupOn('Bob');
      await session.replyTo('popup', asked);
      const bar = { author: 'Bob', text: asked.body, linked: false };
      expect(await session.quoted('popup', 'app-reply-bar')).toEqual(bar);
      expect((await session.selecting('popup'))?.focus).toBe('Message');
      await session.tap('popup', '[aria-label="Annuler la réponse"]');
      await eventually('réponse annulée', async () =>
        (await session.quoted('popup', 'app-reply-bar')) ? undefined : true,
      );
      await session.post('popup', 'Sans citation');
      const plain = await session.received((i) => i.body === 'Sans citation' && !i.pending);
      expect(plain.reply).toBeUndefined();

      await session.replyTo('popup', asked);
      await session.post('popup', 'Oui, devant la gare.');
      const sent = await session.received((i) => i.body === 'Oui, devant la gare.' && !i.pending);
      expect(sent.reply).toEqual(quote());
      expect(await session.quoted('popup', 'app-reply-bar')).toBeUndefined();
      expect(await session.quoted('popup', `${bubble(sent)} app-quote`)).toEqual({
        ...bar,
        linked: true,
      });

      await session.openPopupOn('Bob');
      const row = async () => (await session.rows('popup')).find((r) => r.id === asked.msgId);
      await eventually('bas de la conversation', async () => (await row())?.visible === false);
      expect(await row()).toMatchObject({ found: false });
      await session.tap('popup', `${bubble(sent)} app-quote button`);
      await eventually('message cité teinté', async () => (await row())?.found);
      await eventually('message cité visible', async () => (await row())?.visible);
      await eventually('teinte passée', async () => !(await row())?.found);

      await onlyOnce([['Sans citation'], ['Oui, devant la gare.']], there);
      expect(there.ear.raw()).not.toContain(asked.body);
    });
  });

  it.skipIf(chromium)('une réponse suit dans le volet, et part avec le fichier', async () => {
    await hearing([toBob], async (there) => {
      await session.openPopupOn('Bob');
      await session.replyTo('popup', asked);
      await session.tap('popup', PAPERCLIP);
      await session.shows('sidebar', 'Choisir un fichier', 'ou le déposer ici');
      await session.gone('popup');
      const bar = await eventually('réponse reprise', () =>
        session.quoted('sidebar', 'app-reply-bar'),
      );
      expect(bar).toEqual({ author: 'Bob', text: asked.body, linked: false });
      await session.drop('sidebar', 'trajet.txt', 'par le lac', 'text/plain');
      await session.post('sidebar', 'Voici le trajet');
      const sent = await session.received((i) => i.body === 'Voici le trajet' && !i.pending);
      expect(sent.reply).toEqual(quote());
      expect(filesOf(sent).map((f) => f.name)).toEqual(['trajet.txt']);
      expect(await session.quoted('sidebar', 'app-reply-bar')).toBeUndefined();
      expect(await session.quoted('sidebar', `${bubble(sent)} app-quote`)).toMatchObject({
        text: asked.body,
      });
      await onlyOnce([['trajet.txt', 'Voici le trajet']], there);
      await sameFile(there, 'trajet.txt', Buffer.from('par le lac'));
      expect(there.ear.raw()).not.toContain(asked.body);
    });
    await browser.closeSidebar();
    await session.gone('sidebar');
  });
});

describe(`suppression, ${family}`, () => {
  const history = async (on = session) =>
    (await on.ask<Item[]>({ type: 'history' })).map((i) => i.msgId);
  const shownIn = async (view: 'popup') => (await session.rows(view)).map((r) => r.id);

  async function erased(...items: Item[]): Promise<void> {
    const ids = items.map((i) => i.msgId);
    const none = (list: string[]) => ids.every((id) => !list.includes(id));
    await eventually('retiré de la conversation', async () => none(await shownIn('popup')));
    expect(none(await history())).toBe(true);
    const blobs = items.flatMap(filesOf).map((f) => f.blobId);
    const kept = await session.stored('cache');
    expect(kept.filter((name) => blobs.includes(name))).toEqual([]);
  }

  it('pour moi, un texte et un fichier d’un de mes appareils : plus rien ici', async () => {
    const gone = await textFrom(computer, NAME, 'Brouillon à jeter');
    const file = await cached(await fileFrom(computer, NAME, 'jeter.bin', randomBytes(4000)));
    const left = await textFrom(computer, NAME, 'À garder');
    expect(await session.stored('cache')).toContain(filesOf(file)[0]?.blobId);
    await session.openPopupOn('ordinateur');
    await session.remove('popup', 'Supprimer', gone, file);
    await erased(gone, file);
    expect(await shownIn('popup')).toContain(left.msgId);
  });

  it('pour moi, un texte et un fichier de Bob : Bob n’en sait rien', async () => {
    const gone = await textFrom(bob, OWNER, 'Oublie ce message');
    const received = await fileFrom(bob, OWNER, 'oublier.bin', randomBytes(4000));
    const blobId = filesOf(received)[0]?.blobId ?? '';
    await session.ask({ type: 'retry-download', msgId: received.msgId, blobId });
    const file = await cached(received);
    expect(await session.stored('cache')).toContain(blobId);
    await hearing([toBob], async (there) => {
      await session.openPopupOn('Bob');
      await session.remove('popup', 'Pour moi', gone, file);
      await erased(gone, file);
      await onlyOnce([], there);
    });
  });

  it('une suppression retire aussi la notification', async () => {
    await session.closePopup();
    await session.gone('popup');
    await session.showOwn('options.html');
    await browser.notifications();
    const { msgId } = await textFrom(computer, NAME, 'Annoncé puis supprimé');
    await session.displayed(msgId);
    await session.ask({ type: 'delete', ids: [msgId], everyone: false, channel: telephone });
    await session.cleared(msgId);
    expect(await history()).not.toContain(msgId);
    await session.show(site.at('travail'));
  });

  it('pour tous, vers une personne pas à jour : rien n’est effacé, et c’est dit', async () => {
    const mine = await sentTo(toBob, 'À reprendre');
    await hearing([toBob], async (there) => {
      await session.openPopupOn('Bob');
      await session.remove('popup', 'Pour tous', mine);
      await session.shows('popup', "Bob doit d'abord mettre OldTown à jour.");
      expect(await shownIn('popup')).toContain(mine.msgId);
      expect(await history()).toContain(mine.msgId);
      expect((await session.state()).deleting ?? []).toEqual([]);
      await onlyOnce([], there);
    });
  });

  it.runIf(chromium)(
    'pour tous, entre deux navigateurs : disparu des deux côtés, notification comprise',
    async () => {
      const other = await launch();
      try {
        const his = new Session(other);
        await his.tab('welcome.html');
        await his.pair(phone, 'Navigateur de Bob', bob);
        const toMe = await eventually('Bob me connaît', async () => {
          const me = (await his.state()).people.find((p) => p.name === OWNER);
          return me && userChannel(me.user);
        });
        await eventually('son navigateur est dans mon annuaire', async () => {
          const { people } = await session.state();
          const devices = people.find((p) => p.name === 'Bob')?.devices ?? [];
          return devices.some((d) => d.name === 'Navigateur de Bob' && d.up_to_date);
        });
        const { device } = await his.state();
        const settings = { kind: 'laptop', default: true } as const;
        await his.ask({ type: 'update-device', device: device?.id ?? '', settings });
        await eventually('appareil principal de Bob', async () => {
          const { people, me } = await his.state();
          const devices = people.find((p) => p.user === me)?.devices ?? [];
          return devices.some((d) => d.device_id === device?.id && d.default);
        });
        await his.showOwn('options.html');
        await other.notifications();

        const { msgId, from, body } = await sentTo(toBob, 'Rendez-vous annulé');
        await his.received((i) => i.msgId === msgId);
        await his.displayed(msgId);
        const reply = { msgId, from, excerpt: body };
        await his.ask({ type: 'send', text: 'Ah bon ?', to: toMe, reply });
        const answer = await received('Ah bon ?');
        expect(answer.reply).toEqual(reply);

        await session.openPopupOn('Bob');
        const quote = () => session.quoted('popup', `${bubble(answer)} app-quote`);
        expect(await quote()).toEqual({ author: 'Vous', text: body, linked: true });
        const mine = await session.received((i) => i.msgId === msgId);
        await session.remove('popup', 'Pour tous', mine);
        await erased(mine);
        expect(await quote()).toEqual({ author: 'Vous', text: 'Message supprimé', linked: false });

        await eventually('disparu chez Bob', async () => !(await history(his)).includes(msgId));
        await his.cleared(msgId);
        const kept = await his.received((i) => i.body === 'Ah bon ?');
        expect(kept.reply).toEqual({ msgId, from, excerpt: '' });
        await his.openPopupOn(OWNER);
        expect(await his.shows('popup', 'Ah bon ?', 'Message supprimé')).not.toContain(body);
      } finally {
        await other.close();
      }
    },
    90_000,
  );
});

describe(`ordre, ${family}`, () => {
  it('des messages transférés à la suite se lisent dans l’ordre, jusqu’au dernier', async () => {
    const text = await textFrom(computer, NAME, 'Le programme');
    const file = await cached(await fileFrom(computer, NAME, 'programme.bin', randomBytes(900)));
    await session.openPopupOn('ordinateur');
    await session.pick('popup', text, file);
    await session.forward('popup', 'À relire', 'Bob');
    await nothingLeft();
    await session.openPopupOn('Bob');
    const rows = (await session.rows('popup')).slice(-3);
    const items = await session.ask<Item[]>({ type: 'history' });
    const shown = rows.map(({ id }) => items.find((i) => i.msgId === id));
    expect(shown.map((i) => i?.body || (i && filesOf(i)[0]?.name))).toEqual([
      'Le programme',
      'programme.bin',
      'À relire',
    ]);
    await eventually(
      'dernier message visible',
      async () => (await session.rows('popup')).at(-1)?.visible,
    );
  });
});

describe(`vider une discussion, ${family}`, () => {
  const row = (channel: string) => `app-home [data-row="${channel}"]`;
  const between = async (channel: string) => {
    const { device } = await session.state();
    const items = await session.ask<Item[]>({ type: 'history' });
    return items.filter((i) => inChannel(i, channel, device?.id));
  };

  it('l’appui long sur Bob demande, puis efface tout ici sans que Bob le sache', async () => {
    await textFrom(bob, OWNER, 'Dernier message');
    await textFrom(computer, NAME, 'Autre discussion');
    const computerId = (await received('Autre discussion')).from;
    await hearing([toBob], async (there) => {
      await session.openPopupOn('Bob');
      await session.tap('popup', 'app-chat [aria-label="Retour"]');
      await session.shows('popup', 'Messages', 'Bob');
      const question = 'Tous les messages avec Bob seront supprimés, pour vous uniquement.';
      const asked = () => session.shows('popup', question, 'Supprimer');
      await session.hold('popup', row(toBob), asked);
      expect(await between(toBob)).not.toEqual([]);
      await session.tapOn('popup', 'dialog button', 'Supprimer');
      await eventually('discussion vide', async () => (await between(toBob)).length === 0);
      expect(await session.shows('popup', 'Bob', 'Aucun message')).not.toContain(question);
      expect(await between(computerId)).not.toEqual([]);
      await onlyOnce([], there);
    });
  });
});
