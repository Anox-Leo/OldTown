import type { ErrorKind } from './user-error';

export type Connection = 'offline' | 'connecting' | 'online' | 'auth_failed';

export type ComputerKind = 'laptop' | 'desktop';

export interface DeviceView {
  id: string;
  name: string;
  serverUrl: string;
  kind?: ComputerKind;
  invited?: boolean;
  welcomed?: boolean;
}

export interface PersonDeviceView {
  device_id: string;
  name: string;
  kind?: 'phone' | 'tablet' | 'laptop' | 'desktop' | 'browser' | 'cli' | 'unknown';
  reachable: boolean;
  default: boolean;
  up_to_date: boolean;
  online: boolean;
}

export interface PersonView {
  user: string;
  name: string;
  role: 'admin' | 'member' | 'service';
  muted: boolean;
  devices: PersonDeviceView[];
}

export type DirectoryAlert =
  | { kind: 'fork' }
  | { kind: 'rejected'; user: string; reason: string }
  | { kind: 'keys_changed'; user: string };

export interface MemberView {
  device_id: string;
  name: string;
  sign_fingerprint: string;
  exchange_fingerprint: string;
  added_epoch: number;
}

export interface GroupView {
  epoch: number;
  key_fingerprint: string;
  roster_version: number;
  members: MemberView[];
}

export interface QrView {
  size: number;
  modules: number[];
}

export type PendingView =
  | { kind: 'offer'; qr: QrView; text: string; expiresAt: string }
  | { kind: 'join' }
  | { kind: 'invite'; host?: string; since?: number };

export interface StateView {
  version: string;
  phase: 'unconfigured' | 'pairing' | 'ready';
  device?: DeviceView;
  connection: Connection;
  connectionError?: string;
  connectionKind?: ErrorKind;
  offlineSince?: number;
  pending?: PendingView;
  group?: GroupView;
  recipient: string;
  pendingSends: number;
  transfers: TransferView[];
  relayAccess: boolean;
  people: PersonView[];
  me?: string;
  admin: boolean;
  rootMissing?: { name: string };
  alerts: DirectoryAlert[];
  lostItems: number;
  opened: Record<string, string>;
  inviteError?: string;
  deleting?: string[];
}

export interface PhotosView {
  mine?: string;
  people: Record<string, string>;
}

export const NO_PHOTOS: PhotosView = { people: {} };

export function photoOf(
  photos: PhotosView,
  user: string | undefined,
  me?: string,
): string | undefined {
  if (user === undefined) return undefined;
  return user === me ? photos.mine : photos.people[user];
}

export interface FileView {
  blobId: string;
  name: string;
  mime: string;
  size: number;
  thumb?: string;
  durationMs?: number;
  cached?: boolean;
  error?: string;
  errorKind?: ErrorKind;
}

export interface PostFileRequest {
  path: string;
  name: string;
  mime: string;
  size: number;
  thumb?: string;
  durationMs?: number;
}

export interface TransferView {
  id: string;
  direction: 'up' | 'down';
  name: string;
  done: number;
  total: number;
  error?: string;
  errorKind?: ErrorKind;
  channel?: string;
}

export interface ForwardItem {
  msgId: string;
  blobIds?: string[];
}

export interface OtpView {
  display: string;
  senderName: string;
  senderDomain: string;
  verified: boolean;
  expiresAt: number;
}

export interface Quote {
  msgId: string;
  from: string;
  excerpt: string;
}

export interface Item {
  msgId: string;
  from: string;
  fromName: string;
  createdAt: string;
  kind: 'text' | 'link' | 'file' | 'otp' | 'post';
  body: string;
  file?: FileView;
  files?: FileView[];
  otp?: OtpView;
  outgoing?: boolean;
  to?: string[];
  pending?: boolean;
  awaited?: string[];
  fromUser?: string;
  fromService?: boolean;
  toUser?: string;
  toDevice?: string;
  autoFill?: boolean;
  reply?: Quote;
}

export interface Quoted {
  ids: string[];
  from: string[];
}

