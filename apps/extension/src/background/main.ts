import init from '../wasm/ot_wasm.js';
import type { Item, OffscreenMessage, Push, Reply, Request, StateView } from '../shared/api';
import {
  POPUP_PORT,
  alertsOnArrival,
  channelOf,
  filesOf,
  notificationsToClear,
  parseChannel,
  primaryOf,
  shortcutChannel,
  userChannel,
} from '../shared/api';
import { humanSize } from '../shared/format';
import { opensWelcome } from '../shared/onboarding';
import { postSummary } from '../shared/post';
import * as opfs from '../shared/opfs';
import { OTP_ORIGINS, relayOrigin } from '../shared/origins';
import { type FillResult, autoFillAllowed, fillOtp, isLive, sameSite } from '../shared/otp';
import { AUTO_CACHE_MAX, fileUrl, isViewable, parseFilePath, saveName } from '../shared/files';
import { openWelcome } from '../shared/welcome-tab';
import { RelayError } from './client';
import { Engine, type FileStorage } from './engine';
import { type KeyValue, IndexedDbKeySource } from './secrets';
import { type ManifestIdentity, Updater } from './updater';
import { BADGE } from '../shared/tokens';
import { LONG_OUTAGE_MS, badge, totalUnread } from '../app/devices';
import { detailOf } from '../shared/failure';
import { actionLabel, kindOf, userError } from '../shared/user-error';

const KEEPALIVE_ALARM = 'keepalive';
const MENU_ROOT = 'send';
const COMMAND_SEND_PAGE = 'send-page';
const COMMAND_SEND_CLIPBOARD = 'send-clipboard';
const COMMAND_FILL_OTP = 'fill-otp';
const AUTO_OPEN_MAX_AGE = 2 * 60_000;
const NOTIFICATION_COPY = 0;
const NOTIFICATION_GRANT_OTP = 1;
const PENDING_CHAT_MAX_AGE = 10_000;
const FLASH_MS = 2_000;
const RETRY_PREFIX = 'retry:';
const DISK_SETTLE_MS = 5_000;

function log(message: string, error?: unknown): void {
  if (error === undefined) console.warn(`[oldtown] ${message}`);
  else
    console.warn(`[oldtown] ${message} :`, error instanceof Error ? error.message : String(error));
}

const storage: KeyValue = {
  get: (keys) => chrome.storage.local.get(keys),
  set: (items) => chrome.storage.local.set(items),
  remove: (keys) => chrome.storage.local.remove(keys),
};

const files: FileStorage = {
  source: (path) => opfs.source(path),
  remove: (path) => opfs.remove(path),
  getChunk: (blobId, index) => opfs.getChunk(blobId, index),
  putChunk: (blobId, index, sealed) => opfs.putChunk(blobId, index, sealed),
  removeCache: (blobId) => opfs.removeCache(blobId),
  listCache: () => opfs.listCache(),
};

let opening: Promise<Engine> | undefined;
const popups = new Set<chrome.runtime.Port>();
let working = 0;
let pendingChat: { channel: string; until: number } | undefined;

function engine(): Promise<Engine> {
  opening ??= (async () => {
    await init({ module_or_path: chrome.runtime.getURL('wasm/ot_wasm_bg.wasm') });
    const e = await Engine.open({
      kv: storage,
      keys: new IndexedDbKeySource(),
      files,
      relayAllowed: (url) => chrome.permissions.contains({ origins: [relayOrigin(url)] }),
      log,
    });
    e.onChange((push) => onPush(e, push));
    await updateMenus(e.state());
    return e;
  })().catch((err: unknown) => {
    opening = undefined;
    throw err;
  });
  return opening;
}

async function during<T>(task: Promise<T>): Promise<T> {
  working += 1;
  try {
    return await task;
  } finally {
    working -= 1;
  }
}

async function manifestOnDisk(): Promise<ManifestIdentity | undefined> {
  if ((await chrome.management.getSelf()).installType !== 'development') return undefined;
  try {
    const res = await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' });
    return (await res.json()) as ManifestIdentity;
  } catch {
    return undefined;
  }
}

