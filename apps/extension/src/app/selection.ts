import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Directive,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';

import { type Item, filesOf, parseChannel } from '../shared/api';
import { isPhoto } from '../shared/post';
import type { UserError } from '../shared/user-error';
import { isMine } from './devices';
import { IconComponent } from './icon';

export const FILE_GONE: UserError = {
  class: 'passing',
  display: 'brief',
  text: "Ce fichier n'est plus disponible.",
  actions: [],
};

export function selectable(item: Item): boolean {
  return !item.pending;
}

export function toggle(selection: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(selection);
  if (!next.delete(id)) next.add(id);
  return next;
}

export function selectedIn(items: readonly Item[], selection: ReadonlySet<string>): Item[] {
  return items.filter((i) => selection.has(i.msgId) && selectable(i));
}

export function canReply(items: readonly Item[], readOnly: boolean): boolean {
  return !readOnly && items.length === 1;
}

export function canDeleteForEveryone(items: readonly Item[], channel: string): boolean {
  return parseChannel(channel).user !== undefined && items.length > 0 && items.every(isMine);
}

export function deleteTitle(items: readonly Item[]): string {
  const [only] = items;
  if (items.length > 1) return `Supprimer ${items.length} messages ?`;
  const files = only ? filesOf(only) : [];
  if (files.length < 2) return 'Supprimer ce message ?';
  const what = files.every((f) => isPhoto(f.mime)) ? 'photos' : 'fichiers';
  return `Supprimer cet envoi de ${files.length} ${what} ?`;
}

export const HOLD_MS = 500;
const HOLD_SLOP_PX = 8;

interface Press {
  row: HTMLElement;
  x: number;
  y: number;
  timer: ReturnType<typeof setTimeout>;
}

@Directive({ selector: '[appSelectRows]' })
export class SelectRowsDirective {
  readonly items = input.required<readonly Item[]>({ alias: 'appSelectRows' });
  readonly selecting = input.required<boolean>();
  readonly held = output<string>();
  readonly picked = output<string>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private press?: Press;
  private clickIsTheHold = false;

  constructor() {
    const listening = new AbortController();
    const passive = { signal: listening.signal, passive: true };
    const before = { signal: listening.signal, capture: true };
    const release = () => this.release();
    this.host.addEventListener('pointerdown', (e) => this.onDown(e), passive);
    this.host.addEventListener('pointermove', (e) => this.onMove(e), passive);
    for (const type of ['pointerup', 'pointercancel', 'contextmenu', 'dragstart', 'scroll'])
      this.host.addEventListener(type, release, passive);
    this.host.addEventListener('click', (e) => this.onClick(e), before);
    for (const type of ['pointerdown', 'keydown'])
      document.addEventListener(type, () => (this.clickIsTheHold = false), before);
    inject(DestroyRef).onDestroy(() => {
      this.release();
      listening.abort();
    });
  }

  row(id: string): HTMLElement | undefined {
    return [...this.host.querySelectorAll<HTMLElement>('[data-row]')].find(
      (r) => r.dataset['row'] === id,
    );
  }

  focus(id: string): boolean {
    const box = this.row(id)?.querySelector<HTMLElement>('[role="checkbox"]');
    box?.focus({ preventScroll: true });
    return !!box;
  }

  private rowOf(event: Event, within = '[data-row]'): HTMLElement | null {
    const at = event.target instanceof Element ? event.target.closest(within) : null;
    return at?.closest<HTMLElement>('[data-row]') ?? null;
  }

  private isSelectable(row: HTMLElement): boolean {
    const item = this.items().find((i) => i.msgId === row.dataset['row']);
    return !!item && selectable(item);
  }

  private onDown(event: PointerEvent): void {
    this.release();
    const row = this.rowOf(event, '.bubble');
    if (this.selecting() || event.button !== 0 || !row || !this.isSelectable(row)) return;
    this.press = {
      row,
      x: event.clientX,
      y: event.clientY,
      timer: setTimeout(() => this.onHeld(row), HOLD_MS),
    };
  }

  private onMove(event: PointerEvent): void {
    if (!this.press) return;
    const { x, y } = this.press;
    if (Math.hypot(event.clientX - x, event.clientY - y) > HOLD_SLOP_PX) this.release();
  }

  private release(): void {
    clearTimeout(this.press?.timer);
    this.press = undefined;
  }

  private onHeld(row: HTMLElement): void {
    this.press = undefined;
    const text = getSelection();
    if (text && !text.isCollapsed && text.getRangeAt(0).intersectsNode(row)) return;
    const id = row.dataset['row'];
    if (id === undefined || !this.isSelectable(row)) return;
    this.clickIsTheHold = true;
    this.held.emit(id);
  }

