import { draw, drawMessage, drawQr } from './drawings.js';
import {
  androidMajor,
  APK_URL,
  appLink,
  browserFamily,
  browserName,
  findInvite,
  FIREFOX_READY,
  isOldFirefox,
  PAGE_HOST,
  pageLink,
  route,
  STORE_URL,
  XPI_URL,
} from './invite.js';
import { ANDROID, SITUATIONS, STEPS } from './labels.js';

const DESCRIPTION =
  "Envoyer des messages privés facilement entre vos appareils et vos proches. Les messages sont cryptés jusqu'au destinataire.";
const HELP_MESSAGE = "Je n'arrive pas à installer OldTown. Tu peux m'aider ?";
const INVITE_KEY = 'oldtown.invite';
const DOWNLOADED_KEY = 'oldtown.downloaded';
const OPENING_MS = 2000;

const main = document.querySelector('main');
const memory = new Map();
let invite = null;
let openingTimer = 0;
let starts = 0;
let major = null;

const storage = {
  get(key) {
    try {
      return sessionStorage.getItem(key) ?? memory.get(key) ?? null;
    } catch {
      return memory.get(key) ?? null;
    }
  },
  set(key, value) {
    memory.set(key, value);
    try {
      sessionStorage.setItem(key, value);
    } catch {
      return;
    }
  },
  clear() {
    memory.clear();
    try {
      sessionStorage.removeItem(INVITE_KEY);
      sessionStorage.removeItem(DOWNLOADED_KEY);
    } catch {
      return;
    }
  },
};

const unbroken = (text) => text.replace(/ (?=[:?!])/g, '\u00a0').replace('QR code', 'QR\u00a0code');

function el(tag, attributes, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes ?? {})) {
    if (name.startsWith('on')) element.addEventListener(name.slice(2), value);
    else if (value === true) element.setAttribute(name, '');
    else if (value !== false && value != null) element.setAttribute(name, value);
  }
  for (const child of children) {
    if (child != null) element.append(typeof child === 'string' ? unbroken(child) : child);
  }
  return element;
}

const heading = (...content) => el('h1', { tabindex: '-1' }, ...content);
const paragraph = (...content) => el('p', null, ...content);
const muted = (...content) => el('p', { class: 'muted' }, ...content);
const name = (value) => el('bdi', null, document.createTextNode(value));
const brand = () =>
  el('p', { class: 'brand' }, el('img', { src: '../img/signe.svg', alt: '' }), 'OldTown');
const picture = (file, width, height) =>
  el('img', { class: 'picture', src: `../img/${file}.svg`, alt: '', width, height });
const actions = (...content) => el('div', { class: 'actions' }, ...content);

function show(...content) {
  clearTimeout(openingTimer);
  main.replaceChildren(...content);
  main.removeAttribute('aria-busy');
}

function pageUrl() {
  const folder = location.pathname.replace(/\/+(?:index\.html)?$/, '').replace(/^\/+/, '/');
  return `${location.origin}${folder}/`;
}

function inviteTitle() {
  if (!invite.host) return ['Une invitation vous attend'];
  if (!invite.guest) return [name(invite.host), ' vous invite'];
  return [name(invite.guest), ', ', name(invite.host), ' vous invite'];
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copyBySelection(text);
  }
}

function copyBySelection(text) {
  const field = el('textarea', { class: 'offscreen', readonly: true, 'aria-hidden': 'true' });
  field.value = text;
  const focused = document.activeElement;
  document.body.append(field);
  field.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  field.remove();
  focused?.focus();
  return copied;
}

function copyButton(label, text, { primary = false, copied = 'Copié' } = {}) {
  const status = el('div', { class: 'status', role: 'status' });
  const button = el(
    'button',
    {
      type: 'button',
      class: primary ? 'button primary' : 'button',
      async onclick() {
        if (await copy(text)) {
          status.replaceChildren(paragraph(copied));
          return;
        }
        const field = el('textarea', { readonly: true, rows: 4, 'aria-label': 'Texte à copier' });
        field.value = text;
        status.replaceChildren(paragraph('Copiez ce texte vous-même :'), field);
        field.select();
      },
    },
    label,
  );
  return el('div', { class: 'copy' }, button, status);
}