async function atRest(): Promise<boolean> {
  const own = chrome.runtime.getURL('');
  const tabs = await chrome.tabs.query({ url: `${own}*` });
  const downloads = await chrome.downloads.search({ state: 'in_progress' });
  const e = await engine();
  return (
    popups.size === 0 &&
    working === 0 &&
    tabs.length === 0 &&
    !downloads.some((d) => d.url.startsWith(own) || d.url.startsWith(`blob:${own}`)) &&
    !e.transferring()
  );
}

const updater = new Updater({
  loaded: chrome.runtime.getManifest(),
  onDisk: manifestOnDisk,
  settle: () => new Promise((resolve) => setTimeout(resolve, DISK_SETTLE_MS)),
  idle: atRest,
  reload: () => chrome.runtime.reload(),
});

function updateFailed(e: unknown): void {
  log('mise à jour de l’extension', e);
}

chrome.runtime.onUpdateAvailable.addListener(() => void updater.available().catch(updateFailed));

chrome.permissions.onAdded.addListener(() => void engine().then((e) => e.refreshRelayAccess()));
chrome.permissions.onRemoved.addListener(() => void engine().then((e) => e.refreshRelayAccess()));

declare const self: ServiceWorkerGlobalScope;

self.addEventListener('fetch', (fetchEvent) => {
  const url = new URL(fetchEvent.request.url);
  if (url.origin !== new URL(chrome.runtime.getURL('')).origin) return;
  const file = parseFilePath(url);
  if (!file) return;
  const range = fetchEvent.request.headers.get('range');
  fetchEvent.respondWith(
    engine()
      .then((e) => e.fileResponse(file.blobId, { download: file.download, range }))
      .catch((err: unknown) => {
        log('fichier reçu', err);
        return new Response('Fichier indisponible.', {
          status: 500,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }),
  );
});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  void wake();
  void welcome(reason).catch((e: unknown) => log('onglet d’accueil', e));
});
chrome.runtime.onStartup.addListener(() => void wake());
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== KEEPALIVE_ALARM) return;
  void wake();
  void updater.check().catch(updateFailed);
});

async function welcome(reason: string): Promise<void> {
  if (opensWelcome(reason, (await engine()).state().phase)) await openWelcome();
}

async function wake(): Promise<void> {
  await chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
  try {
    (await engine()).ensureConnected();
  } catch (e) {
    log('démarrage', e);
  }
}

function onPush(e: Engine, push: Push): void {
  for (const port of popups) port.postMessage(push);
  if (push.type === 'state') void updateMenus(push.state);
  if (push.type === 'item') void during(deliverItem(e, push.item));
  if (push.type === 'state' || push.type === 'item') void updateBadge(e.state());
  if (push.type === 'person-joined') void personJoined(push);
  if (push.type === 'read') void clearRead(e, push.channel, push.until);
}

async function personJoined(p: Extract<Push, { type: 'person-joined' }>): Promise<void> {
  if (popups.size > 0) return;
  const admin = (await engine()).state().admin;
  await chrome.notifications.create(`joined:${p.user}`, {
    type: 'basic',
    iconUrl: 'icons/icon-128.png',
    title: admin ? `${p.name} a rejoint OldTown` : 'OldTown',
    message: admin
      ? `Depuis ${p.deviceName}. Empreinte : ${p.fingerprint}`
      : `${p.name} a rejoint OldTown.`,
  });
}

let outageTimer: ReturnType<typeof setTimeout> | undefined;
let outageFor: number | undefined;
let flashUntil = 0;

