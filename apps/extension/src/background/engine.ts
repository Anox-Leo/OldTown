import {
  Core,
  Hasher,
  Vault,
  decodeFrame,
  newDeviceId,
  parseInvite,
  parseJoin,
  version,
} from '../wasm/ot_wasm.js';
import {
  HISTORY_LEN,
  NO_PHOTOS,
  alertsOnArrival,
  filesOf,
  parseChannel,
  primaryOf,
  userChannel,
} from '../shared/api';
import type {
  ComputerKind,
  Connection,
  DeviceView,
  DirectoryAlert,
  FileView,
  ForwardItem,
  GroupView,
  InvitationView,
  Item,
  PendingView,
  PersonDeviceView,
  PersonView,
  PhotosView,
  PostFileRequest,
  Push,
  Quote,
  Quoted,
  RelayDevice,
  StateView,
  Target,
  TransferView,
} from '../shared/api';
import { isMine, openedKey, readUntil } from '../app/devices';
import {
  type DeletedBy,
  deletedIds,
  disowned,
  sameSender,
  unquoted,
  withoutExcerpts,
  withoutMessages,
} from '../shared/deletion';
import { OtFailure, failedWith, storedKind } from '../shared/failure';
import { nameAttempts } from '../shared/onboarding';
import { type ErrorKind, kindOf } from '../shared/user-error';
import { FILE_GONE, AUTO_CACHE_MAX, isDisplayable, isViewable } from '../shared/files';
import type { FileSink } from '../shared/opfs';
import {
  type ClientEvent,
  type ClientStorage,
  RelayClient,
  RelayError,
  type Timing,
  type WireQuote,
} from './client';
import { ANSWER_MS, type Deletion, Deletions } from './deletions';
import { type AdminUser, type ServerFrame, checkServerUrl, decode, wsUrl } from './frames';
import { fromBase64 } from './bytes';
import {
  type ForwardFile,
  type ForwardHost,
  type ForwardMessage,
  type ForwardPlan,
  type ForwardRun,
  type ForwardStep,
  Forwarding,
  type Pace,
  type SealedForward,
  envelopeId,
} from './forwarding';
import { type CoreOutput, People, qrView } from './people';
import { type KeySource, type KeyValue, SecretStore } from './secrets';
import {
  type ByteSource,
  ExpiredError,
  type Geometry,
  type TransferTiming,
  Transfers,
} from './transfer';

export { HISTORY_LEN };
const HISTORY = 'history.json';
const DEVICE = 'device';
const RECIPIENT = 'recipient';
const OUTBOX = 'outbox';
const SEEN = 'seen';
const OUTGOING = 'outgoing.json';
const OPENED = 'opened.json';
const LOST = 'lost.json';
const FORWARDS = 'forwards.json';
const DELETIONS = 'deletions.json';
const ERASED = 'erased.json';
const UNTOLD = 'untold.json';
const MAX_DELETED = 100;
export const ERASED_LEN = 1000;
const MAX_ALERTS = 20;
const REDEEM_TIMEOUT = 10_000;
export { AUTO_CACHE_MAX };

export interface FileStorage {
  source(path: string): Promise<ByteSource>;
  create(path: string): Promise<FileSink>;
  remove(path: string): Promise<void>;
  getChunk(blobId: string, index: number): Promise<Uint8Array | undefined>;
  putChunk(blobId: string, index: number, sealed: Uint8Array): Promise<void>;
  removeCache(blobId: string): Promise<void>;
  listCache(): Promise<string[]>;
}

function parseRange(
  header: string | null,
  size: number,
): { start: number; end: number } | undefined {
  const m = header ? /^bytes=(\d*)-(\d*)$/.exec(header.trim()) : null;
  if (!m || size === 0 || (m[1] === '' && m[2] === '')) return undefined;
  const start = m[1] === '' ? Math.max(size - Number(m[2]), 0) : Number(m[1]);
  const end = m[1] !== '' && m[2] !== '' ? Math.min(Number(m[2]), size - 1) : size - 1;
  return start <= end && start < size ? { start, end } : undefined;
}

export interface EngineDeps {
  kv: KeyValue;
  keys: KeySource;
  files?: FileStorage;
  webSocket?(url: string): WebSocket;
  fetch?: typeof fetch;
  timing?: Partial<Timing>;
  transferTiming?: Partial<TransferTiming>;
  forwardPace?: Partial<Pace>;
  relayAllowed?(serverUrl: string): Promise<boolean>;
  stayAwake?(): void;
  anyNetwork?: boolean;
  log?(message: string, error?: unknown): void;
}

export const NO_RELAY_ACCESS = 'accès au relais pas encore autorisé : « Autoriser » dans la popup';
export const NO_RECIPIENT = 'choisissez à qui envoyer';

interface Outgoing {
  path: string;
  name: string;
  mime: string;
  size: number;
  to: string;
  post?: {
    id: string;
    text: string;
    index: number;
    thumb?: string;
    durationMs?: number;
    reply?: Quote;
  };
}

interface PostParts {
  text: string;
  to: string;
  parts: Outgoing[];
  reply?: Quote | undefined;
}

interface PostUpload {
  progress(part: Outgoing, done: number): void;
  around(part: Outgoing, upload: () => Promise<void>): Promise<void>;
}

type SentContent = Pick<Item, 'kind' | 'body' | 'file' | 'files' | 'reply'>;

type Envelopes = [string, ...string[]];

type Pending = { kind: 'offer'; qr: string; expires_at: string } | { kind: 'join' };

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

class KvClientStorage implements ClientStorage {
  constructor(private readonly kv: KeyValue) {}
  async loadOutbox(): Promise<string[]> {
    const v = (await this.kv.get(OUTBOX))[OUTBOX];
    return Array.isArray(v) ? (v as string[]) : [];
  }
  saveOutbox(envelopes: string[]): Promise<void> {
    return this.kv.set({ [OUTBOX]: envelopes });
  }
  async loadSeen(): Promise<string[]> {
    const v = (await this.kv.get(SEEN))[SEEN];
    return Array.isArray(v) ? (v as string[]) : [];
  }
  saveSeen(ids: string[]): Promise<void> {
    return this.kv.set({ [SEEN]: ids });
  }
}

export class Engine {
  private readonly secrets: SecretStore;
  private vault = new Vault();
  private core?: Core;
  private client?: RelayClient;
  private device?: DeviceView;
  private recipient = '';
  private connection: Connection = 'offline';
  private connectionError?: string;
  private connectionKind?: ErrorKind;
  private offlineSince?: number;
  private readonly listeners = new Set<(push: Push) => void>();
  private transfers?: Transfers;
  private readonly progress = new Map<string, TransferView>();
  private readonly running = new Set<string>();
  private readonly caching = new Map<string, Promise<unknown>>();
  private readonly keeping = new Set<string>();
  private relayAccess = true;
  private awaitsPeople = false;
  private untold: readonly string[] = [];
  private telling: Promise<void> = Promise.resolve();
  private writes: Promise<void> = Promise.resolve();
  private readonly people: People;
  private readonly forwarding: Forwarding;
  private readonly deletions: Deletions;
  private readonly erased = new Set<string>();
  private readonly erasedBlobs = new Set<string>();
  private alerts: DirectoryAlert[] = [];
  private lostItems = 0;
  private opened: Record<string, string> = {};
  private readonly readSent = new Map<string, number>();
  private inviteError?: string;
  private readonly waiters = new Map<string, { resolve(): void; reject(e: Error): void }>();

  private constructor(private readonly deps: EngineDeps) {
    this.secrets = new SecretStore(deps.kv, deps.keys);
    this.people = new People({
      core: () => this.core,
      client: () => this.client,
      device: () => this.device,
      group: () => this.group(),
      persistVault: () => this.persistVault(),
      apply: (out) => this.applyOutput(out),
      sendAndWait: (env) => this.sendAndWait(env),
      rotate: (exclude) => this.rotate(exclude),
      changed: () => this.changed(),
      log: (m, e) => this.log(m, e),
    });
    const forwardHost: ForwardHost = {
      write: (task) => this.serialWrite(task),
      history: () => this.readHistory(),
      save: (plan) => this.saveForwards(plan),
      online: () => this.connection === 'online',
      informed: () => this.people.known(),
      seal: (message, step, run) => this.sealForward(message, step, run),
      commit: (sealed, paths) => this.commitForward(sealed, paths),
      withdraw: (item) => this.withdraw(item),
      settle: (item) => this.settleSent(item),
      limited: () => this.people.me()?.role !== 'admin',
      release: (kept) => this.releaseKept(kept),
      erase: async (path) => this.deps.files?.remove(path),
      abandon: (path, size) => this.abandonUpload(path, size),
      prune: () => this.pruneSoon(),
      changed: () => this.changed(),
      stayAwake: () => this.deps.stayAwake?.(),
      log: (m, e) => this.log(m, e),
    };
    this.forwarding = new Forwarding(forwardHost, deps.forwardPace);
    this.deletions = new Deletions({
      write: (task) => this.serialWrite(task),
      save: (list) => this.saveDeletions(list),
      queued: () => new KvClientStorage(this.deps.kv).loadOutbox(),
      queue: async (env) => this.client?.queue(env),
      erase: (ids) => this.erase(ids),
      refused: ({ user }, e) =>
        this.push({ type: 'delete-refused', user, error: message(e), kind: kindOf(e) }),
      changed: () => this.changed(),
      log: (m, e) => this.log(m, e),
    });
  }

  static async open(deps: EngineDeps): Promise<Engine> {
    const engine = new Engine(deps);
    await engine.load();
    return engine;
  }

  private log(msg: string, error?: unknown): void {
    this.deps.log?.(msg, error);
  }

