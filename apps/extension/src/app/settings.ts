import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import type { StateView } from '../shared/api';
import { type Theme, readTheme, saveTheme } from '../shared/theme';
import type { UserError } from '../shared/user-error';
import { AdminSettingsComponent } from './admin-settings';
import { AvatarComponent } from './avatar';
import { BackgroundService } from './background.service';
import { LOGO_BASELINE, LOGO_CAP_HEIGHT, LogoComponent } from './brand';
import { avatarColor, initial } from './devices';
import { IconComponent } from './icon';
import { MyDevicesComponent } from './my-devices';
import { ErrorStateComponent } from './errors';
import { PhotoCropComponent } from './photo-crop';

@Component({
  selector: 'app-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AdminSettingsComponent,
    AvatarComponent,
    ErrorStateComponent,
    IconComponent,
    LogoComponent,
    MyDevicesComponent,
    PhotoCropComponent,
  ],
  template: `
    <h1>
      <app-logo [size]="logoSize" [style.top.px]="logoShift" />
      <span class="muted" [style.font-size.px]="titleSize">Réglages</span>
    </h1>
    @let s = state();
    @if (s.device) {
      <h2 class="label">Ma photo</h2>
      <div class="group">
        @if (cropping(); as file) {
          <app-photo-crop
            [file]="file"
            [busy]="savingPhoto()"
            (done)="savePhoto($event)"
            (closed)="cropping.set(undefined)"
          />
        } @else {
          @let photo = bg.photos().mine;
          <div class="row">
            <app-avatar
              kind="person"
              [color]="color(s.me ?? '')"
              [initials]="myInitials()"
              [photo]="photo"
              [size]="56"
            />
            <span class="txt"
              ><span class="t1">{{ myName() }}</span></span
            >
            <input
              #picker
              type="file"
              accept="image/*"
              hidden
              (change)="pick($any($event.target))"
            />
            @if (photo) {
              <button
                class="ghost-icon"
                [disabled]="savingPhoto()"
                title="Retirer la photo"
                aria-label="Retirer la photo"
                (click)="savePhoto(undefined)"
              >
                <app-icon name="trash" [size]="20" />
              </button>
            }
            <button class="pick" [disabled]="savingPhoto()" (click)="picker.click()">
              {{ photo ? 'Changer' : 'Choisir' }}
            </button>
          </div>
        }
      </div>
      @if (photoError(); as e) {
        <app-error-state
          class="photo-error"
          [error]="e"
          (act)="retryPhoto()"
          (closed)="photoError.set(undefined)"
        />
      }

      <h2 class="label">Mes appareils</h2>
      <app-my-devices />

      @if (services().length) {
        <h2 class="label">Services</h2>
        <div class="group">
          @for (svc of services(); track svc.user) {
            <label class="row">
              <app-avatar kind="service" [color]="color(svc.user)" [size]="36" />
              <span class="txt">
                <span class="t1">{{ svc.name }}</span>
                <span class="t2">{{ svc.muted ? 'Coupé' : 'Reçu' }}</span>
              </span>
              <input
                type="checkbox"
                role="switch"
                class="switch"
                [checked]="!svc.muted"
                [attr.aria-label]="svc.name"
                (change)="mute(svc.user, $any($event.target))"
              />
            </label>
          }
        </div>
      }

      <h2 class="label">Apparence</h2>
      <div class="group themes" role="radiogroup" aria-label="Thème">
        @for (t of themes; track t.value) {
          <button
            role="radio"
            [attr.aria-checked]="theme() === t.value"
            [class.on]="theme() === t.value"
            (click)="setTheme(t.value)"
          >
            {{ t.label }}
          </button>
        }
      </div>

      <h2 class="label">Ordinateur</h2>
      <div class="group">
        <button class="row" (click)="shortcuts()">
          <app-icon name="keyboard" [size]="20" class="lead" />
          <span class="txt"><span class="t1">Raccourcis clavier</span></span>
        </button>
        <button class="row" (click)="clearHistory()">
          <app-icon name="trash" [size]="20" class="lead" />
          <span class="txt">
            <span class="t1">{{
              confirmClear() ? 'Confirmer l’effacement' : 'Effacer l’historique'
            }}</span>
            <span class="t2">{{ historyCount() }}</span>
          </span>
        </button>
      </div>

      @if (s.admin) {
        <app-admin-settings />
      }
    } @else {
      <p class="muted">OldTown n'est pas encore prêt sur cet ordinateur.</p>
    }
  `,
  styles: `
    :host {
      display: block;
      max-width: 560px;
      margin: 24px auto;
      padding: 0 16px 32px;
    }
    .photo-error {
      margin: var(--space-xs) var(--space-sm) 0;
    }
    h1 {
      display: flex;
      align-items: baseline;
      gap: 12px;
      margin: 0 0 12px;
      font-weight: 600;
      line-height: 1;
    }
    h1 app-logo {
      position: relative;
    }
    :host ::ng-deep .label {
      margin: var(--space-xl) 0 var(--space-xs) var(--space-xs);
      font-size: var(--text-small);
      font-weight: 600;
      color: var(--muted);
    }
    :host ::ng-deep .group {
      background: var(--grouped);
      border-radius: var(--radius-card);
      overflow: hidden;
    }
    :host ::ng-deep .group .row {
      display: flex;
      align-items: center;
      gap: 14px;
      width: 100%;
      margin: 0;
      padding: var(--space-md) var(--space-lg);
      min-height: 56px;
      border: none;
      border-radius: 0;
      background: none;
      color: var(--fg);
      font-size: var(--text-body);
      text-align: left;
    }
    :host ::ng-deep .group button.row:hover {
      background: var(--hover);
    }
    :host ::ng-deep .group .lead {
      color: var(--muted);
    }
    :host ::ng-deep .group .txt {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 1px;
    }
    :host ::ng-deep .group .t1 {
      font-weight: 500;
    }
    :host ::ng-deep .group .t2 {
      font-size: var(--text-small);
      color: var(--muted);
    }
    .switch {
      appearance: none;
      width: 46px;
      height: 28px;
      flex: none;
      margin: 0;
      padding: 0;
      border: none;
      border-radius: var(--radius-pill);
      background: color-mix(in srgb, var(--muted) 55%, transparent);
      position: relative;
      cursor: pointer;
    }
    .switch::after {
      content: '';
      position: absolute;
      top: 3px;
      left: 3px;
      width: 22px;
      height: 22px;
      border-radius: var(--radius-pill);
      background: var(--on-avatar);
    }
    .switch:checked {
      background: var(--primary);
    }
    .switch:checked::after {
      left: 21px;
    }
    .pick {
      flex: none;
      min-height: 36px;
      padding: 0 var(--space-lg);
      border: none;
      border-radius: var(--radius-pill);
      background: var(--primary);
      color: var(--on-primary);
    }
    .ghost-icon {
      flex: none;
      display: inline-flex;
      padding: var(--space-xs);
      border: none;
      background: none;
      color: var(--muted);
    }
    .themes {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: var(--space-xs);
      padding: var(--space-xs);
    }
    .themes button {
      min-height: 44px;
      border: none;
      background: none;
      color: var(--muted);
      font-size: var(--text-small);
      font-weight: 500;
    }
    .themes button.on {
      background: var(--primary);
      color: var(--on-primary);
    }
  `,
})
export class SettingsComponent {
  protected readonly bg = inject(BackgroundService);
  protected readonly state = computed(() => this.bg.state() as StateView);
  protected readonly services = computed(() =>
    this.state().people.filter((p) => p.role === 'service'),
  );
  protected readonly historyCount = computed(() => {
    const n = this.bg.items().length;
    if (n === 0) return 'Aucun message sur cet ordinateur';
    return `${n} message${n > 1 ? 's' : ''} sur cet ordinateur`;
  });
  protected readonly confirmClear = signal(false);
  protected readonly themes: readonly { value: Theme; label: string }[] = [
    { value: 'system', label: 'Comme le système' },
    { value: 'dark', label: 'Nuit' },
    { value: 'light', label: 'Parchemin' },
  ];
  protected readonly theme = signal<Theme>(readTheme());
  protected readonly logoSize = 32;
  protected readonly logoShift = Math.round((1 - LOGO_BASELINE) * this.logoSize * 10) / 10;
  protected readonly titleSize = Math.round((LOGO_CAP_HEIGHT * this.logoSize) / 0.7);

