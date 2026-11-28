import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { RequestError, type StateView } from '../shared/api';
import { AvatarComponent } from './avatar';
import { BackgroundService } from './background.service';
import { type MyDeviceRow, avatarColor, myDevices, pronoun, validDeviceName } from './devices';
import { IconComponent } from './icon';

type Dialog =
  | { kind: 'main'; row: MyDeviceRow }
  | { kind: 'rename'; row: MyDeviceRow }
  | { kind: 'remove'; row: MyDeviceRow }
  | { kind: 'forget' };

@Component({
  selector: 'app-my-devices',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvatarComponent, FormsModule, IconComponent],
  template: `
    <div class="group">
      @for (r of rows(); track r.device.device_id) {
        <div class="dev">
          <button
            class="radio"
            role="radio"
            [class.on]="r.device.default"
            [attr.aria-checked]="r.device.default"
            [attr.aria-label]="'Appareil principal : ' + r.device.name"
            [disabled]="busy()"
            (click)="chooseMain(r)"
          ></button>
          <app-avatar [kind]="r.kind" [color]="color(r)" [size]="36" />
          <span class="txt">
            <span class="t1">{{ r.device.name }}</span>
            <span class="t2" [class.accent]="r.device.default">{{ r.status }}</span>
          </span>
          <button
            class="act"
            [attr.aria-label]="'Renommer ' + r.device.name"
            title="Renommer"
            (click)="openRename(r)"
          >
            <app-icon name="pencil" />
          </button>
          @if (r.self) {
            <span class="act"></span>
          } @else {
            <button
              class="act"
              [attr.aria-label]="'Retirer ' + r.device.name"
              title="Retirer"
              (click)="dialog.set({ kind: 'remove', row: r })"
            >
              <app-icon name="trash" />
            </button>
          }
        </div>
      }
    </div>
    <button class="wide danger" (click)="dialog.set({ kind: 'forget' })">
      <app-icon name="logout" [size]="18" /> Oublier cet appareil
    </button>
    @if (failed()) {
      <p class="small error" role="alert">Non enregistré : réessayez.</p>
    }

    @if (dialog(); as d) {
      <div class="scrim" (click)="close()" aria-hidden="true"></div>
      <div class="dialog" role="dialog" aria-modal="true" [attr.aria-labelledby]="'dlg-title'">
        @switch (d.kind) {
          @case ('main') {
            <h3 id="dlg-title">
              Faire de « {{ $any(d).row.device.name }} » votre appareil principal ?
            </h3>
            <p>Vous serez notifié des messages reçus sur cet appareil.</p>
            <div class="btns">
              <button class="text" (click)="close()">Annuler</button>
              <button class="text accent" [disabled]="busy()" (click)="confirmMain($any(d).row)">
                Confirmer
              </button>
            </div>
          }
          @case ('rename') {
            <h3 id="dlg-title">Renommer l'appareil</h3>
            <input
              id="rename"
              [(ngModel)]="newName"
              maxlength="64"
              autocomplete="off"
              aria-label="Nom de l'appareil"
              (keydown.enter)="rename($any(d).row)"
            />
            @if (taken()) {
              <p class="small error">Un autre de vos appareils porte déjà ce nom.</p>
            }
            <div class="btns">
              <button class="text" (click)="close()">Annuler</button>
              <button
                class="text accent"
                [disabled]="busy() || !canRename($any(d).row)"
                (click)="rename($any(d).row)"
              >
                Renommer
              </button>
            </div>
          }
          @case ('remove') {
            <h3 id="dlg-title">Retirer « {{ $any(d).row.device.name }} » ?</h3>
            <p>{{ pronounOf($any(d).row) }} ne recevra plus vos messages.</p>
            <div class="btns">
              <button class="text" (click)="close()">Annuler</button>
              <button class="text danger" [disabled]="busy()" (click)="remove($any(d).row)">
                Retirer
              </button>
            </div>
          }
          @case ('forget') {
            <h3 id="dlg-title">Oublier cet appareil ?</h3>
            <p>Il ne recevra plus vos messages, et il faudra l'ajouter à nouveau.</p>
            <div class="btns">
              <button class="text" (click)="close()">Annuler</button>
              <button class="text danger" [disabled]="busy()" (click)="forget()">Oublier</button>
            </div>
          }
        }
      </div>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .group {
      background: var(--grouped);
      border-radius: var(--radius-card);
      overflow: hidden;
    }
    .dev {
      display: flex;
      align-items: center;
      gap: var(--space-md);
      padding: 10px var(--space-sm) 10px var(--space-lg);
    }
    .txt {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 1px;
    }
    .t1,
    .t2 {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .t1 {
      font-weight: 500;
    }
    .t2 {
      font-size: var(--text-small);
      color: var(--muted);
    }
    .t2.accent {
      color: var(--primary-text);
      font-weight: 500;
    }
    .radio {
      width: 22px;
      height: 22px;
      flex: none;
      padding: 0;
      border-radius: var(--radius-pill);
      border: 2px solid var(--input-border);
      background: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .radio.on {
      border-color: var(--primary);
    }
    .radio.on::after {
      content: '';
      width: 10px;
      height: 10px;
      border-radius: var(--radius-pill);
      background: var(--primary);
    }
    .act {
      width: 40px;
      height: 40px;
      flex: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 0;
      border: none;
      background: none;
      color: var(--muted);
    }
    button.act:hover {
      color: var(--fg);
    }
    .wide {
      width: 100%;
      margin-top: var(--space-md);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      border: none;
      background: var(--grouped);
      min-height: 44px;
    }
    .error {
      color: var(--danger-fg);
    }
    .scrim {
      position: fixed;
      inset: 0;
      background: var(--backdrop);
      z-index: 2;
    }
    .dialog {
      position: fixed;
      z-index: 3;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      width: min(400px, calc(100vw - 48px));
      background: var(--card);
      border-radius: var(--radius-sheet);
      padding: var(--space-xl) var(--space-xl) var(--space-md);
      display: flex;
      flex-direction: column;
      gap: var(--space-md);
      box-shadow: 0 12px 40px var(--backdrop);
    }
    .dialog h3 {
      margin: 0;
      font-size: var(--text-large);
      font-weight: 600;
      text-wrap: balance;
    }
    .dialog p {
      margin: 0;
      color: var(--muted);
    }
    .dialog p.error {
      color: var(--danger-fg);
    }
    .btns {
      display: flex;
      justify-content: flex-end;
      gap: var(--space-xs);
    }
    button.text {
      border: none;
      background: none;
      font-weight: 600;
    }
    button.text.accent {
      color: var(--primary-text);
    }
    button.text.danger {
      color: var(--danger-fg);
    }
  `,
})
export class MyDevicesComponent {
  protected readonly bg = inject(BackgroundService);
  private readonly state = computed(() => this.bg.state() as StateView);
  protected readonly rows = computed(() => {
    const s = this.state();
    return myDevices(
      s.people.find((p) => p.user === s.me),
      s.device?.id,
    );
  });
  protected readonly dialog = signal<Dialog | undefined>(undefined);
  protected readonly busy = signal(false);
  protected readonly failed = signal(false);
  protected readonly taken = signal(false);
  protected newName = '';

