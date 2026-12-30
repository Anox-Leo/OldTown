import {
  type FileView,
  type Item,
  type MemberView,
  type PersonDeviceView,
  type PersonView,
  filesOf,
  inChannel,
  parseChannel,
  userChannel,
} from '../shared/api';
import { isPhoto, isVideo, isVisual, postSummary } from '../shared/post';
import { AVATAR_COLORS } from '../shared/tokens';

export type DeviceKind =
  'phone' | 'tablet' | 'laptop' | 'desktop' | 'browser' | 'cli' | 'unknown' | 'person' | 'service';

export type HardwareKind = Exclude<DeviceKind, 'person' | 'service'>;

export function deviceKind(kind?: PersonDeviceView['kind']): HardwareKind {
  return kind ?? 'unknown';
}

export function avatarColor(id: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return AVATAR_COLORS[(h >>> 0) % AVATAR_COLORS.length] ?? AVATAR_COLORS[0];
}

export function initial(name: string): string {
  const first = name
    .normalize('NFC')
    .split(/[\s\-_.]+/u)
    .find(Boolean);
  return ([...(first ?? '')][0] ?? '').toLocaleUpperCase('fr');
}

function latest(items: Iterable<Item>): Item | undefined {
  let last: Item | undefined;
  for (const i of items) {
    if (!last || Date.parse(i.createdAt) > Date.parse(last.createdAt)) last = i;
  }
  return last;
}

const ms = (iso: string | undefined) => Date.parse(iso ?? '') || 0;

const byName = (a: string, b: string) => a.localeCompare(b, 'fr');

export function openedKey(channel: string): string {
  const t = parseChannel(channel);
  return t.user ?? t.device;
}

function fromTheOtherSide(item: Item, channel: string): boolean {
  const t = parseChannel(channel);
  if (item.outgoing) return false;
  return t.user === undefined || item.fromUser === t.user;
}

export function readUntil(items: readonly Item[], channel: string, me: string | undefined): number {
  let last = 0;
  for (const i of items) {
    if (fromTheOtherSide(i, channel) && inChannel(i, channel, me))
      last = Math.max(last, ms(i.createdAt));
  }
  return last;
}

export function unread(
  items: readonly Item[],
  channel: string,
  me: string | undefined,
  opened: Readonly<Record<string, string>>,
): number {
  const since = ms(opened[openedKey(channel)]);
  return items.filter(
    (i) => ms(i.createdAt) > since && fromTheOtherSide(i, channel) && inChannel(i, channel, me),
  ).length;
}

const MAX_COUNT = 99;

export function countLabel(n: number): string {
  return n > MAX_COUNT ? `${MAX_COUNT}+` : String(n);
}

function mePerson(people: readonly PersonView[], me: string | undefined): PersonView | undefined {
  return people.find((p) => p.devices.some((d) => d.device_id === me));
}

export interface BandEntry {
  channel: string;
  name: string;
  kind: DeviceKind;
  color: string;
  unread: number;
  lastAt: number;
}

export function band(
  members: readonly MemberView[],
  items: readonly Item[],
  me: string | undefined,
  people: readonly PersonView[],
  opened: Readonly<Record<string, string>>,
): BandEntry[] {
  const profiles = new Map((mePerson(people, me)?.devices ?? []).map((d) => [d.device_id, d]));
  const entry = (channel: string, name: string, kind: DeviceKind, colorOf: string): BandEntry => ({
    channel,
    name,
    kind,
    color: avatarColor(colorOf),
    unread: unread(items, channel, me, opened),
    lastAt: ms(latest(items.filter((i) => inChannel(i, channel, me)))?.createdAt),
  });
  const devices = members
    .filter((m) => m.device_id !== me && deviceKind(profiles.get(m.device_id)?.kind) !== 'cli')
    .map((m) =>
      entry(m.device_id, m.name, deviceKind(profiles.get(m.device_id)?.kind), m.device_id),
    );
  const services = people
    .filter((p) => p.role === 'service')
    .map((p) => entry(userChannel(p.user), p.name, 'service', p.user));
  return [...devices, ...services].sort(
    (a, b) =>
      b.lastAt - a.lastAt ||
      Number(a.kind === 'service') - Number(b.kind === 'service') ||
      byName(a.name, b.name),
  );
}

export interface PersonRow {
  channel: string;
  name: string;
  color: string;
  last?: Item;
  unread: number;
  online: boolean;
}

export function personOnline(person: PersonView): boolean {
  return person.devices.some((d) => d.reachable && d.online);
}

export function channelOnline(
  channel: string,
  people: readonly PersonView[],
  presence: ReadonlyMap<string, boolean> | undefined,
): boolean | undefined {
  if (!presence) return undefined;
  const target = parseChannel(channel);
  if (target.user === undefined) return presence.get(target.device);
  const person = people.find((p) => p.user === target.user && p.role !== 'service');
  return person ? personOnline(person) : undefined;
}

export function presenceLabel(online: boolean): string {
  return online ? 'en ligne' : 'hors ligne';
}

export function personRows(
  people: readonly PersonView[],
  items: readonly Item[],
  me: string | undefined,
  opened: Readonly<Record<string, string>>,
): PersonRow[] {
  const meUser = mePerson(people, me)?.user;
  return people
    .filter((p) => p.user !== meUser && p.role !== 'service')
    .map((p): PersonRow => {
      const channel = userChannel(p.user);
      return {
        channel,
        name: p.name,
        color: avatarColor(p.user),
        last: latest(items.filter((i) => inChannel(i, channel, me))),
        unread: unread(items, channel, me, opened),
        online: personOnline(p),
      };
    })
    .sort((a, b) => ms(b.last?.createdAt) - ms(a.last?.createdAt) || byName(a.name, b.name));
}