export const HISTORY_LEN = 100;

export function filesOf(item: Item): FileView[] {
  return item.files ?? (item.file ? [item.file] : []);
}

export const USER_CHANNEL = 'user:';

export function channelOf(item: Item, me: string | undefined): string {
  if (item.toUser) {
    return item.toDevice
      ? `${USER_CHANNEL}${item.toUser}/${item.toDevice}`
      : `${USER_CHANNEL}${item.toUser}`;
  }
  if (item.fromUser) return `${USER_CHANNEL}${item.fromUser}`;
  const to = item.to ?? [];
  if (item.outgoing) return to.length === 1 ? (to[0] ?? '') : '';
  return to.length === 1 && to[0] === me ? item.from : '';
}

export type Target = { user?: undefined; device: string } | { user: string; device?: string };

export function parseChannel(channel: string): Target {
  if (!channel.startsWith(USER_CHANNEL)) return { device: channel };
  const [user = '', device] = channel.slice(USER_CHANNEL.length).split('/');
  return device ? { user, device } : { user };
}

export function userChannel(user: string, device?: string): string {
  return device ? `${USER_CHANNEL}${user}/${device}` : `${USER_CHANNEL}${user}`;
}

export function inChannel(item: Item, channel: string, me: string | undefined): boolean {
  const c = channelOf(item, me);
  const t = parseChannel(channel);
  if (t.user === undefined) return c === channel;
  if (t.device === undefined) return c === channel || c.startsWith(`${channel}/`);
  return c === channel || (!item.outgoing && item.fromUser === t.user && item.from === t.device);
}

export type ShortcutState = Pick<StateView, 'device' | 'group' | 'people' | 'me' | 'recipient'>;

function canWriteTo(state: ShortcutState, channel: string, devices: readonly string[]): boolean {
  const t = parseChannel(channel);
  if (t.user === undefined) return devices.includes(t.device);
  const person = state.people.find((p) => p.user === t.user);
  if (!person || person.user === state.me || person.role === 'service') return false;
  return t.device === undefined || person.devices.some((d) => d.device_id === t.device);
}

export function shortcutChannel(state: ShortcutState, items: readonly Item[]): string | undefined {
  const me = state.device?.id;
  const profiles = new Map(
    (state.people.find((p) => p.user === state.me)?.devices ?? []).map((d) => [d.device_id, d]),
  );
  const last = new Map<string, number>();
  for (const item of items) {
    const c = channelOf(item, me);
    const t = Date.parse(item.createdAt) || 0;
    if (t > (last.get(c) ?? 0)) last.set(c, t);
  }
  const others = (state.group?.members ?? [])
    .filter((m) => m.device_id !== me && profiles.get(m.device_id)?.kind !== 'cli')
    .sort(
      (a, b) =>
        (last.get(b.device_id) ?? 0) - (last.get(a.device_id) ?? 0) ||
        a.name.localeCompare(b.name, 'fr'),
    );
  const ids = others.map((m) => m.device_id);
  if (canWriteTo(state, state.recipient, ids)) return state.recipient;
  return (others.find((m) => profiles.get(m.device_id)?.default) ?? others[0])?.device_id;
}

export function notificationsToClear(
  shown: readonly string[],
  items: readonly Item[],
  channel: string,
  me: string | undefined,
  until = Infinity,
): string[] {
  const ids = new Set(shown);
  return items
    .filter(
      (i) =>
        ids.has(i.msgId) &&
        !i.outgoing &&
        inChannel(i, channel, me) &&
        (Date.parse(i.createdAt) || 0) <= until,
    )
    .map((i) => i.msgId);
}

export function isPrimary(me: PersonView | undefined, device: string | undefined): boolean {
  const mine = me?.devices ?? [];
  const self = mine.find((d) => d.device_id === device);
  if (!self) return true;
  return self.default || !mine.some((d) => d.default);
}

export function alertsOnArrival(item: Item, primary: boolean): boolean {
  if (item.outgoing) return false;
  if (item.fromUser !== undefined) return primary;
  return item.toUser === undefined;
}