  private async load(): Promise<void> {
    const items = await this.deps.kv.get([DEVICE, RECIPIENT]);
    const device = items[DEVICE] as DeviceView | undefined;
    this.recipient = typeof items[RECIPIENT] === 'string' ? items[RECIPIENT] : '';
    try {
      for (const [name, value] of await this.secrets.loadAll()) {
        if (name === OPENED) this.opened = parseOpened(value);
        else if (name === LOST) this.lostItems = parseCount(value);
        else if (name === FORWARDS) this.forwarding.load(parsePlan(value));
        else if (name === ERASED) for (const id of parseIds(value)) this.erased.add(id);
        else if (name === UNTOLD) this.untold = parseIds(value);
        else if (name === DELETIONS) this.deletions.load(parseDeletions(value));
        else if (name !== HISTORY && name !== OUTGOING) this.vault.load(name, value);
        value.fill(0);
      }
      if (device) this.openCore(device.id);
    } catch (e) {
      this.log('secrets illisibles', e);
      this.core?.free();
      this.core = undefined;
      this.vault.free();
      this.vault = new Vault();
      this.connectionError = `Clés de cet appareil illisibles (${message(e)}) : l'appairer à nouveau.`;
      this.connectionKind = 'keys_lost';
      return;
    }
    this.device = device;
    void this.forwarding.sweep();
    if (device) {
      this.startClient();
      this.pruneSoon();
    }
  }

  private openCore(deviceId: string): void {
    this.core?.free();
    this.core = Core.open(this.vault, deviceId);
    const startup = JSON.parse(this.core.startupOutput()) as { events: ClientEvent[] };
    for (const e of startup.events) void this.onClientEvent(e);
  }

