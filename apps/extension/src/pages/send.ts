import { platform } from '../platform';
import {
  type Item,
  type Reply,
  type Request,
  type StateView,
  shortcutChannel,
  userChannel,
} from '../shared/api';
import { OtFailure, detailOf } from '../shared/failure';
import { humanSize } from '../shared/format';
import { writeBlob } from '../shared/opfs';
import { OTP_ORIGINS, originPattern, relayOrigin } from '../shared/origins';
import { followTheme } from '../shared/theme';
import {
  type ErrorAction,
  type ErrorKind,
  type ErrorPlace,
  actionLabel,
  kindOf,
  userError,
} from '../shared/user-error';

followTheme();

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const params = new URLSearchParams(location.search);
const image = params.get('image');
const page = params.get('page');
const grantRelay = params.get('grant') === 'relay';
const grantOtp = params.get('grant') === 'otp';

let admin = false;

async function request<T>(req: Request): Promise<T> {
  const reply = (await chrome.runtime.sendMessage(req)) as Reply<T> | undefined;
  if (!reply) throw new OtFailure('unavailable', 'le service worker ne répond pas');
  if (!reply.ok) throw new OtFailure(reply.kind ?? 'internal', reply.error);
  return reply.value;
}

function clearError(): void {
  $('error').textContent = '';
  $('details').hidden = true;
  $('act').hidden = true;
}

function fail(e: unknown, place: ErrorPlace, name?: string): void {
  const go = $<HTMLButtonElement>('go');
  go.disabled = false;
  const shown = userError(
    kindOf(e),
    { place, admin, device: 'computer', ...(name ? { name } : {}) },
    detailOf(e),
  );
  $('error').textContent = shown.text ?? '';
  $('details').hidden = !shown.detail;
  $('detail').textContent = shown.detail ?? '';
  const action = shown.actions.find((a) => a in ACTIONS && !(a === 'grant_relay' && !go.hidden));
  const act = $<HTMLButtonElement>('act');
  act.hidden = action === undefined;
  if (action === undefined) return;
  act.textContent = actionLabel(action);
  act.onclick = () => {
    clearError();
    ACTIONS[action]?.(go);
  };
}

const ACTIONS: Partial<Record<ErrorAction, (go: HTMLButtonElement) => void>> = {
  retry: (go) => (go.disabled || go.hidden ? location.reload() : go.click()),
  grant_relay: (go) => go.click(),
  open_app: () => void chrome.action.openPopup().catch(() => undefined),
};

function failure(kind: ErrorKind, detail: string): OtFailure {
  return new OtFailure(kind, detail);
}

function grant(origins: string[]): Promise<boolean> {
  return chrome.permissions.request({ origins });
}

async function send(blob: Blob, name: string, to: string): Promise<void> {
  const path = `outgoing/${crypto.randomUUID()}`;
  await writeBlob(path, blob, (done, total) => {
    $('status').textContent = `Préparation de ${name} : ${Math.floor((done * 100) / total)} %`;
  });
  const req: Request = { type: 'send-file', path, name, mime: blob.type, size: blob.size, to };
  void request<string>(req).catch(() => undefined);
}