export type Attachment = 'none' | 'photo' | 'video' | 'document';

export interface LastLine {
  attachment: Attachment;
  text: string;
}

export function isMine(item: Item): boolean {
  return !!item.outgoing || (item.fromUser === undefined && item.toUser !== undefined);
}

export function describe(files: readonly FileView[]): LastLine | undefined {
  const first = files[0];
  if (!first) return undefined;
  const label = postSummary(files);
  if (files.every((f) => isPhoto(f.mime))) return { attachment: 'photo', text: label };
  if (files.every((f) => isVideo(f.mime))) return { attachment: 'video', text: label };
  if (files.every((f) => isVisual(f.mime))) return { attachment: 'photo', text: label };
  return { attachment: 'document', text: label };
}

export function lastLine(item: Item): LastLine {
  const text = item.body.replace(/\s+/g, ' ').trim().slice(0, 200);
  const files = filesOf(item);
  const described = describe(files) ?? { attachment: 'none', text };
  const shown = item.files?.length && text ? text : described.text;
  return { attachment: described.attachment, text: isMine(item) ? `Vous : ${shown}` : shown };
}

const DAY_MS = 86_400_000;

export function listDate(iso: string, now = Date.now(), timeZone?: string): string {
  const day = (t: number) => {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(t);
    return Date.parse(`${parts}T00:00:00Z`) / DAY_MS;
  };
  const at = Date.parse(iso);
  const days = day(now) - day(at);
  const fmt = (o: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('fr-FR', { timeZone, ...o }).format(at);
  if (days === 0) return fmt({ hour: '2-digit', minute: '2-digit' });
  if (days === 1) return 'Hier';
  if (days >= 2 && days <= 6) return fmt({ weekday: 'short' });
  return fmt({ day: '2-digit', month: '2-digit' });
}

export interface MyDeviceRow {
  device: PersonDeviceView;
  kind: HardwareKind;
  self: boolean;
  status: string;
}

export function myDevices(me: PersonView | undefined, self: string | undefined): MyDeviceRow[] {
  return (me?.devices ?? [])
    .filter((d) => deviceKind(d.kind) !== 'cli')
    .map((d): MyDeviceRow => {
      const mine = d.device_id === self;
      const where = mine ? 'cet ordinateur' : d.online ? 'en ligne' : 'hors ligne';
      const state = d.up_to_date || mine ? where : 'pas à jour';
      const status = d.default ? `Principal · ${state}` : state;
      return {
        device: d,
        kind: deviceKind(d.kind),
        self: mine,
        status: status.charAt(0).toLocaleUpperCase('fr') + status.slice(1),
      };
    })
    .sort(
      (a, b) =>
        Number(b.device.default) - Number(a.device.default) ||
        Number(b.self) - Number(a.self) ||
        a.device.name.localeCompare(b.device.name, 'fr'),
    );
}

export function pronoun(kind: DeviceKind): 'Il' | 'Elle' {
  return kind === 'tablet' ? 'Elle' : 'Il';
}

export function validDeviceName(name: string, current: string): boolean {
  const n = name.trim();
  return n.length > 0 && [...n].length <= 64 && n !== current && !/\p{Cc}/u.test(n);
}

export type Category = 'phone' | 'tablet' | 'laptop' | 'desktop';

export const CATEGORIES: readonly { kind: Category; label: string }[] = [
  { kind: 'phone', label: 'Téléphone' },
  { kind: 'tablet', label: 'Tablette' },
  { kind: 'laptop', label: 'Ordinateur portable' },
  { kind: 'desktop', label: 'Ordinateur fixe' },
];

export function categoryOf(device: PersonDeviceView): Category | undefined {
  return CATEGORIES.find((c) => c.kind === device.kind)?.kind;
}

export interface DeviceEdit {
  name?: string;
  category?: Category;
}

export function deviceEdit(
  device: PersonDeviceView,
  name: string,
  category: Category | undefined,
): DeviceEdit | undefined {
  const edit: DeviceEdit = {};
  if (name.trim() !== device.name) {
    if (!validDeviceName(name, device.name)) return undefined;
    edit.name = name.trim();
  }
  if (category && category !== categoryOf(device)) edit.category = category;
  return edit.name === undefined && edit.category === undefined ? undefined : edit;
}

export async function saveEdit(
  edit: DeviceEdit,
  rename: (name: string) => Promise<unknown>,
  categorize: (category: Category) => Promise<unknown>,
  onLeft: (left: DeviceEdit) => void,
): Promise<void> {
  if (edit.name !== undefined) {
    await rename(edit.name);
    onLeft({ category: edit.category });
  }
  if (edit.category !== undefined) {
    await categorize(edit.category);
    onLeft({});
  }
}

export function totalUnread(
  members: readonly MemberView[],
  items: readonly Item[],
  me: string | undefined,
  people: readonly PersonView[],
  opened: Readonly<Record<string, string>>,
): number {
  const devices = band(members, items, me, people, opened).filter((e) => e.kind !== 'service');
  const persons = personRows(people, items, me, opened);
  return [...devices, ...persons].reduce((n, e) => n + e.unread, 0);
}

export const LONG_OUTAGE_MS = 2 * 60_000;

export interface Badge {
  text: string;
  tone: 'ok' | 'problem';
}

export function badge(state: {
  refused: boolean;
  offlineFor: number;
  flashing: boolean;
  unread: number;
}): Badge {
  if (state.refused || state.offlineFor >= LONG_OUTAGE_MS) return { text: '!', tone: 'problem' };
  if (state.flashing) return { text: '✓', tone: 'ok' };
  return { text: state.unread ? countLabel(state.unread) : '', tone: 'ok' };
}
