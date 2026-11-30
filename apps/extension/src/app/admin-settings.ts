import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';

import type { PersonDeviceView, RelayDevice, StateView } from '../shared/api';
import type { UserError } from '../shared/user-error';
import { BackgroundService } from './background.service';
import { deviceKind } from './devices';
import { ErrorDetailsComponent, ErrorStateComponent } from './errors';
import { connectionStatus } from './status';

type Action = 'url' | 'forget' | 'directory';

@Component({
  selector: 'app-admin-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ErrorDetailsComponent, ErrorStateComponent, FormsModule],
  template: `
    @let s = state();
    @if (s.device; as d) {
      <h2 class="label">Cet appareil</h2>
      <div class="group pad">
        <p>
          <strong>{{ d.name }}</strong><span class="muted mono id">{{ d.id }}</span>
        </p>
        <p class="small" [class]="status().tone">● {{ status().text }}</p>
        @if (s.connectionError && s.connection !== 'online') {
          <app-error-details [detail]="s.connectionError" />
        }
        <label for="url">URL du relais</label>
        <div class="line">
          <input
            id="url"
            class="grow"
            [(ngModel)]="serverUrl"
            spellcheck="false"
            autocomplete="off"
          />
          <button (click)="saveUrl()" [disabled]="serverUrl === d.serverUrl">Enregistrer</button>
        </div>
        @if (failed('url'); as e) {
          <app-error-state [error]="e" (act)="saveUrl()" />
        }
        @if (s.lostItems) {
          <div class="line small lost">
            <span class="grow">{{ lostText() }}</span>
            <button (click)="dismissLost()">OK</button>
          </div>
        }
        <button class="forget" [disabled]="busy()" (click)="forget()">
          {{ confirmForget() ? 'Confirmer l’oubli' : 'Oublier cet appareil' }}
        </button>
        @if (failed('forget'); as e) {
          <app-error-state [error]="e" (act)="forget()" />
        }
      </div>
    }

    @if (s.rootMissing || s.alerts.length) {
      <h2 class="label">Annuaire</h2>
      <div class="group pad">
        @if (s.rootMissing; as root) {
          <p class="small">
            L'annuaire n'est pas encore publié. Sa racine portera le nom
            <strong>{{ root.name }}</strong>, signé une fois pour toutes : s'il ne convient pas, le
            changer d'abord sur le relais (<code>ot-server user rename owner &lt;nom&gt;</code>).
          </p>
          <button class="primary" (click)="adminInit()" [disabled]="busy()">
            Publier l'annuaire
          </button>
          @if (failed('directory'); as e) {
            <app-error-state [error]="e" (act)="adminInit()" />
          }
        }
        @for (a of s.alerts; track $index) {
          <p class="small danger">
            @switch (a.kind) {
              @case ('fork') {
                Le relais publie pour vous un autre groupe que le vôtre : n'ajoutez ni ne retirez
                d'appareil avant d'avoir vérifié.
              }
              @case ('rejected') {
                Objet refusé pour {{ nameOf($any(a).user) }} : {{ $any(a).reason }}.
              }
              @case ('keys_changed') {
                Les clés de {{ nameOf($any(a).user) }} ont changé (nouvel appareil après une
                réinvitation ?).
              }
            }
          </p>
        }
      </div>
    }

    @if (unknown().length) {
      <h2 class="label">Inconnus du groupe</h2>
      <div class="group pad">
        @for (dev of unknown(); track dev.id) {
          <p class="line small">
            <span class="grow">{{ dev.name }}</span>
            <span class="muted">{{ dev.online ? 'en ligne' : 'hors ligne' }}</span>
          </p>
        }
      </div>
    }

    @if (cli().length) {
      <h2 class="label">Ligne de commande</h2>
      <div class="group pad">
        @for (dev of cli(); track dev.device_id) {
          <p class="line small">
            <span class="grow">{{ dev.name }}</span>
            <span class="muted">{{ dev.online ? 'en ligne' : 'hors ligne' }}</span>
          </p>
        }
      </div>
    }

    <h2 class="label">Administration</h2>
    <div class="group">
      <button class="row" (click)="openAdmin()">
        <span class="txt"><span class="t1">Personnes, invitations et réseau</span></span>
      </button>
    </div>

    <p class="small muted version">Version {{ s.version }}</p>
  `,
  styles: `
    .pad {
      padding: var(--space-md) var(--space-lg);
    }
    .pad p {
      margin: 0 0 6px;
    }
    .line {
      display: flex;
      gap: 8px;
      align-items: center;
    }
    .id {
      margin-left: 8px;
    }
    .version {
      margin-top: var(--space-xl);
    }
    .forget {
      margin-top: var(--space-md);
      color: var(--danger-fg);
    }
    .ok {
      color: var(--success);
    }
    .warning {
      color: var(--warning-fg);
    }
    .danger {
      color: var(--danger-fg);
    }
  `,
})
export class AdminSettingsComponent {
  protected readonly bg = inject(BackgroundService);
  protected readonly state = computed(() => this.bg.state() as StateView);
  protected readonly status = computed(() => connectionStatus(this.state(), this.bg.longOutage()));
  protected readonly lostText = computed(() => {
    const n = this.state().lostItems;
    return n > 1 ? `${n} éléments reçus perdus` : '1 élément reçu perdu';
  });
  private readonly relay = signal<RelayDevice[]>([]);
  protected readonly unknown = computed(() => this.relay().filter((d) => !d.member));
  protected readonly cli = computed((): PersonDeviceView[] => {
    const s = this.state();
    const me = s.people.find((p) => p.user === s.me);
    return (me?.devices ?? []).filter((d) => deviceKind(d.kind) === 'cli');
  });
  protected readonly busy = signal(false);
  protected readonly confirmForget = signal(false);
  private readonly error = signal<{ at: Action; error: UserError } | undefined>(undefined);
  protected serverUrl = '';

  constructor() {
    effect(() => {
      this.serverUrl = this.state().device?.serverUrl ?? '';
    });
    void this.loadRelay();
  }

  private async loadRelay(): Promise<void> {
    try {
      this.relay.set(await this.bg.request<RelayDevice[]>({ type: 'devices' }));
    } catch {
      this.relay.set([]);
    }
  }

  protected nameOf(user: string): string {
    return this.state().people.find((p) => p.user === user)?.name ?? user;
  }

  protected failed(at: Action): UserError | undefined {
    const e = this.error();
    return e?.at === at ? e.error : undefined;
  }

  private async act(at: Action, run: () => Promise<unknown>): Promise<void> {
    this.busy.set(true);
    this.error.set(undefined);
    try {
      await run();
    } catch (e) {
      this.error.set({ at, error: this.bg.explain(e, { place: 'setting' }) });
    } finally {
      this.busy.set(false);
    }
  }

  protected saveUrl(): Promise<void> {
    return this.act('url', () => this.bg.request({ type: 'set-server-url', url: this.serverUrl }));
  }

  protected dismissLost(): Promise<unknown> {
    return this.bg.run({ type: 'dismiss-lost' }, { place: 'setting' });
  }

  protected forget(): Promise<void> | undefined {
    if (!this.confirmForget()) {
      this.confirmForget.set(true);
      return undefined;
    }
    this.confirmForget.set(false);
    return this.act('forget', () => this.bg.request({ type: 'forget' }));
  }

  protected adminInit(): Promise<void> {
    return this.act('directory', () => this.bg.request({ type: 'admin-init' }));
  }

  protected openAdmin(): Promise<chrome.tabs.Tab> {
    return chrome.tabs.create({ url: 'admin.html' });
  }
}
