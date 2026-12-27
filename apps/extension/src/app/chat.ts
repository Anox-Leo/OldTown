import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';

import { platform } from '../platform';
import {
  type FileView,
  type Item,
  type PostFileRequest,
  type StateView,
  type TransferView,
  inChannel,
  parseChannel,
  photoOf,
} from '../shared/api';
import { isDisplayable, isGone, isViewable } from '../shared/files';
import { humanSize } from '../shared/format';
import { writeBlob } from '../shared/opfs';
import {
  MAX_POST_FILES,
  type Mosaic,
  duration,
  isPhoto,
  isVideo,
  isVisual,
  mosaic,
  singleRatio,
} from '../shared/post';
import { AvatarComponent } from './avatar';
import { BackgroundService } from './background.service';
import { avatarColor, channelOnline, deviceKind, initial, presenceLabel } from './devices';
import { FileSrcDirective } from './file-src';
import { IconComponent } from './icon';
import { PanelService } from './panel';
import { pastedFiles } from './paste';
import { shortTime } from './status';
import { ConnectionBannerComponent } from './connection';
import { ErrorBannerComponent, ErrorStateComponent } from './errors';
import { storedKind } from '../shared/failure';
import { type ErrorAction, type ErrorPlace, type UserError, userError } from '../shared/user-error';
import { preview } from './thumb';

interface Pending {
  id: string;
  file: File;
  video: boolean;
  url?: string;
}

