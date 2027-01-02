import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';

import {
  type ForwardItem,
  type Item,
  type RelayDevice,
  type StateView,
  parseChannel,
  photoOf,
  userChannel,
} from '../shared/api';
import { AvatarComponent } from './avatar';
import { BackgroundService } from './background.service';
import { LogoComponent } from './brand';
import { ChatComponent } from './chat';
import { Drafts } from './draft';
import {
  type Attachment,
  type BandEntry,
  band,
  countLabel,
  initial,
  lastLine,
  listDate,
  personRows,
} from './devices';
import { ForwardComponent } from './forward';
import { HoldRowsDirective } from './hold';
import { IconComponent, type IconName } from './icon';
import { ConnectionBannerComponent } from './connection';
import { ErrorBannerComponent } from './errors';
import { PanelService } from './panel';
import { DeleteDialogComponent, CLEAR_TITLE, clearText, clearable, selectedIn } from './selection';
import { SideScrollDirective } from './side-scroll';
import { userError } from '../shared/user-error';

const PRESENCE_EVERY_MS = 15_000;

const ATTACHMENT_ICONS: Record<Attachment, IconName | undefined> = {
  none: undefined,
  photo: 'image',
  video: 'video',
  document: 'filetext',
};

@Component({
  selector: 'app-home',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AvatarComponent,
    ChatComponent,
    ConnectionBannerComponent,
    DeleteDialogComponent,
    ErrorBannerComponent,
    ForwardComponent,
    HoldRowsDirective,
    IconComponent,
    LogoComponent,
    SideScrollDirective,
  ],
  template: `
    @let s = state();
    @if (open(); as channel) {
      @if (forwarding(); as items) {
        <app-forward [items]="items" (back)="returnToChat(items)" (sent)="returnToChat([])" />
      } @else {
        <app-chat
          [channel]="channel"
          [presence]="presence()"
          [resumed]="resumed()"
          (back)="leave()"
          (forward)="openForward($event)"
          (remove)="remove($event.ids, $event.everyone, channel)"
        />
      }
    } @else {
      <header class="topbar">
        <h1 class="grow"><app-logo [size]="26" /></h1>
        <button
          class="ghost"
          (click)="openSettings()"
          title="Mes appareils"
          aria-label="Mes appareils"
        >
          <app-icon name="devices" [size]="20" />
        </button>
        <button class="ghost" (click)="openSettings()" title="Réglages" aria-label="Réglages">
          <app-icon name="settings" [size]="20" />
          @if (s.admin && (s.alerts.length || s.lostItems)) {
            <span class="flag" title="À voir dans les réglages"></span>
          }
        </button>
      </header>
      <app-connection-banner class="slot" />
      @if (lost(); as e) {
        <app-error-banner class="slot" [error]="e" (act)="dismissLost()" />
      }
      @if (strip().length) {
        <ul
          class="band"
          appSideScroll
          [appHoldRows]="clearables()"
          (held)="askToClear($event)"
          aria-label="Mes appareils et services"
        >
          @for (e of strip(); track e.channel) {
            <li [attr.data-row]="e.channel">
              <button class="band-item" (click)="select(e.channel)">
                <span class="avatar">
                  <app-avatar [kind]="e.kind" [color]="e.color" [size]="48" />
                  @if (e.unread) {
                    <span class="count">{{ count(e.unread) }}</span>
                  } @else if (isOnline(e)) {
                    <span class="dot" title="En ligne"></span>
                  }
                </span>
                <span class="band-name" [class.unread]="e.unread">{{ e.name }}</span>
              </button>
            </li>
          }
        </ul>
      }
      <h2 class="section-title">Messages</h2>
      <ul
        class="people"
        [appHoldRows]="clearables()"
        (held)="askToClear($event)"
        aria-label="Messages"
      >
        @for (r of rows(); track r.channel) {
          <li [attr.data-row]="r.channel">
            <button class="person" (click)="select(r.channel)">
              <span class="avatar">
                <app-avatar
                  kind="person"
                  [color]="r.color"
                  [initials]="initialsOf(r.name)"
                  [photo]="photoOfRow(r.channel)"
                  [size]="40"
                />
                @if (presence() && r.online) {
                  <span class="dot" title="En ligne"></span>
                }
              </span>
              <span class="body">
                <span class="l1">
                  <span class="who">{{ r.name }}</span>
                  @if (r.last; as last) {
                    <span class="when" [class.unread]="r.unread">{{ date(last) }}</span>
                  }
                </span>
                <span class="l2">
                  @if (r.last; as last) {
                    @let line = lineOf(last);
                    <span class="last" [class.unread]="r.unread">
                      @if (icon(line.attachment); as name) {
                        <app-icon [name]="name" [size]="14" />
                      }
                      <span class="text">{{ line.text }}</span>
                    </span>
                  } @else {
                    <span class="last"><span class="text">Aucun message</span></span>
                  }
                  @if (r.unread) {
                    <span class="count">{{ count(r.unread) }}</span>
                  }
                </span>
              </span>
            </button>
          </li>
        }
      </ul>
      @if (clearing(); as c) {
        <app-delete-dialog
          [question]="clearTitle"
          [detail]="c.detail"
          [everyone]="false"
          [onlyHere]="true"
          (remove)="clear(c.ids, c.channel)"
          (dismiss)="asked.set(undefined)"
        />
      }
    }
  `,
  styles: `
    :host {
      container-type: inline-size;
      display: flex;
      flex-direction: column;
      height: var(--view-height);
    }
    .topbar {
      flex: none;
      display: flex;
      align-items: center;
      gap: 2px;
      padding: 10px 8px 6px 16px;
    }
    h1 {
      margin: 0;
      display: flex;
    }
    .ghost {
      display: inline-flex;
      border: none;
      background: none;
      color: var(--muted);
      padding: 8px;
      position: relative;
    }
    .ghost:hover {
      color: var(--fg);
    }
    .flag {
      position: absolute;
      top: 6px;
      right: 6px;
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--danger-fg);
    }
    .slot {
      display: block;
      margin: 4px 12px;
    }
    .slot:empty {
      display: none;
    }
    ul {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    .band {
      --seen: 4.5;
      flex: none;
      display: flex;
      overflow-x: auto;
      padding: 6px 6px 4px;
      scrollbar-width: none;
    }
    .band li {
      flex: 0 0 clamp(56px, calc(100% / var(--seen)), 96px);
      min-width: 0;
    }
    @container (width < 290px) {
      .band {
        --seen: 3.5;
      }
    }
    @container (width >= 440px) {
      .band {
        --seen: 5.5;
      }
    }
    @container (width >= 540px) {
      .band {
        --seen: 6.5;
      }
    }
    .band-item {
      width: 100%;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 6px;
      padding: 6px 4px;
      border: none;
      border-radius: var(--radius-card);
      background: none;
    }
    .band-item:hover,
    .person:hover {
      background: var(--hover);
    }
    .avatar {
      position: relative;
      display: inline-flex;
    }
    .band-name {
      max-width: 100%;
      font-size: 12px;
      color: var(--muted);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .band-name.unread {
      color: var(--fg);
      font-weight: 600;
    }
    .count {
      min-width: 20px;
      height: 20px;
      padding: 0 6px;
      border-radius: var(--radius-pill);
      background: var(--primary);
      color: var(--on-primary);
      font-size: 11px;
      font-weight: 700;
      line-height: 20px;
      text-align: center;
      font-variant-numeric: tabular-nums;
    }
    .avatar .count {
      position: absolute;
      top: -4px;
      right: -6px;
      border: 2px solid var(--screen);
      line-height: 16px;
    }
    .dot {
      position: absolute;
      right: 0;
      bottom: 0;
      width: 12px;
      height: 12px;
      border-radius: 50%;
      background: var(--success);
      border: 2px solid var(--screen);
    }
    .section-title {
      flex: none;
      margin: 8px 16px 4px;
      font-size: var(--text-small);
      font-weight: 600;
      color: var(--muted);
    }
    .people {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      padding-bottom: 6px;
    }
    .person {
      width: 100%;
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 8px 16px;
      border: none;
      border-radius: 0;
      background: none;
      text-align: left;
    }
    .body {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .l1,
    .l2 {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }
    .who {
      flex: 1;
      min-width: 0;
      font-weight: 600;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .when {
      flex: none;
      font-size: 11px;
      color: var(--muted);
    }
    .when.unread {
      color: var(--primary-text);
      font-weight: 600;
    }
    .last {
      flex: 1;
      min-width: 0;
      display: flex;
      align-items: center;
      gap: 4px;
      color: var(--muted);
      font-size: 13px;
    }
    .last.unread {
      color: var(--fg);
    }
    .last .text {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  `,
})
export class HomeComponent {
  protected readonly bg = inject(BackgroundService);
  private readonly panel = inject(PanelService);
  private readonly drafts = inject(Drafts);
  protected readonly state = computed(() => this.bg.state() as StateView);
  protected readonly lost = computed(() => {
    const s = this.state();
    if (!s.lostItems) return undefined;
    const e = userError('lost_items', { place: 'receive', admin: s.admin, count: s.lostItems });
    return e.display === 'banner' ? e : undefined;
  });
  private readonly online = computed(() => this.state().connection === 'online');
  protected readonly strip = computed(() => {
    const s = this.state();
    return band(s.group?.members ?? [], this.bg.items(), s.device?.id, s.people, s.opened);
  });
  protected readonly rows = computed(() => {
    const s = this.state();
    return personRows(s.people, this.bg.items(), s.device?.id, s.opened);
  });
  protected readonly clearables = computed<ReadonlySet<string>>(() => {
    const channels = [...this.strip(), ...this.rows()].map((e) => e.channel);
    return new Set(channels.filter((c) => this.clearableIn(c).length > 0));
  });
  protected readonly asked = signal<{ channel: string; ids: ReadonlySet<string> } | undefined>(
    undefined,
  );
  protected readonly clearTitle = CLEAR_TITLE;
  protected readonly clearing = computed(() => {
    const asked = this.asked();
    if (!asked) return undefined;
    const { channel } = asked;
    const ids = selectedIn(this.bg.items(), asked.ids).map((i) => i.msgId);
    const device = this.strip().find((e) => e.channel === channel);
    const entry = device ?? this.rows().find((r) => r.channel === channel);
    if (ids.length === 0 || !entry) return undefined;
    const detail = clearText(device?.kind ?? 'person', entry.name);
    return { channel, ids, detail };
  });
  protected readonly open = signal<string | undefined>(undefined);
  protected readonly forwarding = signal<ForwardItem[] | undefined>(undefined);
  protected readonly resumed = signal<string[] | undefined>(undefined);
  protected readonly presence = signal<ReadonlyMap<string, boolean> | undefined>(undefined);

