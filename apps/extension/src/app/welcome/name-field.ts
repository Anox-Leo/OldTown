import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { deviceName } from '../status';

@Component({
  selector: 'app-name-field',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule],
  template: `
    @if (taken()) {
      <h1>Ce nom est déjà pris</h1>
    }
    <form (submit)="$event.preventDefault(); named.emit(name.trim())">
      <label for="name">Nom de cet appareil</label>
      <input id="name" name="name" [(ngModel)]="name" maxlength="64" autocomplete="off" />
      <button class="primary" [disabled]="!name.trim()">Continuer</button>
    </form>
  `,
  styles: `
    :host {
      display: contents;
    }
  `,
})
export class NameFieldComponent {
  readonly taken = input(true);
  readonly named = output<string>();
  protected name = deviceName();
}
