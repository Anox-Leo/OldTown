import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import type { ComputerKind, Request } from '../shared/api';
import type { ErrorAction, ErrorPlace, UserError } from '../shared/user-error';
import { kindOf } from '../shared/user-error';
import { BackgroundService } from './background.service';
import { LogoComponent } from './brand';
import { ConnectionBannerComponent } from './connection';
import { ErrorStateComponent } from './errors';
import { IconComponent } from './icon';
import { suggestedName } from './status';

type Field = 'url' | 'name' | 'action';

@Component({
  selector: 'app-setup',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ConnectionBannerComponent,
    ErrorStateComponent,
    FormsModule,
    IconComponent,
    LogoComponent,
  ],
  template: `
    <h1><app-logo [size]="36" /></h1>
    <app-connection-banner class="slot" />
    <p class="muted">
      Textes et liens entre vos appareils, chiffrés de bout en bout. Le relais ne voit jamais le
      contenu.
    </p>

    <div class="modes" role="tablist">
      <button
        role="tab"
        [attr.aria-selected]="mode() !== 'invite'"
        [class.selected]="mode() !== 'invite'"
        (click)="mode.set('qr')"
      >
        Rejoindre un appareil à moi
      </button>
      <button
        role="tab"
        [attr.aria-selected]="mode() === 'invite'"
        [class.selected]="mode() === 'invite'"
        (click)="mode.set('invite')"
      >
        J'ai reçu une invitation
      </button>
    </div>

    @if (mode() !== 'invite') {
      <label for="url">URL du relais</label>
      <input
        id="url"
        [(ngModel)]="serverUrl"
        placeholder="wss://relais.exemple.ts.net:7878"
        autocomplete="off"
        spellcheck="false"
        (ngModelChange)="clear('url')"
      />
      @if (failed('url'); as e) {
        <app-error-state class="field" [error]="e" />
      }
    }
    <label for="name">Nom de cet appareil</label>
    <input
      id="name"
      [(ngModel)]="name"
      maxlength="64"
      autocomplete="off"
      (ngModelChange)="clear('name')"
    />
    @if (failed('name'); as e) {
      <app-error-state class="field" [error]="e" />
    }
    <div class="modes kinds" role="radiogroup" aria-label="Type d'ordinateur">
      @for (k of kinds; track k.kind) {
        <button
          role="radio"
          [attr.aria-checked]="kind() === k.kind"
          [class.selected]="kind() === k.kind"
          (click)="kind.set(k.kind)"
        >
          <app-icon [name]="k.kind" [size]="18" />
          {{ k.label }}
        </button>
      }
    </div>

    @if (mode() === 'invite') {
      <label for="invite">Lien d'invitation</label>
      <textarea
        id="invite"
        [(ngModel)]="invite"
        placeholder="oldtown://invite?…"
        spellcheck="false"
      ></textarea>
      <button
        class="primary wide"
        [disabled]="busy() || !invite.trim() || !name.trim()"
        (click)="acceptInvite()"
      >
        Rejoindre
      </button>
      @if (failed('action'); as e) {
        <app-error-state class="field" [error]="e" (act)="act($event)" />
      }
      <p class="small muted">
        Le lien reçu de la personne qui vous invite. Il contient un secret : ne le partagez pas.
      </p>
    } @else if (mode() === 'qr') {
      <button class="primary wide" [disabled]="busy() || !name.trim()" (click)="offer()">
        Afficher un QR à scanner
      </button>
      @if (failed('action'); as e) {
        <app-error-state class="field" [error]="e" (act)="act($event)" />
      }
      <p class="small muted">
        Le téléphone, déjà dans le groupe, scanne ce QR (Groupe → « Ajouter un appareil »).
      </p>
      <button class="link" (click)="mode.set('code')">J'ai un code d'appairage</button>
    } @else {
      <label for="code">Code d'appairage ou texte du QR « rejoindre »</label>
      <textarea id="code" [(ngModel)]="code" placeholder="ot1-…" spellcheck="false"></textarea>
      <button
        class="primary wide"
        [disabled]="busy() || !code.trim() || !name.trim()"
        (click)="join()"
      >
        Rejoindre
      </button>
      @if (failed('action'); as e) {
        <app-error-state class="field" [error]="e" (act)="act($event)" />
      }
      <p class="small muted">Code affiché par « ot pair new » sur un autre appareil du groupe.</p>
      <button class="link" (click)="mode.set('qr')">Afficher plutôt un QR</button>
    }
  `,
  styles: `
    :host {
      display: block;
      padding: 16px;
    }
    h1 {
      display: flex;
      margin: 4px 0 10px;
    }
    .wide {
      width: 100%;
      margin: 14px 0 6px;
    }
    .modes {
      display: flex;
      gap: 6px;
      margin: 8px 0 4px;
    }
    .modes button {
      flex: 1;
    }
    .kinds {
      margin-top: 10px;
    }
    .kinds button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
    }
    .field {
      margin-top: var(--space-xs);
    }
    .slot {
      display: block;
      margin-bottom: 12px;
    }
    .slot:empty {
      display: none;
    }
    .modes button.selected {
      border-color: var(--primary);
      color: var(--primary-text);
    }
  `,
})
export class SetupComponent {
  protected readonly bg = inject(BackgroundService);
  protected readonly mode = signal<'qr' | 'code' | 'invite'>('qr');
  protected readonly busy = signal(false);
  protected readonly kind = signal<ComputerKind>('laptop');
  protected readonly kinds: readonly { kind: ComputerKind; label: string }[] = [
    { kind: 'laptop', label: 'Ordinateur portable' },
    { kind: 'desktop', label: 'Ordinateur fixe' },
  ];
  protected serverUrl = 'wss://';
  protected name = suggestedName(navigator.platform, 'brave' in navigator ? 'Brave' : 'Chrome');
  protected code = '';
  protected invite = '';

  private readonly error = signal<{ at: Field; error: UserError; retry: Request } | undefined>(
    undefined,
  );

  protected failed(at: Field): UserError | undefined {
    const e = this.error();
    return e?.at === at ? e.error : undefined;
  }

  protected clear(at: Field): void {
    if (this.error()?.at === at) this.error.set(undefined);
  }

  protected act(action: ErrorAction): void {
    const retry = this.error()?.retry;
    this.error.set(undefined);
    if (action === 'retry' && retry)
      void this.submit(retry, retry.type === 'setup-invite' ? 'invite' : 'join');
  }

  private async submit(req: Request, place: ErrorPlace): Promise<void> {
    this.busy.set(true);
    this.error.set(undefined);
    try {
      await this.bg.request(req);
    } catch (e) {
      const kind = kindOf(e);
      const at: Field = kind === 'bad_url' ? 'url' : kind === 'name_taken' ? 'name' : 'action';
      this.error.set({ at, error: this.bg.explain(e, { place }), retry: req });
    } finally {
      this.busy.set(false);
    }
  }

  protected acceptInvite(): Promise<void> {
    return this.submit(
      { type: 'setup-invite', text: this.invite, name: this.name, kind: this.kind() },
      'invite',
    );
  }

  protected offer(): Promise<void> {
    return this.submit(
      { type: 'setup-offer', serverUrl: this.serverUrl, name: this.name, kind: this.kind() },
      'join',
    );
  }

  protected join(): Promise<void> {
    return this.submit(
      {
        type: 'setup-code',
        text: this.code,
        serverUrl: this.serverUrl,
        name: this.name,
        kind: this.kind(),
      },
      'join',
    );
  }
}