async function updateBadge(state: StateView): Promise<void> {
  const ready = state.phase === 'ready';
  const offline = ready && state.connection !== 'online' && state.connection !== 'auth_failed';
  const since = offline ? state.offlineSince : undefined;
  if (since !== outageFor) {
    outageFor = since;
    clearTimeout(outageTimer);
    const left = since === undefined ? -1 : since + LONG_OUTAGE_MS - Date.now();
    if (left >= 0) {
      outageTimer = setTimeout(
        () => void engine().then((e) => updateBadge(e.state())),
        left + 1_000,
      );
    }
  }
  const items = ready ? await (await engine()).history() : [];
  const shown = badge({
    refused: ready && state.connection === 'auth_failed',
    offlineFor: since === undefined ? 0 : Date.now() - since,
    flashing: Date.now() < flashUntil,
    unread: totalUnread(
      state.group?.members ?? [],
      items,
      state.device?.id,
      state.people,
      state.opened,
    ),
  });
  await setBadgeColors(shown.tone === 'problem' ? BADGE.problem : BADGE.ok);
  await chrome.action.setBadgeText({ text: shown.text });
}

async function setBadgeColors(background: string): Promise<void> {
  await chrome.action.setBadgeBackgroundColor({ color: background });
  await chrome.action.setBadgeTextColor({ color: BADGE.text });
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== POPUP_PORT || !fromThisExtension(port.sender)) {
    port.disconnect();
    return;
  }
  popups.add(port);
  port.onDisconnect.addListener(() => popups.delete(port));
  const chat = isPopupPage(port.sender) ? takePendingChat() : undefined;
  void engine()
    .then((e) => {
      port.postMessage({ type: 'state', state: e.state() } satisfies Push);
      if (chat !== undefined) port.postMessage({ type: 'open', channel: chat } satisfies Push);
    })
    .catch((err: unknown) => log('ouverture de la popup', err));
});

function isPopupPage(sender?: chrome.runtime.MessageSender): boolean {
  if (!sender?.url) return false;
  return new URL(sender.url).pathname === '/index.html';
}

function takePendingChat(): string | undefined {
  const chat = pendingChat;
  pendingChat = undefined;
  return chat && Date.now() < chat.until ? chat.channel : undefined;
}

function rememberChat(e: Engine, item: Item): void {
  pendingChat = {
    channel: channelOf(item, e.state().device?.id),
    until: Date.now() + PENDING_CHAT_MAX_AGE,
  };
}

function fromThisExtension(sender?: chrome.runtime.MessageSender): boolean {
  return (
    sender?.id === chrome.runtime.id && (sender.url?.startsWith(chrome.runtime.getURL('')) ?? false)
  );
}

chrome.runtime.onMessage.addListener((msg: Request & { target?: string }, sender, reply) => {
  if (msg.target === 'offscreen') return false;
  if (!fromThisExtension(sender)) return false;
  during(handle(msg)).then(
    (value) => reply({ ok: true, value } satisfies Reply),
    (err: unknown) =>
      reply({
        ok: false,
        error: detailOf(err),
        kind: kindOf(err),
        ...(err instanceof RelayError ? { code: err.code } : {}),
      } satisfies Reply),
  );
  return true;
});