function downloadLink(label, primary) {
  return el(
    'a',
    {
      class: primary ? 'button primary' : 'button',
      href: APK_URL,
      onclick() {
        void copy(pageLink(pageUrl(), invite));
        storage.set(DOWNLOADED_KEY, 'yes');
        if (!primary) return;
        history.pushState({ screen: 'help' }, '');
        setTimeout(() => goTo('help'));
      },
    },
    label,
  );
}

function open(screen) {
  history.pushState({ screen }, '');
  goTo(screen);
}

const linkButton = (label, screen) =>
  el('button', { type: 'button', class: 'link', onclick: () => open(screen) }, label);

function incomplete() {
  show(
    brand(),
    drawMessage(`https://${PAGE_HOST}`),
    heading('Ce lien est incomplet.'),
    paragraph('Retournez au message reçu et cliquez sur le lien en entier.'),
  );
}

function unknown() {
  show(
    brand(),
    heading("Ce lien n'est pas une invitation OldTown."),
    paragraph('Demandez un autre lien à la personne qui vous invite.'),
  );
}

function framed() {
  show(
    brand(),
    heading('Une invitation OldTown'),
    actions(
      el(
        'a',
        { class: 'button primary', href: location.href, target: '_blank', rel: 'noopener' },
        'Ouvrir la page',
      ),
    ),
  );
}

function welcome() {
  show(
    picture('invitation', 342, 238),
    brand(),
    heading(...inviteTitle()),
    paragraph(DESCRIPTION),
    muted('Aucun compte à créer.'),
    actions(
      el(
        'button',
        { type: 'button', class: 'button primary', onclick: () => open('steps') },
        'Installer OldTown',
      ),
      linkButton("J'ai déjà OldTown", 'help'),
    ),
  );
}

function steps() {
  show(
    heading('Votre téléphone va vous poser quelques questions.'),
    paragraph("C'est normal. Voici ce qu'il faut choisir :"),
    el(
      'ol',
      { class: 'steps' },
      ...STEPS.map((step) =>
        el('li', null, el('p', null, step.text), ...step.drawings.map((drawing) => draw(drawing))),
      ),
    ),
    actions(downloadLink('Télécharger', true)),
  );
}

function enter() {
  const status = el('div', { class: 'status', role: 'status' });
  const link = el(
    'a',
    {
      class: 'button primary',
      href: appLink(invite),
      onclick() {
        clearTimeout(openingTimer);
        status.replaceChildren();
        openingTimer = setTimeout(() => {
          if (document.visibilityState !== 'visible') return;
          status.replaceChildren(
            paragraph(
              "OldTown n'est sans doute pas encore installé. Regardez les images ci-dessous.",
            ),
            storage.get(DOWNLOADED_KEY) ? '' : linkButton('Installer OldTown', 'steps'),
          );
        }, OPENING_MS);
      },
    },
    'Entrer dans OldTown',
  );
  return el('section', { class: 'enter' }, paragraph('OldTown est installé'), link, status);
}

function answer(situation) {
  const parts = situation.answer.map(({ text, strong }) =>
    paragraph(text, strong && el('strong', null, strong)),
  );
  if (situation.downloadAgain) parts.push(downloadLink('Télécharger à nouveau', false));
  if (situation.askHost) {
    parts.push(
      paragraph(
        'Écrivez à ',
        invite.host ? name(invite.host) : 'la personne qui vous a invité',
        ' :',
      ),
      el('blockquote', null, HELP_MESSAGE),
      copyButton('Copier le message', HELP_MESSAGE),
    );
  }
  return el('div', { class: 'answer' }, ...parts);
}

function help() {
  show(
    heading('Que voyez-vous ?'),
    enter(),
    paragraph('Sinon, choisissez ce qui ressemble à votre écran :'),
    el(
      'div',
      { class: 'situations' },
      ...SITUATIONS.map((situation) =>
        el(
          'details',
          { name: 'situation', id: `situation-${situation.id}` },
          el('summary', null, draw(situation.drawing), el('span', null, situation.title)),
          answer(situation),
        ),
      ),
    ),
  );
}

function inApp() {
  show(
    brand(),
    heading('Ouvrez cette page dans votre navigateur.'),
    paragraph(`Cliquez sur “⋮” en haut, puis “${ANDROID.openInBrowser}”.`),
    draw('menu'),
    paragraph('Sinon, copiez le lien et collez-le dans votre navigateur.'),
    actions(copyButton('Copier le lien', pageLink(pageUrl(), invite), { primary: true })),
  );
}

