import type { Item, Reply, Request, StateView } from '../src/shared/api';
import { eventually } from '../test/processes';
import type { Browser, KeyName, Shown, View } from './browser';
import type { Correspondent, Phone } from './phone';

export interface Download {
  path: string;
  url: string;
  mime: string | undefined;
}

export interface Selecting {
  count: number;
  picked: string[];
  modal?: { title: string; choices: string[] };
  focus: string;
}

export interface Quoted {
  author: string;
  text: string;
  linked: boolean;
}

export class Session {
  constructor(private readonly browser: Browser) {}

  async ask<T>(request: Request): Promise<T> {
    const reply = await this.browser.inPage<Request, Reply<T>>(
      (request) => chrome.runtime.sendMessage(request),
      request,
    );
    if (!reply.ok) throw new Error(`${request.type} : ${reply.error}`);
    return reply.value;
  }

  state(): Promise<StateView> {
    return this.ask({ type: 'state' });
  }

  ready(): Promise<StateView> {
    return eventually('relié et en ligne', async () => {
      const state = await this.state();
      return state.phase === 'ready' && state.connection === 'online' ? state : undefined;
    });
  }

  async pair(phone: Phone, name: string, sponsor: Correspondent = phone): Promise<StateView> {
    const offer = await this.ask<StateView>({
      type: 'setup-offer',
      serverUrl: phone.relayUrl,
      name,
      kind: 'laptop',
    });
    if (offer.pending?.kind !== 'offer') throw new Error('pas d’offre');
    await sponsor.approve(offer.pending.text);
    return this.ready();
  }

  received(match: (item: Item) => boolean): Promise<Item> {
    return eventually('message dans l’historique', async () =>
      (await this.ask<Item[]>({ type: 'history' })).find((item) => match(item)),
    );
  }

  async tabs(): Promise<string[]> {
    const urls = await this.browser.inPage(
      async () => (await chrome.tabs.query({})).map((tab) => tab.url ?? ''),
      null,
    );
    return urls.map((url) => url.replace(this.browser.base, ''));
  }

  tab(address: string): Promise<string> {
    return eventually(`onglet ${address}`, async () =>
      (await this.tabs()).find((url) => url.startsWith(address)),
    );
  }