  protected readonly cropping = signal<Blob | undefined>(undefined);
  protected readonly savingPhoto = signal(false);
  protected readonly photoError = signal<UserError | undefined>(undefined);
  private lastPhoto: string | undefined;
  protected readonly myName = computed(
    () => this.state().people.find((p) => p.user === this.state().me)?.name ?? '',
  );
  protected readonly myInitials = computed(() => initial(this.myName()));

  protected pick(picker: HTMLInputElement): void {
    const file = picker.files?.[0];
    picker.value = '';
    this.photoError.set(undefined);
    if (file) this.cropping.set(file);
  }

  protected async savePhoto(photo: string | undefined): Promise<void> {
    this.savingPhoto.set(true);
    this.photoError.set(undefined);
    this.lastPhoto = photo;
    try {
      await this.bg.request(
        photo === undefined ? { type: 'set-photo' } : { type: 'set-photo', photo },
      );
      this.cropping.set(undefined);
    } catch (e) {
      this.photoError.set(this.bg.explain(e, { place: 'photo' }));
    } finally {
      this.savingPhoto.set(false);
    }
  }

  protected retryPhoto(): void {
    void this.savePhoto(this.lastPhoto);
  }

  protected color(id: string): string {
    return avatarColor(id);
  }

  protected async mute(service: string, toggle: HTMLInputElement): Promise<void> {
    const muted = !toggle.checked;
    try {
      await this.bg.request({ type: 'mute-service', service, muted });
    } catch (e) {
      toggle.checked = muted;
      this.bg.tell(e, { place: 'setting' });
    }
  }

  protected async clearHistory(): Promise<void> {
    if (!this.confirmClear()) {
      this.confirmClear.set(true);
      return;
    }
    this.confirmClear.set(false);
    await this.bg.run({ type: 'clear-history' }, { place: 'setting' });
    await this.bg.refreshHistory();
  }

  protected setTheme(theme: Theme): void {
    saveTheme(theme);
    this.theme.set(theme);
  }

  protected shortcuts(): Promise<chrome.tabs.Tab> {
    return chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
  }
}