export function primaryOf(state: Pick<StateView, 'people' | 'me' | 'device'>): boolean {
  return isPrimary(
    state.people.find((p) => p.user === state.me),
    state.device?.id,
  );
}

export interface RelayDevice {
  id: string;
  name: string;
  online: boolean;
  member: boolean;
}

export type Request =
  | { type: 'state' }
  | { type: 'setup-offer'; serverUrl: string; name: string; kind: ComputerKind }
  | { type: 'setup-code'; text: string; serverUrl: string; name: string; kind: ComputerKind }
  | { type: 'cancel-pairing' }
  | { type: 'send'; text: string; to: string; reply?: Quote }
  | { type: 'setup-invite'; text: string; name: string; kind: ComputerKind }
  | { type: 'set-recipient'; to: string }
  | { type: 'history' }
  | { type: 'clear-history' }
  | { type: 'devices' }
  | { type: 'rotate'; exclude: string[] }
  | { type: 'set-server-url'; url: string }
  | { type: 'forget' }
  | { type: 'send-file'; path: string; name: string; mime: string; size: number; to: string }
  | { type: 'send-post'; text: string; files: PostFileRequest[]; to: string; reply?: Quote }
  | { type: 'download-all'; msgId: string }
  | { type: 'file'; blobId: string }
  | { type: 'save-file'; msgId: string; blobId: string }
  | { type: 'mark-read'; channel: string }
  | { type: 'reconnect' }
  | { type: 'retry-upload'; path: string }
  | { type: 'cancel-upload'; path: string }
  | { type: 'retry-download'; msgId: string; blobId: string }
  | { type: 'dismiss-file-error'; msgId: string; blobId: string }
  | { type: 'dismiss-lost' }
  | { type: 'refresh-directory' }
  | { type: 'admin-init' }
  | { type: 'users' }
  | { type: 'invite'; name: string; links: string[] }
  | { type: 'reinvite'; user: string }
  | { type: 'revoke-user'; user: string }
  | { type: 'rename-user'; user: string; name: string }
  | { type: 'link-set'; from: string; to: string; allowed: boolean }
  | {
      type: 'update-device';
      device: string;
      settings: { kind?: PersonDeviceView['kind']; reachable?: boolean; default?: boolean };
    }
  | { type: 'rename-device'; device: string; name: string }
  | { type: 'remove-device'; device: string }
  | { type: 'mute-service'; service: string; muted: boolean }
  | { type: 'photos' }
  | { type: 'set-photo'; photo?: string }
  | { type: 'forward'; items: ForwardItem[]; to: string[]; note: string }
  | { type: 'delete'; ids: string[]; everyone: boolean; channel: string };

export interface InvitationView {
  user: string;
  name: string;
  code: string;
  link: string;
  qr: QrView;
  expiresAt: string;
}

export type Reply<T = unknown> =
  { ok: true; value: T } | { ok: false; error: string; kind: ErrorKind; code?: string };

export class RequestError extends Error {
  constructor(
    message: string,
    readonly kind: ErrorKind,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'RequestError';
  }
}

export type Push =
  | { type: 'state'; state: StateView }
  | { type: 'item'; item: Item }
  | { type: 'deleted'; ids: string[] }
  | { type: 'unquoted'; quoted: Quoted }
  | { type: 'delete-refused'; user: string; error: string; kind: ErrorKind }
  | { type: 'open'; channel: string }
  | { type: 'read'; channel: string; until: number }
  | { type: 'photos'; photos: PhotosView }
  | { type: 'person-joined'; user: string; name: string; deviceName: string };

export interface HandedDraft {
  channel: string;
  text: string;
  files: File[];
  reply?: Quote;
}

export interface PanelMessage extends HandedDraft {
  target: 'panel';
  windowId: number;
}

export const POPUP_PORT = 'popup';

export type OffscreenMessage =
  | { target: 'offscreen'; type: 'read' }
  | { target: 'offscreen'; type: 'blob'; url: string }
  | { target: 'offscreen'; type: 'revoke'; url: string };