async function handle(req: Request): Promise<unknown> {
  const e = await engine();
  switch (req.type) {
    case 'state':
      return e.state();
    case 'setup-offer':
      return e.setupOffer(req.serverUrl, req.name, req.kind);
    case 'setup-code':
      return e.setupCode(req.text, req.serverUrl, req.name, req.kind);
    case 'cancel-pairing':
    case 'forget':
      return e.forget();
    case 'send':
      await e.setRecipient(req.to);
      return e.send(req.text, req.to);
    case 'set-recipient':
      return e.setRecipient(req.to);
    case 'history':
      return e.history();
    case 'clear-history':
      return e.clearHistory();
    case 'devices':
      return e.devices();
    case 'rotate':
      return e.rotate(req.exclude);
    case 'set-server-url':
      return e.setServerUrl(req.url);
    case 'send-file':
      await e.setRecipient(req.to);
      return e.sendFile({
        path: req.path,
        name: req.name,
        mime: req.mime,
        size: req.size,
        to: req.to,
      });
    case 'download-all':
      return downloadAll(e, req.msgId);
    case 'send-post':
      await e.setRecipient(req.to);
      return e.sendPost(req.text, req.files, req.to);
    case 'setup-invite':
      return e.setupInvite(req.text, req.name, req.kind);
    case 'mark-read':
      await e.markRead(req.channel);
      return clearRead(e, req.channel);
    case 'reconnect':
      return e.ensureConnected();
    case 'retry-upload':
      return e.retryUpload(req.path);
    case 'cancel-upload':
      return e.cancelUpload(req.path);
    case 'retry-download':
      return e.cacheFile(req.msgId, req.blobId);
    case 'dismiss-file-error':
      return e.dismissFileError(req.msgId, req.blobId);
    case 'dismiss-lost':
      return e.dismissLostItems();
    case 'refresh-directory':
      return e.refreshDirectory();
    case 'admin-init':
      return e.adminInit();
    case 'users':
      return e.users();
    case 'invite':
      return e.invite(req.name, req.links);
    case 'reinvite':
      return e.reinvite(req.user);
    case 'revoke-user':
      return e.revokeUser(req.user);
    case 'rename-user':
      return e.renameUser(req.user, req.name);
    case 'link-set':
      return e.linkSet(req.from, req.to, req.allowed);
    case 'update-device':
      return e.updateDevice(req.device, req.settings);
    case 'rename-device':
      return e.renameDevice(req.device, req.name);
    case 'remove-device':
      return e.removeDevice(req.device);
    case 'mute-service':
      return e.muteService(req.service, req.muted);
    case 'photos':
      return e.photos();
    case 'set-photo':
      return e.setPhoto(req.photo);
  }
}

async function clearRead(e: Engine, channel: string, until?: number): Promise<void> {
  const shown = Object.keys(await chrome.notifications.getAll());
  if (shown.length === 0) return;
  const me = e.state().device?.id;
  const ids = notificationsToClear(shown, await e.history(), channel, me, until);
  await Promise.all(ids.map((id) => chrome.notifications.clear(id)));
}

let menuKey = '';

async function updateMenus(state: StateView): Promise<void> {
  const others =
    state.group?.members
      .filter((m) => m.device_id !== state.device?.id)
      .map((m) => [m.device_id, m.name]) ?? [];
  const people = state.people
    .filter((p) => p.user !== state.me && p.role !== 'service')
    .map((p) => [userChannel(p.user), p.name]);
  const key = JSON.stringify([others, people]);
  if (key === menuKey) return;
  menuKey = key;
  await chrome.contextMenus.removeAll();
  if (state.phase !== 'ready') return;
  const contexts: [
    `${chrome.contextMenus.ContextType}`,
    ...`${chrome.contextMenus.ContextType}`[],
  ] = ['page', 'link', 'selection', 'image'];
  chrome.contextMenus.create({ id: MENU_ROOT, title: 'Envoyer à OldTown', contexts });
  for (const [id, name] of others) {
    chrome.contextMenus.create({ id: `to:${id}`, parentId: MENU_ROOT, title: name, contexts });
  }
  if (people.length > 0) {
    chrome.contextMenus.create({
      id: 'people',
      parentId: MENU_ROOT,
      type: 'separator',
      contexts,
    });
    for (const [channel, name] of people) {
      chrome.contextMenus.create({
        id: `to:${channel}`,
        parentId: MENU_ROOT,
        title: name,
        contexts,
      });
    }
  }
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const id = String(info.menuItemId);
  if (!id.startsWith('to:')) return;
  const to = id.slice(3);
  if (info.mediaType === 'image' && info.srcUrl) {
    void during(sendImage(info.srcUrl, to));
    return;
  }
  const text = info.selectionText ?? info.linkUrl ?? info.pageUrl ?? tab?.url;
  if (text) void during(sendFromBrowser(text, to));
});