function elsewhere(title) {
  show(
    picture('appareils', 342, 210),
    brand(),
    heading(title),
    paragraph('Ouvrez ce lien sur un ordinateur, ou sur un téléphone Android.'),
    actions(copyButton('Copier le lien', pageLink(pageUrl(), invite), { primary: true })),
  );
}

function extension(userAgent) {
  const add = (attributes) =>
    el('a', { class: 'button', ...attributes }, `Ajouter OldTown à ${browserName(userAgent)}`);
  const family = browserFamily(userAgent);
  if (family === 'chromium') {
    return add({ href: STORE_URL, target: '_blank', rel: 'noopener noreferrer' });
  }
  if (!FIREFOX_READY) return paragraph('Ouvrez ce lien dans Chrome, Edge, Brave ou Opera.');
  if (family === 'other') {
    return paragraph('Ouvrez ce lien dans Chrome, Edge, Brave, Firefox ou Opera.');
  }
  return isOldFirefox(userAgent)
    ? paragraph('Mettez Firefox à jour, puis rouvrez ce lien.')
    : add({ href: XPI_URL });
}

async function computer() {
  const link = pageLink(pageUrl(), invite);
  const code = el('div', { class: 'qr-frame' });
  show(
    brand(),
    heading('Visez ce QR code avec votre téléphone Android'),
    code,
    el(
      'details',
      { class: 'no-phone' },
      el('summary', null, "Je n'ai pas de téléphone Android"),
      el(
        'ol',
        { class: 'gestures' },
        el('li', null, copyButton("Copier l'invitation", link)),
        el('li', null, extension(navigator.userAgent)),
      ),
    ),
  );
  try {
    const { qrcode } = await import('./qrcode.js');
    const qr = qrcode(0, 'M');
    qr.addData(link);
    qr.make();
    code.replaceChildren(drawQr(qr));
  } catch {
    code.replaceChildren(paragraph("Le QR code ne s'affiche pas. Rechargez la page."));
  }
}

const PHONE_SCREENS = { welcome, steps, help };

const SCREENS = {
  incomplete,
  unknown,
  iphone: () => elsewhere("OldTown n'existe pas encore sur iPhone."),
  inapp: inApp,
  'old-android': () =>
    elsewhere('Ce téléphone est trop ancien pour OldTown (Android 13 ou plus récent).'),
  android: () => (PHONE_SCREENS[phoneScreen()] ?? welcome)(),
  computer,
};

function phoneScreen() {
  if (storage.get(DOWNLOADED_KEY)) return 'help';
  return history.state?.screen ?? 'welcome';
}

function goTo(screen) {
  PHONE_SCREENS[screen]();
  scrollTo(0, 0);
  main.querySelector('h1').focus({ preventScroll: true });
}

function takeInvite() {
  if (location.hash.length < 2) return findInvite(storage.get(INVITE_KEY) ?? '');
  const received = findInvite(`https://${PAGE_HOST}/i/${location.hash}`);
  const link = received && appLink(received);
  if (link !== storage.get(INVITE_KEY)) storage.clear();
  if (link) storage.set(INVITE_KEY, link);
  history.replaceState(null, '', pageUrl());
  return received;
}

async function start() {
  if (window.top !== window.self) {
    framed();
    return;
  }
  const turn = ++starts;
  invite = takeInvite();
  const { userAgent, maxTouchPoints, userAgentData } = navigator;
  const version = /Android/.test(userAgent) ? await androidMajor(userAgentData) : null;
  if (turn !== starts) return;
  major = version;
  SCREENS[route({ invite, userAgent, maxTouchPoints, androidMajor: major })]();
}

addEventListener('hashchange', () => {
  if (location.hash) void start();
});
addEventListener('popstate', (event) => {
  if (location.hash || !invite || !main.querySelector('h1')) return;
  const { userAgent, maxTouchPoints } = navigator;
  if (route({ invite, userAgent, maxTouchPoints, androidMajor: major }) !== 'android') return;
  goTo(event.state?.screen ?? 'welcome');
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') clearTimeout(openingTimer);
});

void start();
