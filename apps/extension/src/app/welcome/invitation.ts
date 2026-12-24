import { ChangeDetectionStrategy, Component, computed, inject, model, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { ASK_ANOTHER_INVITE } from '../../shared/onboarding';
import { type ErrorAction, type UserError, userError } from '../../shared/user-error';
import { BackgroundService } from '../background.service';
import { ErrorStateComponent } from '../errors';
import { deviceName } from '../status';
import { AskMessageComponent } from './ask-message';
import { DrawingComponent } from './drawings';
import { type Invitation, ReaderService } from './reader';
import { StoppedComponent } from './stopped';

@Component({
  selector: 'app-invitation',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AskMessageComponent,
    DrawingComponent,
    ErrorStateComponent,
    FormsModule,
    StoppedComponent,
  ],
  template: `
    <div class="split">
      <app-drawing name="message" />
      <div class="column">
        @if (asking()) {
          <h1>Demandez une autre invitation</h1>
          <app-ask-message [message]="another" />
          <button class="link" (click)="asking.set(false)">J’ai reçu une invitation</button>
        } @else if (over(); as e) {
          <app-stopped [error]="e" (act)="act($event)" />
        } @else if (invitation()) {
          <h1>{{ title() }}</h1>
          @if (error(); as e) {
            <app-error-state [error]="e" (act)="act($event)" />
          }
          <button class="primary" [disabled]="busy()" (click)="enter()">Entrer</button>
        } @else {
          @if (!typing()) {
            <h1>Copiez le lien reçu, puis touchez ce bouton</h1>
            <button class="primary" (click)="paste()">Coller mon invitation</button>
            @if (error(); as e) {
              <app-error-state [error]="e" (act)="act($event)" />
            }
          } @else {
            <h1>Collez ici le lien reçu</h1>
            <form (submit)="$event.preventDefault(); find(typed)">
              <label for="invite">Lien reçu</label>
              <textarea
                id="invite"
                name="invite"
                [(ngModel)]="typed"
                (ngModelChange)="error.set(undefined)"
                spellcheck="false"
              ></textarea>
              @if (error(); as e) {
                <app-error-state [error]="e" (act)="act($event)" />
              }
              <button class="primary" [disabled]="!typed.trim()">Continuer</button>
            </form>
          }
        }
      </div>
    </div>
  `,
})
export class InvitationComponent {
  readonly invitation = model<Invitation | undefined>(undefined);
  readonly asking = model(false);
  protected readonly another = ASK_ANOTHER_INVITE;
  protected readonly typing = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<UserError | undefined>(undefined);
  protected typed = '';
  protected readonly title = computed(() => {
    const { host, guest } = this.invitation() ?? {};
    if (host && guest) return `${guest}, ${host} vous invite`;
    return host ? `${host} vous invite` : 'Une invitation vous attend';
  });
  protected readonly over = computed(() => {
    const e = this.error();
    return (e?.actions as string[] | undefined)?.includes('ask_invite') ? e : undefined;
  });
  private readonly bg = inject(BackgroundService);
  private readonly reader = inject(ReaderService);

  protected async paste(): Promise<void> {
    let text: string;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      this.typing.set(true);
      return;
    }
    await this.find(text);
  }

  protected async find(text: string): Promise<void> {
    this.error.set(undefined);
    try {
      const invitation = await this.reader.invitation(text.trim());
      if (invitation) {
        this.invitation.set(invitation);
        return;
      }
    } catch (e) {
      this.error.set(this.bg.explain(e, { place: 'invite' }));
      return;
    }
    this.typing.set(true);
    this.error.set(userError('bad_code', { place: 'invite', admin: false, device: 'computer' }));
  }

  protected async enter(): Promise<void> {
    const text = this.invitation()?.text;
    if (text === undefined) return;
    this.busy.set(true);
    this.error.set(undefined);
    try {
      await this.bg.request({ type: 'setup-invite', text, name: deviceName(), kind: 'laptop' });
    } catch (e) {
      this.error.set(this.bg.explain(e, { place: 'invite' }));
    } finally {
      this.busy.set(false);
    }
  }

  protected act(action: ErrorAction): void {
    this.error.set(undefined);
    if ((action as string) === 'ask_invite') {
      this.invitation.set(undefined);
      this.asking.set(true);
    } else if (this.invitation()) {
      void this.enter();
    }
  }
}