  onChange(listener: (push: Push) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private push(p: Push): void {
    for (const l of this.listeners) {
      try {
        l(p);
      } catch (e) {
        this.log('écouteur en échec', e);
      }
    }
  }

  private changed(): void {
    this.push({ type: 'state', state: this.state() });
  }

  group(): GroupView | undefined {
    const json = this.core?.group();
    return json ? (JSON.parse(json) as GroupView) : undefined;
  }

  private pending(): Pending | undefined {
    const json = this.core?.pending();
    return json ? (JSON.parse(json) as Pending) : undefined;
  }

  private pendingInvite(): { host?: string; since?: number } {
    const json = this.vault.pendingInvite();
    return json ? (JSON.parse(json) as { host?: string; since?: number }) : {};
  }

  state(): StateView {
    const group = this.group();
    const pending = this.pending();
    let pendingView: PendingView | undefined;
    if (pending?.kind === 'offer' && !this.offerExpired()) {
      pendingView = {
        kind: 'offer',
        qr: qrView(pending.qr),
        text: pending.qr,
        expiresAt: pending.expires_at,
      };
    } else if (pending?.kind === 'join') {
      pendingView = { kind: 'join' };
    } else if (!group && this.device?.invited) {
      pendingView = { kind: 'invite', ...this.pendingInvite() };
    }
    const people = this.people.people();
    const me = this.people.me();
    return {
      version: version(),
      phase: !this.device ? 'unconfigured' : group ? 'ready' : 'pairing',
      device: this.device,
      connection: this.connection,
      connectionError: this.connectionError,
      connectionKind: this.connectionKind,
      offlineSince: this.offlineSince,
      pending: pendingView,
      group,
      recipient: this.recipient,
      pendingSends: this.client?.pendingSends ?? 0,
      transfers: [...this.progress.values(), ...this.forwarding.views()],
      relayAccess: this.relayAccess,
      people,
      me: me?.user,
      admin: me?.role === 'admin',
      rootMissing: this.people.rootMissing,
      alerts: this.alerts,
      lostItems: this.lostItems,
      opened: this.opened,
      inviteError: this.inviteError,
      deleting: this.deletions.waiting(),
    };
  }

  nameOf(deviceId: string): string {
    const member = this.group()?.members.find((m) => m.device_id === deviceId);
    if (member) return member.name;
    for (const p of this.people.people()) {
      const d = p.devices.find((x: PersonDeviceView) => x.device_id === deviceId);
      if (d) return d.name;
    }
    return deviceId;
  }

  person(user: string): PersonView | undefined {
    return this.people.person(user);
  }

  private serialWrite(task: () => Promise<void>): Promise<void> {
    const run = this.writes.then(task);
    this.writes = run.catch(() => undefined);
    return run;
  }

  persistVault(): Promise<void> {
    return this.serialWrite(async () => {
      for (const change of this.vault.takeChanges()) {
        const value = change.value;
        try {
          if (value) {
            await this.secrets.put(change.name, value);
            value.fill(0);
          } else {
            await this.secrets.delete(change.name);
          }
        } finally {
          change.free();
        }
      }
    });
  }

  async history(): Promise<Item[]> {
    await this.writes;
    return this.readHistory();
  }

  private async readHistory(): Promise<Item[]> {
    const bytes = await this.secrets.get(HISTORY);
    if (!bytes) return [];
    try {
      return JSON.parse(new TextDecoder().decode(bytes)) as Item[];
    } finally {
      bytes.fill(0);
    }
  }

  private async writeHistory(items: readonly Item[]): Promise<void> {
    const bytes = new TextEncoder().encode(JSON.stringify(items));
    await this.secrets.put(HISTORY, bytes);
    bytes.fill(0);
  }

  private async keep(received: Item): Promise<boolean> {
    let item: Item | undefined;
    await this.serialWrite(async () => {
      item = undefined;
      const items = await this.readHistory();
      if (!received.outgoing && !this.accepts(received, items)) return;
      item = { ...received };
      if (received.reply) item.reply = unquoted(received.reply, this.erased);
      const others = items.filter((i) => i.msgId !== received.msgId);
      await this.writeHistory([item, ...others].slice(0, HISTORY_LEN));
    });
    if (item) this.push({ type: 'item', item });
    else this.pruneSoon();
    return item !== undefined;
  }

  private accepts(received: Item, items: readonly Item[]): boolean {
    const reason = this.erased.has(received.msgId)
      ? 'message déjà supprimé'
      : items.some((i) => i.msgId === received.msgId && !sameSender(i, received))
        ? 'identifiant déjà pris par un autre expéditeur'
        : undefined;
    if (reason) this.log(`élément de ${received.fromName} ignoré : ${reason}`);
    return reason === undefined;
  }

  clearHistory(): Promise<void> {
    return this.serialWrite(() => this.secrets.delete(HISTORY));
  }

  async item(msgId: string): Promise<Item | undefined> {
    return (await this.history()).find((i) => i.msgId === msgId);
  }

  async setRecipient(to: string): Promise<void> {
    this.recipient = to;
    await this.deps.kv.set({ [RECIPIENT]: to });
    this.changed();
  }

  async markRead(channel: string): Promise<void> {
    const until = readUntil(await this.history(), channel, this.device?.id);
    if (until === 0) return;
    const key = openedKey(channel);
    if (until > (Date.parse(this.opened[key] ?? '') || 0)) {
      await this.setOpened(key, new Date(until).toISOString());
    }
    const user = parseChannel(channel).user;
    if (user && until > (this.readSent.get(user) ?? 0)) await this.sendRead(user, until);
  }

  private async sendRead(user: string, until: number): Promise<void> {
    try {
      const env = this.core?.sealRead(user, until);
      if (!env || !this.client) return;
      await this.client.queue(env);
      this.readSent.set(user, until);
    } catch (err) {
      this.log('« lu » non envoyé', err);
    }
  }

  private async applyRead(user: string, until: number): Promise<void> {
    const at = new Date(until).toISOString();
    if (Date.parse(this.opened[user] ?? '') >= until) return;
    await this.setOpened(user, at);
    this.push({ type: 'read', channel: userChannel(user), until });
  }

  private setOpened(user: string, at: string): Promise<void> {
    this.opened = { ...this.opened, [user]: at };
    this.changed();
    const bytes = new TextEncoder().encode(JSON.stringify(this.opened));
    return this.serialWrite(async () => {
      await this.secrets.put(OPENED, bytes);
      bytes.fill(0);
    });
  }

  dismissLostItems(): Promise<void> {
    return this.setLostItems(0);
  }

  private async setLostItems(count: number): Promise<void> {
    this.lostItems = count;
    this.changed();
    const bytes = new TextEncoder().encode(JSON.stringify(count));
    try {
      await this.serialWrite(() =>
        count ? this.secrets.put(LOST, bytes) : this.secrets.delete(LOST),
      );
    } catch (err) {
      this.log('compte des éléments perdus non rangé', err);
    }
  }

  private startClient(): void {
    const device = this.device;
    const core = this.core;
    if (!device || !core) return;
    this.client?.stop();
    const client = new RelayClient({
      serverUrl: device.serverUrl,
      deviceId: device.id,
      auth: this.vault,
      core,
      decodeFrame,
      persistVault: () => this.persistVault(),
      storage: new KvClientStorage(this.deps.kv),
      onEvent: (e) => this.onClientEvent(e),
      onEventLost: () => void this.setLostItems(this.lostItems + 1),
      afterDeliver: () => this.people.afterDeliver(),
      authRetryDelay: () => this.authRetryDelay(),
      stayAwake: this.deps.stayAwake,
      webSocket: this.deps.webSocket,
      timing: this.deps.timing,
      log: this.deps.log,
    });
    this.client = client;
    this.offlineSince ??= Date.now();
    this.transfers = new Transfers({
      serverUrl: device.serverUrl,
      deviceId: device.id,
      sign: (method, path, body, now) => this.vault.signHttp(device.id, method, path, body, now),
      core,
      persistVault: () => this.persistVault(),
      fetch: this.deps.fetch,
      timing: this.deps.transferTiming,
    });
    this.connection = 'connecting';
    void client.start().catch((e: unknown) => this.log('démarrage du client', e));
    void this.refreshRelayAccess().then(() => {
      this.resumeForwards();
      return this.resumeOutgoing();
    });
  }

  async refreshRelayAccess(): Promise<boolean> {
    const url = this.device?.serverUrl;
    const allowed = !url || !this.deps.relayAllowed || (await this.deps.relayAllowed(url));
    const granted = allowed && !this.relayAccess;
    this.relayAccess = allowed;
    this.changed();
    if (granted) {
      void this.resumeOutgoing();
      this.resumeForwards();
      for (const item of await this.history()) {
        for (const f of filesOf(item)) {
          if (
            !f.cached &&
            storedKind(f.errorKind, f.error) === 'relay_access' &&
            f.size <= AUTO_CACHE_MAX
          ) {
            void this.cacheFile(item.msgId, f.blobId);
          }
        }
      }
    }
    return allowed;
  }

  private authRetryDelay(): number | null {
    const pending = this.pending();
    if (pending?.kind === 'offer') {
      return Date.parse(pending.expires_at) > Date.now() ? 1000 + Math.random() * 2000 : null;
    }
    return 25_000;
  }

  ensureConnected(): void {
    const client = this.client;
    if (!client || this.offerExpired()) return;
    void client.start().then(() => client.reconnectNow());
  }

  private offerExpired(): boolean {
    if (!this.device || this.group() || this.device.invited) return false;
    const pending = this.pending();
    return !pending || (pending.kind === 'offer' && Date.parse(pending.expires_at) <= Date.now());
  }

  private async onClientEvent(e: ClientEvent): Promise<void> {
    switch (e.type) {
      case 'connected':
        this.connection = 'online';
        this.connectionError = undefined;
        this.connectionKind = undefined;
        this.offlineSince = undefined;
        this.people.onConnected();
        this.resumeForwards();
        if (this.awaitsPeople) void this.resumeOutgoing();
        this.tellMyDevices();
        void this.deletions
          .resume()
          .catch((err: unknown) => this.log('reprise d’une suppression', err));
        break;
      case 'disconnected':
        this.connection = 'offline';
        this.connectionError = e.reason;
        this.connectionKind = 'offline';
        this.offlineSince ??= Date.now();
        this.deletions.interrupted();
        break;
      case 'auth_failed':
        this.connection = 'auth_failed';
        this.connectionError = e.message;
        this.connectionKind = new RelayError(e.code, e.message).kind;
        this.offlineSince = undefined;
        break;
      case 'message': {
        const item: Item = {
          msgId: e.msg_id,
          from: e.from,
          fromName: this.nameOf(e.from),
          createdAt: e.created_at,
          kind: e.kind,
          body: e.body,
          to: e.to ?? [],
          ...quoted(e.reply),
          ...origin(e),
        };
        await this.keep(item);
        return;
      }
      case 'file': {
        const item: Item = {
          msgId: e.msg_id,
          from: e.from,
          fromName: this.nameOf(e.from),
          createdAt: e.created_at,
          kind: 'file',
          body: e.name,
          file: { blobId: e.blob_id, name: e.name, mime: e.mime, size: e.size },
          to: e.to ?? [],
          ...origin(e),
        };
        if (!(await this.keep(item))) return;
        this.pruneSoon();
        await this.autoCache(item);
        return;
      }
      case 'post': {
        const item: Item = {
          msgId: e.msg_id,
          from: e.from,
          fromName: this.nameOf(e.from),
          createdAt: e.created_at,
          kind: 'post',
          body: e.text ?? '',
          files: e.files.map((f) => ({
            blobId: f.blob_id,
            name: f.name,
            mime: f.mime,
            size: f.size,
            ...(f.thumb ? { thumb: f.thumb } : {}),
            ...(f.duration_ms !== undefined ? { durationMs: f.duration_ms } : {}),
          })),
          to: e.to ?? [],
          ...quoted(e.reply),
          ...origin(e),
        };
        if (!(await this.keep(item))) return;
        this.pruneSoon();
        await this.autoCache(item);
        return;
      }
      case 'otp': {
        const item: Item = {
          msgId: e.msg_id,
          from: e.from,
          fromName: this.nameOf(e.from),
          createdAt: e.created_at,
          kind: 'otp',
          body: e.code,
          otp: {
            display: e.display || e.code,
            senderName: e.sender_name,
            senderDomain: e.sender_domain,
            verified: e.sender_verified,
            expiresAt: e.expires_at * 1000,
          },
          to: e.to ?? [],
          ...origin(e),
          autoFill: e.auto_fill,
        };
        await this.keep(item);
        return;
      }
      case 'deleted':
        await this.erase(e.messages, { fromUser: e.from_user, fromService: e.from_service });
        await this.unquote(e.messages, e.their_devices ?? []);
        break;
      case 'rejected':
        this.log(`message de ${this.nameOf(e.from)} rejeté : ${e.reason}`);
        return;
      case 'keyring_error':
        this.log(`stockage des clés : ${e.message}`);
        return;
      case 'send_failed':
        this.log(`envoi refusé par le relais : ${e.code}`);
        this.waiters.get(e.msg_id)?.reject(new RelayError(e.code, e.message));
        this.waiters.delete(e.msg_id);
        await this.onRefused(e.msg_id, new RelayError(e.code, e.message));
        break;
      case 'accepted':
        this.waiters.get(e.msg_id)?.resolve();
        this.waiters.delete(e.msg_id);
        await this.envelopeAccepted(e.msg_id);
        await this.forwarding.accepted(e.msg_id);
        await this.deletions.accepted(e.msg_id);
        break;
      case 'group_changed':
        this.people.onGroupChanged();
        break;
      case 'pairing_completed':
        break;
      case 'relay_directory_changed':
        this.people.onRelayChanged();
        return;
      case 'directory_changed':
        this.pushPhotos();
        break;
      case 'directory_rejected':
        this.log(`objet de l'annuaire refusé : ${e.reason}`);
        this.alert({ kind: 'rejected', user: e.user, reason: e.reason });
        break;
      case 'directory_fork':
        this.log('le relais publie un autre groupe que le mien');
        this.alert({ kind: 'fork' });
        break;
      case 'keys_changed':
        this.alert({ kind: 'keys_changed', user: e.user });
        break;
      case 'person_joined':
        this.push({
          type: 'person-joined',
          user: e.user,
          name: e.name,
          deviceName: e.device_name,
        });
        break;
      case 'joined':
        if (this.device?.invited) {
          this.device = {
            id: this.device.id,
            name: this.device.name,
            serverUrl: this.device.serverUrl,
            ...(this.device.kind ? { kind: this.device.kind } : {}),
            welcomed: true,
          };
          await this.deps.kv.set({ [DEVICE]: this.device });
        }
        this.inviteError = undefined;
        break;
      case 'read':
        await this.applyRead(e.user, e.until);
        return;
      case 'profile':
        this.pushPhotos();
        return;
      case 'invite_failed':
        this.inviteError = e.reason;
        break;
    }
    this.changed();
  }

  private async onRefused(msgId: string, error: RelayError): Promise<void> {
    await this.forwarding.refused(msgId, error, error.tooFast);
    await this.deletions.refused(msgId, error);
  }

  private async envelopeAccepted(msgId: string): Promise<void> {
    const isIts = (i: Item) => (i.awaited ?? [i.msgId]).includes(msgId);
    const item = (await this.history()).find((i) => i.pending && isIts(i));
    if (item) await this.stopAwaiting(item.msgId, (id) => id !== msgId);
  }

  private stopAwaiting(msgId: string, still: (id: string) => boolean): Promise<unknown> {
    return this.updateItem(
      msgId,
      {},
      (i) => i.pending === true,
      (i) => {
        const awaited = (i.awaited ?? [i.msgId]).filter(still);
        i.pending = awaited.length > 0;
        if (i.pending) i.awaited = awaited;
        else delete i.awaited;
      },
    );
  }

  private async autoCache(item: Item): Promise<void> {
    if (!this.deps.files || !alertsOnArrival(item, primaryOf(this.state()))) return;
    for (const f of filesOf(item)) {
      if (f.size > AUTO_CACHE_MAX) continue;
      if (!this.relayAccess) await this.updateFile(item.msgId, noRelayAccess(), f.blobId);
      else void this.cacheFile(item.msgId, f.blobId);
    }
  }

  private alert(a: DirectoryAlert): void {
    const key = JSON.stringify(a);
    if (this.alerts.some((x) => JSON.stringify(x) === key)) return;
    this.alerts = [...this.alerts, a].slice(-MAX_ALERTS);
  }

  private async applyOutput(out: CoreOutput): Promise<void> {
    for (const e of out.events) await this.onClientEvent(e);
    for (const env of out.sends) await this.client?.queue(JSON.stringify(env));
  }

  private sendAndWait(env: string): Promise<void> {
    const client = this.client;
    if (!client) return Promise.reject(new OtFailure('not_paired', 'appareil pas encore appairé'));
    const msgId = (JSON.parse(env) as { msg_id: string }).msg_id;
    const accepted = new Promise<void>((resolve, reject) =>
      this.waiters.set(msgId, { resolve, reject }),
    );
    return client.queue(env).then(() => accepted);
  }

  private async resetDevice(): Promise<void> {
    await this.forwarding.reset();
    this.deletions.reset();
    this.erased.clear();
    this.erasedBlobs.clear();
    this.untold = [];
    this.client?.stop();
    this.client = undefined;
    this.core?.free();
    this.core = undefined;
    this.vault.clear();
    await this.persistVault();
    await this.secrets.clear();
    await this.deps.kv.remove([DEVICE, OUTBOX, SEEN]);
    this.progress.clear();
    this.transfers = undefined;
    this.device = undefined;
    this.connection = 'offline';
    this.connectionError = undefined;
    this.connectionKind = undefined;
    this.offlineSince = undefined;
    this.people.stop();
    this.alerts = [];
    this.opened = {};
    this.readSent.clear();
    this.lostItems = 0;
    this.inviteError = undefined;
  }

  private ensureNotInGroup(): void {
    if (this.group())
      throw new OtFailure(
        'internal',
        'cette extension est déjà dans un groupe : l’oublier d’abord',
      );
  }

  async setupOffer(
    serverUrl: string,
    name: string,
    kind: ComputerKind = 'laptop',
  ): Promise<StateView> {
    this.ensureNotInGroup();
    const url = checkServerUrl(serverUrl);
    await this.resetDevice();
    const id = newDeviceId();
    this.vault.ensureIdentity();
    this.openCore(id);
    try {
      (this.core as Core).offer(name.trim());
    } catch (e) {
      await this.resetDevice();
      throw e;
    }
    await this.persistVault();
    this.device = { id, name: name.trim(), serverUrl: url, kind };
    await this.deps.kv.set({ [DEVICE]: this.device });
    this.startClient();
    this.changed();
    return this.state();
  }

  async setupCode(
    text: string,
    serverUrl: string,
    name: string,
    kind: ComputerKind = 'laptop',
  ): Promise<StateView> {
    this.ensureNotInGroup();
    const join = JSON.parse(parseJoin(text)) as { server_url: string | null; code: string };
    const url = checkServerUrl(join.server_url ?? serverUrl);
    await this.resetDevice();
    this.vault.ensureIdentity();
    await this.persistVault();
    let redeemed: { device_id: string; sponsor: string };
    let deviceName: string;
    try {
      [deviceName, redeemed] = await this.withFreeName(name, (attempt) =>
        this.redeem(
          url,
          (nonce) => this.vault.pairRedeemFrame(nonce, join.code, attempt),
          (f) =>
            f.t === 'pair_redeemed' ? { device_id: f.device_id, sponsor: f.sponsor } : undefined,
        ),
      );
    } catch (e) {
      await this.resetDevice();
      throw e;
    }
    this.openCore(redeemed.device_id);
    const env = (this.core as Core).startJoin(join.code, redeemed.sponsor, deviceName);
    await this.persistVault();
    this.device = { id: redeemed.device_id, name: deviceName, serverUrl: url, kind };
    await this.deps.kv.set({ [DEVICE]: this.device });
    this.startClient();
    await this.client?.queue(env);
    this.changed();
    return this.state();
  }

  async setupInvite(text: string, name: string, kind: ComputerKind = 'laptop'): Promise<StateView> {
    this.ensureNotInGroup();
    const invite = JSON.parse(parseInvite(text)) as {
      server_url: string;
      code: string;
      host?: string;
      known: boolean;
    };
    if (!invite.known && !this.deps.anyNetwork) {
      throw new OtFailure('bad_code', 'invitation d’un autre réseau');
    }
    const url = checkServerUrl(invite.server_url);
    const deviceName = name.trim();
    if (!deviceName) throw new OtFailure('internal', 'nom de l’appareil vide');
    await this.resetDevice();
    this.vault.ensureIdentity();
    await this.persistVault();
    let redeemed: { user: string; device: string; inviter: string };
    try {
      redeemed = await this.redeem(
        url,
        (nonce) => this.vault.inviteRedeemFrame(nonce, invite.code, deviceName),
        (f) =>
          f.t === 'invite_redeemed'
            ? { user: f.user, device: f.device, inviter: f.inviter }
            : undefined,
      );
      this.vault.savePendingInvite(
        invite.code,
        redeemed.user,
        redeemed.device,
        redeemed.inviter,
        deviceName,
        invite.host,
      );
    } catch (e) {
      await this.resetDevice();
      throw e;
    }
    await this.persistVault();
    this.openCore(redeemed.device);
    this.device = {
      id: redeemed.device,
      name: deviceName,
      serverUrl: url,
      kind,
      invited: true,
    };
    await this.deps.kv.set({ [DEVICE]: this.device });
    this.startClient();
    this.changed();
    return this.state();
  }

  private async withFreeName<T>(
    name: string,
    redeem: (attempt: string) => Promise<T>,
  ): Promise<[string, T]> {
    const [first = '', ...others] = nameAttempts(name);
    let attempt = first;
    for (const next of others) {
      try {
        return [attempt, await redeem(attempt)];
      } catch (e) {
        if (kindOf(e) !== 'name_taken') throw e;
        attempt = next;
      }
    }
    return [attempt, await redeem(attempt)];
  }

  private redeem<T>(
    serverUrl: string,
    frameFor: (nonce: string) => string,
    done: (frame: ServerFrame) => T | undefined,
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const url = wsUrl(serverUrl);
      const ws = this.deps.webSocket ? this.deps.webSocket(url) : new WebSocket(url);
      let settled = false;
      const finish = (error: Error | null, value?: T) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        ws.close();
        if (error) reject(error);
        else if (value !== undefined) resolve(value);
      };
      const timer = setTimeout(
        () => finish(new OtFailure('offline', 'pas de réponse du relais')),
        REDEEM_TIMEOUT,
      );
      ws.onmessage = (ev: MessageEvent) => {
        if (typeof ev.data !== 'string') return;
        try {
          const frame = decode(ev.data, decodeFrame);
          const value = frame.t === 'challenge' ? undefined : done(frame);
          if (frame.t === 'challenge') {
            ws.send(frameFor(frame.nonce));
          } else if (value !== undefined) {
            finish(null, value);
          } else if (frame.t === 'error') {
            finish(new RelayError(frame.code, `refusé par le relais : ${frame.message}`));
          }
        } catch (e) {
          finish(e instanceof Error ? e : new OtFailure('internal', message(e)));
        }
      };
      ws.onclose = () => finish(new OtFailure('offline', 'connexion au relais impossible'));
    });
  }

  async forget(): Promise<StateView> {
    await this.resetDevice();
    await this.clearHistory();
    this.changed();
    return this.state();
  }

  async setServerUrl(url: string): Promise<StateView> {
    if (!this.device) throw new OtFailure('not_paired', 'appareil pas encore appairé');
    this.device = { ...this.device, serverUrl: checkServerUrl(url) };
    await this.deps.kv.set({ [DEVICE]: this.device });
    this.startClient();
    this.changed();
    return this.state();
  }

  async send(text: string, to: string, reply?: Quote): Promise<string> {
    const client = this.client;
    if (!client) throw notInGroup();
    if (await this.mustWait(text, to, reply)) {
      await this.forwarding.hold(text, to, reply);
      return '';
    }
    const { envs, content } = await this.sealText(text, to, reply);
    await this.recordSent(envs, content, to);
    const [msgId] = await this.queueAll(client, envs);
    this.changed();
    return msgId ?? '';
  }

  private async queueAll(client: RelayClient, envs: readonly string[]): Promise<string[]> {
    const ids: string[] = [];
    for (const env of envs) ids.push(await client.queue(env));
    return ids;
  }

  private async informed(): Promise<boolean> {
    await this.people.fresh().catch((e: unknown) => this.log('relecture de l’annuaire', e));
    return this.people.known();
  }

  private async mustWait(text: string, to: string, reply?: Quote): Promise<boolean> {
    if (!text.trim() || !this.group()) return false;
    const needed = reply !== undefined || parseChannel(to).user !== undefined;
    return needed && !this.people.known() && !(await this.informed());
  }

  private async recipients({ user, device }: Target, reply?: Quote): Promise<string[]> {
    const needed = user !== undefined || (reply !== undefined && !this.people.known());
    if (needed && !(await this.informed())) {
      this.awaitsPeople = true;
      throw new OtFailure('offline', 'annuaire pas encore lu');
    }
    if (user === undefined) return device ? [device] : [];
    return JSON.parse((this.core as Core).recipients(user)) as string[];
  }

  private async sealText(
    text: string,
    to: string,
    reply?: Quote,
  ): Promise<{ envs: Envelopes; content: SentContent }> {
    const core = this.core;
    if (!core || !this.group()) throw notInGroup();
    if (!to) throw new OtFailure('internal', NO_RECIPIENT);
    const target = parseChannel(to);
    const devices = await this.recipients(target, reply);
    const trimmed = text.trim();
    const kind = /^https?:\/\/\S+$/i.test(trimmed) ? 'link' : 'text';
    const content = { kind, body: kind === 'link' ? trimmed : text } as const;
    if (reply) {
      const quote = unquoted(reply, this.erased);
      const envs = envelopes(
        core.sealReply(
          JSON.stringify({
            text,
            to: devices,
            ...(target.user !== undefined ? { to_user: target.user } : {}),
            reply: wireQuote(quote),
          }),
        ),
      );
      return { envs, content: { ...content, reply: quote } };
    }
    const env =
      target.user !== undefined ? core.sealTextTo(text, target.user) : core.sealText(text, devices);
    return { envs: [env], content };
  }

  private async recordSent(envs: Envelopes, content: SentContent, to: string): Promise<void> {
    if (this.device) await this.keep(this.sentItem(envs, content, to));
  }

  private sentItem(envs: Envelopes, content: SentContent, to: string): Item {
    const device = this.device;
    if (!device) throw notInGroup();
    const parsed = JSON.parse(envs[0]) as { msg_id: string; created_at: string; to: string[] };
    const target = parseChannel(to);
    const item: Item = {
      msgId: parsed.msg_id,
      from: device.id,
      fromName: device.name,
      createdAt: parsed.created_at,
      ...content,
      outgoing: true,
      to: target.user !== undefined ? parsed.to : target.device ? [target.device] : [],
      pending: true,
      ...(envs.length > 1 ? { awaited: envs.map(envelopeId) } : {}),
    };
    if (target.user !== undefined) {
      item.toUser = target.user;
      if (target.device) item.toDevice = target.device;
    }
    return item;
  }

  private setProgress(view: TransferView | undefined, id: string): void {
    if (view) this.progress.set(id, view);
    else this.progress.delete(id);
    this.changed();
  }

  private ready(): { client: RelayClient; transfers: Transfers; files: FileStorage } {
    const { client, transfers } = this;
    const files = this.deps.files;
    if (!client || !transfers || !this.group() || !files) throw notInGroup();
    return { client, transfers, files };
  }

  async sendFile(file: Outgoing): Promise<string> {
    this.ready();
    if (!file.to) throw new OtFailure('internal', NO_RECIPIENT);
    if (!(await this.refreshRelayAccess())) throw new OtFailure('relay_access', NO_RELAY_ACCESS);
    await this.editOutgoing((list) =>
      list.some((o) => o.path === file.path) ? list : [...list, file],
    );
    return this.runUpload(file);
  }

  private async outgoing(): Promise<Outgoing[]> {
    await this.writes;
    return this.readOutgoing();
  }

  private async readOutgoing(): Promise<Outgoing[]> {
    const bytes = await this.secrets.get(OUTGOING);
    if (!bytes) return [];
    try {
      return JSON.parse(new TextDecoder().decode(bytes)) as Outgoing[];
    } finally {
      bytes.fill(0);
    }
  }

  private editOutgoing(edit: (list: Outgoing[]) => Outgoing[]): Promise<void> {
    return this.serialWrite(async () => this.writeOutgoing(edit(await this.readOutgoing())));
  }

  private async writeOutgoing(list: readonly Outgoing[]): Promise<void> {
    if (list.length === 0) {
      await this.secrets.delete(OUTGOING);
      return;
    }
    const bytes = new TextEncoder().encode(JSON.stringify(list));
    await this.secrets.put(OUTGOING, bytes);
    bytes.fill(0);
  }

  private async runUpload(file: Outgoing): Promise<string> {
    const { client, transfers, files } = this.ready();
    if (this.running.has(file.path)) throw new OtFailure('busy', 'envoi déjà en cours');
    this.running.add(file.path);
    const view = (done: number, error?: unknown): TransferView => ({
      id: file.path,
      direction: 'up',
      name: file.name,
      done,
      total: file.size,
      channel: file.to,
      ...failedWith(error),
    });
    try {
      const source = await files.source(file.path);
      const target = parseChannel(file.to);
      const to = await this.recipients(target);
      const { env, blobId } = await transfers.upload(
        { sourceId: file.path, name: file.name, mime: file.mime, to, toUser: target.user },
        source,
        (done) => this.setProgress(view(done), file.path),
      );
      const fileView = { blobId, name: file.name, mime: file.mime, size: file.size };
      await this.recordSent([env], { kind: 'file', body: file.name, file: fileView }, file.to);
      const msgId = await client.queue(env);
      await transfers.uploadSent(file.path);
      await this.editOutgoing((list) => list.filter((o) => o.path !== file.path));
      await files.remove(file.path);
      this.setProgress(undefined, file.path);
      return msgId;
    } catch (e) {
      this.setProgress(view(0, e), file.path);
      throw e;
    } finally {
      this.running.delete(file.path);
    }
  }

  private async resumeOutgoing(): Promise<void> {
    if (!this.deps.files || !this.group() || !this.relayAccess) return;
    const posts = new Set<string>();
    const list = await this.outgoing();
    const online = this.connection === 'online';
    this.awaitsPeople = !online && list.some(needsPeople);
    for (const file of list) {
      if (!online && needsPeople(file)) continue;
      if (file.post) {
        if (posts.has(file.post.id) || this.running.has(file.post.id)) continue;
        posts.add(file.post.id);
        void this.runPost(file.post.id).catch((e: unknown) => this.log('reprise d’un envoi', e));
        continue;
      }
      if (this.running.has(file.path)) continue;
      void this.runUpload(file).catch((e: unknown) => this.log('reprise d’un envoi', e));
    }
  }

  async retryUpload(path: string): Promise<string> {
    this.ready();
    if (this.forwarding.has(path)) {
      await this.forwarding.retry(path);
      return path;
    }
    if (!(await this.refreshRelayAccess())) throw new OtFailure('relay_access', NO_RELAY_ACCESS);
    const file = (await this.outgoing()).find((o) => o.path === path);
    if (!file) throw new OtFailure('internal', 'envoi introuvable');
    return file.post ? this.runPost(file.post.id) : this.runUpload(file);
  }

  async dismissFileError(msgId: string, blobId: string): Promise<void> {
    await this.updateFile(msgId, { error: undefined, errorKind: undefined }, blobId);
  }

  async cancelUpload(path: string): Promise<void> {
    const { transfers, files } = this.ready();
    if (this.forwarding.has(path)) return this.forwarding.cancel(path);
    const list = await this.outgoing();
    const file = list.find((o) => o.path === path);
    const post = file?.post?.id;
    const group = post ? list.filter((o) => o.post?.id === post) : file ? [file] : [];
    for (const o of group) await transfers.cancelUpload(o.path, o.size);
    const paths = new Set([path, ...group.map((o) => o.path)]);
    await this.editOutgoing((all) => all.filter((o) => !paths.has(o.path)));
    for (const p of paths) {
      await files.remove(p);
      this.setProgress(undefined, p);
    }
  }

  async sendPost(
    text: string,
    parts: PostFileRequest[],
    to: string,
    reply?: Quote,
  ): Promise<string> {
    this.ready();
    if (!to) throw new OtFailure('internal', NO_RECIPIENT);
    if (parts.length === 0) throw new OtFailure('internal', 'aucun fichier');
    if (!(await this.refreshRelayAccess())) throw new OtFailure('relay_access', NO_RELAY_ACCESS);
    const id = `post-${crypto.randomUUID()}`;
    const added: Outgoing[] = parts.map((p, index) => ({
      path: p.path,
      name: p.name,
      mime: p.mime,
      size: p.size,
      to,
      post: {
        id,
        text,
        index,
        ...(p.thumb ? { thumb: p.thumb } : {}),
        ...(p.durationMs !== undefined ? { durationMs: p.durationMs } : {}),
        ...(reply ? { reply: unquoted(reply, this.erased) } : {}),
      },
    }));
    await this.editOutgoing((list) => [...list, ...added]);
    return this.runPost(id);
  }

  private async runPost(id: string): Promise<string> {
    const { client, transfers, files } = this.ready();
    if (this.running.has(id)) throw new OtFailure('busy', 'envoi déjà en cours');
    this.running.add(id);
    const kept: string[] = [];
    try {
      const parts = (await this.outgoing())
        .filter((o) => o.post?.id === id)
        .sort((a, b) => (a.post?.index ?? 0) - (b.post?.index ?? 0));
      const first = parts[0];
      if (!first?.post) throw new OtFailure('internal', 'envoi introuvable');
      const view = (p: Outgoing, done: number, error?: unknown): TransferView => ({
        id: p.path,
        direction: 'up',
        name: p.name,
        done,
        total: p.size,
        channel: p.to,
        ...failedWith(error),
      });
      const post = { text: first.post.text, to: first.to, parts, reply: first.post.reply };
      const { envs, content } = await this.sealPost(post, kept, {
        progress: (p, done) => this.setProgress(view(p, done), p.path),
        around: async (p, upload) => {
          try {
            await upload();
          } catch (e) {
            this.setProgress(view(p, 0, e), p.path);
            throw e;
          }
        },
      }).catch((e: unknown) => {
        const waiting =
          kindOf(e) === 'offline' ? parts.filter((p) => !this.progress.has(p.path)) : [];
        for (const p of waiting) this.setProgress(view(p, 0, e), p.path);
        throw e;
      });
      await this.recordSent(envs, content, first.to);
      this.pruneSoon();
      const [msgId] = await this.queueAll(client, envs);
      for (const p of parts) {
        await transfers.uploadSent(p.path);
        await files.remove(p.path);
        this.setProgress(undefined, p.path);
      }
      const done = new Set(parts.map((p) => p.path));
      await this.editOutgoing((list) => list.filter((o) => !done.has(o.path)));
      return msgId ?? '';
    } finally {
      this.releaseKept(kept);
      this.running.delete(id);
    }
  }

  private async sealPost(
    post: PostParts,
    kept: string[],
    { progress, around }: PostUpload,
  ): Promise<{ envs: Envelopes; content: SentContent }> {
    const { transfers, files } = this.ready();
    const { parts } = post;
    const text = post.text.trim();
    const core = this.core as Core;
    const target = parseChannel(post.to);
    const to = await this.recipients(target, post.reply);
    const thumbs = keepThumbs(
      parts.map((p) => p.post?.thumb),
      core.postThumbsThatFit(
        JSON.stringify({
          ...(text ? { text } : {}),
          to,
          ...(target.user !== undefined ? { to_user: target.user } : {}),
          ...(post.reply ? { reply: wireQuote(post.reply) } : {}),
          files: parts.map((p) => ({
            name: p.name,
            mime: p.mime,
            size: p.size,
            ...(p.post?.thumb ? { thumb: p.post.thumb } : {}),
            ...(p.post?.durationMs !== undefined ? { duration_ms: p.post.durationMs } : {}),
          })),
        }),
      ),
    );
    const views: FileView[] = [];
    for (const [i, p] of parts.entries()) {
      await around(p, async () => {
        const { blobId } = await transfers.upload(
          { sourceId: p.path, name: p.name, mime: p.mime, to, toUser: target.user },
          await files.source(p.path),
          (done) => progress(p, done),
          false,
        );
        const thumb = thumbs[i];
        const cached = await this.keepSent(p, blobId);
        if (cached) kept.push(blobId);
        views.push({
          blobId,
          name: p.name,
          mime: p.mime,
          size: p.size,
          ...(cached ? { cached } : {}),
          ...(thumb ? { thumb } : {}),
          ...(p.post?.durationMs !== undefined ? { durationMs: p.post.durationMs } : {}),
        });
      });
    }
    const reply = post.reply && unquoted(post.reply, this.erased);
    const envs = envelopes(
      core.sealPost(
        JSON.stringify({
          ...(text ? { text } : {}),
          ...(reply ? { reply: wireQuote(reply) } : {}),
          files: parts.map((p, i) => ({
            source_id: p.path,
            ...(thumbs[i] ? { thumb: thumbs[i] } : {}),
            ...(p.post?.durationMs !== undefined ? { duration_ms: p.post.durationMs } : {}),
          })),
        }),
      ),
    );
    return {
      envs,
      content: { kind: 'post', body: text, files: views, ...(reply ? { reply } : {}) },
    };
  }

  async forward(items: readonly ForwardItem[], to: readonly string[], note: string): Promise<void> {
    this.ready();
    if (to.length === 0 || to.includes('')) throw new OtFailure('internal', NO_RECIPIENT);
    if (items.length === 0) throw new OtFailure('nothing_to_send', 'aucun message à transférer');
    await this.forwarding.add(items, to, note);
  }

  async deleteMessages(ids: readonly string[], everyone: boolean, channel: string): Promise<void> {
    if (ids.length === 0) return;
    if (everyone) await this.deleteForEveryone(ids, parseChannel(channel).user);
    else await this.deleteForMe(ids);
  }

  private async deleteForMe(ids: readonly string[]): Promise<void> {
    await this.erase(ids);
    try {
      if (!this.group()) return;
      await this.editUntold((list) => [...list, ...ids]);
      this.tellMyDevices();
    } catch (e) {
      this.log('mes autres appareils ne sont pas prévenus d’une suppression', e);
    }
  }

  private editUntold(change: (list: readonly string[]) => readonly string[]): Promise<void> {
    return this.serialWrite(async () => {
      const next = change(this.untold);
      if (next.length === 0) await this.secrets.delete(UNTOLD);
      else {
        const bytes = new TextEncoder().encode(JSON.stringify(next));
        await this.secrets.put(UNTOLD, bytes).finally(() => bytes.fill(0));
      }
      this.untold = next;
    });
  }

  private tellMyDevices(): void {
    this.telling = this.telling
      .then(() => this.tellErased())
      .catch((e: unknown) =>
        this.log('mes autres appareils pas encore prévenus d’une suppression', e),
      );
  }

  private async tellErased(): Promise<void> {
    if (this.untold.length === 0 || !(await this.informed())) return;
    while (this.untold.length > 0) {
      const { core, client } = this;
      if (!core || !client) return;
      const told = this.untold.slice(0, MAX_DELETED);
      const envs = JSON.parse(core.sealDelete(JSON.stringify(told))) as unknown[];
      await this.queueAll(
        client,
        envs.map((env) => JSON.stringify(env)),
      );
      await this.editUntold((list) => list.filter((id) => !told.includes(id)));
    }
  }

  private async deleteForEveryone(ids: readonly string[], user: string | undefined): Promise<void> {
    const core = this.core;
    if (!core || !this.group()) throw notInGroup();
    const asked = (await this.history()).filter((i) => ids.includes(i.msgId));
    if (user === undefined || !asked.every((i) => isMine(i) && i.toUser === user)) {
      throw new OtFailure('internal', 'seuls mes messages à une personne se suppriment pour tous');
    }
    this.ensureOnline();
    await this.answered(this.people.fresh());
    this.ensureOnline();
    const envs = JSON.parse(core.sealDelete(JSON.stringify(ids), user)) as unknown[];
    await Promise.all(
      envs.map((env) => this.deletions.send({ env: JSON.stringify(env), ids: [...ids], user })),
    );
  }

  private ensureOnline(): void {
    if (!this.client?.online) throw new OtFailure('offline', 'hors ligne');
  }

  private async answered(read: Promise<void>): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new OtFailure('offline', 'pas de réponse du relais')),
        ANSWER_MS,
      );
    });
    try {
      await Promise.race([
        read.catch((e: unknown) => this.log('relecture de l’annuaire', e)),
        late,
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  wasErased(msgId: string): boolean {
    return this.erased.has(msgId);
  }

  private async erase(ids: readonly string[], received?: DeletedBy): Promise<void> {
    const gone = deletedIds(ids, await this.history(), received ?? {});
    if (gone.size === 0) return;
    const added = [...gone].filter((id) => !this.erased.has(id));
    for (const id of added) this.erased.add(id);
    try {
      await this.forwarding.forget(gone, !!received);
      await this.forwarding.requote((quote) => unquoted(quote, gone));
      await this.serialWrite(async () => {
        await this.saveErased();
        await this.unquoteOutgoing((quote) => unquoted(quote, gone));
        const items = await this.readHistory();
        const left = withoutMessages(items, gone);
        await this.writeHistory(left);
        const used = new Set(left.flatMap((i) => filesOf(i).map((f) => f.blobId)));
        for (const f of items.filter((i) => gone.has(i.msgId)).flatMap(filesOf)) {
          if (!used.has(f.blobId)) this.erasedBlobs.add(f.blobId);
        }
      });
    } catch (e) {
      for (const id of added) this.erased.delete(id);
      throw e;
    }
    this.push({ type: 'deleted', ids: [...gone] });
    try {
      await this.forwarding.forget(gone, !!received);
      const forwarded = this.forwarding.fileSources();
      const done = [...gone].filter((id) => !forwarded.has(id));
      this.core?.forgetMessages(JSON.stringify(done));
      await this.persistVault();
      await this.pruneCache();
    } catch (e) {
      this.log('fichiers d’un message supprimé', e);
    }
  }

  private async unquote(ids: readonly string[], from: string[]): Promise<void> {
    if (from.length === 0) return;
    const quoted: Quoted = { ids: [], from };
    let absent: string[] = [];
    await this.serialWrite(async () => {
      const items = await this.readHistory();
      const known = new Set(items.map((i) => i.msgId));
      absent = ids.filter((id) => !known.has(id));
      quoted.ids = absent;
      await this.unquoteOutgoing((quote) => disowned(quote, quoted));
      const left = withoutExcerpts(items, quoted);
      if (left.some((i, n) => i !== items[n])) await this.writeHistory(left);
      else quoted.ids = [];
    });
    await this.forwarding.requote((quote) => disowned(quote, { ids: absent, from }));
    if (quoted.ids.length > 0) this.push({ type: 'unquoted', quoted });
  }

  private async saveErased(): Promise<void> {
    const last = [...this.erased].slice(-ERASED_LEN);
    const bytes = new TextEncoder().encode(JSON.stringify(last));
    await this.secrets.put(ERASED, bytes);
    bytes.fill(0);
  }

  private async unquoteOutgoing(change: (quote: Quote) => Quote): Promise<void> {
    const list = await this.readOutgoing();
    const left = list.map((o) => {
      const reply = o.post?.reply && change(o.post.reply);
      return o.post && reply && reply !== o.post.reply ? { ...o, post: { ...o.post, reply } } : o;
    });
    if (left.some((o, n) => o !== list[n])) await this.writeOutgoing(left);
  }

  private saveDeletions(list: readonly Deletion[]): Promise<void> {
    if (list.length === 0) return this.secrets.delete(DELETIONS);
    const bytes = new TextEncoder().encode(JSON.stringify(list));
    return this.secrets.put(DELETIONS, bytes).finally(() => bytes.fill(0));
  }

  private saveForwards(plan: ForwardPlan | undefined): Promise<void> {
    if (!plan) return this.secrets.delete(FORWARDS);
    const bytes = new TextEncoder().encode(JSON.stringify(plan));
    return this.secrets.put(FORWARDS, bytes).finally(() => bytes.fill(0));
  }

  private resumeForwards(): void {
    if (!this.group()) return;
    void this.forwarding
      .resume(this.relayAccess)
      .catch((e: unknown) => this.log('reprise d’un transfert', e));
  }

  private async sealForward(
    message: ForwardMessage,
    step: ForwardStep,
    run: ForwardRun,
  ): Promise<SealedForward> {
    if (message.files.length === 0) {
      if (!message.text) throw new OtFailure('file_unreadable', 'message sorti de l’historique');
      const { envs, content } = await this.sealText(message.text, step.to, message.reply);
      return { item: this.sentItem(envs, content, step.to), envs };
    }
    if (!(await this.refreshRelayAccess())) throw new OtFailure('relay_access', NO_RELAY_ACCESS);
    const sources = new Map<string, { file: ForwardFile; before: number }>();
    let before = 0;
    const parts = message.files.map((file, index): Outgoing => {
      const { name, mime, size, thumb, durationMs } = file;
      const path = step.paths[index] ?? '';
      sources.set(path, { file, before });
      before += size;
      const post = {
        id: step.id,
        text: message.text ?? '',
        index,
        ...(thumb ? { thumb } : {}),
        ...(durationMs !== undefined ? { durationMs } : {}),
      };
      return { path, name, mime, size, to: step.to, post };
    });
    const { files } = this.ready();
    const post = { text: message.text ?? '', to: step.to, parts };
    const { envs, content } = await this.sealPost(post, run.kept, {
      progress: (p, done) => run.progress((sources.get(p.path)?.before ?? 0) + done),
      around: async (p, upload) => {
        const file = sources.get(p.path)?.file as ForwardFile;
        try {
          run.check();
          await this.fetchSource(file);
          run.check();
          await (run.copying = this.copyOut(file, p.path, run));
          await upload();
          run.check();
        } finally {
          await files.remove(p.path).catch((e: unknown) => this.log('copie non effacée', e));
        }
      },
    });
    return { item: this.sentItem(envs, content, step.to), envs };
  }

  private async fetchSource(file: ForwardFile): Promise<void> {
    if (!this.hasKey(file.blobId)) {
      throw new OtFailure('file_expired', 'clé du fichier retirée avec son message');
    }
    const item = await this.item(file.msgId);
    const now = item && filesOf(item).find((f) => f.blobId === file.blobId);
    if (file.cached || now?.cached) return;
    if (file.mine) throw new OtFailure('file_unreadable', 'fichier envoyé sans copie ici');
    const failure = await this.receiveOnce(file.msgId, file, file.alone ? file.msgId : file.blobId);
    if (failure !== undefined) throw failure;
    file.cached = true;
  }

  private async copyOut(file: ForwardFile, path: string, run: ForwardRun): Promise<void> {
    const { files } = this.ready();
    const out = await files.create(path);
    const hasher = new Hasher();
    try {
      const last = this.geometry(file.blobId).chunks - 1;
      for await (const plain of this.plainChunks(file.blobId, 0, last)) {
        try {
          run.check();
          hasher.update(plain);
          await out.write(plain);
        } finally {
          plain.fill(0);
        }
      }
      await this.verified(file.blobId, file.msgId, hasher.finish(), true);
      await out.close();
    } catch (e) {
      await out.abort().catch(() => undefined);
      if (kindOf(e) === 'file_corrupt') await files.removeCache(file.blobId);
      throw e;
    } finally {
      hasher.free();
    }
  }

  private async commitForward(sealed: SealedForward, paths: readonly string[]): Promise<void> {
    const { client, transfers } = this.ready();
    if (!(await this.item(sealed.item.msgId))) await this.keep(sealed.item);
    this.pruneSoon();
    const waiting = new Set(
      (await new KvClientStorage(this.deps.kv).loadOutbox()).map((env) => envelopeId(env)),
    );
    for (const env of sealed.envs) {
      if (!waiting.has(envelopeId(env))) await client.queue(env);
    }
    for (const path of paths) await transfers.uploadSent(path);
    this.changed();
  }

  private async withdraw(item: Item): Promise<void> {
    await this.serialWrite(async () =>
      this.writeHistory((await this.readHistory()).filter((i) => i.msgId !== item.msgId)),
    );
    this.push({ type: 'deleted', ids: [item.msgId] });
    this.pruneSoon();
  }

  private async settleSent({ msgId, awaited }: Item): Promise<void> {
    const item = await this.item(msgId);
    if (!item?.pending) return;
    const outbox = await new KvClientStorage(this.deps.kv).loadOutbox();
    const queued = new Set(outbox.map(envelopeId));
    const left = item.awaited ?? [msgId];
    const nonePassed = left.length === (awaited ?? [msgId]).length;
    if (nonePassed && !left.some((id) => queued.has(id))) await this.withdraw(item);
    else await this.stopAwaiting(msgId, (id) => queued.has(id));
  }

  private async abandonUpload(path: string, size: number): Promise<void> {
    const transfers = this.transfers;
    if (!transfers) return;
    try {
      await transfers.cancelUpload(path, size);
    } catch (e) {
      await transfers.uploadSent(path);
      throw e;
    }
  }

  private releaseKept(kept: readonly string[]): void {
    for (const blobId of kept) this.keeping.delete(blobId);
  }

  private async keepSent(file: Outgoing, blobId: string): Promise<boolean> {
    if (!isDisplayable(file.mime) || file.size > AUTO_CACHE_MAX) return false;
    const { files } = this.ready();
    const core = this.core as Core;
    this.keeping.add(blobId);
    try {
      core.keepSent(file.path);
      await this.persistVault();
      const g = this.geometry(blobId);
      const source = await files.source(file.path);
      for (let i = 0; i < g.chunks; i++) {
        const offset = i * g.chunk_size;
        const plain = await source.read(offset, Math.min(g.chunk_size, g.size - offset));
        const sealed = core.sealChunk(file.path, i, plain);
        plain.fill(0);
        await files.putChunk(blobId, i, sealed);
      }
      return true;
    } catch (e) {
      this.log('copie d’une photo envoyée', e);
      this.keeping.delete(blobId);
      await files.removeCache(blobId).catch(() => undefined);
      return false;
    }
  }

  updateFile(msgId: string, change: Partial<FileView>, blobId?: string): Promise<Item | undefined> {
    const match = (f: FileView) => blobId === undefined || f.blobId === blobId;
    return this.updateItem(
      msgId,
      {},
      (i) => filesOf(i).some(match),
      (i) => {
        if (i.file && match(i.file)) i.file = { ...i.file, ...change };
        if (i.files) i.files = i.files.map((f) => (match(f) ? { ...f, ...change } : f));
      },
    );
  }

  private async updateItem(
    msgId: string,
    change: Partial<Item>,
    when: (item: Item) => boolean = () => true,
    edit?: (item: Item) => void,
  ): Promise<Item | undefined> {
    let updated: Item | undefined;
    await this.serialWrite(async () => {
      const items = await this.readHistory();
      const item = items.find((i) => i.msgId === msgId);
      if (!item || !when(item)) return;
      Object.assign(item, change);
      edit?.(item);
      updated = item;
      await this.writeHistory(items);
    });
    if (updated) this.push({ type: 'item', item: updated });
    return updated;
  }

  private hasKey(blobId: string): boolean {
    try {
      this.geometry(blobId);
      return true;
    } catch {
      return false;
    }
  }

  private geometry(blobId: string): Geometry {
    const core = this.core;
    if (!core) throw notInGroup();
    return JSON.parse(core.fileGeometry(blobId)) as Geometry;
  }

  private async sealedChunk(blobId: string, index: number): Promise<Uint8Array> {
    const { transfers, files } = this.ready();
    this.ensureKept(blobId);
    const cached = await files.getChunk(blobId, index);
    if (cached) return cached;
    if (!this.relayAccess && !(await this.refreshRelayAccess())) {
      throw new OtFailure('relay_access', NO_RELAY_ACCESS);
    }
    const sealed = await transfers.chunk(blobId, index);
    this.ensureKept(blobId);
    await files.putChunk(blobId, index, sealed);
    if (this.isErased(blobId) || !this.hasKey(blobId)) await files.removeCache(blobId);
    this.ensureKept(blobId);
    return sealed;
  }

  private isErased(blobId: string): boolean {
    return this.erasedBlobs.has(blobId) && !this.forwarding.blobIds().includes(blobId);
  }

  private ensureKept(blobId: string): void {
    if (this.isErased(blobId)) throw new OtFailure('file_expired', 'message supprimé');
  }

  private async *plainChunks(blobId: string, from: number, to: number): AsyncGenerator<Uint8Array> {
    const core = this.core;
    if (!core) throw notInGroup();
    const pending: Promise<Uint8Array>[] = [];
    let next = from;
    const fill = () => {
      while (next <= to && pending.length < 4) {
        const p = this.sealedChunk(blobId, next++);
        p.catch(() => undefined);
        pending.push(p);
      }
    };
    fill();
    for (let i = from; i <= to; i++) {
      const sealed = await (pending.shift() as Promise<Uint8Array>);
      fill();
      yield core.openChunk(blobId, i, sealed);
    }
  }

  private async verified(
    blobId: string,
    msgId: string,
    sha256: Uint8Array,
    known = false,
  ): Promise<void> {
    const { transfers, files } = this.ready();
    if (!this.core?.checkFile(blobId, sha256)) {
      await files.removeCache(blobId);
      throw new OtFailure(
        'file_corrupt',
        'fichier altéré : son empreinte SHA-256 ne correspond pas',
      );
    }
    if (known) return;
    try {
      await transfers.done(blobId);
    } catch (e) {
      this.log('fin du retrait non signalée au relais', e);
    }
    await this.updateFile(msgId, { cached: true, error: undefined, errorKind: undefined }, blobId);
  }

  async cacheFile(msgId: string, blobId?: string): Promise<void> {
    const item = await this.item(msgId);
    const file = item && filesOf(item).find((f) => blobId === undefined || f.blobId === blobId);
    const key = item?.files ? (file?.blobId ?? msgId) : msgId;
    if (!file || file.cached) return;
    await this.receiveOnce(msgId, file, key);
  }

  private receiveOnce(msgId: string, file: FileView, key: string): Promise<unknown> {
    let caching = this.caching.get(key);
    if (!caching) {
      caching = this.receiveFile(msgId, file, key).finally(() => this.caching.delete(key));
      this.caching.set(key, caching);
    }
    return caching;
  }

  private async receiveFile(msgId: string, file: FileView, key: string): Promise<unknown> {
    if (!(await this.refreshRelayAccess())) {
      await this.updateFile(msgId, noRelayAccess(), file.blobId);
      return new OtFailure('relay_access', NO_RELAY_ACCESS);
    }
    this.running.add(key);
    const hasher = new Hasher();
    let done = 0;
    try {
      const g = this.geometry(file.blobId);
      for await (const plain of this.plainChunks(file.blobId, 0, g.chunks - 1)) {
        hasher.update(plain);
        done += plain.length;
        plain.fill(0);
        this.setProgress(
          { id: key, direction: 'down', name: file.name, done, total: file.size },
          key,
        );
      }
      await this.verified(file.blobId, msgId, hasher.finish());
      return undefined;
    } catch (e) {
      const kind = kindOf(e);
      const error =
        e instanceof ExpiredError || kind === 'relay_access'
          ? message(e)
          : `réception impossible : ${message(e)}`;
      this.log('copie d’un fichier reçu', e);
      await this.updateFile(
        msgId,
        { error, errorKind: kind === 'internal' ? 'interrupted' : kind },
        file.blobId,
      );
      return e;
    } finally {
      hasher.free();
      this.running.delete(key);
      this.setProgress(undefined, key);
    }
  }

  async fileResponse(
    blobId: string,
    opts: { download: boolean; range: string | null },
  ): Promise<Response> {
    const notFound = () =>
      new Response(FILE_GONE, {
        status: 404,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    const item = (await this.history()).find((i) => filesOf(i).some((f) => f.blobId === blobId));
    const file = item && filesOf(item).find((f) => f.blobId === blobId);
    if (!item || !file) return notFound();
    let g: Geometry;
    try {
      g = this.geometry(blobId);
    } catch {
      return notFound();
    }
    const range = parseRange(opts.range, g.size);
    const start = range?.start ?? 0;
    const end = range?.end ?? g.size - 1;
    const first = Math.floor(start / g.chunk_size);
    const last = g.size === 0 ? 0 : Math.floor(end / g.chunk_size);
    const chunks = this.plainChunks(blobId, first, last);
    let hasher: Hasher | undefined = range ? undefined : new Hasher();
    const release = () => {
      hasher?.free();
      hasher = undefined;
    };
    let index = first;
    const body = new ReadableStream<Uint8Array>({
      pull: async (controller) => {
        try {
          const next = await chunks.next();
          if (next.done) {
            const digest = hasher?.finish();
            release();
            if (digest) await this.verified(blobId, item.msgId, digest, file.cached);
            controller.close();
            return;
          }
          const plain = next.value;
          hasher?.update(plain);
          const offset = index * g.chunk_size;
          index++;
          controller.enqueue(
            plain.slice(Math.max(start - offset, 0), Math.min(end - offset + 1, plain.length)),
          );
          plain.fill(0);
        } catch (e) {
          release();
          this.log('lecture d’un fichier reçu', e);
          controller.error(e);
        }
      },
      cancel: async () => {
        release();
        await chunks.return(undefined);
      },
    });
    const mime = file.mime || 'application/octet-stream';
    const inline = !opts.download && isViewable(mime);
    const headers = new Headers({
      'Content-Type': mime === 'text/plain' ? 'text/plain; charset=utf-8' : mime,
      'Content-Length': String(Math.max(end - start + 1, 0)),
      'Accept-Ranges': 'bytes',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    });
    if (mime !== 'application/pdf') headers.set('Content-Security-Policy', 'sandbox');
    if (range) headers.set('Content-Range', `bytes ${start}-${end}/${g.size}`);
    return new Response(body, { status: range ? 206 : 200, headers });
  }

  private pruneSoon(): void {
    void this.pruneCache().catch((e: unknown) => this.log('nettoyage des fichiers', e));
  }

  async pruneCache(): Promise<void> {
    const files = this.deps.files;
    const core = this.core;
    if (!files || !core) return;
    const used = () => [...this.keeping, ...this.forwarding.blobIds()];
    const before = used();
    const history = (await this.history()).flatMap((i) => filesOf(i).map((f) => f.blobId));
    const kept = new Set([...before, ...history, ...used()]);
    const offers = JSON.parse(core.files()) as { blob_id: string }[];
    let changed = false;
    for (const o of offers) {
      if (!kept.has(o.blob_id)) {
        core.forgetFile(o.blob_id);
        changed = true;
      }
    }
    const known = new Set(offers.filter((o) => kept.has(o.blob_id)).map((o) => o.blob_id));
    for (const blobId of await files.listCache()) {
      if (!known.has(blobId)) await files.removeCache(blobId);
    }
    if (changed) await this.persistVault();
  }

  async devices(): Promise<RelayDevice[]> {
    if (!this.client) throw new OtFailure('not_paired', 'appareil pas encore appairé');
    const group = this.group();
    const list = await this.client.listDevices();
    return list.map((d) => ({
      ...d,
      member: group?.members.some((m) => m.device_id === d.id) ?? false,
    }));
  }

  async rotate(exclude: string[]): Promise<number> {
    const core = this.core;
    const client = this.client;
    if (!core || !client) throw notInGroup();
    const out = JSON.parse(core.rotate(exclude)) as { epoch: number; sends: unknown[] };
    await this.persistVault();
    for (const env of out.sends) await client.queue(JSON.stringify(env));
    this.changed();
    return out.epoch;
  }

  refreshDirectory(): Promise<void> {
    return this.people.read();
  }

  adminInit(): Promise<void> {
    return this.people.adoptRoot(true);
  }

  users(): Promise<AdminUser[]> {
    return this.people.users();
  }

  invite(name: string, links: string[]): Promise<InvitationView> {
    return this.people.invite(name, links);
  }

  reinvite(user: string): Promise<InvitationView> {
    return this.people.reinvite(user);
  }

  revokeUser(user: string): Promise<void> {
    return this.people.revokeUser(user);
  }

  renameUser(user: string, name: string): Promise<void> {
    return this.people.renameUser(user, name);
  }

  linkSet(from: string, to: string, allowed: boolean): Promise<void> {
    return this.people.linkSet(from, to, allowed);
  }

  updateDevice(
    device: string,
    settings: { kind?: PersonDeviceView['kind']; reachable?: boolean; default?: boolean },
  ): Promise<void> {
    return this.people.updateDevice(device, settings);
  }

  renameDevice(device: string, name: string): Promise<void> {
    return this.people.renameDevice(device, name.trim());
  }

  removeDevice(device: string): Promise<void> {
    return this.people.removeDevice(device);
  }

  muteService(service: string, muted: boolean): Promise<void> {
    return this.people.muteService(service, muted);
  }

  photos(): PhotosView {
    const json = this.core?.profilePhotos();
    return json ? (JSON.parse(json) as PhotosView) : NO_PHOTOS;
  }

  async setPhoto(photo: string | undefined): Promise<void> {
    try {
      await this.people.setPhoto(photo === undefined ? undefined : fromBase64(photo));
    } finally {
      this.pushPhotos();
    }
  }

  transferring(): boolean {
    return this.running.size > 0 || this.forwarding.busy();
  }

  private pushPhotos(): void {
    this.push({ type: 'photos', photos: this.photos() });
  }

  close(): void {
    this.forwarding.close();
    this.deletions.interrupted();
    this.people.stop();
    this.client?.stop();
    this.client = undefined;
    this.transfers = undefined;
    this.core?.free();
    this.core = undefined;
  }
}

function notInGroup(): OtFailure {
  return new OtFailure('not_paired', "cette extension n'est pas encore dans un groupe");
}

function needsPeople(file: Outgoing): boolean {
  return parseChannel(file.to).user !== undefined || file.post?.reply !== undefined;
}

function noRelayAccess(): Partial<FileView> {
  return { error: NO_RELAY_ACCESS, errorKind: 'relay_access' };
}

function origin(e: {
  from_user?: string;
  from_service?: boolean;
  to_user?: string;
}): Pick<Item, 'fromUser' | 'fromService' | 'toUser'> {
  const o: Pick<Item, 'fromUser' | 'fromService' | 'toUser'> = {};
  if (e.from_user) o.fromUser = e.from_user;
  if (e.from_service) o.fromService = true;
  if (e.to_user) o.toUser = e.to_user;
  return o;
}

function parseCount(bytes: Uint8Array): number {
  try {
    const v = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : 0;
  } catch {
    return 0;
  }
}

function parsePlan(bytes: Uint8Array): ForwardPlan {
  try {
    const plan = JSON.parse(new TextDecoder().decode(bytes)) as Partial<ForwardPlan> | null;
    return { messages: plan?.messages ?? {}, steps: plan?.steps ?? [] };
  } catch {
    return { messages: {}, steps: [] };
  }
}

function parseIds(bytes: Uint8Array): string[] {
  try {
    const list = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    return Array.isArray(list) ? list.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function parseDeletions(bytes: Uint8Array): Deletion[] {
  try {
    const list = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    return Array.isArray(list) ? (list as Deletion[]) : [];
  } catch {
    return [];
  }
}

function wireQuote({ msgId, from, excerpt }: Quote): WireQuote {
  return { msg_id: msgId, from, excerpt };
}

function quoted(reply: WireQuote | undefined): Pick<Item, 'reply'> {
  if (!reply) return {};
  return { reply: { msgId: reply.msg_id, from: reply.from, excerpt: reply.excerpt } };
}

function envelopes(json: string): Envelopes {
  const [head, ...others] = (JSON.parse(json) as unknown[]).map((env) => JSON.stringify(env));
  if (!head) throw new OtFailure('internal', 'envoi vide');
  return [head, ...others];
}

function parseOpened(bytes: Uint8Array): Record<string, string> {
  try {
    const v = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    return v && typeof v === 'object' ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function keepThumbs(
  thumbs: readonly (string | undefined)[],
  keep: number,
): (string | undefined)[] {
  let extra = thumbs.filter(Boolean).length - keep;
  const out = [...thumbs];
  for (let i = out.length - 1; i >= 0 && extra > 0; i--) {
    if (out[i]) {
      out[i] = undefined;
      extra--;
    }
  }
  return out;
}