async function sendImage(src: string, to: string): Promise<void> {
  try {
    const res = await fetch(src, { credentials: 'omit' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    const path = `outgoing/${crypto.randomUUID()}`;
    await opfs.writeBlob(path, blob);
    const e = await engine();
    await e.setRecipient(to);
    await flashSent();
    await e.sendFile({
      path,
      name: imageName(src, blob.type),
      mime: blob.type,
      size: blob.size,
      to,
    });
  } catch (err) {
    log('lecture de l’image', err);
    const query = new URLSearchParams({ image: src, to });
    await chrome.windows.create({
      url: `send.html?${query.toString()}`,
      type: 'popup',
      width: 420,
      height: 360,
    });
  }
}

function lastPathSegment(src: string): string | undefined {
  try {
    return decodeURIComponent(new URL(src).pathname.split('/').pop() ?? '') || undefined;
  } catch {
    return undefined;
  }
}

function imageName(src: string, mime: string): string {
  const base = lastPathSegment(src) ?? 'image';
  const ext = /^image\/(\w+)/.exec(mime)?.[1]?.replace('jpeg', 'jpg');
  return ext && !base.toLowerCase().endsWith(`.${ext}`) ? `${base}.${ext}` : base;
}

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === COMMAND_SEND_PAGE) {
    const url = tab?.url;
    if (url) void during(sendShortcut(url));
  } else if (command === COMMAND_SEND_CLIPBOARD) {
    void during(sendClipboard());
  } else if (command === COMMAND_FILL_OTP && tab?.id !== undefined) {
    void fillLastOtp(tab.id);
  }
});

async function sendClipboard(): Promise<void> {
  let text: string;
  try {
    text = await readClipboard();
  } catch (err) {
    log('lecture du presse-papiers', err);
    text = '';
  }
  if (!text.trim()) {
    await problem('Le presse-papiers ne contient pas de texte.', 'Rien à envoyer');
    return;
  }
  await sendShortcut(text);
}

async function sendShortcut(text: string): Promise<void> {
  const e = await engine();
  const to = shortcutChannel(e.state(), await e.history());
  if (to === undefined) {
    await problem('Aucun autre appareil à qui envoyer.');
    return;
  }
  await sendFromBrowser(text, to, true);
}

async function problem(message: string, title = 'OldTown : envoi impossible'): Promise<void> {
  await chrome.notifications.create({
    type: 'basic',
    iconUrl: 'icons/icon-128.png',
    title,
    message,
  });
}

const retries = new Map<string, { text: string; to: string }>();

async function sendFailed(e: Engine, err: unknown, text: string, to: string): Promise<void> {
  const state = e.state();
  const user = parseChannel(to).user;
  const shown = userError(
    kindOf(err),
    {
      place: 'send',
      admin: state.admin,
      device: 'computer',
      ...(user ? { name: e.person(user)?.name ?? '' } : {}),
    },
    detailOf(err),
  );
  if (shown.display === 'none') return;
  const id = `${RETRY_PREFIX}${crypto.randomUUID()}`;
  const retry = shown.actions.includes('retry');
  if (retry) retries.set(id, { text, to });
  const generic = shown.text === 'Message non envoyé.';
  await chrome.notifications.create(id, {
    type: 'basic',
    iconUrl: 'icons/icon-128.png',
    title: generic ? 'OldTown' : 'Message non envoyé',
    message: [shown.text, shown.detail].filter(Boolean).join('\n'),
    ...(retry ? { buttons: [{ title: actionLabel('retry') }] } : {}),
  });
}

async function flashSent(): Promise<void> {
  flashUntil = Date.now() + FLASH_MS;
  const e = await engine();
  await updateBadge(e.state());
  setTimeout(() => void updateBadge(e.state()), FLASH_MS + 50);
}

async function sendFromBrowser(text: string, to: string, shortcut = false): Promise<void> {
  const e = await engine();
  try {
    await e.setRecipient(to);
    await e.send(text, to);
    if (shortcut) await flashSent();
  } catch (err) {
    log('envoi', err);
    await sendFailed(e, err, text, to);
  }
}

