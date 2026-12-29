import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  output,
  signal,
  viewChild,
} from '@angular/core';

import type { Request } from '../../shared/api';
import { hasAddress } from '../../shared/onboarding';
import { type ErrorAction, type UserError, kindOf, userError } from '../../shared/user-error';
import { BackgroundService } from '../background.service';
import { ErrorStateComponent } from '../errors';
import { deviceName } from '../status';
import { PhoneStepsComponent } from './drawings';
import { NameFieldComponent } from './name-field';
import { type Invitation, ReaderService } from './reader';
import { type Frame, Scanner, cropOf, lumaOf } from './scanner';

type View = 'steps' | 'camera' | 'sending' | 'name';

@Component({
  selector: 'app-link-phone',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ErrorStateComponent, NameFieldComponent, PhoneStepsComponent],
  template: `
    <div class="full">
      @switch (view()) {
        @case ('steps') {
          <h1>Sur votre téléphone, choisissez</h1>
          <app-phone-steps last="show" />
          @if (error(); as e) {
            <app-error-state [error]="e" (act)="act($event)" />
          }
          <div class="actions">
            <button class="primary" (click)="look()">Allumer la caméra</button>
            <button class="link" (click)="withoutCamera.emit()">Pas de caméra</button>
          </div>
        }
        @case ('camera') {
          <h1>Montrez le QR code à la caméra</h1>
          <video #video autoplay muted playsinline [srcObject]="stream()"></video>
          <p class="muted">L’image ne quitte pas cet ordinateur.</p>
          <div class="actions">
            <button class="link" (click)="withoutCamera.emit()">La caméra n’y arrive pas</button>
          </div>
        }
        @case ('sending') {
          <h1>Un instant…</h1>
        }
        @case ('name') {
          <app-name-field (named)="join($event)" />
        }
      }
    </div>
  `,
  styles: `
    video {
      width: min(100%, 640px);
      aspect-ratio: 4 / 3;
      max-height: 60vh;
      object-fit: cover;
      border-radius: var(--radius-sheet);
      background: var(--grouped);
      transform: scaleX(-1);
    }
  `,
})
export class LinkPhoneComponent {
  readonly withoutCamera = output<void>();
  readonly invited = output<Invitation>();

  protected readonly view = signal<View>('steps');
  protected readonly error = signal<UserError | undefined>(undefined);
  private readonly bg = inject(BackgroundService);
  private readonly reader = inject(ReaderService);
  protected readonly stream = signal<MediaStream | null>(null);
  private readonly video = viewChild<ElementRef<HTMLVideoElement>>('video');
  private readonly canvas = document.createElement('canvas');
  private code = '';
  private gone = false;
  private decode: (frame: Frame) => string | undefined = () => undefined;
  private readonly scanner = new Scanner({
    open: () =>
      navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
        audio: false,
      }),
    show: (stream) => this.stream.set(stream),
    frame: (turn) => this.frame(turn),
    decode: (frame) => this.decode(frame),
  });

  constructor() {
    const visibility = () => {
      if (document.hidden) this.scanner.stop();
      else if (this.view() === 'camera') void this.look();
    };
    document.addEventListener('visibilitychange', visibility);
    inject(DestroyRef).onDestroy(() => {
      this.gone = true;
      document.removeEventListener('visibilitychange', visibility);
      this.scanner.stop();
    });
  }

  protected async look(): Promise<void> {
    this.error.set(undefined);
    this.view.set('camera');
    try {
      this.decode = await this.reader.decoder();
      if (this.gone || document.hidden) return;
      await this.scanner.start(
        (text) => void this.read(text),
        () => this.withoutCamera.emit(),
      );
    } catch {
      if (!this.gone) this.withoutCamera.emit();
    }
  }

  private frame(turn: number): Frame | undefined {
    const video = this.video()?.nativeElement;
    if (!video || video.videoWidth === 0) return undefined;
    const crop = cropOf(video.videoWidth, video.videoHeight, turn);
    const width = Math.round(crop.width * crop.scale);
    const height = Math.round(crop.height * crop.scale);
    this.canvas.width = width;
    this.canvas.height = height;
    const ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return undefined;
    ctx.drawImage(video, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
    return { luma: lumaOf(ctx.getImageData(0, 0, width, height).data), width, height };
  }

  private async read(text: string): Promise<void> {
    if (hasAddress(text)) {
      this.code = text;
      await this.join();
      return;
    }
    this.view.set('sending');
    const invitation = await this.reader.invitation(text);
    if (invitation) {
      this.invited.emit(invitation);
      return;
    }
    const kind = text.startsWith('oldtown://') ? 'wrong_qr' : 'not_oldtown_qr';
    this.error.set(userError(kind, { place: 'join', admin: false, device: 'computer' }));
    this.view.set('steps');
  }

  protected async join(name = deviceName()): Promise<void> {
    this.error.set(undefined);
    this.view.set('sending');
    const request: Request = {
      type: 'setup-code',
      text: this.code,
      serverUrl: '',
      name,
      kind: 'laptop',
    };
    try {
      await this.bg.request(request);
    } catch (e) {
      if (kindOf(e) === 'name_taken') {
        this.view.set('name');
        return;
      }
      this.error.set(this.bg.explain(e, { place: 'join' }));
      this.view.set('steps');
    }
  }

  protected act(action: ErrorAction): void {
    if (action === 'retry') void this.join();
    else void this.look();
  }
}