@Component({
  selector: 'app-chat',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.dropping]': 'dropping()',
    '(dragover)': 'onDragOver($event)',
    '(dragleave)': 'dropping.set(false)',
    '(drop)': 'onDrop($event)',
    '(document:paste)': 'onPaste($event)',
  },
  imports: [
    AvatarComponent,
    ConnectionBannerComponent,
    ErrorBannerComponent,
    ErrorStateComponent,
    FileSrcDirective,
    FormsModule,
    IconComponent,
  ],
  template: `
    @let s = state();
    <header class="row">
      <button class="icon ghost" (click)="back.emit()" title="Retour" aria-label="Retour">
        <app-icon name="arrow-left" />
      </button>
      <app-avatar
        [kind]="kind()"
        [color]="color()"
        [initials]="avatarInitials()"
        [photo]="avatarPhoto()"
        [size]="36"
      />
      <div class="grow title">
        <strong class="name">{{ channelName() }}</strong>
        @if (subtitle(); as sub) {
          <span class="small presence" [class.ok]="sub.online">{{ sub.text }}</span>
        }
      </div>
    </header>
    <app-connection-banner class="slot" />
    @if (!s.relayAccess) {
      <app-error-banner class="slot" [error]="relayAccess()" (act)="grantRelay()" />
    }

    <ol class="messages" #list aria-live="polite">
      @for (item of visible(); track item.msgId) {
        <li class="msg" [class.out]="item.outgoing" [class.in]="!item.outgoing">
          <div class="line">
            <div
              class="bubble"
              [class.media]="!!item.files"
              [class.clickable]="clickable(item)"
              [attr.role]="clickable(item) ? 'button' : null"
              [attr.tabindex]="clickable(item) ? 0 : null"
              [title]="hint(item)"
              (click)="activate(item)"
              (keydown.enter)="activate(item)"
            >
              @if (item.files; as files) {
                @let m = mosaicOf(files);
                @if (m.tiles.length) {
                  <div class="mosaic" [class]="'n' + m.tiles.length">
                    @for (f of m.tiles; track f.blobId; let last = $last) {
                      @let gone = fileExpired(item, f);
                      @let covered = last && m.more > 0;
                      @let fetch = !covered && fetchable(item, f);
                      <button
                        class="tile"
                        [class.gone]="gone"
                        [class.filled]="!gone && !!f.thumb"
                        [style.aspect-ratio]="m.tiles.length === 1 ? ratioOf(f) : null"
                        [attr.aria-label]="fetch ? 'Télécharger ' + f.name : f.name"
                        [title]="fetch ? 'Télécharger' : ''"
                        [disabled]="!openable(item, f) && !covered"
                        (click)="
                          fetch ? fetchPhoto($event, item, f) : openFile($event, item, f, covered)
                        "
                      >
                        @if (gone) {
                          <span class="expired">
                            <app-icon name="clock" [size]="18" />
                            <span class="small">Expiré</span>
                          </span>
                        } @else {
                          @let original = hasOriginal(f);
                          @if (f.thumb) {
                            @if (!original || loaded().get(f.blobId) !== 'ok') {
                              <img [src]="thumbUrl(f)" alt="" draggable="false" />
                            }
                          } @else if (!original && !fetch) {
                            <app-icon [name]="isVideo(f) ? 'video' : 'image'" [size]="28" />
                          }
                          @if (original) {
                            <img
                              #photo
                              class="original"
                              [appFileSrc]="f"
                              alt=""
                              loading="lazy"
                              decoding="async"
                              draggable="false"
                              (load)="paint(f, photo)"
                              (error)="settle(f, 'broken')"
                            />
                          }
                          @if (fetch) {
                            <span class="play fetch">
                              @if (fetched(f); as p) {
                                {{ p }}
                              } @else {
                                <app-icon name="download" [size]="20" />
                              }
                            </span>
                          }
                          @if (isVideo(f)) {
                            <span class="play"><app-icon name="play" [size]="16" /></span>
                            @if (f.durationMs !== undefined) {
                              <span class="dur">{{ durationOf(f) }}</span>
                            }
                          }
                        }
                        @if (covered) {
                          <span class="more">+{{ m.more }}</span>
                        }
                      </button>
                    }
                  </div>
                }
                @for (f of listed(item, m); track f.blobId) {
                  <button
                    class="doc"
                    [class.gone]="fileExpired(item, f)"
                    [disabled]="!openable(item, f)"
                    (click)="openFile($event, item, f, false)"
                  >
                    <app-icon name="paperclip" />
                    <span class="name">{{ f.name }}</span>
                    <span class="meta small">{{ metaOf(item, f) }}</span>
                  </button>
                }
                @if (item.body) {
                  <span class="text post-text">{{ item.body }}</span>
                }
                @if (postError(item); as pe) {
                  <app-error-state
                    [error]="pe.error"
                    (act)="onFileAction($event, item, pe.file)"
                    (closed)="onFileAction('cancel', item, pe.file)"
                    (click)="$event.stopPropagation()"
                  />
                }
                @if (allFailed()?.msgId === item.msgId) {
                  <app-error-state
                    [error]="$any(allFailed()).error"
                    (act)="onAllAction($event, item)"
                    (closed)="allFailed.set(undefined)"
                    (click)="$event.stopPropagation()"
                  />
                }
                @if (!item.outgoing && files.length > 1) {
                  <button class="link small all" (click)="downloadAll($event, item)">
                    Tout télécharger
                  </button>
                }
              } @else if (item.file; as f) {
                <span class="file">
                  <app-icon name="paperclip" />
                  <span class="name">{{ f.name }}</span>
                </span>
                <span class="meta small">{{ metaOf(item, f) }}</span>
                @if (progress(item); as p) {
                  <progress class="thin" [value]="p.done" [max]="p.total || 1"></progress>
                }
                @if (fileError(item, f); as e) {
                  <app-error-state
                    [error]="e"
                    (act)="onFileAction($event, item, f)"
                    (closed)="onFileAction('cancel', item, f)"
                    (click)="$event.stopPropagation()"
                  />
                }
              } @else {
                <span
                  class="text"
                  [class.link]="isLink(item)"
                  [class.expanded]="expanded() === item.msgId"
                  >{{ item.body }}</span
                >
                @if (item.otp; as o) {
                  <span class="meta small"
                    >{{ o.senderName || o.senderDomain }} · {{ o.senderDomain
                    }}{{ o.verified ? '' : ' · non vérifié' }}</span
                  >
                }
              }
            </div>
            @if (item.files) {
            } @else if (item.file; as f) {
              @if (!item.outgoing && !expired(item)) {
                <a
                  class="icon side"
                  [href]="downloadPath(f)"
                  target="_blank"
                  rel="noopener"
                  (click)="onDownload($event, item, f)"
                  title="Télécharger"
                  aria-label="Télécharger"
                >
                  <app-icon name="download" />
                </a>
              }
            } @else {
              <button
                class="icon side"
                (click)="copy(item)"
                [title]="copied() === item.msgId ? 'Copié' : 'Copier'"
                aria-label="Copier"
              >
                <app-icon [name]="copied() === item.msgId ? 'check' : 'copy'" />
              </button>
            }
          </div>
          <span class="time small">
            @if (!item.outgoing && person()) {
              {{ item.fromName }} ·
            }
            {{ time(item.createdAt) }}
            @if (item.pending) {
              · <app-icon name="clock" [size]="11" /> en attente
            }
          </span>
        </li>
      } @empty {
        <li class="empty muted">Aucun message avec {{ channelName() }}.</li>
      }
      @for (t of uploads(); track t.id) {
        <li class="msg out">
          <div class="line">
            <div class="bubble">
              <span class="file">
                <app-icon name="paperclip" />
                <span class="name">{{ t.name }}</span>
              </span>
              @if (uploadError(t); as e) {
                <app-error-state
                  [error]="e"
                  (act)="onUploadAction($event, t)"
                  (closed)="onUploadAction('cancel', t)"
                />
              } @else {
                <span class="meta small">{{ percent(t) }} %</span>
                <progress class="thin" [value]="t.done" [max]="t.total || 1"></progress>
              }
            </div>
          </div>
        </li>
      }
    </ol>

    @if (person()?.role === 'service') {
      <p class="small muted service">Un service écrit, on ne lui répond pas.</p>
    } @else {
      <footer class="composer">
        @if (composerError(); as e) {
          <app-error-state
            class="notice"
            [error]="e"
            (act)="onComposerAction($event)"
            (closed)="composerError.set(undefined)"
          />
        } @else if (notice(); as n) {
          <p class="small muted notice">{{ n }}</p>
        }
        @if (panel.attaching()) {
          <div class="attach">
            <button
              class="icon ghost"
              (click)="panel.attaching.set(false)"
              title="Fermer"
              aria-label="Fermer"
            >
              <app-icon name="x" [size]="16" />
            </button>
            <app-icon name="paperclip" [size]="28" />
            <p>Déposez un fichier ici</p>
            <button class="primary" (click)="openSendFile(picker)">Choisir un fichier</button>
          </div>
        }
        @if (pending().length) {
          <div class="pending" aria-label="Pièces jointes">
            @for (p of pending(); track p.id) {
              <div class="pend">
                @if (p.url) {
                  <div class="tile" [style.background-image]="'url(' + p.url + ')'"></div>
                } @else {
                  <div class="tile doc-tile">
                    <app-icon [name]="p.video ? 'video' : 'filetext'" [size]="24" />
                    <b>{{ extensionOf(p.file.name) }}</b>
                  </div>
                }
                <button class="x" [attr.aria-label]="'Retirer ' + p.file.name" (click)="unpick(p)">
                  <app-icon name="x" [size]="14" />
                </button>
              </div>
            }
          </div>
        }
        <div class="row">
          <input #picker type="file" multiple hidden aria-hidden="true" (change)="pick(picker)" />
          <button
            class="icon"
            (click)="openSendFile(picker)"
            [disabled]="busy()"
            title="Joindre des fichiers"
            aria-label="Joindre des fichiers"
          >
            <app-icon name="paperclip" />
          </button>
          <textarea
            class="grow"
            rows="1"
            [(ngModel)]="text"
            (ngModelChange)="composerError.set(undefined)"
            [placeholder]="placeholder()"
            aria-label="Message"
            (keydown)="onKey($event)"
          ></textarea>
          <button
            class="primary icon"
            (click)="send()"
            [disabled]="busy() || (!text.trim() && !pending().length)"
            title="Envoyer (Entrée)"
            aria-label="Envoyer"
          >
            <app-icon name="send" />
          </button>
        </div>
      </footer>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      height: var(--view-height);
      padding: 10px 12px 12px;
      gap: 8px;
    }
    header {
      flex: none;
      gap: 6px;
      margin: 0 0 0 -6px;
    }
    .slot {
      display: block;
      flex: none;
    }
    .slot:empty {
      display: none;
    }
    .icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 7px 9px;
    }
    .ghost {
      border: none;
      background: none;
      color: var(--muted);
      padding: 6px;
    }
    .ghost:hover {
      color: var(--fg);
    }
    .title {
      display: flex;
      flex-direction: column;
      line-height: 1.25;
    }
    .title .name {
      font-weight: 600;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .presence {
      color: var(--muted);
    }
    .messages {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      list-style: none;
      margin: 0;
      padding: 4px 2px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .msg {
      display: flex;
      flex-direction: column;
      max-width: 86%;
    }
    .msg.in {
      align-self: flex-start;
      align-items: flex-start;
    }
    .msg.out {
      align-self: flex-end;
      align-items: flex-end;
    }
    .line {
      display: flex;
      align-items: center;
      gap: 2px;
      max-width: 100%;
    }
    .msg.out .line {
      flex-direction: row-reverse;
    }
    .bubble {
      min-width: 0;
      padding: 7px 11px;
      border-radius: var(--radius-card);
      background: var(--grouped);
      border: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      gap: 3px;
    }
    .msg.in .bubble {
      border-bottom-left-radius: 4px;
    }
    .msg.out .bubble {
      background: var(--bubble-out);
      border-color: var(--bubble-out);
      border-bottom-right-radius: 4px;
    }
    .bubble.clickable {
      cursor: pointer;
    }
    .text {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      max-height: 9em;
      overflow: hidden;
    }
    .text.expanded {
      max-height: none;
    }
    .text.link {
      color: var(--primary-text);
      text-decoration: underline;
    }
    .file {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }
    .file .name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .meta {
      opacity: 0.75;
    }
    .error {
      color: var(--danger-fg);
    }
    .msg.out .error {
      color: inherit;
      font-weight: 600;
    }
    progress.thin {
      width: 100%;
      height: 3px;
    }
    .side {
      flex: none;
      border: none;
      background: none;
      color: var(--muted);
      text-decoration: none;
      padding: 4px;
      opacity: 0;
    }
    .msg:hover .side,
    .side:focus-visible,
    a.side {
      opacity: 1;
    }
    .side:hover {
      color: var(--fg);
    }
    .time {
      color: var(--muted);
      margin: 2px 4px 0;
      font-size: 11px;
    }
    .empty {
      margin: auto;
      text-align: center;
      padding: 24px 12px;
    }
    .composer {
      flex: none;
      display: grid;
      gap: 6px;
    }
    .composer .row {
      align-items: flex-end;
      gap: 4px;
    }
    .composer .icon {
      flex: none;
      width: 38px;
      height: 38px;
      padding: 0;
    }
    .composer textarea {
      min-height: 38px;
      max-height: 120px;
      resize: none;
      field-sizing: content;
    }
    .notice {
      margin: 0;
    }
    .attach {
      position: relative;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 10px;
      margin-bottom: 8px;
      padding: 28px 16px 24px;
      border-radius: var(--radius-card);
      background: var(--grouped);
      color: var(--muted);
    }
    .attach p {
      margin: 0;
      color: var(--fg);
    }
    .attach .ghost {
      position: absolute;
      top: 4px;
      right: 4px;
      width: 32px;
      height: 32px;
    }
    :host(.dropping) .composer {
      outline: 2px dashed var(--primary);
      outline-offset: 4px;
      border-radius: var(--radius-card);
    }
    .bubble.media {
      padding: 4px;
      width: 276px;
      max-width: 100%;
    }
    .msg.out .bubble.media,
    .msg.in .bubble.media {
      border: none;
    }
    .mosaic {
      display: grid;
      gap: 4px;
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .mosaic.n1 {
      grid-template-columns: minmax(0, 1fr);
    }
    .mosaic .tile {
      aspect-ratio: 1;
      min-width: 0;
    }
    .tile img {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    .tile {
      position: relative;
      padding: 0;
      border: none;
      border-radius: var(--radius-control);
      overflow: hidden;
      background: var(--tile) center / cover no-repeat;
      color: var(--muted);
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .mosaic .tile.filled {
      background: none;
    }
    .tile.gone {
      background-color: color-mix(in srgb, var(--screen) 60%, transparent);
    }
    .tile:disabled,
    .doc:disabled:not(.gone) {
      cursor: default;
      opacity: 1;
    }
    .expired {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 4px;
    }
    .mosaic.n3 .tile:first-child {
      grid-column: span 2;
      aspect-ratio: 2;
    }
    .play {
      position: absolute;
      left: 50%;
      top: 50%;
      transform: translate(-50%, -50%);
      width: 36px;
      height: 36px;
      border-radius: var(--radius-pill);
      background: var(--backdrop);
      color: var(--on-avatar);
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .play.fetch {
      width: 44px;
      height: 44px;
      font-size: var(--text-small);
      font-weight: 600;
    }
    .dur {
      position: absolute;
      left: 6px;
      bottom: 6px;
      padding: 1px 6px;
      border-radius: var(--radius-pill);
      background: var(--backdrop);
      color: var(--on-avatar);
      font-size: 11px;
      font-weight: 600;
    }
    .more {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      background: var(--backdrop);
      color: var(--on-avatar);
      font-size: var(--text-headline);
      font-weight: 600;
    }
    .doc {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
      margin-top: 4px;
      padding: 6px 8px;
      border: none;
      border-radius: var(--radius-control);
      background: none;
      text-align: left;
    }
    .doc .name {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .post-text {
      padding: 6px 8px 0;
    }
    .all {
      align-self: flex-start;
      margin: 4px 8px 2px;
    }
    .pending {
      display: flex;
      gap: 10px;
      padding: 8px 8px 0 2px;
      overflow-x: auto;
    }
    .pend {
      position: relative;
      flex: none;
      width: 64px;
      height: 64px;
      margin-top: 2px;
    }
    .pend .tile {
      width: 100%;
      height: 100%;
      border-radius: var(--radius-card);
    }
    .doc-tile {
      flex-direction: column;
      gap: 2px;
      background: var(--grouped);
      color: var(--primary-text);
    }
    .doc-tile b {
      font-size: 10px;
      color: var(--muted);
      letter-spacing: 0.04em;
    }
    .pend .x {
      position: absolute;
      top: -6px;
      right: -6px;
      width: 22px;
      height: 22px;
      padding: 0;
      border-radius: var(--radius-pill);
      border: 2px solid var(--screen);
      background: var(--fg);
      color: var(--screen);
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .service {
      margin: 0;
      text-align: center;
    }
    .ok {
      color: var(--success);
    }
    .warning {
      color: var(--warning-fg);
    }
    .danger {
      color: var(--danger-fg);
    }
  `,
})
export class ChatComponent {
  protected readonly bg = inject(BackgroundService);
  protected readonly panel = inject(PanelService);
  protected readonly state = computed(() => this.bg.state() as StateView);
  protected readonly relayAccess = computed(() =>
    userError('relay_access', { place: 'attach', admin: this.state().admin }),
  );
  readonly channel = input.required<string>();
  readonly presence = input<ReadonlyMap<string, boolean>>();
  readonly back = output();

