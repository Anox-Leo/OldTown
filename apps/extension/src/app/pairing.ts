import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnDestroy,
  signal,
} from '@angular/core';

import type { StateView } from '../shared/api';
import { BackgroundService } from './background.service';
import { MarkComponent } from './brand';
import { userError } from '../shared/user-error';
import { ConnectionBannerComponent } from './connection';
import { ErrorStateComponent } from './errors';
import { QrComponent } from './qr';
import { connectionStatus } from './status';

@Component({
  selector: 'app-pairing',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ConnectionBannerComponent, ErrorStateComponent, MarkComponent, QrComponent],
  template: `
    @let s = state();
    <app-mark class="mark" [size]="32" />
    @if (s.pending?.kind === 'offer') {
      @let offer = $any(s.pending);
      <h1>Scanner avec le téléphone</h1>
      <p class="muted small">
        Sur le téléphone : Groupe → « Ajouter un appareil », puis visez ce QR. Il contient un secret
        : ne le montrez qu'à votre téléphone.
      </p>
      <div class="qr"><app-qr [qr]="offer.qr" label="QR d'appairage" /></div>
      <p class="small muted center">
        {{ s.device?.name }} · valable encore {{ remaining(offer.expiresAt) }}
      </p>
    } @else if (s.pending?.kind === 'invite') {
      <h1>Invitation acceptée</h1>
      <p class="muted">
        En attente de la personne qui vous a invité : dès que son appareil est en ligne, il vous
        certifie, et vos conversations apparaissent.
      </p>
      @if (inviteFailed(); as e) {
        <app-error-state [error]="e" />
      }
    } @else if (s.pending?.kind === 'join') {
      <h1>En attente du parrain</h1>
      <p class="muted">
        Demande envoyée. Le groupe arrive dès que l'appareil qui a donné le code est en ligne.
      </p>
    } @else {
      <h1>{{ expired().text }}</h1>
    }
    @if (s.pending) {
      <p class="small" [class]="status().tone">{{ status().text }}</p>
      <app-connection-banner class="slot" [immediate]="true" />
    }
    <button (click)="cancel()">{{ s.pending ? 'Annuler' : 'Recommencer' }}</button>
  `,
  styles: `
    :host {
      display: block;
      padding: 16px;
    }
    .mark {
      margin: 0 0 8px;
    }
    h1 {
      font-size: 18px;
      margin: 0 0 6px;
    }
    .qr {
      width: 232px;
      margin: 8px auto;
    }
    .slot {
      display: block;
      margin: 8px 0;
    }
    .slot:empty {
      display: none;
    }
    .center {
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
export class PairingComponent implements OnDestroy {
  protected readonly bg = inject(BackgroundService);
  protected readonly state = computed(() => this.bg.state() as StateView);
  protected readonly status = computed(() => connectionStatus(this.state(), true));
  protected readonly expired = computed(() =>
    userError('code_expired', { place: 'pair_offer', admin: false, device: 'computer' }),
  );
  protected readonly inviteFailed = computed(() => {
    const s = this.state();
    if (s.inviteError === undefined) return undefined;
    return userError(
      'invite_failed',
      { place: 'invite', admin: s.admin, device: 'computer' },
      s.inviteError,
    );
  });
  private readonly now = signal(Date.now());
  private readonly tick = setInterval(() => this.now.set(Date.now()), 1000);

  protected remaining(expiresAt: string): string {
    const s = Math.max(0, Math.round((Date.parse(expiresAt) - this.now()) / 1000));
    return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
  }

  protected cancel(): Promise<unknown> {
    return this.bg.run({ type: 'cancel-pairing' }, { place: 'pair_offer' });
  }

  ngOnDestroy(): void {
    clearInterval(this.tick);
  }
}
