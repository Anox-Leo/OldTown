import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';

import { ASK_INVITE, DESCRIPTION } from '../../shared/onboarding';
import { BackgroundService } from '../background.service';
import { LogoComponent } from '../brand';
import { ConnectionBannerComponent } from '../connection';
import { type Left, PairingComponent } from '../pairing';
import { AskMessageComponent } from './ask-message';
import { ShowComputerComponent, TypeCodeComponent } from './computer';
import { DoneComponent } from './done';
import { DrawingComponent } from './drawings';
import { InvitationComponent } from './invitation';
import { LinkPhoneComponent } from './phone';
import type { Invitation } from './reader';

type Step = 'start' | 'neither' | 'phone' | 'computer' | 'code' | 'invitation';

const BEFORE: Record<Step, Step> = {
  start: 'start',
  neither: 'start',
  phone: 'start',
  computer: 'phone',
  code: 'computer',
  invitation: 'start',
};

@Component({
  selector: 'app-welcome',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AskMessageComponent,
    ConnectionBannerComponent,
    DoneComponent,
    DrawingComponent,
    InvitationComponent,
    LinkPhoneComponent,
    LogoComponent,
    PairingComponent,
    ShowComputerComponent,
    TypeCodeComponent,
  ],
  template: `
    @if (phase() === 'ready') {
      <app-done [title]="done()" [invited]="cameInvited()" />
    } @else if (phase() === 'pairing') {
      <app-pairing (left)="leave($event)" />
    } @else {
      @switch (step()) {
        @case ('start') {
          <div class="split">
            <app-drawing name="link" />
            <div class="column">
              <app-connection-banner />
              <app-logo [size]="40" />
              <h1>Bienvenue dans OldTown</h1>
              <p>{{ description }}</p>
              <p class="muted">Aucun compte à créer.</p>
              <button class="primary" (click)="step.set('phone')">
                OldTown est sur mon téléphone
              </button>
              <button (click)="step.set('invitation')">J’ai reçu une invitation</button>
              <button class="link" (click)="step.set('neither')">Ni l’un ni l’autre</button>
            </div>
          </div>
        }
        @case ('neither') {
          <div class="split">
            <app-drawing name="message" />
            <div class="column">
              <h1>Commencez par votre téléphone</h1>
              <p>On entre dans OldTown avec une invitation. Demandez-la à un proche :</p>
              <app-ask-message [message]="ask" />
            </div>
          </div>
        }
        @case ('phone') {
          <app-link-phone (withoutCamera)="step.set('computer')" (invited)="invited($event)" />
        }
        @case ('computer') {
          <app-show-computer [known]="address()" (withCode)="step.set('code')" />
        }
        @case ('code') {
          <app-type-code />
        }
        @case ('invitation') {
          <app-invitation [(invitation)]="invitation" [(asking)]="asking" />
        }
      }
      @if (step() !== 'start') {
        <button class="link back" (click)="back()">Retour</button>
      }
    }
  `,
})
export class WelcomeComponent {
  protected readonly description = DESCRIPTION;
  protected readonly ask = ASK_INVITE;
  protected readonly step = signal<Step>('start');
  protected readonly invitation = signal<Invitation | undefined>(undefined);
  protected readonly asking = signal(false);
  protected readonly address = signal('');
  private readonly bg = inject(BackgroundService);
  protected readonly phase = computed(() => this.bg.state()?.phase);
  protected readonly cameInvited = signal(false);
  protected readonly done = computed(() => {
    const s = this.bg.state();
    if (!this.cameInvited()) return 'Cet ordinateur est relié.';
    const me = s?.people.find((p) => p.user === s.me)?.name;
    return me ? `Vous y êtes, ${me}.` : 'Vous y êtes.';
  });

  constructor() {
    effect(() => {
      if (this.bg.state()?.pending?.kind === 'invite') this.cameInvited.set(true);
    });
  }

  protected back(): void {
    this.invitation.set(undefined);
    this.asking.set(false);
    this.step.set(BEFORE[this.step()]);
  }

  protected invited(invitation: Invitation): void {
    this.invitation.set(invitation);
    this.step.set('invitation');
  }

  protected leave({ to, address }: Left): void {
    this.cameInvited.set(false);
    this.invitation.set(undefined);
    this.asking.set(to === 'ask');
    this.address.set(address ?? '');
    this.step.set(to === 'ask' ? 'invitation' : to);
  }
}