  protected readonly others = computed(
    () => this.state().group?.members.filter((m) => m.device_id !== this.state().device?.id) ?? [],
  );
  protected readonly target = computed(() => parseChannel(this.channel()));
  protected readonly member = computed(() =>
    this.others().find((m) => m.device_id === this.channel()),
  );
  protected readonly person = computed(() => {
    const user = this.target().user;
    return user ? this.state().people.find((p) => p.user === user) : undefined;
  });
  protected readonly personDevice = computed(() => {
    const t = this.target();
    return t.user ? this.person()?.devices.find((d) => d.device_id === t.device) : undefined;
  });
  protected readonly channelName = computed(() => {
    const p = this.person();
    if (p) {
      const d = this.personDevice();
      return d ? `${p.name} · ${d.name}` : p.name;
    }
    return this.member()?.name ?? '';
  });
  protected readonly kind = computed(() => {
    const d = this.personDevice();
    if (d) return deviceKind(d.kind);
    if (this.target().user) return 'person';
    const m = this.member();
    const profile = this.state()
      .people.find((p) => p.user === this.state().me)
      ?.devices.find((x) => x.device_id === m?.device_id);
    return deviceKind(profile?.kind);
  });
  protected readonly color = computed(() => {
    const t = this.target();
    return avatarColor(t.user ? (t.device ?? t.user) : this.channel());
  });
  protected readonly avatarInitials = computed(() => initial(this.person()?.name ?? ''));
  protected readonly avatarPhoto = computed(() =>
    photoOf(this.bg.photos(), this.person()?.user, this.state().me),
  );
  protected readonly subtitle = computed(() => {
    const online = channelOnline(this.channel(), this.state().people, this.presence());
    return online === undefined ? undefined : { online, text: presenceLabel(online) };
  });
  protected readonly visible = computed(() => {
    const me = this.state().device?.id;
    return this.bg
      .items()
      .filter((i) => inChannel(i, this.channel(), me))
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  });
  protected readonly uploads = computed(() =>
    this.state().transfers.filter((t) => t.direction === 'up'),
  );
  private readonly tail = computed(() =>
    [this.channel(), this.visible().at(-1)?.msgId, ...this.uploads().map((t) => t.id)].join(' '),
  );
  protected readonly placeholder = computed(() => `Message à ${this.channelName()}`);
  protected readonly busy = signal(false);
  protected readonly notice = signal<string | undefined>(undefined);
  protected readonly composerError = signal<UserError | undefined>(undefined);
  protected readonly allFailed = signal<{ msgId: string; error: UserError } | undefined>(undefined);
  protected readonly copied = signal<string | undefined>(undefined);
  protected readonly expanded = signal<string | undefined>(undefined);
  protected text = '';
  protected readonly pending = signal<Pending[]>([]);
  protected readonly dropping = signal(false);
  protected readonly loaded = signal<ReadonlyMap<string, 'ok' | 'broken'>>(new Map());
  private readonly fetching = signal<ReadonlySet<string>>(new Set());
  private readonly showAll = signal<string | undefined>(undefined);

