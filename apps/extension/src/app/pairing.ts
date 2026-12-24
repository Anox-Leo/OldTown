import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  computed,
  inject,
  output,
  signal,
} from '@angular/core';

import type { PendingView, StateView } from '../shared/api';
import { inviteOver } from '../shared/onboarding';
import { type ErrorAction, type UserError, userError } from '../shared/user-error';
import { BackgroundService } from './background.service';
import { ErrorStateComponent } from './errors';
import { QrComponent } from './qr';
import { DrawingComponent } from './welcome/drawings';
import { NameFieldComponent } from './welcome/name-field';
import { StoppedComponent } from './welcome/stopped';

const PATIENCE_MS = 10_000;

export interface Left {
  to: 'start' | 'phone' | 'computer' | 'ask';
  address?: string;
}

interface InviteWait {
  host?: string | null;
  since?: number | null;
}

export function waitingFor(pending: PendingView): string {
  const host = (pending as InviteWait).host ?? 'La personne qui vous a invité';
  return `${host} doit ouvrir OldTown pour vous accueillir.`;
}

@Component({
  selector: 'app-pairing',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DrawingComponent,
    ErrorStateComponent,
    NameFieldComponent,
    QrComponent,
    StoppedComponent,
  ],
  template: `
    @let s = state();
    @if (s.pending?.kind === 'offer') {
      @let offer = $any(s.pending);
      <div class="full">
        <h1>Visez ce QR code avec votre téléphone</h1>
        <app-qr class="qr" [qr]="offer.qr" label="QR code à viser avec votre téléphone" />
        @if (error(); as e) {
          <app-error-state [error]="e" (act)="act($event)" />
        }
        @if (renaming()) {
          <app-name-field [taken]="false" (named)="offerAgain($event)" />
        } @else {
          <p>
            {{ s.device?.name }} ·
            <button class="link" (click)="renaming.set(true)">Changer le nom</button>
          </p>
        }
      </div>
      <button class="link back" (click)="leave('computer')">Retour</button>
    } @else if (s.pending?.kind === 'invite') {
      <div class="split">
        <app-drawing name="waiting" />
        <div class="column">
          @if (error(); as e) {
            <app-stopped [error]="e" (act)="act($event)" />
          } @else {
            <h1>{{ waiting() }}</h1>
            <p class="muted">Vous pouvez fermer cette page.</p>
          }
        </div>
      </div>
    } @else if (s.pending?.kind === 'join') {
      <div class="split">
        <app-drawing name="link" />
        <div class="column">
          @if (error(); as e) {
            <app-stopped [error]="e" (act)="act($event)" />
          } @else {
            <h1>{{ late() ? 'Ouvrez OldTown sur votre téléphone.' : 'Un instant…' }}</h1>
          }
          @if (late() || error()) {
            <button class="link" (click)="leave('phone')">Annuler</button>
          }
        </div>
      </div>
    } @else {
      <div class="full">
        <app-stopped [error]="expired" (act)="offerAgain()" />
      </div>
      <button class="link back" (click)="leave('computer')">Retour</button>
    }
  `,
  styles: `
    .qr {
      display: block;
      width: min(340px, 50vh);
    }
  `,
})
export class PairingComponent implements OnDestroy {
  readonly left = output<Left>();
  private readonly bg = inject(BackgroundService);
  protected readonly state = computed(() => this.bg.state() as StateView);
  protected readonly renaming = signal(false);
  protected readonly late = signal(false);
  protected readonly expired = userError('code_expired', {
    place: 'pair_offer',
    admin: false,
    device: 'computer',
  });
  protected readonly waiting = computed(() => {
    const { pending } = this.state();
    return pending ? waitingFor(pending) : '';
  });
  protected readonly error = computed((): UserError | undefined => {
    const s = this.state();
    const refused = s.connection === 'auth_failed';
    const place = s.pending?.kind === 'invite' ? 'invite' : 'join';
    const context = { place, admin: false, device: 'computer' } as const;
    if (s.pending?.kind === 'invite') {
      const since = (s.pending as InviteWait).since ?? undefined;
      if (refused || s.inviteError !== undefined || inviteOver(since, this.bg.now()))
        return userError('invite_failed', context);
    }
    if (s.pending?.kind === 'join' && refused) return userError('pairing_failed', context);
    if (s.connection === 'offline' && s.offlineSince !== undefined)
      return userError('offline', context);
    return undefined;
  });
  private readonly patience = setTimeout(() => this.late.set(true), PATIENCE_MS);

  protected act(action: ErrorAction): void {
    if (action === 'retry') void this.bg.run({ type: 'reconnect' }, { place: 'connection' });
    else if (action === 'restart') void this.leave('phone');
    else void this.leave('ask');
  }

  protected async offerAgain(name = this.state().device?.name ?? ''): Promise<void> {
    const serverUrl = this.state().device?.serverUrl ?? '';
    this.renaming.set(false);
    await this.bg.run(
      { type: 'setup-offer', serverUrl, name, kind: 'laptop' },
      { place: 'pair_offer' },
    );
  }

  protected async leave(to: Left['to']): Promise<void> {
    const address = this.state().device?.serverUrl;
    this.left.emit({ to, ...(address === undefined ? {} : { address }) });
    await this.bg.run({ type: 'cancel-pairing' }, { place: 'pair_offer' });
  }

  ngOnDestroy(): void {
    clearTimeout(this.patience);
  }
}
