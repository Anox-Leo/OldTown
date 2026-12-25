import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';

import type { Request } from '../../shared/api';
import { hasAddress, relayAddress } from '../../shared/onboarding';
import { type ErrorAction, type UserError, kindOf } from '../../shared/user-error';
import { BackgroundService } from '../background.service';
import { ErrorStateComponent } from '../errors';
import { deviceName } from '../status';
import { PhoneStepsComponent } from './drawings';
import { NameFieldComponent } from './name-field';

@Component({
  selector: 'app-show-computer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ErrorStateComponent, FormsModule, PhoneStepsComponent],
  template: `
    <div class="full">
      <h1>Sur votre téléphone, choisissez</h1>
      <app-phone-steps last="scan" />
      <form (submit)="$event.preventDefault(); offer()">
        <label for="address">Recopiez la ligne affichée</label>
        <input
          id="address"
          name="address"
          [ngModel]="address()"
          (ngModelChange)="address.set($event); error.set(undefined)"
          placeholder="oldtown.exemple.net"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
        />
        @if (error(); as e) {
          <app-error-state [error]="e" (act)="offer()" />
        }
        <button class="primary" [disabled]="busy() || !address().trim()">Continuer</button>
      </form>
      <button class="link" (click)="withCode.emit()">J’ai un code</button>
    </div>
  `,
})
export class ShowComputerComponent {
  readonly known = input('');
  readonly withCode = output<void>();
  protected readonly address = linkedSignal(() => this.known());
  protected readonly busy = signal(false);
  protected readonly error = signal<UserError | undefined>(undefined);
  private readonly bg = inject(BackgroundService);

  protected async offer(): Promise<void> {
    this.busy.set(true);
    this.error.set(undefined);
    try {
      await this.bg.request({
        type: 'setup-offer',
        serverUrl: relayAddress(this.address()),
        name: deviceName(),
        kind: 'laptop',
      });
    } catch (e) {
      this.error.set(this.bg.explain(e, { place: 'join' }));
    } finally {
      this.busy.set(false);
    }
  }
}

@Component({
  selector: 'app-type-code',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ErrorStateComponent, FormsModule, NameFieldComponent],
  template: `
    <div class="full">
      @if (nameTaken()) {
        <app-name-field (named)="join($event)" />
      } @else {
        <h1>J’ai un code</h1>
        <form (submit)="$event.preventDefault(); join()">
          <label for="code">Code</label>
          <textarea
            id="code"
            name="code"
            [ngModel]="code()"
            (ngModelChange)="code.set($event); error.set(undefined)"
            spellcheck="false"
          ></textarea>
          @if (code().trim() && !complete()) {
            <label for="address">Adresse</label>
            <input
              id="address"
              name="address"
              [ngModel]="address()"
              (ngModelChange)="address.set($event); error.set(undefined)"
              placeholder="oldtown.exemple.net"
              autocomplete="off"
              spellcheck="false"
            />
          }
          @if (error(); as e) {
            <app-error-state [error]="e" (act)="act($event)" />
          }
          <button
            class="primary"
            [disabled]="busy() || !code().trim() || (!complete() && !address().trim())"
          >
            Continuer
          </button>
        </form>
      }
    </div>
  `,
})
export class TypeCodeComponent {
  protected readonly code = signal('');
  protected readonly address = signal('');
  protected readonly complete = (): boolean => hasAddress(this.code());
  protected readonly busy = signal(false);
  protected readonly nameTaken = signal(false);
  protected readonly error = signal<UserError | undefined>(undefined);
  private readonly bg = inject(BackgroundService);

  protected act(action: ErrorAction): void {
    if (action === 'retry' || action === 'restart') void this.join();
  }

  protected async join(name = deviceName()): Promise<void> {
    this.busy.set(true);
    this.nameTaken.set(false);
    this.error.set(undefined);
    const request: Request = {
      type: 'setup-code',
      text: this.code(),
      serverUrl: relayAddress(this.address()),
      name,
      kind: 'laptop',
    };
    try {
      await this.bg.request(request);
    } catch (e) {
      if (kindOf(e) === 'name_taken') this.nameTaken.set(true);
      else this.error.set(this.bg.explain(e, { place: 'join' }));
    } finally {
      this.busy.set(false);
    }
  }
}
