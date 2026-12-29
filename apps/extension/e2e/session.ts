import type { Item, Reply, Request, StateView } from '../src/shared/api';
import { eventually } from '../test/processes';
import type { Browser, Shown, View } from './browser';
import type { Phone } from './phone';

export interface Download {
  path: string;
  url: string;
  mime: string | undefined;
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

  async pair(phone: Phone, name: string): Promise<StateView> {
    const offer = await this.ask<StateView>({
      type: 'setup-offer',
      serverUrl: phone.relayUrl,
      name,
      kind: 'laptop',
    });
    if (offer.pending?.kind !== 'offer') throw new Error('pas d’offre');
    await phone.approve(offer.pending.text);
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

  async tap(view: View, selector: string, times = 1): Promise<void> {
    const at = await this.browser.inPage(
      ({ view, selector }) => {
        const [open] = chrome.extension.getViews({ type: view as 'popup' });
        const box = open?.document.querySelector(selector)?.getBoundingClientRect();
        return box && { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      },
      { view, selector },
    );
    if (!at) throw new Error(`absent dans ${view} : ${selector}`);
    await this.browser.tap(view, at.x, at.y, times);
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
