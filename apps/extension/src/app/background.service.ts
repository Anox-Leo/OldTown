import { Injectable, computed, inject, signal } from '@angular/core';

import {
  HISTORY_LEN,
  type HandedDraft,
  type Item,
  NO_PHOTOS,
  POPUP_PORT,
  type PhotosView,
  RequestError,
  type Push,
  type Reply,
  type Request,
  type StateView,
} from '../shared/api';
import { withoutExcerpts, withoutMessages } from '../shared/deletion';
import { detailOf } from '../shared/failure';
import {
  type ErrorContext,
  LONG_OUTAGE_MS,
  type UserError,
  kindOf,
  userError,
} from '../shared/user-error';
import { BriefMessages } from './errors';
import { Drafts } from './draft';
import { PanelService } from './panel';

const CLOCK_MS = 5_000;

export type Place = Omit<ErrorContext, 'admin' | 'device'>;

@Injectable({ providedIn: 'root' })
export class BackgroundService {
  readonly state = signal<StateView | undefined>(undefined);
  readonly items = signal<Item[]>([]);
  readonly loaded = signal(false);
  readonly openChat = signal<string | undefined>(undefined);
  readonly joined = signal<Extract<Push, { type: 'person-joined' }> | undefined>(undefined);
  readonly now = signal(Date.now());
  readonly longOutage = computed(() => {
    const s = this.state();
    if (!s || s.connection === 'online' || s.connection === 'auth_failed') return false;
    return s.offlineSince !== undefined && this.now() - s.offlineSince >= LONG_OUTAGE_MS;
  });
  readonly photos = signal<PhotosView>(NO_PHOTOS);

  private readonly briefs = inject(BriefMessages);
  private readonly panel = inject(PanelService);
  private readonly drafts = inject(Drafts);
  private port?: chrome.runtime.Port;
  private reconnected = false;
  private clock?: ReturnType<typeof setInterval>;

  connect(): void {
    if (this.port) return;
    if (!this.reconnected) this.panel.onDraft((draft) => this.receive(draft));
    const port = chrome.runtime.connect({ name: POPUP_PORT });
    this.port = port;
    this.clock ??= setInterval(() => this.now.set(Date.now()), CLOCK_MS);
    port.onMessage.addListener((push: Push) => {
      if (push.type === 'state') this.state.set(push.state);
      else if (push.type === 'open') {
        if (!this.reconnected) this.openChat.set(push.channel);
      } else if (push.type === 'person-joined') this.joined.set(push);
      else if (push.type === 'photos') this.photos.set(push.photos);
      else if (push.type === 'deleted')
        this.items.update((items) => withoutMessages(items, new Set(push.ids)));
      else if (push.type === 'unquoted')
        this.items.update((items) => withoutExcerpts(items, push.quoted));
      else if (push.type === 'delete-refused')
        this.tell(new RequestError(push.error, push.kind), {
          place: 'delete',
          name: this.state()?.people.find((p) => p.user === push.user)?.name,
        });
      else if (push.type === 'item')
        this.items.update((items) =>
          [push.item, ...items.filter((i) => i.msgId !== push.item.msgId)].slice(0, HISTORY_LEN),
        );
    });
    port.onDisconnect.addListener(() => {
      this.port = undefined;
      this.reconnected = true;
      setTimeout(() => this.connect(), 200);
    });
    void this.refreshHistory();
    void this.refreshPhotos();
  }

  private receive({ channel, text, files, reply }: HandedDraft): void {
    const draft = this.drafts.of(channel);
    draft.append(text);
    draft.add(files);
    draft.answer(reply);
    this.openChat.set(channel);
    this.panel.attaching.set(true);
  }

  async refreshPhotos(): Promise<void> {
    try {
      this.photos.set(
        (await this.request<PhotosView | undefined>({ type: 'photos' })) ?? NO_PHOTOS,
      );
    } catch {
      this.photos.set(NO_PHOTOS);
    }
  }

  async request<T>(req: Request): Promise<T> {
    const reply = (await chrome.runtime.sendMessage(req)) as Reply<T> | undefined;
    if (!reply) throw new RequestError('le service worker ne répond pas', 'unavailable');
    if (!reply.ok) throw new RequestError(reply.error, reply.kind ?? 'internal', reply.code);
    if (reply.value && typeof reply.value === 'object' && 'phase' in reply.value)
      this.state.set(reply.value as unknown as StateView);
    return reply.value;
  }

  explain(e: unknown, place: Place): UserError {
    return userError(
      kindOf(e),
      { ...place, admin: this.state()?.admin ?? false, device: 'computer' },
      detailOf(e),
    );
  }

  tell(e: unknown, place: Place): void {
    this.briefs.show(this.explain(e, place));
  }

  async run<T>(req: Request, place: Place): Promise<T | undefined> {
    try {
      return await this.request<T>(req);
    } catch (e) {
      this.tell(e, place);
      return undefined;
    }
  }

  async refreshHistory(): Promise<void> {
    try {
      this.items.set(await this.request<Item[]>({ type: 'history' }));
      this.loaded.set(true);
    } catch (e) {
      this.tell(e, { place: 'receive' });
    }
  }
}
