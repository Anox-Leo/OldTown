import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  afterRenderEffect,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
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
  type Quote,
  type StateView,
  type TransferView,
  inChannel,
  parseChannel,
  photoOf,
} from '../shared/api';
import { isDisplayable, isGone, isViewable } from '../shared/files';
import { humanSize } from '../shared/format';
import { canForward, forwardOrder } from '../shared/forward';
import { writeBlob } from '../shared/opfs';
import {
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
import { type Attached, type Draft, Drafts } from './draft';
import {
  avatarColor,
  channelOnline,
  deviceKind,
  initial,
  lastLine,
  presenceLabel,
} from './devices';
import { FileSrcDirective } from './file-src';
import { IconComponent } from './icon';
import { PanelService } from './panel';
import { pastedFiles } from './paste';
import {
  QuoteComponent,
  ReplyBarComponent,
  excerptOf,
  liveQuote,
  quoteAuthor,
  quoteText,
  quotedItem,
} from './quote';
import { shortTime } from './status';
import { ConnectionBannerComponent } from './connection';
import { BriefMessages, ErrorBannerComponent, ErrorStateComponent } from './errors';
import {
  DeleteDialogComponent,
  FILE_GONE,
  SelectRowsDirective,
  SelectionBarComponent,
  canDeleteForEveryone,
  canReply,
  deleteTitle,
  selectable,
  selectedIn,
  toggle,
} from './selection';
import { storedKind } from '../shared/failure';
import { type ErrorAction, type ErrorPlace, type UserError, userError } from '../shared/user-error';
import { SideScrollDirective } from './side-scroll';
import { preview } from './thumb';

export const FOUND_MS = 1_650;

@Component({
  selector: 'app-chat',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.dropping]': 'dropping()',
    '(dragover)': 'onDragOver($event)',
    '(dragleave)': 'dropping.set(false)',
    '(drop)': 'onDrop($event)',
    '(document:paste)': 'onPaste($event)',
    '(document:keydown.escape)': 'onEscape($event)',
  },
  imports: [
    AvatarComponent,
    ConnectionBannerComponent,
    DeleteDialogComponent,
    ErrorBannerComponent,
    ErrorStateComponent,
    FileSrcDirective,
    FormsModule,
    IconComponent,
    QuoteComponent,
    ReplyBarComponent,
    SelectRowsDirective,
    SelectionBarComponent,
    SideScrollDirective,
  ],
  template: `
    @let s = state();
    @if (selecting()) {
      <app-selection-bar
        [count]="chosen().length"
        [canReply]="canReply()"
        [canForward]="canForward()"
        (close)="endSelection()"
        (reply)="replyToChosen()"
        (forward)="forwardChosen()"
        (remove)="deleting.set(true)"
      />
    } @else {
      <header class="row">
        <button #leave class="icon ghost" (click)="back.emit()" title="Retour" aria-label="Retour">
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
    }
    <app-connection-banner class="slot" />
    @if (!s.relayAccess) {
      <app-error-banner class="slot" [error]="relayAccess()" (act)="grantRelay()" />
    }

    <ol
      class="messages"
      #list
      aria-live="polite"
      [class.selecting]="selecting()"
      [appSelectRows]="visible()"
      [selecting]="selecting()"
      (held)="mark($event)"
      (picked)="mark($event)"
    >
      @for (item of visible(); track item.msgId) {
        @let picked = isPicked(item);
        <li
          class="msg"
          [class.out]="item.outgoing"
          [class.in]="!item.outgoing"
          [class.picked]="picked"
          [class.found]="found() === item.msgId"
          [attr.data-row]="item.msgId"
        >
          <div class="line" [attr.inert]="selecting() ? '' : null">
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
              @if (item.reply; as quote) {
                <app-quote
                  [author]="authorOf(quote)"
                  [text]="excerptIn(quote)"
                  [linked]="isHere(quote)"
                  (jump)="jumpTo(quote)"
                />
              }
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
          @if (selectable(item)) {
            <button
              type="button"
              class="pick"
              role="checkbox"
              [attr.aria-checked]="picked"
              [attr.aria-label]="summaryOf(item)"
              title="Sélectionner"
            >
              <span class="mark"><app-icon name="check" [size]="14" /></span>
            </button>
          }
          <span class="time small">
            @if (!item.outgoing && person()) {
              {{ item.fromName }} ·
            }
            {{ time(item.createdAt) }}
            @if (item.pending) {
              · <app-icon name="clock" [size]="11" /> en attente
            } @else if (isLeaving(item)) {
              · <app-icon name="clock" [size]="11" /> suppression en attente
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
        @if (draft().error(); as e) {
          <app-error-state
            class="notice"
            [error]="e"
            (act)="onComposerAction($event)"
            (closed)="draft().error.set(undefined)"
          />
        } @else if (draft().notice(); as n) {
          <p class="small muted notice">{{ n }}</p>
        }
        @if (panel.attaching()) {
          <div class="attach">
            <button #zone class="zone" (click)="openSendFile(picker)">
              <app-icon name="paperclip" [size]="28" />
              <span class="choose">Choisir un fichier</span>
              <span class="muted">ou le déposer ici</span>
            </button>
            <button
              class="icon ghost"
              (click)="panel.attaching.set(false)"
              title="Fermer"
              aria-label="Fermer"
            >
              <app-icon name="x" [size]="16" />
            </button>
          </div>
        }
        @if (replying(); as quote) {
          <app-reply-bar
            [author]="authorOf(quote)"
            [text]="excerptIn(quote)"
            (cancel)="cancelReply()"
          />
        }
        @if (draft().files().length) {
          <div class="pending" appSideScroll aria-label="Pièces jointes">
            @for (p of draft().files(); track p.id) {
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
            [disabled]="draft().busy()"
            title="Joindre des fichiers"
            aria-label="Joindre des fichiers"
          >
            <app-icon name="paperclip" />
          </button>
          <textarea
            #field
            class="grow"
            rows="1"
            [(ngModel)]="draft().text"
            (ngModelChange)="draft().error.set(undefined)"
            [placeholder]="placeholder()"
            aria-label="Message"
            (keydown)="onKey($event)"
          ></textarea>
          <button
            class="primary icon"
            (click)="send()"
            [disabled]="draft().busy() || (!draft().text().trim() && !draft().files().length)"
            title="Envoyer (Entrée)"
            aria-label="Envoyer"
          >
            <app-icon name="send" />
          </button>
        </div>
      </footer>
    }
    @if (deleting()) {
      <app-delete-dialog
        [question]="deleteTitle(chosen())"
        [everyone]="forEveryone()"
        [onlyHere]="onlyHere()"
        (remove)="removeChosen($event)"
        (dismiss)="deleting.set(false)"
      />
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
    app-selection-bar {
      margin: 0 -6px;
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
      margin: 0 -12px;
      padding: 0;
      display: flex;
      flex-direction: column;
    }
    .msg {
      position: relative;
      display: flex;
      flex-direction: column;
      padding: 4px 14px;
    }
    .msg.in {
      align-items: flex-start;
    }
    .msg.out {
      align-items: flex-end;
    }
    .msg.picked {
      background: color-mix(in srgb, var(--primary) 22%, transparent);
    }
    .msg.found:not(.picked) {
      background: color-mix(in srgb, var(--primary) 22%, transparent);
    }
    @media (prefers-reduced-motion: no-preference) {
      .msg.found:not(.picked) {
        background: none;
        animation: found 1.65s;
      }
    }
    @keyframes found {
      9%,
      64% {
        background: color-mix(in srgb, var(--primary) 22%, transparent);
      }
    }
    .selecting {
      user-select: none;
    }
    .selecting .msg:has(.pick) {
      cursor: pointer;
    }
    .selecting .side {
      visibility: hidden;
    }
    .pick {
      position: absolute;
      top: calc(50% - 9px);
      right: 8px;
      transform: translateY(-50%);
      display: flex;
      padding: 6px;
      border: none;
      border-radius: var(--radius-pill);
      background: none;
      opacity: 0;
    }
    .msg.out .pick {
      right: auto;
      left: 8px;
    }
    .pick:hover:not(:disabled) {
      background: none;
    }
    .msg:hover .pick,
    .pick:focus-visible,
    .picked .pick {
      opacity: 1;
    }
    .mark {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 22px;
      height: 22px;
      border-radius: var(--radius-pill);
      background: color-mix(in srgb, var(--fg) 28%, transparent);
      color: transparent;
    }
    .pick:hover .mark {
      color: var(--muted);
    }
    .picked .mark,
    .picked .pick:hover .mark {
      background: var(--primary);
      color: var(--on-primary);
    }
    .line,
    .time {
      max-width: 86%;
    }
    .line {
      display: flex;
      align-items: center;
      gap: 2px;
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
      line-height: 16px;
    }
    .picked .time,
    .found .time {
      color: var(--fg);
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
      margin-bottom: 8px;
    }
    .zone {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 6px;
      width: 100%;
      min-height: min(40vh, 280px);
      border: none;
      border-radius: var(--radius-card);
      background: var(--grouped);
      color: var(--primary-text);
    }
    .choose {
      margin-top: 6px;
      font-weight: 600;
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
    .doc:disabled {
      pointer-events: none;
    }
    .tile:disabled,
    .doc:disabled:not(.gone) {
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
  readonly resumed = input<readonly string[]>();
  readonly back = output();
  readonly forward = output<{ msgId: string }[]>();
  readonly remove = output<{ ids: string[]; everyone: boolean }>();

  private readonly drafts = inject(Drafts);
  private readonly toPanel = platform.filePanel();
  protected readonly draft = computed(() => this.drafts.of(this.channel()));

  protected readonly replying = computed(() => this.live(this.draft()));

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
    return forwardOrder(this.bg.items().filter((i) => inChannel(i, this.channel(), me)));
  });
  protected readonly uploads = computed(() =>
    this.state().transfers.filter((t) => t.direction === 'up' && t.channel === this.channel()),
  );
  private readonly tail = computed(() =>
    [this.channel(), this.visible().at(-1)?.msgId, ...this.uploads().map((t) => t.id)].join(' '),
  );
  protected readonly placeholder = computed(() => `Message à ${this.channelName()}`);
  protected readonly allFailed = signal<{ msgId: string; error: UserError } | undefined>(undefined);
  protected readonly copied = signal<string | undefined>(undefined);
  protected readonly expanded = signal<string | undefined>(undefined);
  protected readonly dropping = signal(false);
  protected readonly loaded = signal<ReadonlyMap<string, 'ok' | 'broken'>>(new Map());
  private readonly fetching = signal<ReadonlySet<string>>(new Set());
  private readonly showAll = signal<string | undefined>(undefined);

  private readonly briefs = inject(BriefMessages);
  private readonly selection = linkedSignal<
    { channel: string; items: Item[] },
    ReadonlySet<string>
  >({
    source: () => ({ channel: this.channel(), items: this.visible() }),
    computation: ({ channel, items }, before) =>
      before?.source.channel === channel
        ? new Set(selectedIn(items, before.value).map((i) => i.msgId))
        : new Set(before ? [] : this.resumed()),
  });
  protected readonly chosen = computed(() => selectedIn(this.visible(), this.selection()));
  protected readonly selecting = computed(() => this.chosen().length > 0);
  protected readonly deleting = linkedSignal({ source: this.selecting, computation: () => false });
  private readonly service = computed(() => this.person()?.role === 'service');
  protected readonly canReply = computed(() => canReply(this.chosen(), this.service()));
  protected readonly canForward = computed(() => canForward(this.chosen()));
  protected readonly forEveryone = computed(() =>
    canDeleteForEveryone(this.chosen(), this.channel()),
  );
  protected readonly onlyHere = computed(() => this.target().user === undefined || this.service());
  protected readonly selectable = selectable;
  protected readonly deleteTitle = deleteTitle;
  protected readonly found = signal<string | undefined>(undefined);
  private foundTimer?: ReturnType<typeof setTimeout>;
  private lastPicked?: string;
  private wasSelecting = false;

  private readonly list = viewChild<ElementRef<HTMLElement>>('list');
  private readonly rows = viewChild.required(SelectRowsDirective);
  private readonly field = viewChild<ElementRef<HTMLElement>>('field');
  private readonly leave = viewChild<ElementRef<HTMLElement>>('leave');
  private readonly zone = viewChild<ElementRef<HTMLElement>>('zone');

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.foundTimer));
    effect(() => {
      const channel = this.channel();
      const n = this.visible().length;
      if (n < 0 || !this.panel.seen()) return;
      untracked(() => void this.bg.request({ type: 'mark-read', channel }).catch(() => undefined));
    });
    effect(() => {
      const draft = this.draft();
      if (draft.reply() && !this.replying()) draft.reply.set(undefined);
    });
    afterNextRender(() => {
      if (this.resumed()) this.field()?.nativeElement.focus({ preventScroll: true });
    });
    afterRenderEffect(() => this.zone()?.nativeElement.focus({ preventScroll: true }));
    afterRenderEffect(() => {
      this.tail();
      const el = this.list()?.nativeElement;
      if (el) el.scrollTop = el.scrollHeight;
    });
    afterRenderEffect(() => {
      const selecting = this.selecting();
      const ended = this.wasSelecting && !selecting;
      this.wasSelecting = selecting;
      if (ended) untracked(() => this.refocus());
    });
  }

  private live(draft: Draft): Quote | undefined {
    return liveQuote(draft.reply(), this.bg.items(), this.bg.loaded());
  }

  private refocus(): void {
    if (document.activeElement && document.activeElement !== document.body) return;
    if (this.lastPicked !== undefined && this.rows().focus(this.lastPicked)) return;
    (this.field() ?? this.leave())?.nativeElement.focus();
  }

  protected isPicked(item: Item): boolean {
    return this.selection().has(item.msgId);
  }

  protected summaryOf(item: Item): string {
    return lastLine(item).text;
  }

  protected mark(id: string): void {
    this.selection.set(toggle(this.selection(), id));
    this.lastPicked = id;
    this.rows().focus(id);
  }

  protected endSelection(): void {
    this.selection.set(new Set());
  }

  protected onEscape(event: Event): void {
    if (event.defaultPrevented || !this.selecting() || this.deleting()) return;
    event.preventDefault();
    this.endSelection();
  }

  protected replyToChosen(): void {
    const [item] = this.chosen();
    if (!item) return;
    this.lastPicked = undefined;
    this.draft().answer({ msgId: item.msgId, from: item.from, excerpt: excerptOf(item) });
    this.endSelection();
    this.field()?.nativeElement.focus();
  }

  protected cancelReply(): void {
    this.draft().reply.set(undefined);
    this.field()?.nativeElement.focus();
  }

  protected authorOf(quote: Quote): string {
    return quoteAuthor(quote, this.channel(), this.state(), this.visible());
  }

  protected excerptIn(quote: Quote): string {
    return quoteText(quote, this.visible());
  }

  protected isHere(quote: Quote): boolean {
    return quotedItem(quote, this.visible()) !== undefined;
  }

  protected jumpTo({ msgId }: Quote): void {
    const row = this.rows().row(msgId);
    if (row && !this.isWhole(row)) {
      const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
      row.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' });
    }
    this.found.set(msgId);
    clearTimeout(this.foundTimer);
    this.foundTimer = setTimeout(() => this.found.set(undefined), FOUND_MS);
  }

  private isWhole(row: HTMLElement): boolean {
    const list = this.list()?.nativeElement.getBoundingClientRect();
    const { top, bottom } = row.getBoundingClientRect();
    return !!list && top >= list.top && bottom <= list.bottom;
  }

  protected isLeaving(item: Item): boolean {
    return this.state().deleting?.includes(item.msgId) ?? false;
  }

  protected forwardChosen(): void {
    if (!this.canForward()) {
      this.briefs.show(FILE_GONE);
      return;
    }
    this.forward.emit(this.chosen().map(({ msgId }) => ({ msgId })));
    this.endSelection();
  }

  protected removeChosen(everyone: boolean): void {
    this.lastPicked = undefined;
    this.remove.emit({ ids: this.chosen().map((i) => i.msgId), everyone });
    this.endSelection();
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
    this.draft().add(files);
    if (files.length === 0 || !this.panel.attaching()) return;
    this.panel.attaching.set(false);
    this.field()?.nativeElement.focus();
  }

  protected unpick(p: Attached): void {
    this.draft().drop([p]);
    this.draft().release([p]);
  }

  private async sendPost(draft: Draft): Promise<void> {
    const picked = draft.files();
    const to = this.channel();
    const name = this.channelName();
    draft.error.set(undefined);
    let preparing = '';
    try {
      const files: PostFileRequest[] = [];
      for (const [i, p] of picked.entries()) {
        preparing = p.file.name;
        const path = `outgoing/${crypto.randomUUID()}`;
        await writeBlob(path, p.file, (done, total) => {
          draft.notice.set(`Préparation : ${Math.floor((done * 100) / total)} %`);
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
      draft.notice.set(undefined);
      const text = draft.text();
      const reply = this.live(draft);
      draft.drop(picked);
      draft.text.set('');
      draft.reply.set(undefined);
      const paths = new Set(files.map((f) => f.path));
      void this.bg
        .request<string>({ type: 'send-post', text, files, to, ...(reply ? { reply } : {}) })
        .then(
          () => draft.release(picked),
          (e: unknown) => {
            const uploading = this.state().transfers.some((t) => paths.has(t.id));
            if (uploading) {
              draft.release(picked);
              return;
            }
            draft.putBack(text, picked, reply);
            this.failComposer(draft, e, 'send', name);
          },
        );
    } catch (e) {
      draft.notice.set(undefined);
      this.failComposer(draft, e, 'attach', preparing);
    }
  }

  private failComposer(draft: Draft, e: unknown, place: ErrorPlace, name: string): void {
    const error = this.bg.explain(e, { place, name });
    if (error.display === 'none' || (!error.text && !error.actions.length)) return;
    if (error.display === 'brief') {
      this.bg.tell(e, { place, name });
      return;
    }
    draft.error.set(error);
  }

  protected onComposerAction(action: ErrorAction): void {
    this.draft().error.set(undefined);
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
    const { toPanel } = this;
    if (toPanel) {
      const draft = this.draft();
      const name = this.channelName();
      const text = draft.text();
      const files = draft.files().map((p) => p.file);
      const reply = this.live(draft);
      await draft.during(() =>
        toPanel({ channel: this.channel(), text, files, ...(reply ? { reply } : {}) }).catch(
          (e: unknown) => this.failComposer(draft, e, 'attach', name),
        ),
      );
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
    const draft = this.draft();
    if (draft.files().length) return draft.during(() => this.sendPost(draft));
    if (draft.text().trim()) return draft.during(() => this.sendText(draft));
  }

  private async sendText(draft: Draft): Promise<void> {
    const name = this.channelName();
    const text = draft.text();
    const reply = this.live(draft);
    draft.error.set(undefined);
    try {
      const to = this.channel();
      await this.bg.request<string>({ type: 'send', text, to, ...(reply ? { reply } : {}) });
      draft.text.set('');
      if (draft.reply()?.msgId === reply?.msgId) draft.reply.set(undefined);
    } catch (e) {
      this.failComposer(draft, e, 'send', name);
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