function isWebLink(item: Item): boolean {
  return item.kind === 'link' && /^https?:\/\//i.test(item.body);
}

async function focusedWindow(): Promise<chrome.windows.Window | undefined> {
  try {
    const w = await chrome.windows.getLastFocused();
    return w.focused ? w : undefined;
  } catch {
    return undefined;
  }
}

async function openPopup(windowId?: number): Promise<boolean> {
  try {
    await chrome.action.openPopup(windowId === undefined ? {} : { windowId });
    return true;
  } catch (e) {
    log('ouverture de la popup', e);
    return false;
  }
}

async function deliver(e: Engine, item: Item): Promise<void> {
  if (popups.size > 0) return;
  const recent = Date.now() - Date.parse(item.createdAt) < AUTO_OPEN_MAX_AGE;
  const win = recent ? await focusedWindow() : undefined;
  if (win) {
    if (isWebLink(item)) {
      await chrome.tabs.create({ url: item.body, active: true, windowId: win.id });
      return;
    }
    rememberChat(e, item);
    if (await openPopup(win.id)) return;
  }
  await notify(e, item);
}

async function deliverItem(e: Engine, item: Item): Promise<void> {
  if (item.outgoing) return;
  const alerted = alertsOnArrival(item, primaryOf(e.state()));
  if (item.kind === 'otp') {
    await deliverOtp(e, item, alerted);
    return;
  }
  if (!alerted) return;
  const file = item.file;
  if (!file) {
    await deliver(e, item);
    return;
  }
  if (file.cached || file.error || popups.size > 0) return;
  const recent = Date.now() - Date.parse(item.createdAt) < AUTO_OPEN_MAX_AGE;
  const win = recent ? await focusedWindow() : undefined;
  if (win && e.state().relayAccess) {
    const small = file.size <= AUTO_CACHE_MAX;
    if (small && isViewable(file.mime) && e.state().admin) {
      await chrome.tabs.create({
        url: fileUrl(file.blobId, file.name),
        active: true,
        windowId: win.id,
      });
      return;
    }
    if (!small || isViewable(file.mime)) {
      rememberChat(e, item);
      if (await openPopup(win.id)) return;
    }
  }
  await notify(e, item);
}

async function deliverOtp(e: Engine, item: Item, alerted: boolean): Promise<void> {
  const otp = item.otp;
  if (!otp || !isLive(otp.expiresAt)) return;
  if (!autoFillAllowed(item)) {
    if (popups.size > 0 || !alerted) return;
    await chrome.notifications.create(item.msgId, {
      type: 'basic',
      iconUrl: 'icons/icon-128.png',
      title: senderTitle(e, item),
      message: `Code de ${otherSender(e, item)} : ${otp.display}`,
      buttons: [{ title: 'Copier' }],
    });
    return;
  }
  try {
    await copy(item.body);
  } catch (err) {
    log('copie du code', err);
  }
  let filled = false;
  let grant = false;
  if (otp.verified) {
    const tab = await activeTab();
    const url = tab?.url ? new URL(tab.url) : undefined;
    if (
      tab?.id !== undefined &&
      url?.protocol === 'https:' &&
      sameSite(url.hostname, otp.senderDomain)
    ) {
      filled = (await fillTab(tab.id, item.body, false)) === 'filled';
    }
    grant = !filled && !(await chrome.permissions.contains({ origins: OTP_ORIGINS }));
  }
  if (popups.size > 0 || !alerted) return;
  const from = otp.senderName ? `${otp.senderName} (${otp.senderDomain})` : otp.senderDomain;
  await chrome.notifications.create(item.msgId, {
    type: 'basic',
    iconUrl: 'icons/icon-128.png',
    title: `Code ${otp.display}`,
    message: filled
      ? `${from} : rempli dans la page et copié.`
      : `${from} : copié. Le raccourci (Alt+Shift+O) le remplit dans la page.`,
    contextMessage: otp.verified
      ? undefined
      : 'Expéditeur non vérifié : regardez bien la page avant de saisir le code.',
    buttons: grant
      ? [{ title: 'Copier' }, { title: 'Remplir les codes d’office' }]
      : [{ title: 'Copier' }],
  });
}