  constructor() {
    effect(() => {
      const channel = this.bg.openChat();
      if (channel === undefined) return;
      untracked(() => {
        const user = parseChannel(channel).user;
        const target = user === undefined ? channel : userChannel(user);
        const known = [...this.strip(), ...this.rows()].some((e) => e.channel === target);
        if (known) this.select(target);
        this.bg.openChat.set(undefined);
      });
    });
    effect((onCleanup) => {
      if (!this.online()) {
        this.presence.set(undefined);
        return;
      }
      void this.loadPresence();
      const timer = setInterval(() => void this.loadPresence(), PRESENCE_EVERY_MS);
      onCleanup(() => clearInterval(timer));
    });
    inject(DestroyRef).onDestroy(() => {
      this.panel.show(undefined);
      this.drafts.clear();
    });
  }

  protected dismissLost(): void {
    void this.bg.run({ type: 'dismiss-lost' }, { place: 'setting' });
  }

  private async loadPresence(): Promise<void> {
    void this.refreshPeople();
    try {
      const devices = await this.bg.request<RelayDevice[]>({ type: 'devices' });
      this.presence.set(new Map(devices.map((d) => [d.id, d.online])));
    } catch {
      this.presence.set(undefined);
    }
  }

  private async refreshPeople(): Promise<void> {
    try {
      await this.bg.request({ type: 'refresh-directory' });
    } catch {
      this.presence.set(undefined);
    }
  }

