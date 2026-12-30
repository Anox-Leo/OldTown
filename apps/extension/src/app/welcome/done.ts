import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  input,
  signal,
} from '@angular/core';

import { platform } from '../../platform';
import { DrawingComponent, PinDrawingComponent } from './drawings';

@Component({
  selector: 'app-done',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DrawingComponent, PinDrawingComponent],
  template: `
    <div class="split">
      <app-drawing [name]="invited() ? 'waiting' : 'link'" [lit]="true" />
      <div class="column">
        <h1>{{ title() }}</h1>
        <button class="primary" (click)="open()">Ouvrir mes messages</button>
        @if (pinned() === false) {
          <p class="muted">Pour retrouver OldTown, épinglez-le en haut à droite&nbsp;:</p>
          <app-pin-drawing />
        }
      </div>
    </div>
  `,
})
export class DoneComponent {
  readonly title = input.required<string>();
  readonly invited = input(false);
  protected readonly pinned = signal<boolean | undefined>(undefined);

  constructor() {
    const check = () =>
      void chrome.action.getUserSettings().then((s) => this.pinned.set(s.isOnToolbar === true));
    check();
    window.addEventListener('focus', check);
    inject(DestroyRef).onDestroy(() => window.removeEventListener('focus', check));
  }

  protected async open(): Promise<void> {
    try {
      await platform.openMessages();
    } catch {
      await chrome.windows.create({ url: 'index.html', type: 'popup', width: 400, height: 640 });
    }
  }
}