  private readonly list = viewChild<ElementRef<HTMLElement>>('list');

  constructor() {
    effect(() => {
      const channel = this.channel();
      const n = this.visible().length;
      if (n < 0 || !this.panel.seen()) return;
      untracked(() => void this.bg.request({ type: 'mark-read', channel }).catch(() => undefined));
    });
    afterRenderEffect(() => {
      this.tail();
      const el = this.list()?.nativeElement;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }

  protected time(iso: string): string {
    return shortTime(iso);
  }

  protected size(bytes: number): string {
    return humanSize(bytes);
  }

  protected percent(t: TransferView): number {
    return t.total ? Math.floor((t.done * 100) / t.total) : 100;
  }

  protected progress(item: Item): TransferView | undefined {
    return this.state().transfers.find((t) => t.id === item.msgId && !t.error);
  }

  protected downloadPath(f: FileView): string {
    return platform.downloadLink(f.blobId, f.name);
  }

  protected onDownload(event: Event, item: Item, f: FileView): void {
    const allowed = this.state().relayAccess || f.cached;
    if (allowed && platform.linkDownloads) return;
    event.preventDefault();
    void (allowed ? this.save(item, f) : this.grantRelay());
  }

  private async download(item: Item, f: FileView): Promise<void> {
    if (!platform.linkDownloads) {
      await this.save(item, f);
      return;
    }
    const a = document.createElement('a');
    a.href = this.downloadPath(f);
    a.target = '_blank';
    a.rel = 'noopener';
    a.click();
  }

  private async save(item: Item, f: FileView): Promise<void> {
    await this.bg.run(
      { type: 'save-file', msgId: item.msgId, blobId: f.blobId },
      { place: 'download' },
    );
  }

  protected expired(item: Item): boolean {
    return item.file !== undefined && isGone(item.file, item);
  }

  protected clickable(item: Item): boolean {
    if (item.files) return false;
    return !(item.file && (item.outgoing || this.expired(item)));
  }

  protected hint(item: Item): string {
    if (item.files) return '';
    const f = item.file;
    if (f) return item.outgoing ? '' : isViewable(f.mime) ? 'Ouvrir' : 'Télécharger';
    return this.isLink(item) ? 'Ouvrir le lien' : 'Afficher en entier';
  }

  protected async activate(item: Item): Promise<void> {
    const f = item.file;
    if (!f) {
      if (this.isLink(item)) await chrome.tabs.create({ url: item.body });
      else this.expanded.update((id) => (id === item.msgId ? undefined : item.msgId));
      return;
    }
    if (item.outgoing || this.expired(item)) return;
    if (!this.state().relayAccess && !f.cached) {
      await this.grantRelay();
      return;
    }
    if (isViewable(f.mime)) {
      await chrome.tabs.create({ url: platform.fileTab(f.blobId, f.name) });
      return;
    }
    await this.download(item, f);
  }

  protected mosaicOf(files: readonly FileView[]): Mosaic {
    return mosaic(files);
  }

  protected listed(item: Item, m: Mosaic): FileView[] {
    return this.showAll() === item.msgId ? (item.files ?? []) : m.others;
  }

  protected isVideo(f: FileView): boolean {
    return isVideo(f.mime);
  }

  protected durationOf(f: FileView): string {
    return duration(f.durationMs ?? 0);
  }

  protected thumbUrl(f: FileView): string | null {
    return f.thumb ? `data:image/webp;base64,${f.thumb}` : null;
  }

  protected hasOriginal(f: FileView): boolean {
    return !!f.cached && isDisplayable(f.mime) && this.loaded().get(f.blobId) !== 'broken';
  }

  protected async paint(f: FileView, photo: HTMLImageElement): Promise<void> {
    try {
      await photo.decode();
      this.settle(f, 'ok');
    } catch {
      this.settle(f, 'broken');
    }
  }

  protected settle(f: FileView, result: 'ok' | 'broken'): void {
    this.loaded.update((m) => new Map(m).set(f.blobId, result));
  }

  protected ratioOf(f: FileView): number {
    return singleRatio(f);
  }

  protected fetchable(item: Item, f: FileView): boolean {
    return !item.outgoing && !f.cached && isPhoto(f.mime) && !isGone(f, item);
  }

  protected fetched(f: FileView): string | undefined {
    const t = this.state().transfers.find((x) => x.id === f.blobId && !x.error);
    if (t) return `${this.percent(t)} %`;
    return this.fetching().has(f.blobId) ? '0 %' : undefined;
  }

  protected async fetchPhoto(event: Event, item: Item, f: FileView): Promise<void> {
    if (!isDisplayable(f.mime) || !this.state().relayAccess) {
      await this.openFile(event, item, f, false);
      return;
    }
    event.stopPropagation();
    if (this.fetched(f)) return;
    this.fetching.update((ids) => new Set(ids).add(f.blobId));
    await this.bg.run(
      { type: 'retry-download', msgId: item.msgId, blobId: f.blobId },
      { place: 'download' },
    );
    this.fetching.update((ids) => new Set([...ids].filter((id) => id !== f.blobId)));
  }

  protected openable(item: Item, f: FileView): boolean {
    return item.outgoing ? !!f.cached : !isGone(f, item);
  }

  protected extensionOf(name: string): string {
    const dot = name.lastIndexOf('.');
    return dot > 0 ? name.slice(dot + 1, dot + 5).toUpperCase() : '';
  }

  protected async openFile(event: Event, item: Item, f: FileView, more: boolean): Promise<void> {
    event.stopPropagation();
    if (more) {
      this.showAll.update((id) => (id === item.msgId ? undefined : item.msgId));
      return;
    }
    if (!this.state().relayAccess && !f.cached) {
      await this.grantRelay();
      return;
    }
    if (isViewable(f.mime)) {
      await chrome.tabs.create({ url: platform.fileTab(f.blobId, f.name) });
      return;
    }
    await this.download(item, f);
  }

  protected async downloadAll(event: Event, item: Item): Promise<void> {
    event.stopPropagation();
    if (!this.state().relayAccess) {
      await this.grantRelay();
      return;
    }
    this.allFailed.set(undefined);
    try {
      await this.bg.request({ type: 'download-all', msgId: item.msgId });
    } catch (e) {
      this.allFailed.set({ msgId: item.msgId, error: this.bg.explain(e, { place: 'download' }) });
    }
  }

  protected onDragOver(event: DragEvent): void {
    if (!event.dataTransfer?.types.includes('Files') || this.person()?.role === 'service') return;
    event.preventDefault();
    this.dropping.set(true);
  }

  protected onDrop(event: DragEvent): void {
    this.dropping.set(false);
    const files = [...(event.dataTransfer?.files ?? [])];
    if (files.length === 0) return;
    event.preventDefault();
    this.addPending(files);
  }

  protected onPaste(event: ClipboardEvent): void {
    if (this.person()?.role === 'service') return;
    const files = pastedFiles(event.clipboardData);
    if (files.length === 0) return;
    event.preventDefault();
    this.addPending(files);
  }

  protected pick(picker: HTMLInputElement): void {
    this.addPending([...(picker.files ?? [])]);
    picker.value = '';
  }

  private addPending(files: File[]): void {
    if (files.length > 0) this.panel.attaching.set(false);
    const room = MAX_POST_FILES - this.pending().length;
    const added = files.slice(0, Math.max(room, 0)).map((file): Pending => ({
      id: crypto.randomUUID(),
      file,
      video: isVideo(file.type),
      url: isPhoto(file.type) ? URL.createObjectURL(file) : undefined,
    }));
    this.pending.update((list) => [...list, ...added]);
  }

  protected unpick(p: Pending): void {
    if (p.url) URL.revokeObjectURL(p.url);
    this.pending.update((list) => list.filter((x) => x.id !== p.id));
  }

  private async sendPost(): Promise<boolean> {
    const picked = this.pending();
    const to = this.channel();
    this.composerError.set(undefined);
    let preparing = '';
    try {
      const files: PostFileRequest[] = [];
      for (const [i, p] of picked.entries()) {
        preparing = p.file.name;
        const path = `outgoing/${crypto.randomUUID()}`;
        await writeBlob(path, p.file, (done, total) => {
          this.notice.set(`Préparation : ${Math.floor((done * 100) / total)} %`);
        });
        const shown = i < 4 && isVisual(p.file.type) ? await preview(p.file) : {};
        files.push({
          path,
          name: p.file.name,
          mime: p.file.type,
          size: p.file.size,
          ...(shown.thumb ? { thumb: shown.thumb } : {}),
          ...(shown.durationMs !== undefined ? { durationMs: shown.durationMs } : {}),
        });
      }
      this.notice.set(undefined);
      const text = this.text;
      this.pending.set([]);
      this.text = '';
      const paths = new Set(files.map((f) => f.path));
      void this.bg.request<string>({ type: 'send-post', text, files, to }).then(
        () => this.release(picked),
        (e: unknown) => {
          const uploading = this.state().transfers.some((t) => paths.has(t.id));
          if (uploading) {
            this.release(picked);
            return;
          }
          if (!this.text && !this.pending().length) {
            this.text = text;
            this.pending.set(picked);
          }
          this.failComposer(e, 'send');
        },
      );
      return true;
    } catch (e) {
      this.notice.set(undefined);
      this.failComposer(e, 'attach', preparing);
      return false;
    }
  }

  private release(picked: readonly Pending[]): void {
    const kept = new Set(this.pending().map((p) => p.id));
    for (const p of picked) if (p.url && !kept.has(p.id)) URL.revokeObjectURL(p.url);
  }

  private failComposer(e: unknown, place: ErrorPlace, name?: string): void {
    const error = this.bg.explain(e, { place, name: name ?? this.channelName() });
    if (error.display === 'none' || (!error.text && !error.actions.length)) return;
    if (error.display === 'brief') {
      this.bg.tell(e, { place, name: name ?? this.channelName() });
      return;
    }
    this.composerError.set(error);
  }

  protected onComposerAction(action: ErrorAction): void {
    this.composerError.set(undefined);
    if (action === 'retry') void this.send();
    else if (action === 'grant_relay') void this.grantRelay();
  }

  protected fileError(item: Item, f: FileView): UserError | undefined {
    if (item.outgoing) return undefined;
    const context = {
      place: 'download' as const,
      admin: this.state().admin,
      device: 'computer' as const,
    };
    if (f.cached || isGone(f, item)) return undefined;
    const kind = storedKind(f.errorKind, f.error);
    if (!kind) return undefined;
    const error = userError(kind, context, f.error);
    return error.text || error.actions.length ? error : undefined;
  }

  protected fileExpired(item: Item, f: FileView): boolean {
    return isGone(f, item);
  }

  protected metaOf(item: Item, f: FileView): string {
    return isGone(f, item) ? 'Expiré' : this.size(f.size);
  }

  protected postError(item: Item): { file: FileView; error: UserError } | undefined {
    for (const file of item.files ?? []) {
      const error = this.fileError(item, file);
      if (error) return { file, error };
    }
    return undefined;
  }

  protected async onFileAction(action: ErrorAction, item: Item, f: FileView): Promise<void> {
    if (action === 'grant_relay') {
      await this.grantRelay();
    } else if (action === 'retry' || action === 'download') {
      await this.bg.run(
        { type: 'retry-download', msgId: item.msgId, blobId: f.blobId },
        { place: 'download' },
      );
    } else if (action === 'cancel') {
      await this.bg.run(
        { type: 'dismiss-file-error', msgId: item.msgId, blobId: f.blobId },
        { place: 'download' },
      );
    }
  }

  protected uploadError(t: TransferView): UserError | undefined {
    const kind = storedKind(t.errorKind, t.error);
    if (!kind) return undefined;
    return userError(
      kind,
      {
        place: 'send_file',
        admin: this.state().admin,
        device: 'computer',
        name: this.channelName(),
      },
      t.error,
    );
  }

  protected async onUploadAction(action: ErrorAction, t: TransferView): Promise<void> {
    if (action === 'grant_relay') {
      await this.grantRelay();
      return;
    }
    const type = action === 'retry' ? 'retry-upload' : action === 'cancel' ? 'cancel-upload' : '';
    if (!type) return;
    try {
      await this.bg.request({ type, path: t.id });
    } catch (e) {
      if (type === 'cancel-upload') this.bg.tell(e, { place: 'send_file' });
    }
  }

  protected async onAllAction(action: ErrorAction, item: Item): Promise<void> {
    this.allFailed.set(undefined);
    if (action === 'retry') await this.downloadAll(new Event('retry'), item);
  }

  protected async openSendFile(picker: HTMLInputElement): Promise<void> {
    if (!this.state().relayAccess) {
      await this.grantRelay();
      return;
    }
    const attach = platform.filePanel();
    if (attach) {
      await attach(this.channel()).catch((e: unknown) => this.failComposer(e, 'attach'));
      return;
    }
    picker.value = '';
    picker.click();
  }

  protected async grantRelay(): Promise<void> {
    await chrome.windows.create({
      url: 'send.html?grant=relay',
      type: 'popup',
      width: 420,
      height: 240,
    });
  }

  protected isLink(item: Item): boolean {
    return item.kind === 'link' && /^https?:\/\//i.test(item.body);
  }

  protected onKey(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void this.send();
    }
  }

  protected async send(): Promise<void> {
    if (this.pending().length) {
      this.busy.set(true);
      await this.sendPost();
      this.busy.set(false);
      return;
    }
    if (!this.text.trim()) return;
    this.busy.set(true);
    this.composerError.set(undefined);
    try {
      await this.bg.request<string>({ type: 'send', text: this.text, to: this.channel() });
      this.text = '';
    } catch (e) {
      this.failComposer(e, 'send');
    } finally {
      this.busy.set(false);
    }
  }

  protected async copy(item: Item): Promise<void> {
    try {
      await navigator.clipboard.writeText(item.body);
      this.copied.set(item.msgId);
    } catch (e) {
      this.bg.tell(e, { place: 'copy' });
    }
  }
}