  protected openForward(items: ForwardItem[]): void {
    if (items.length > 0) this.forwarding.set(items);
  }

  protected returnToChat(items: readonly ForwardItem[]): void {
    this.closeForward();
    this.resumed.set(items.map((i) => i.msgId));
  }

  private closeForward(): void {
    this.forwarding.set(undefined);
    this.resumed.set(undefined);
  }

  private clearableIn(channel: string): Item[] {
    return clearable(this.bg.items(), channel, this.state().device?.id);
  }

  protected askToClear(channel: string): void {
    this.asked.set({ channel, ids: new Set(this.clearableIn(channel).map((i) => i.msgId)) });
  }

  protected clear(ids: string[], channel: string): void {
    this.asked.set(undefined);
    this.remove(ids, false, channel);
  }

  protected remove(ids: string[], everyone: boolean, channel: string): void {
    const { user } = parseChannel(channel);
    const name = this.state().people.find((p) => p.user === user)?.name;
    void this.bg.run({ type: 'delete', ids, everyone, channel }, { place: 'delete', name });
  }

  protected leave(): void {
    this.closeForward();
    this.open.set(undefined);
    this.panel.show(undefined);
    if (!this.panel.here) this.drafts.clear();
  }

  protected select(channel: string): void {
    this.closeForward();
    this.asked.set(undefined);
    this.open.set(channel);
    this.panel.show(channel);
    void this.bg.run({ type: 'set-recipient', to: channel }, { place: 'setting' });
  }

  protected isOnline(e: BandEntry): boolean {
    return e.kind !== 'service' && (this.presence()?.get(e.channel) ?? false);
  }

  protected count(n: number): string {
    return countLabel(n);
  }

  protected photoOfRow(channel: string): string | undefined {
    return photoOf(this.bg.photos(), parseChannel(channel).user, this.state().me);
  }

  protected initialsOf(name: string): string {
    return initial(name);
  }

  protected date(item: Item): string {
    return listDate(item.createdAt);
  }

  protected lineOf(item: Item): ReturnType<typeof lastLine> {
    return lastLine(item);
  }

  protected icon(a: Attachment): IconName | undefined {
    return ATTACHMENT_ICONS[a];
  }

  protected openSettings(): Promise<void> {
    return chrome.runtime.openOptionsPage();
  }
}