async function activeTab(): Promise<chrome.tabs.Tab | undefined> {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return tab;
  } catch {
    return undefined;
  }
}

async function fillTab(
  tabId: number,
  code: string,
  focused: boolean,
): Promise<FillResult | 'error'> {
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      func: fillOtp,
      args: [code, focused],
    });
    return result?.result ?? 'error';
  } catch (err) {
    log('remplissage du code', err);
    return 'error';
  }
}

async function fillLastOtp(tabId: number): Promise<void> {
  const items = await (await engine()).history();
  const last = items
    .filter((i) => i.kind === 'otp' && !i.outgoing && i.otp && isLive(i.otp.expiresAt))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
  if (!last) {
    await problem('Aucun code reçu encore valable.', 'OldTown : pas de code');
    return;
  }
  const result = await fillTab(tabId, last.body, true);
  if (result === 'filled') await flashSent();
  else if (result === 'no-field') {
    await problem(
      'Aucun champ de code trouvé : cliquez dans le champ, puis refaites le raccourci.',
      'OldTown : code non rempli',
    );
  } else await problem('Cette page ne peut pas être remplie.', 'OldTown : code non rempli');
}

function fileAction(item: Item): 'open' | 'download' | 'popup' {
  const file = item.file;
  if (!file || file.size > AUTO_CACHE_MAX) return 'popup';
  return isViewable(file.mime) ? 'open' : 'download';
}

function otherSender(e: Engine, item: Item): string {
  return (item.fromUser ? e.person(item.fromUser)?.name : undefined) ?? item.fromName;
}

function senderTitle(e: Engine, item: Item): string {
  const person = item.fromUser ? e.person(item.fromUser)?.name : undefined;
  return person ? `${person} · ${item.fromName}` : item.fromName;
}

async function notify(e: Engine, item: Item): Promise<void> {
  const file = item.file;
  const hint = {
    open: 'Cliquer pour ouvrir',
    download: 'Cliquer pour télécharger',
    popup: 'Cliquer pour voir dans OldTown',
  };
  await chrome.notifications.create(item.msgId, {
    type: 'basic',
    iconUrl: 'icons/icon-128.png',
    title: senderTitle(e, item),
    message: file
      ? `📎 ${file.name} (${humanSize(file.size)})`
      : item.files
        ? item.body.slice(0, 500) || postSummary(item.files)
        : item.body.slice(0, 500),
    contextMessage: file
      ? hint[fileAction(item)]
      : isWebLink(item)
        ? 'Cliquer pour ouvrir'
        : undefined,
    buttons: file || (item.files && !item.body) ? undefined : [{ title: 'Copier' }],
  });
}

async function openFileItem(e: Engine, item: Item): Promise<void> {
  const file = item.file;
  if (!file) return;
  const action = fileAction(item);
  if (action === 'popup') {
    rememberChat(e, item);
    await showExtension();
    return;
  }
  const download = action === 'download';
  await chrome.tabs.create({ url: fileUrl(file.blobId, file.name, download), active: !download });
}

chrome.notifications.onClicked.addListener((id) => {
  void (async () => {
    await chrome.notifications.clear(id);
    const e = await engine();
    const item = await e.item(id);
    if (item && isWebLink(item)) {
      await chrome.tabs.create({ url: item.body });
      return;
    }
    if (item?.file) {
      await openFileItem(e, item);
      return;
    }
    if (item) rememberChat(e, item);
    await showExtension();
  })().catch((e: unknown) => log('notification', e));
});

async function showExtension(): Promise<void> {
  const win = await focusedWindow();
  if (win && (await openPopup(win.id))) return;
  await chrome.windows.create({ url: 'index.html', type: 'popup', width: 400, height: 640 });
}

