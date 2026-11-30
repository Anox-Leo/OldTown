import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';

import { type ErrorAction, type UserError, userError } from '../shared/user-error';
import { BackgroundService } from './background.service';
import { type ActionLabels, ErrorBannerComponent } from './errors';

const CONFIRM: UserError = {
  class: 'gesture',
  display: 'banner',
  text: "Effacer OldTown de cet ordinateur pour l'ajouter de nouveau ?",
  actions: ['cancel', 'reinstall'],
};

@Component({
  selector: 'app-connection-banner',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ErrorBannerComponent],
  template: `
    @if (shown(); as e) {
      <app-error-banner [error]="e" [labels]="labels()" (act)="act($event)" />
    }
  `,
  styles: `
    :host {
      display: block;
    }
    :host:empty {
      display: none;
    }
  `,
})
export class ConnectionBannerComponent {
  readonly immediate = input(false);
  private readonly bg = inject(BackgroundService);
  protected readonly confirming = signal(false);
  protected readonly labels = computed((): ActionLabels =>
    this.confirming() ? { reinstall: 'Confirmer' } : {},
  );
  protected readonly shown = computed((): UserError | undefined => {
    const s = this.bg.state();
    if (!s) return undefined;
    const context = { place: 'connection', admin: s.admin, device: 'computer' } as const;
    let error: UserError;
    if (s.connectionKind === 'keys_lost') {
      error = userError('keys_lost', context, s.connectionError);
    } else if (s.connection === 'auth_failed') {
      if (s.phase !== 'ready') return undefined;
      error = userError(s.connectionKind ?? 'device_revoked', context, s.connectionError);
    } else if (s.connection === 'online' || s.phase === 'unconfigured') {
      return undefined;
    } else {
      const longOutage = this.immediate() ? s.connection === 'offline' : this.bg.longOutage();
      error = userError('offline', { ...context, longOutage }, s.connectionError);
    }
    if (error.display !== 'banner' || !error.text) return undefined;
    return this.confirming() && error.actions.includes('reinstall') ? CONFIRM : error;
  });

  protected act(action: ErrorAction): void {
    if (action === 'cancel') {
      this.confirming.set(false);
    } else if (action === 'reinstall') {
      if (!this.confirming()) {
        this.confirming.set(true);
        return;
      }
      this.confirming.set(false);
      void this.bg.run({ type: 'forget' }, { place: 'setting' });
    } else if (action === 'retry') {
      void this.bg.run({ type: 'reconnect' }, { place: 'connection' });
    }
  }
}
