import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';

import { BackgroundService } from '../background.service';

@Component({
  selector: 'app-ask-message',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p class="message">{{ message() }}</p>
    <button class="primary" (click)="copy()">
      {{ copied() ? 'Message copié' : 'Copier le message' }}
    </button>
  `,
  styles: `
    :host {
      display: contents;
    }
    .message {
      margin: 0;
      padding: 14px 18px;
      border-radius: var(--radius-card);
      background: var(--grouped);
    }
  `,
})
export class AskMessageComponent {
  readonly message = input.required<string>();
  protected readonly copied = signal(false);
  private readonly bg = inject(BackgroundService);

  protected async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.message());
      this.copied.set(true);
    } catch (e) {
      this.bg.tell(e, { place: 'copy' });
    }
  }
}