chrome.notifications.onButtonClicked.addListener((id, button) => {
  if (id.startsWith(RETRY_PREFIX)) {
    const retry = retries.get(id);
    retries.delete(id);
    void chrome.notifications.clear(id);
    if (retry) void during(sendFromBrowser(retry.text, retry.to));
    else void showExtension().catch((e: unknown) => log('notification', e));
    return;
  }
  if (button === NOTIFICATION_GRANT_OTP) {
    void grantOtp(id).catch((e: unknown) => log('accès aux sites', e));
    return;
  }
  if (button !== NOTIFICATION_COPY) return;
  void (async () => {
    const item = await (await engine()).item(id);
    if (item) await copy(item.body);
    await chrome.notifications.clear(id);
  })().catch((e: unknown) => log('copie', e));
});

async function grantOtp(id: string): Promise<void> {
  await chrome.notifications.clear(id);
  await chrome.windows.create({
    url: 'send.html?grant=otp',
    type: 'popup',
    width: 420,
    height: 300,
  });
}

let creatingOffscreen: Promise<void> | undefined;

async function offscreen<T>(message: OffscreenMessage): Promise<T> {
  const url = chrome.runtime.getURL('offscreen.html');
  const contexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [url],
  });
  if (contexts.length === 0) {
    creatingOffscreen ??= chrome.offscreen
      .createDocument({
        url: 'offscreen.html',
        reasons: [chrome.offscreen.Reason.CLIPBOARD, chrome.offscreen.Reason.BLOBS],
        justification:
          'Copier un élément reçu, lire le presse-papiers pour un raccourci, ou enregistrer un fichier reçu',
      })
      .finally(() => (creatingOffscreen = undefined));
    await creatingOffscreen;
  }
  return (await chrome.runtime.sendMessage(message)) as T;
}

const rescued = new Map<number, string>();

chrome.downloads.onCreated.addListener((item) => {
  if (!item.url.startsWith(chrome.runtime.getURL(''))) return;
  const file = parseFilePath(new URL(item.url));
  if (!file) return;
  void during(rescueDownload(item.id, item.url, file.name)).catch((e: unknown) =>
    log('enregistrement d’un fichier reçu', e),
  );
});

chrome.downloads.onChanged.addListener((delta) => {
  const url = rescued.get(delta.id);
  const state = delta.state?.current;
  if (!url || !state || state === 'in_progress') return;
  rescued.delete(delta.id);
  void offscreen({ target: 'offscreen', type: 'revoke', url }).catch(() => undefined);
});

async function downloadAll(e: Engine, msgId: string): Promise<void> {
  const item = await e.item(msgId);
  for (const f of item ? filesOf(item) : []) {
    const blobUrl = await offscreen<string | null>({
      target: 'offscreen',
      type: 'blob',
      url: fileUrl(f.blobId, f.name),
    });
    if (!blobUrl) continue;
    const id = await chrome.downloads.download({ url: blobUrl, filename: saveName(f.name) });
    rescued.set(id, blobUrl);
  }
}

async function rescueDownload(id: number, url: string, name: string): Promise<void> {
  await chrome.downloads.cancel(id).catch(() => undefined);
  await chrome.downloads.erase({ id });
  const source = new URL(url);
  source.search = '';
  const blobUrl = await offscreen<string | null>({
    target: 'offscreen',
    type: 'blob',
    url: source.href,
  });
  if (!blobUrl) {
    await problem('Ce fichier n’est plus disponible.', 'OldTown : enregistrement impossible');
    return;
  }
  const next = await chrome.downloads.download({ url: blobUrl, filename: name, saveAs: true });
  rescued.set(next, blobUrl);
}

async function copy(text: string): Promise<void> {
  await offscreen<boolean>({ target: 'offscreen', type: 'copy', text });
}

async function readClipboard(): Promise<string> {
  return (await offscreen<string | null>({ target: 'offscreen', type: 'read' })) ?? '';
}
