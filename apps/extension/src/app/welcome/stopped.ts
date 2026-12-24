import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

import { type ErrorAction, type UserError, actionLabel } from '../../shared/user-error';

@Component({
  selector: 'app-stopped',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1>{{ error().text }}</h1>
    @for (a of error().actions; track a) {
      <button class="primary" (click)="act.emit(a)">{{ label(a) }}</button>
    }
  `,
  host: { role: 'alert' },
  styles: `
    :host {
      display: contents;
    }
  `,
})
export class StoppedComponent {
  readonly error = input.required<UserError>();
  readonly act = output<ErrorAction>();
  protected readonly label = actionLabel;
}
