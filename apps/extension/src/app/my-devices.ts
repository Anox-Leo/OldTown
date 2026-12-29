import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import type { StateView } from '../shared/api';
import { type ErrorAction, type ErrorPlace, type UserError, kindOf } from '../shared/user-error';
import { AvatarComponent } from './avatar';
import { BackgroundService } from './background.service';
import {
  CATEGORIES,
  type Category,
  type DeviceEdit,
  type MyDeviceRow,
  avatarColor,
  categoryOf,
  deviceEdit,
  myDevices,
  pronoun,
  saveEdit,
} from './devices';
import { ErrorStateComponent } from './errors';
import { IconComponent } from './icon';

type Dialog =
  | { kind: 'main'; row: MyDeviceRow }
  | { kind: 'rename'; row: MyDeviceRow }
  | { kind: 'remove'; row: MyDeviceRow };

@Component({
  selector: 'app-my-devices',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvatarComponent, ErrorStateComponent, FormsModule, IconComponent],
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
        @if (rowError()?.device === r.device.device_id) {
          <app-error-state
            class="row-error"
            [error]="$any(rowError()).error"
            (act)="retry($event)"
          />
        }
      }
    </div>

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
              (keydown.enter)="save($any(d).row)"
            />
            <div class="categories" role="radiogroup" aria-label="Catégorie">
              @for (c of categories; track c.kind) {
                <label class="category">
                  <input
                    type="radio"
                    name="category"
                    [value]="c.kind"
                    [checked]="newCategory() === c.kind"
                    (change)="newCategory.set(c.kind)"
                  />
                  <app-icon [name]="c.kind" />
                  {{ c.label }}
                </label>
              }
            </div>
            @if (dialogError(); as e) {
              <app-error-state class="in-dialog" [error]="e" />
            }
            <div class="btns">
              <button class="text" (click)="close()">Annuler</button>
              <button
                class="text accent"
                [disabled]="busy() || !editOf($any(d).row)"
                (click)="save($any(d).row)"
              >
                Enregistrer
              </button>
            </div>
          }
          @case ('remove') {
            <h3 id="dlg-title">Retirer « {{ $any(d).row.device.name }} » ?</h3>
            <p>{{ pronounOf($any(d).row) }} ne recevra plus vos messages.</p>
            @if (dialogError(); as e) {
              <app-error-state class="in-dialog" [error]="e" (act)="remove($any(d).row)" />
            }
            <div class="btns">
              <button class="text" (click)="close()">Annuler</button>
              <button class="text danger" [disabled]="busy()" (click)="remove($any(d).row)">
                Retirer
              </button>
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
    .row-error {
      padding: 0 var(--space-lg) 10px calc(var(--space-lg) + 36px + var(--space-md));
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
    .categories {
      display: flex;
      flex-direction: column;
    }
    .category {
      display: flex;
      align-items: center;
      gap: var(--space-md);
      margin: 0;
      padding: var(--space-sm) 0;
      color: var(--fg);
      font-size: inherit;
      cursor: pointer;
    }
    .category input {
      width: 18px;
      height: 18px;
      flex: none;
      margin: 0;
      accent-color: var(--primary);
    }
    .category app-icon {
      color: var(--muted);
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
  protected readonly rowError = signal<
    { device: string; error: UserError; again: () => Promise<boolean> } | undefined
  >(undefined);
  protected readonly dialogError = signal<UserError | undefined>(undefined);
  protected readonly categories = CATEGORIES;
  protected readonly newCategory = signal<Category | undefined>(undefined);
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
    this.newCategory.set(categoryOf(r.device));
    this.dialogError.set(undefined);
    this.dialog.set({ kind: 'rename', row: r });
    setTimeout(() => document.querySelector<HTMLInputElement>('#rename')?.select());
  }

  protected editOf(r: MyDeviceRow): DeviceEdit | undefined {
    return deviceEdit(r.device, this.newName, this.newCategory());
  }

  protected close(): void {
    if (this.busy()) return;
    this.dialog.set(undefined);
    this.dialogError.set(undefined);
  }

  protected retry(action: ErrorAction): void {
    const failed = this.rowError();
    this.rowError.set(undefined);
    if (action === 'retry') void failed?.again();
  }

  private async act(
    r: MyDeviceRow,
    place: ErrorPlace,
    run: () => Promise<unknown>,
    again: () => Promise<boolean>,
  ): Promise<boolean> {
    this.busy.set(true);
    this.rowError.set(undefined);
    this.dialogError.set(undefined);
    try {
      await run();
      this.dialog.set(undefined);
      return true;
    } catch (e) {
      const error = this.bg.explain(e, { place, name: r.device.name });
      if (place === 'remove_device' || kindOf(e) === 'name_taken') {
        this.dialogError.set(error);
      } else {
        this.dialog.set(undefined);
        this.rowError.set({ device: r.device.device_id, error, again });
      }
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  protected confirmMain(r: MyDeviceRow): Promise<boolean> {
    return this.act(
      r,
      'device',
      () =>
        this.bg.request({
          type: 'update-device',
          device: r.device.device_id,
          settings: { default: true },
        }),
      () => this.confirmMain(r),
    );
  }

  protected save(r: MyDeviceRow): Promise<boolean> | undefined {
    const edit = this.editOf(r);
    if (!edit || this.busy()) return undefined;
    return this.send(r, edit);
  }

  private send(r: MyDeviceRow, edit: DeviceEdit): Promise<boolean> {
    const device = r.device.device_id;
    let left = edit;
    return this.act(
      r,
      'device',
      () =>
        saveEdit(
          edit,
          (name) => this.bg.request({ type: 'rename-device', device, name }),
          (kind) => this.bg.request({ type: 'update-device', device, settings: { kind } }),
          (rest) => (left = rest),
        ),
      () => this.send(r, left),
    );
  }

  protected remove(r: MyDeviceRow): Promise<boolean> {
    return this.act(
      r,
      'remove_device',
      () => this.bg.request({ type: 'remove-device', device: r.device.device_id }),
      () => this.remove(r),
    );
  }
}