async function main(): Promise<void> {
  const state = await request<StateView>({ type: 'state' });
  admin = state.admin;
  const device = state.device;
  if (state.phase !== 'ready' || !device) {
    for (const id of ['files', 'to', 'go']) $(id).hidden = true;
    fail(failure('not_paired', 'pas encore dans un groupe'), 'grant');
    return;
  }
  const relay = relayOrigin(device.serverUrl);
  const select = $<HTMLSelectElement>('to');
  for (const m of state.group?.members ?? []) {
    if (m.device_id === device.id) continue;
    select.add(new Option(m.name, m.device_id));
  }
  for (const p of state.people) {
    if (p.user === state.me || p.role === 'service') continue;
    select.add(new Option(p.name, userChannel(p.user)));
  }
  const history = await request<Item[]>({ type: 'history' });
  select.value = params.get('to') ?? shortcutChannel(state, history) ?? '';
  const go = $<HTMLButtonElement>('go');
  const files = $<HTMLInputElement>('files');

  if (grantOtp) {
    $('title').textContent = 'Remplir les codes d’office';
    files.hidden = true;
    select.hidden = true;
    $('ask').textContent =
      'Autoriser OldTown à accéder aux pages HTTPS ? Il y remplira lui-même un code reçu, seulement sur le site qui l’a envoyé. (révocable dans les réglages du navigateur)';
    $('ask').hidden = false;
    go.textContent = 'Autoriser';
    go.disabled = false;
    go.onclick = async () => {
      go.disabled = true;
      clearError();
      try {
        if (!(await grant(OTP_ORIGINS))) {
          go.disabled = false;
          return;
        }
        $('status').textContent =
          'Autorisé : les prochains codes seront remplis d’office. Pour celui-ci : Alt+Shift+O.';
        setTimeout(() => window.close(), 2500);
      } catch (e) {
        fail(e, 'setting');
      }
    };
    return;
  }

  if (grantRelay) {
    $('title').textContent = 'Accès au relais';
    $('ask').textContent = 'Autoriser OldTown à échanger des fichiers ?';
    $('ask').hidden = false;
    files.hidden = true;
    select.hidden = true;
    go.textContent = 'Autoriser';
    go.disabled = false;
    go.onclick = async () => {
      go.disabled = true;
      clearError();
      try {
        if (!(await grant([relay]))) throw failure('relay_access', 'accès au relais refusé');
        window.close();
      } catch (e) {
        fail(e, 'grant');
      }
    };
    return;
  }

  if (page) {
    $('title').textContent = 'Envoyer la page';
    $('ask').textContent = 'Autoriser OldTown à lire l’adresse des pages que vous envoyez ?';
    $('ask').hidden = false;
    files.hidden = true;
    go.textContent = 'Autoriser et envoyer';
    go.disabled = false;
    go.onclick = async () => {
      go.disabled = true;
      clearError();
      $('status').textContent = '';
      try {
        if (!(await platform.askToRead('address'))) {
          $('status').textContent = 'Rien n’est parti.';
          go.disabled = false;
          return;
        }
        await request({ type: 'send', text: page, to: select.value });
        window.close();
      } catch (e) {
        fail(e, 'send');
      }
    };
    return;
  }

  if (image) {
    const host = new URL(image).hostname;
    $('title').textContent = 'Envoyer l’image';
    $('ask').textContent =
      `Ce site ne laisse pas lire ses images. Autoriser OldTown à lire les images de ${host} ? (une fois pour ce domaine, révocable dans les réglages du navigateur)`;
    $('ask').hidden = false;
    files.hidden = true;
    go.textContent = 'Autoriser et envoyer';
    go.disabled = false;
    go.onclick = async () => {
      go.disabled = true;
      clearError();
      let place: ErrorPlace = 'grant';
      try {
        if (!(await grant([relay, originPattern(image)]))) {
          throw failure('relay_access', 'accès refusé');
        }
        place = 'send';
        const res = await fetch(image, { credentials: 'omit' }).catch((e: unknown) => {
          throw failure('image_refused', detailOf(e));
        });
        if (!res.ok) throw failure('image_refused', `image illisible (HTTP ${res.status})`);
        const blob = await res.blob();
        const name = decodeURIComponent(new URL(image).pathname.split('/').pop() || 'image');
        place = 'attach';
        await send(blob, name, select.value);
        window.close();
      } catch (e) {
        fail(e, place);
      }
    };
    return;
  }

  files.onchange = () => {
    const list = [...(files.files ?? [])];
    const total = list.reduce((n, f) => n + f.size, 0);
    $('status').textContent = list.length
      ? `${list.length} fichier${list.length > 1 ? 's' : ''}, ${humanSize(total)}`
      : '';
    go.disabled = list.length === 0;
  };
  go.onclick = async () => {
    go.disabled = true;
    clearError();
    let preparing: string | undefined;
    try {
      if (!(await grant([relay]))) throw failure('relay_access', 'accès au relais refusé');
      for (const file of files.files ?? []) {
        preparing = file.name;
        await send(file, file.name, select.value);
      }
      $('status').textContent = 'Envoi lancé : suivi dans la popup.';
      setTimeout(() => window.close(), 1200);
    } catch (e) {
      fail(e, preparing ? 'attach' : 'grant', preparing);
    }
  };
}

main().catch((e: unknown) => fail(e, 'grant'));
