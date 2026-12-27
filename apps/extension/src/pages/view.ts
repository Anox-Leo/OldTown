import {
  type FileView,
  type Item,
  POPUP_PORT,
  type Push,
  type StateView,
  filesOf,
} from '../shared/api';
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
  const { item, file } = found;
  document.title = file.name;
  $('name').textContent = file.name;
  if (!file.cached) await receive(item, file);
  const content = await request<Blob>({ type: 'file', blobId });
  const family = familyOf(file.mime);
  const type = family ? file.mime.toLowerCase() : 'application/octet-stream';
  const received = new File([content], saveName(file.name), { type });
  const url = URL.createObjectURL(received);
  offerSave(url, received.name);
  if (family) $('view').replaceChildren(await display(family, received, url));
}

function receive(item: Item, file: FileView): Promise<void> {
  const progress = $<HTMLProgressElement>('progress');
  const port = chrome.runtime.connect({ name: POPUP_PORT });
  progress.hidden = false;
  return new Promise<void>((resolve, reject) => {
    const settle = (files: readonly FileView[]) => {
      const now = files.find((f) => f.blobId === blobId);
      if (now?.cached) resolve();
      else if (now?.error) reject(new OtFailure(now.errorKind ?? 'interrupted', now.error));
    };
    port.onMessage.addListener((push: Push) => {
      if (push.type === 'item' && push.item.msgId === item.msgId) settle(filesOf(push.item));
      if (push.type !== 'state') return;
      const key = item.files ? blobId : item.msgId;
      const transfer = push.state.transfers.find((t) => t.id === key && !t.error);
      if (!transfer) return;
      progress.max = transfer.total || 1;
      progress.value = transfer.done;
    });
    request({ type: 'retry-download', msgId: item.msgId, blobId: file.blobId })
      .then(find)
      .then((found) => settle(found ? filesOf(found.item) : []))
      .catch(reject);
  }).finally(() => {
    port.disconnect();
    progress.hidden = true;
  });
}

function offerSave(url: string, name: string): void {
  const save = $<HTMLButtonElement>('save');
  save.onclick = () => {
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
  };
  save.hidden = false;
  window.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== 's') return;
    e.preventDefault();
    save.click();
  });
}

async function display(family: FileFamily, file: File, url: string): Promise<HTMLElement> {
  if (family === 'text') {
    const text = document.createElement('pre');
    const start = await file.slice(0, TEXT_MAX).arrayBuffer();
    text.textContent = new TextDecoder().decode(start, { stream: true });
    if (file.size > TEXT_MAX) $('status').textContent = 'Seul le début est affiché.';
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

async function fail(e: unknown): Promise<void> {
  const admin = await request<StateView>({ type: 'state' }).then(
    (state) => state.admin,
    () => false,
  );
  const shown = userError(kindOf(e), { place: 'download', admin, device: 'computer' }, detailOf(e));
  $('error').textContent = shown.text ?? '';
  const act = $<HTMLButtonElement>('act');
  const action = shown.actions.find((a) => a === 'retry' || a === 'grant_relay');
  act.hidden = action === undefined;
  if (action === undefined) return;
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

open().catch((e: unknown) => void fail(e));
