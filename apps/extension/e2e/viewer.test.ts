import { readFileSync } from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Item } from '../src/shared/api';
import { FILE_GONE } from '../src/shared/files';
import { eventually } from '../test/processes';
import { type Browser, family, launch } from './browser';
import { type Phone, TEXT, startPhone } from './phone';
import { Session } from './session';

const NAME = 'Navigateur';
const BIG = 25 * 1024 * 1024;
const HTML = '<title>piège</title><b id="gras">gras</b><script>document.title = "exécuté"</script>';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect /></svg>';

function pdf(): string {
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]>>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = objects.map((o, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj${o}endobj\n`;
    return `${String(at).padStart(10, '0')} 00000 n \n`;
  });
  const start = out.length;
  return `${out}xref\n0 4\n0000000000 65535 f \n${offsets.join('')}trailer<</Size 4/Root 1 0 R>>\nstartxref\n${start}\n%%EOF`;
}

let browser: Browser;
let phone: Phone;
let session: Session;

describe.runIf(family === 'firefox')('visionneuse de Firefox', () => {
  beforeAll(async () => {
    phone = await startPhone();
    browser = await launch();
    session = new Session(browser);
    await session.tab('welcome.html');
    await session.pair(phone, NAME);
    await session.showOwn('options.html');
  });

  afterAll(async () => {
    await Promise.allSettled([browser?.close(), phone?.dispose()]);
  });

  const receive = async (name: string, content: string | Uint8Array): Promise<Item> => {
    await phone.sendFile(NAME, phone.file(name, content));
    return session.received((i) => i.file?.name === name && !!i.file.cached);
  };

  const pageOf = (item: Item) => `view.html#${item.file?.blobId}`;

  const open = async (item: Item): Promise<string> => {
    const address = pageOf(item);
    await session.showOwn(address);
    return browser.base + address;
  };

  const seen = (address: string) =>
    eventually('fichier affiché', () =>
      browser.inTab(
        address,
        () => {
          const shown = document.querySelector('#view')?.firstElementChild;
          if (!shown) return undefined;
          return {
            tag: shown.tagName,
            title: document.title,
            name: document.querySelector('#name')?.textContent,
            text: shown.tagName === 'PRE' ? (shown.textContent ?? '') : '',
            url: (shown as HTMLImageElement).src ?? '',
            width: (shown as HTMLImageElement).naturalWidth ?? 0,
          };
        },
        null,
      ),
    );

  it('une image : bon titre, ajustée, taille réelle au clic, Ctrl+S sous son nom', async () => {
    const image = readFileSync(phone.samples.image);
    const item = await receive('photo n°\u00a01.png', image);
    await browser.clickNotification((await session.notified()).id);
    expect(await session.tab('view.html')).toBe(pageOf(item));
    const address = browser.base + pageOf(item);
    await eventually('image chargée', async () => (await seen(address)).width > 0);
    expect(await seen(address)).toMatchObject({
      tag: 'IMG',
      title: 'photo n°\u00a01.png',
      name: 'photo n°\u00a01.png',
      width: 128,
    });
    await browser.click(address, '#view img');
    expect(
      await browser.inTab(address, () => document.querySelector('#view img')?.className, null),
    ).toBe('full');
    await browser.press(address, 'Control', 's');
    const saved = await session.downloaded('photo n° 1.png');
    expect(readFileSync(saved.path)).toEqual(image);
    await session.closeTab(address);
  });

  it('un texte accentué, et le même après un rechargement', async () => {
    const address = await open(await receive('notes été.txt', TEXT));
    expect(await seen(address)).toMatchObject({ tag: 'PRE', title: 'notes été.txt', text: TEXT });
    await browser.inTab(address, () => location.reload(), null);
    await eventually('texte rechargé', async () => (await seen(address)).text === TEXT);
    await browser.press(address, 'Control', 's');
    expect(readFileSync((await session.downloaded('notes été.txt')).path, 'utf8')).toBe(TEXT);
    await session.closeTab(address);
  });

  it('un PDF dans le lecteur de Firefox', async () => {
    const address = await open(await receive('plan.pdf', pdf()));
    expect((await seen(address)).tag).toBe('IFRAME');
    await eventually('page du PDF', () =>
      browser.inFrame(address, () => document.querySelectorAll('.page').length === 1, null),
    );
    await session.closeTab(address);
  });

  it('une vidéo dans le lecteur', async () => {
    const video = readFileSync(path.resolve(__dirname, 'samples/video.webm'));
    const address = await open(await receive('film.webm', video));
    expect((await seen(address)).tag).toBe('VIDEO');
    await eventually('vidéo lisible', () =>
      browser.inTab(address, () => document.querySelector('video')?.videoWidth === 64, null),
    );
    await session.closeTab(address);
  });

  it('du HTML annoncé comme un texte reste un texte', async () => {
    const address = await open(await receive('piège.txt', HTML));
    expect(await seen(address)).toMatchObject({ tag: 'PRE', title: 'piège.txt', text: HTML });
    expect(await browser.inTab(address, () => !!document.querySelector('#gras'), null)).toBe(false);
    await session.closeTab(address);
  });

  it.each([
    ['dessin.svg', SVG, ''],
    ['page.html', HTML, ''],
    ['archive.zip', 'PK', ''],
    ['faux.png', SVG, 'Ce fichier ne peut pas être affiché.'],
  ])('%s ne s’affiche pas, mais se télécharge', async (name, content, status) => {
    const address = await open(await receive(name, content));
    const state = () =>
      browser.inTab(
        address,
        () => ({
          save: !document.querySelector<HTMLElement>('#save')?.hidden,
          view: document.querySelector('#view')?.childElementCount,
          status: document.querySelector('#status')?.textContent,
        }),
        null,
      );
    await eventually('prêt à télécharger', async () => {
      const now = await state();
      return now.save && now.status === status;
    });
    expect(await state()).toEqual({ save: true, view: 0, status });
    await browser.click(address, '#save');
    expect(readFileSync((await session.downloaded(name)).path, 'utf8')).toBe(content);
    await session.closeTab(address);
  });

  it('un zip s’enregistre par sa notification ou par la conversation, sans onglet', async () => {
    await session.showOwn('options.html');
    await browser.notifications();
    for (const name of ['un.zip', 'deux.zip']) await receive(name, name);
    const shown = await browser.notifications();
    const { id, message } = shown.find((n) => n.message.includes('un.zip')) ?? {};
    expect(message).toMatch(/Cliquer pour télécharger$/);
    const before = await session.tabs();
    await browser.clickNotification(id ?? '');
    expect(readFileSync((await session.downloaded('un.zip')).path, 'utf8')).toBe('un.zip');
    expect(await session.tabs()).toEqual(before);
    await session.showOwn('index.html');
    const chat = `${browser.base}index.html`;
    await session.openChat();
    await eventually('lien de téléchargement', () =>
      browser.inTab(
        chat,
        () => {
          const lines = [...document.querySelectorAll('li.msg')];
          const line = lines.find((li) => li.textContent?.includes('deux.zip'));
          const link = line?.querySelector<HTMLElement>('a[aria-label="Télécharger"]');
          link?.click();
          return !!link;
        },
        null,
      ),
    );
    expect(readFileSync((await session.downloaded('deux.zip')).path, 'utf8')).toBe('deux.zip');
    expect((await session.tabs()).filter((url) => url.startsWith('view.html'))).toEqual([]);
    await session.closeTab(chat);
  });

  it('un gros texte pas encore reçu : progression, puis le début', async () => {
    const name = 'long.txt';
    const line = `${'é'.repeat(31)}\n`;
    await phone.sendFile(NAME, phone.file(name, line.repeat(BIG / 63)));
    const item = await session.received((i) => i.file?.name === name);
    expect(item.file?.cached).toBeFalsy();
    const address = browser.base + pageOf(item);
    await browser.inPage((url) => void chrome.tabs.create({ url }), address);
    await eventually('progression', () =>
      browser.inTab(
        address,
        () => {
          const bar = document.querySelector<HTMLProgressElement>('#progress');
          return !!bar && !bar.hidden && bar.value > 0 && bar.value <= bar.max;
        },
        null,
      ),
    );
    const { text } = await seen(address);
    expect(text.length).toBeGreaterThan(1_000_000);
    expect(text).not.toContain('\ufffd');
    expect(
      await browser.inTab(address, () => document.querySelector('#status')?.textContent, null),
    ).toBe('Seul le début est affiché.');
    await session.closeTab(address);
  });

  it('un fichier inconnu ou disparu le dit', async () => {
    const address = `${browser.base}view.html#blob_01ARZ3NDEKTSV4RRFFQ69G5FAV`;
    await session.show(address);
    await eventually('message', async () => {
      const status = await browser.inTab(
        address,
        () => document.querySelector('#status')?.textContent,
        null,
      );
      return status === FILE_GONE;
    });
    await session.closeTab(address);
  });

  it('dans la conversation, l’original remplace la vignette, puis son adresse est libérée', async () => {
    await session.showOwn('index.html');
    const chat = `${browser.base}index.html`;
    await session.dropInChat('icône.png', 'icons/icon-128.png');
    const url = await eventually('original', () =>
      browser.inTab(
        chat,
        () => {
          const image = document.querySelector<HTMLImageElement>('img.original');
          return image?.naturalWidth === 128 ? image.src : undefined;
        },
        null,
      ),
    );
    expect(url).toMatch(/^blob:/);
    const readable = () =>
      browser.inTab(
        chat,
        (url) =>
          fetch(url).then(
            () => true,
            () => false,
          ),
        url,
      );
    expect(await readable()).toBe(true);
    await browser.click(chat, 'app-chat button[aria-label="Retour"]');
    await eventually('adresse libérée', async () => !(await readable()));
  });
});