  protected color(r: MyDeviceRow): string {
    return avatarColor(r.device.device_id);
  }

  protected pronounOf(r: MyDeviceRow): string {
    return pronoun(r.kind);
  }

  protected chooseMain(r: MyDeviceRow): void {
    if (!r.device.default) this.dialog.set({ kind: 'main', row: r });
  }

  protected openRename(r: MyDeviceRow): void {
    this.newName = r.device.name;
    this.taken.set(false);
    this.dialog.set({ kind: 'rename', row: r });
    setTimeout(() => document.querySelector<HTMLInputElement>('#rename')?.select());
  }

  protected canRename(r: MyDeviceRow): boolean {
    return validDeviceName(this.newName, r.device.name);
  }

  protected close(): void {
    if (!this.busy()) this.dialog.set(undefined);
  }

  private async act(run: () => Promise<unknown>): Promise<boolean> {
    this.busy.set(true);
    this.failed.set(false);
    try {
      await run();
      this.dialog.set(undefined);
      return true;
    } catch (e) {
      if (e instanceof RequestError && e.code === 'name_taken') this.taken.set(true);
      else {
        this.failed.set(true);
        this.dialog.set(undefined);
      }
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  protected confirmMain(r: MyDeviceRow): Promise<boolean> {
    return this.act(() =>
      this.bg.request({
        type: 'update-device',
        device: r.device.device_id,
        settings: { default: true },
      }),
    );
  }

  protected rename(r: MyDeviceRow): Promise<boolean> | undefined {
    if (!this.canRename(r)) return undefined;
    const name = this.newName.trim();
    return this.act(() =>
      this.bg.request({ type: 'rename-device', device: r.device.device_id, name }),
    );
  }

  protected remove(r: MyDeviceRow): Promise<boolean> {
    return this.act(() => this.bg.request({ type: 'remove-device', device: r.device.device_id }));
  }

  protected forget(): Promise<boolean> {
    return this.act(() => this.bg.request({ type: 'forget' }));
  }
}