  async show(url: string): Promise<void> {
    await this.browser.inPage(async (url) => {
      const [open] = (await chrome.tabs.query({})).filter((tab) => tab.url === url);
      if (open?.id !== undefined) await chrome.tabs.update(open.id, { active: true });
      else await chrome.tabs.create({ url, active: true });
      for (;;) {
        const [front] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        if (front?.url === url && front.status === 'complete') return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }, url);
  }

  showOwn(page: string): Promise<void> {
    return this.show(this.browser.base + page);
  }

  async closeTab(address: string): Promise<void> {
    await this.browser.inPage(async (address) => {
      for (const tab of await chrome.tabs.query({}))
        if (tab.id !== undefined && tab.url?.startsWith(address)) await chrome.tabs.remove(tab.id);
    }, address);
  }

  async notified(): Promise<Shown> {
    const [shown, ...others] = await eventually('notification', async () => {
      const all = await this.browser.notifications();
      return all.length > 0 ? all : undefined;
    });
    if (!shown || others.length > 0) {
      throw new Error(`notifications en trop : ${others.map((n) => n.message).join(', ')}`);
    }
    return shown;
  }

  async displayed(id: string): Promise<void> {
    await eventually(`notification affichée : ${id}`, () =>
      this.browser.inPage(async (id) => id in (await chrome.notifications.getAll()), id),
    );
  }

  async closed(address: string): Promise<void> {
    await eventually(`onglet fermé ${address}`, async () =>
      (await this.tabs()).every((url) => !url.startsWith(address)),
    );
  }

  async agree(page: string, accept: boolean): Promise<void> {
    const address = this.browser.base + page;
    await eventually('bouton prêt', () =>
      this.browser.inTab(
        address,
        () => !document.querySelector<HTMLButtonElement>('#go')?.disabled,
        null,
      ),
    );
    await this.browser.click(address, '#go');
    await this.browser.answer(accept);
  }

  popup(text: string): Promise<boolean> {
    return this.browser.inPage((text) => {
      const popup = chrome.extension.getViews({ type: 'popup' })[0];
      const chat = popup?.document.querySelector<HTMLElement>('app-chat');
      return chat?.innerText.includes(text) ?? false;
    }, text);
  }

  conversationInPopup(text: string): Promise<boolean> {
    return eventually(`« ${text} » dans la popup`, () => this.popup(text));
  }

  shown(view: View): Promise<string | undefined> {
    return this.browser.inPage((view) => {
      const [open] = chrome.extension.getViews({ type: view as 'popup' });
      return open && `${open.location.hash}\n${open.document.body.innerText}`;
    }, view);
  }

  shows(view: View, ...texts: string[]): Promise<string> {
    return eventually(`${view} : ${texts.join(', ')}`, async () => {
      const shown = await this.shown(view);
      return shown !== undefined && texts.every((t) => shown.includes(t)) ? shown : undefined;
    });
  }

  private spot(
    view: View,
    selector: string,
    text = '',
  ): Promise<{ x: number; y: number } | undefined> {
    return this.browser.inPage(
      ({ view, selector, text }) => {
        const [open] = chrome.extension.getViews({ type: view as 'popup' });
        const found = [...(open?.document.querySelectorAll<HTMLElement>(selector) ?? [])];
        const shown = found.find((e) => e.innerText.includes(text));
        shown?.scrollIntoView({ block: 'nearest' });
        const box = shown?.getBoundingClientRect();
        return box && { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      },
      { view, selector, text },
    );
  }

  private place(view: View, selector: string, text = ''): Promise<{ x: number; y: number }> {
    return eventually(`${selector} ${text} dans ${view}`, () => this.spot(view, selector, text));
  }

  async tap(view: View, selector: string, times = 1): Promise<void> {
    const { x, y } = await this.place(view, selector);
    await this.browser.tap(view, x, y, times);
  }

  async tapOn(view: View, selector: string, text: string): Promise<void> {
    const { x, y } = await this.place(view, selector, text);
    await this.browser.tap(view, x, y, 1);
  }

  async hold(view: View, selector: string, until: () => Promise<unknown>): Promise<void> {
    const { x, y } = await this.place(view, selector);
    await this.browser.hold(view, x, y, until);
  }

  strike(view: View, key: KeyName): Promise<void> {
    return this.browser.strike(view, key, false);
  }

  async reach(view: View, selector: string, way: 'forward' | 'backward'): Promise<void> {
    const there = () =>
      this.browser.inPage(
        ({ view, selector }) => {
          const [open] = chrome.extension.getViews({ type: view as 'popup' });
          return open?.document.activeElement?.matches(selector) ?? false;
        },
        { view, selector },
      );
    for (let i = 0; i < 40; i++) {
      if (await there()) return;
      await this.browser.strike(view, 'Tab', way === 'backward');
    }
    throw new Error(`hors d’atteinte au clavier dans ${view} : ${selector}`);
  }

  selecting(view: View): Promise<Selecting | undefined> {
    return this.browser.inPage((view) => {
      const [open] = chrome.extension.getViews({ type: view as 'popup' });
      if (!open?.document.querySelector('app-chat')) return undefined;
      const { document } = open;
      const count = document.querySelector('app-selection-bar .count')?.textContent;
      const modal = document.querySelector('app-delete-dialog dialog[open]');
      const rows = [...document.querySelectorAll<HTMLElement>('.msg.picked')];
      const focus = document.activeElement;
      return {
        count: Number(count ?? 0),
        picked: rows.map((row) => row.dataset['row'] ?? ''),
        ...(modal && {
          modal: {
            title: modal.querySelector('h2')?.textContent ?? '',
            choices: [...modal.querySelectorAll('button')].map((b) => b.textContent ?? ''),
          },
        }),
        focus:
          focus?.closest<HTMLElement>('[data-row]')?.dataset['row'] ??
          focus?.getAttribute('aria-label') ??
          focus?.textContent ??
          '',
      };
    }, view);
  }

  selected(view: View, ...ids: string[]): Promise<Selecting> {
    return eventually(`${ids.length} cochés dans ${view}`, async () => {
      const now = await this.selecting(view);
      const same = now?.count === ids.length && ids.every((id) => now.picked.includes(id));
      return same ? now : undefined;
    });
  }

  async modal(view: View): Promise<NonNullable<Selecting['modal']>> {
    return eventually(`modal dans ${view}`, async () => (await this.selecting(view))?.modal);
  }

  async modalClosed(view: View): Promise<void> {
    await eventually(`modal fermé dans ${view}`, async () => {
      const now = await this.selecting(view);
      return now !== undefined && now.modal === undefined;
    });
  }

  async pick(view: View, ...items: Item[]): Promise<void> {
    for (const { msgId } of items) await this.tap(view, `[data-row="${msgId}"] [role="checkbox"]`);
    await this.selected(view, ...items.map((i) => i.msgId));
  }

  private popupPage(): Promise<string> {
    return this.browser.inPage(() => {
      const [popup] = chrome.extension.getViews({ type: 'popup' });
      if (!popup) return 'fermée';
      const name = popup.document.querySelector('app-chat header .name')?.textContent;
      if (name) return `avec ${name}`;
      return popup.document.querySelector('app-home .people') ? 'accueil' : 'autre';
    }, null);
  }

  private async leavePage(page: string, act: () => Promise<unknown>): Promise<void> {
    await act();
    await eventually(`popup, après « ${page} »`, async () => (await this.popupPage()) !== page);
  }

  async openPopupOn(name: string): Promise<void> {
    await this.closePopup();
    await this.gone('popup');
    await eventually(`conversation avec ${name}`, async () => {
      const page = await this.popupPage();
      if (page === `avec ${name}`) return true;
      if (page === 'fermée') await this.leavePage(page, () => this.openPopup());
      else if (page === 'accueil') {
        const at = await this.spot('popup', '.band-item, .person', name);
        if (at) await this.leavePage(page, () => this.browser.tap('popup', at.x, at.y, 1));
      } else if (page !== 'autre') {
        const at = await this.spot('popup', 'app-chat [aria-label="Retour"]');
        if (at) await this.leavePage(page, () => this.browser.tap('popup', at.x, at.y, 1));
      }
      return undefined;
    });
  }

  async openPopup(): Promise<void> {
    try {
      await this.browser.inPage(async () => {
        const popup = await chrome.action.getPopup({});
        if (!popup) await chrome.action.setPopup({ popup: 'index.html' });
        try {
          await chrome.action.openPopup();
        } finally {
          if (!popup) await chrome.action.setPopup({ popup: '' });
        }
      }, null);
    } catch (e) {
      if (!String(e).includes('Failed to open popup')) throw e;
    }
  }

  async drop(view: View, name: string, content: string, type: string): Promise<void> {
    await this.browser.inPage(
      ({ view, name, content, type }) => {
        const [open] = chrome.extension.getViews({ type: view as 'popup' });
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File([content], name, { type }));
        const drop = new DragEvent('drop', { dataTransfer, bubbles: true });
        open?.document.querySelector('app-chat .composer')?.dispatchEvent(drop);
      },
      { view, name, content, type },
    );
    await eventually('fichier prêt', async () => (await this.composer(view)).files > 0);
  }

  async forward(view: View, note: string, ...targets: string[]): Promise<void> {
    await this.tap(view, 'app-selection-bar [aria-label="Transférer"]');
    for (const target of targets) await this.tapOn(view, 'app-forward .target', target);
    await this.fill(view, 'app-forward textarea', note);
    await this.tap(view, 'app-forward [aria-label="Envoyer"]:enabled');
  }

  async fill(view: View, selector: string, text: string): Promise<void> {
    await this.browser.inPage(
      ({ view, selector, text }) => {
        const [open] = chrome.extension.getViews({ type: view as 'popup' });
        const field = open?.document.querySelector<HTMLTextAreaElement>(selector);
        if (!field) throw new Error(`champ absent dans ${view} : ${selector}`);
        field.value = text;
        field.dispatchEvent(new Event('input'));
      },
      { view, selector, text },
    );
  }

  async post(view: View, text: string): Promise<void> {
    await this.fill(view, 'app-chat .composer textarea', text);
    await this.tap(view, 'app-chat .composer [aria-label="Envoyer"]:enabled');
  }

  async replyTo(view: View, item: Item): Promise<void> {
    await this.pick(view, item);
    await this.tap(view, 'app-selection-bar [aria-label="Répondre"]');
    await eventually(`réponse en cours dans ${view}`, () => this.quoted(view, 'app-reply-bar'));
  }

  async remove(view: View, choice: string, ...items: Item[]): Promise<void> {
    await this.pick(view, ...items);
    await this.tap(view, 'app-selection-bar [aria-label="Supprimer"]');
    await this.modal(view);
    await this.tapOn(view, 'dialog button', choice);
    await this.modalClosed(view);
  }

  quoted(view: View, selector: string): Promise<Quoted | undefined> {
    return this.browser.inPage(
      ({ view, selector }) => {
        const [open] = chrome.extension.getViews({ type: view as 'popup' });
        const shown = open?.document.querySelector(selector);
        if (!shown) return undefined;
        const read = (part: string) => shown.querySelector(part)?.textContent ?? '';
        return {
          author: read('.author'),
          text: read('.excerpt'),
          linked: !!shown.querySelector('button.quote'),
        };
      },
      { view, selector },
    );
  }

  rows(view: View): Promise<{ id: string; found: boolean; visible: boolean }[]> {
    return this.browser.inPage((view) => {
      const [open] = chrome.extension.getViews({ type: view as 'popup' });
      const list = open?.document.querySelector('app-chat .messages')?.getBoundingClientRect();
      const rows = open?.document.querySelectorAll<HTMLElement>('app-chat [data-row]') ?? [];
      return [...rows].map((row) => {
        const { top, bottom } = row.getBoundingClientRect();
        return {
          id: row.dataset['row'] ?? '',
          found: row.classList.contains('found'),
          visible: !!list && top >= list.top - 1 && bottom <= list.bottom + 1,
        };
      });
    }, view);
  }

  async cleared(id: string): Promise<void> {
    await eventually(`notification retirée : ${id}`, () =>
      this.browser.inPage(async (id) => !(id in (await chrome.notifications.getAll())), id),
    );
  }

  forwarding(): Promise<boolean> {
    const plan = 'secret:forwards.json';
    return this.browser.inPage(
      async (plan) => plan in (await chrome.storage.local.get(plan)),
      plan,
    );
  }

  forwardCopies(): Promise<string[]> {
    return this.stored('outgoing', 'forward');
  }

  stored(...folders: string[]): Promise<string[]> {
    return this.browser.inPage(async (folders) => {
      let folder = await navigator.storage.getDirectory();
      const names: string[] = [];
      try {
        for (const name of folders) folder = await folder.getDirectoryHandle(name);
        for await (const name of (folder as unknown as { keys(): AsyncIterable<string> }).keys())
          names.push(name);
      } catch (e) {
        if ((e as DOMException).name !== 'NotFoundError') throw e;
      }
      return names;
    }, folders);
  }

  composer(view: View): Promise<{ text?: string; files: number }> {
    return this.browser.inPage((view) => {
      const [open] = chrome.extension.getViews({ type: view as 'popup' });
      const field = open?.document.querySelector<HTMLTextAreaElement>('app-chat textarea');
      return { text: field?.value, files: open?.document.querySelectorAll('.pend').length ?? 0 };
    }, view);
  }

  async write(view: View, text: string, image: string): Promise<void> {
    await this.browser.inPage(
      async ({ view, text, image }) => {
        const content = await (await fetch(image)).blob();
        const [open] = chrome.extension.getViews({ type: view as 'popup' });
        const field = open?.document.querySelector<HTMLTextAreaElement>('app-chat textarea');
        if (!field) throw new Error(`champ absent dans ${view}`);
        field.value = text;
        field.dispatchEvent(new Event('input'));
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File([content], 'toit.png', { type: content.type }));
        field.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true }));
      },
      { view, text, image: `${this.browser.base}${image}` },
    );
    await eventually('brouillon écrit', async () => (await this.composer(view)).files === 1);
  }

  async gone(view: View): Promise<void> {
    await eventually(`${view} fermé`, async () => (await this.shown(view)) === undefined);
  }

  async closePopup(): Promise<void> {
    await this.browser.inPage(
      () => chrome.extension.getViews({ type: 'popup' }).forEach((view) => view.close()),
      null,
    );
  }

  async openChat(): Promise<void> {
    await eventually('conversation', () =>
      this.browser.inTab(
        `${this.browser.base}index.html`,
        () => {
          if (document.querySelector('app-chat')) return true;
          document.querySelector<HTMLElement>('.band-item')?.click();
          return false;
        },
        null,
      ),
    );
  }

  async dropInChat(name: string, source: string): Promise<void> {
    await this.openChat();
    const chat = `${this.browser.base}index.html`;
    await this.browser.inTab(
      chat,
      async ({ name, source }) => {
        const content = await (await fetch(source)).blob();
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File([content], name, { type: content.type }));
        const drop = new DragEvent('drop', { dataTransfer, bubbles: true });
        document.querySelector('app-chat')?.dispatchEvent(drop);
      },
      { name, source },
    );
    await eventually('fichier prêt', () =>
      this.browser.inTab(chat, () => !!document.querySelector('app-chat .pend'), null),
    );
    await this.browser.click(chat, 'app-chat button[aria-label="Envoyer"]');
  }

  downloads(): Promise<string[]> {
    return this.browser.inPage(
      async () => (await chrome.downloads.search({})).map((d) => d.url),
      null,
    );
  }

  downloaded(name: string): Promise<Download> {
    return eventually(`fichier enregistré : ${name}`, async () =>
      this.browser.inPage(async (name) => {
        const done = await chrome.downloads.search({ state: 'complete' });
        const file = done.find((d) => d.filename.split(/[\\/]/).at(-1)?.normalize() === name);
        return file && { path: file.filename, url: file.url, mime: file.mime };
      }, name),
    );
  }
}
