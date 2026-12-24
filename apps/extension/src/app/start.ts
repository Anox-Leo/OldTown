import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { openWelcome } from '../shared/welcome-tab';
import { BackgroundService } from './background.service';
import { LogoComponent } from './brand';
import { ConnectionBannerComponent } from './connection';
import { waitingFor } from './pairing';

@Component({
  selector: 'app-start',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ConnectionBannerComponent, LogoComponent],
  template: `
    <app-connection-banner />
    <app-logo [size]="36" />
    <h1>{{ title() }}</h1>
    <button class="primary" (click)="open()">{{ pairing() ? 'Continuer' : 'Commencer' }}</button>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: 20px;
      min-height: 480px;
      padding: 32px 24px;
    }
    h1 {
      margin: 0;
      font-size: var(--text-headline);
      line-height: 1.25;
    }
    button {
      min-height: 48px;
      font-weight: 600;
    }
    app-connection-banner:empty {
      display: none;
    }
  `,
})
export class StartComponent {
  private readonly bg = inject(BackgroundService);
  protected readonly pairing = computed(() => this.bg.state()?.phase === 'pairing');
  protected readonly title = computed(() => {
    const pending = this.bg.state()?.pending;
    if (pending?.kind === 'invite') return waitingFor(pending);
    return this.pairing() ? 'Il reste à relier cet ordinateur' : 'Bienvenue dans OldTown';
  });

  protected async open(): Promise<void> {
    await openWelcome();
    window.close();
  }
}