  private onClick(event: MouseEvent): void {
    if (this.clickIsTheHold) {
      this.clickIsTheHold = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const row = this.rowOf(event, this.selecting() ? '[data-row]' : '[role="checkbox"]');
    if (!row) return;
    event.preventDefault();
    event.stopPropagation();
    if (this.isSelectable(row)) this.picked.emit(row.dataset['row'] ?? '');
  }
}

@Component({
  selector: 'app-selection-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent],
  template: `
    <button
      type="button"
      (click)="close.emit()"
      title="Quitter la sélection"
      aria-label="Quitter la sélection"
    >
      <app-icon name="x" />
    </button>
    <strong class="count" role="status" [attr.aria-label]="said()">{{ count() }}</strong>
    @if (canReply()) {
      <button type="button" (click)="reply.emit()" title="Répondre" aria-label="Répondre">
        <app-icon name="reply" />
      </button>
    }
    <button
      type="button"
      [class.off]="!canForward()"
      [attr.aria-disabled]="canForward() ? null : true"
      (click)="forward.emit()"
      title="Transférer"
      aria-label="Transférer"
    >
      <app-icon name="forward" />
    </button>
    <button type="button" (click)="remove.emit()" title="Supprimer" aria-label="Supprimer">
      <app-icon name="trash" />
    </button>
  `,
  host: { role: 'toolbar', 'aria-label': 'Sélection' },
  styles: `
    :host {
      display: flex;
      flex: none;
      align-items: center;
      height: 36px;
    }
    .count {
      flex: 1;
      min-width: 0;
      margin-left: var(--space-sm);
      font-size: var(--text-title);
      font-weight: 600;
    }
    button {
      display: inline-flex;
      flex: none;
      align-items: center;
      justify-content: center;
      width: 36px;
      height: 36px;
      padding: 0;
      border: none;
      background: none;
    }
    .off app-icon {
      opacity: 0.4;
    }
  `,
})
export class SelectionBarComponent {
  readonly count = input.required<number>();
  readonly canReply = input.required<boolean>();
  readonly canForward = input.required<boolean>();
  // eslint-disable-next-line @angular-eslint/no-output-native
  readonly close = output();
  readonly reply = output();
  readonly forward = output();
  readonly remove = output();
  protected readonly said = computed(() =>
    this.count() > 1 ? `${this.count()} messages sélectionnés` : '1 message sélectionné',
  );
}

@Component({
  selector: 'app-delete-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #modal aria-labelledby="delete-title" (cancel)="cancel($event)">
      <div class="body">
        <h2 id="delete-title">{{ title() }}</h2>
        <div class="choices">
          <button type="button" (click)="cancel($event)">Annuler</button>
          @if (onlyHere()) {
            <button type="button" class="danger" (click)="choose(false)">Supprimer</button>
          } @else {
            <button type="button" class="danger" (click)="choose(false)">Pour moi</button>
            @if (everyone()) {
              <button type="button" class="danger" (click)="choose(true)">Pour tous</button>
            }
          }
        </div>
      </div>
    </dialog>
  `,
  host: {
    '(click)': 'onClick($event)',
    '(document:keydown.escape)': 'cancel($event)',
  },
  styles: `
    :host {
      display: contents;
    }
    dialog {
      width: min(400px, calc(100vw - 48px));
      padding: 0;
      border: none;
      border-radius: var(--radius-sheet);
      background: var(--card);
      color: var(--fg);
      box-shadow: 0 12px 40px var(--backdrop);
    }
    dialog::backdrop {
      background: var(--backdrop);
    }
    .body {
      display: flex;
      flex-direction: column;
      gap: var(--space-md);
      padding: var(--space-xl) var(--space-xl) var(--space-md);
    }
    h2 {
      margin: 0;
      font-size: var(--text-large);
      font-weight: 600;
      text-wrap: balance;
    }
    .choices {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: var(--space-xs);
      margin-right: calc(-1 * var(--space-md));
    }
    button {
      border: none;
      background: none;
      font-weight: 600;
    }
    .danger {
      color: var(--danger-fg);
    }
  `,
})
export class DeleteDialogComponent {
  readonly items = input.required<readonly Item[]>();
  readonly everyone = input.required<boolean>();
  readonly onlyHere = input.required<boolean>();
  readonly remove = output<boolean>();
  readonly dismiss = output();
  protected readonly title = computed(() => deleteTitle(this.items()));
  private readonly modal = viewChild.required<ElementRef<HTMLDialogElement>>('modal');

  constructor() {
    afterNextRender(() => this.modal().nativeElement.showModal());
  }

  protected choose(forEveryone: boolean): void {
    this.modal().nativeElement.close();
    this.remove.emit(forEveryone);
  }

  protected cancel(event: Event): void {
    event.preventDefault();
    this.modal().nativeElement.close();
    this.dismiss.emit();
  }

  protected onClick(event: Event): void {
    if (event.target === this.modal().nativeElement) this.cancel(event);
  }
}
