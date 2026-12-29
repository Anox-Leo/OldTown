import {
  type FileView,
  type Item,
  POPUP_PORT,
  type Push,
  type StateView,
  filesOf,
} from '../shared/api';
import { geckoDownload } from '../platform/gecko-download';
import { OtFailure, detailOf } from '../shared/failure';
import { FILE_GONE, type FileFamily, familyOf, isGone, saveName } from '../shared/files';
import { followTheme } from '../shared/theme';
import { actionLabel, kindOf, userError } from '../shared/user-error';
import { $, request } from './page';

const TEXT_MAX = 2 * 1024 * 1024;

const blobId = location.hash.slice(1);

interface Received {
  item: Item;
  file: FileView;
}

followTheme();
window.addEventListener('hashchange', () => location.reload());

async function find(): Promise<Received | undefined> {
  for (const item of await request<Item[]>({ type: 'history' })) {
    const file = filesOf(item).find((f) => f.blobId === blobId);
    if (file) return { item, file };
  }
  return undefined;
}

async function open(): Promise<void> {
  const found = await find();
  if (!found || isGone(found.file, found.item)) {
    $('status').textContent = FILE_GONE;
    return;
  }
  const { file } = found;
  document.title = file.name;
  $('name').textContent = file.name;
  const content = await loading(found);
  const family = familyOf(file.mime);
  const type = family ? file.mime.toLowerCase() : 'application/octet-stream';
  const received = new File([content], saveName(file.name), { type });
  const url = URL.createObjectURL(received);
  offerSave(url, received.name);
  if (family) $('view').replaceChildren(await display(family, received, url));
}

async function loading(found: Received): Promise<Blob> {
  const progress = $<HTMLProgressElement>('progress');
  progress.hidden = false;
  try {
    if (!found.file.cached) await receive(found, progress);
    progress.removeAttribute('value');
    return await request<Blob>({ type: 'file', blobId });
  } finally {
    progress.hidden = true;
  }
}

async function receive({ item }: Received, progress: HTMLProgressElement): Promise<void> {
  const key = item.files ? blobId : item.msgId;
  const port = chrome.runtime.connect({ name: POPUP_PORT });
  port.onMessage.addListener((push: Push) => {
    if (push.type !== 'state') return;
    const transfer = push.state.transfers.find((t) => t.id === key && !t.error);
    if (!transfer) return;
    progress.max = transfer.total || 1;
    progress.value = transfer.done;
  });
  try {
    await request({ type: 'retry-download', msgId: item.msgId, blobId });
  } finally {
    port.disconnect();
  }
  const file = (await find())?.file;
  if (!file) throw new OtFailure('file_expired', FILE_GONE);
  if (!file.cached) throw new OtFailure(file.errorKind ?? 'interrupted', file.error ?? '');
}

function offerSave(url: string, name: string): void {
  const save = $<HTMLButtonElement>('save');
  save.onclick = () => void geckoDownload(url, name).catch(fail);
  save.hidden = false;
  window.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 's') return;
    e.preventDefault();
    save.click();
  });
}

async function display(family: FileFamily, file: File, url: string): Promise<HTMLElement> {
  if (family === 'text') {
    const text = document.createElement('pre');
    const start = await file.slice(0, TEXT_MAX).bytes();
    const cut = file.size > TEXT_MAX;
    text.textContent = new TextDecoder(encodingOf(start)).decode(start, { stream: cut });
    if (cut) $('status').textContent = 'Seul le début est affiché.';
    return text;
  }
  if (family === 'pdf') {
    const frame = document.createElement('iframe');
    frame.title = file.name;
    frame.src = url;
    return frame;
  }
  const media = family === 'image' ? new Image() : document.createElement(family);
  media.onerror = () => {
    media.remove();
    $('status').textContent = 'Ce fichier ne peut pas être affiché.';
  };
  if (media instanceof HTMLImageElement) {
    media.alt = file.name;
    media.onclick = () => media.classList.toggle('full');
  } else media.controls = true;
  media.src = url;
  return media;
}

function encodingOf([first, second]: Uint8Array): string {
  if (first === 0xff && second === 0xfe) return 'utf-16le';
  return first === 0xfe && second === 0xff ? 'utf-16be' : 'utf-8';
}

async function fail(e: unknown): Promise<void> {
  const admin = await request<StateView>({ type: 'state' }).then(
    (state) => state.admin,
    () => false,
  );
  const kind = kindOf(e);
  const place = kind === 'relay_access' ? 'receive' : 'download';
  const shown = userError(kind, { place, admin, device: 'computer' }, detailOf(e));
  $('error').textContent = shown.text ?? '';
  const act = $<HTMLButtonElement>('act');
  const action = shown.actions.find((a) => a === 'retry' || a === 'grant_relay');
  act.hidden = action === undefined;
  if (action === undefined) return;
  if (action === 'grant_relay') chrome.permissions.onAdded.addListener(() => location.reload());
  act.textContent = actionLabel(action);
  act.onclick = async () => {
    if (action === 'grant_relay') await chrome.windows.create(GRANT_RELAY);
    else location.reload();
  };
}

const GRANT_RELAY = {
  url: 'send.html?grant=relay',
  type: 'popup',
  width: 420,
  height: 240,
} as const;

open().catch(fail);
