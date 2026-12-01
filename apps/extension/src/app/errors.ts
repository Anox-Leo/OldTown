import {
  ChangeDetectionStrategy,
  Component,
  Injectable,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';

import { BRIEF_MS, type ErrorAction, type UserError, actionLabel } from '../shared/user-error';
import { IconComponent } from './icon';

export function closesItself(error: UserError): boolean {
  return error.actions.includes('cancel') || error.actions.includes('ok');
}

@Component({
  selector: 'app-error-close',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent],
  template: `
    <button type="button" title="Fermer" aria-label="Fermer" (click)="dismiss.emit()">
      <app-icon name="x" [size]="16" />
    </button>
  `,
  styles: `
    :host {
      display: inline-flex;
      flex: none;
    }
    button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      height: 28px;
      border: 0;
      padding: 0;
      border-radius: var(--radius-control);
      background: transparent;
      color: var(--close-color, var(--muted));
      cursor: pointer;
    }
    button:hover {
      background: var(--hover);
    }
  `,
})
export class ErrorCloseComponent {
  readonly dismiss = output<void>();
}

@Component({
  selector: 'app-error-details',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button type="button" class="toggle" [attr.aria-expanded]="open()" (click)="open.set(!open())">
      Détails
    </button>
    @if (open()) {
      <pre>{{ detail() }}</pre>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .toggle {
      border: 0;
      background: transparent;
      padding: 2px 0;
      color: var(--muted);
      font: inherit;
      font-size: var(--text-label);
      text-decoration: underline;
      cursor: pointer;
    }
    pre {
      margin: var(--space-xs) 0 0;
      padding: var(--space-sm);
      border-radius: var(--radius-control);
      background: var(--grouped);
      color: var(--muted);
      font-family: var(--font-mono);
      font-size: var(--text-label);
      white-space: pre-wrap;
      word-break: break-word;
    }
  `,
})
export class ErrorDetailsComponent {
  readonly detail = input.required<string>();
  readonly open = signal(false);
}

export type ActionLabels = Partial<Record<ErrorAction, string>>;

@Component({
  selector: 'app-error-actions',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (a of actions(); track a) {
      <button type="button" (click)="act.emit(a)">{{ labels()[a] ?? label(a) }}</button>
    }
  `,
  styles: `
    :host {
      display: inline-flex;
      gap: var(--space-xs);
      flex: none;
    }
    button {
      border: 0;
      background: transparent;
      padding: 6px 8px;
      border-radius: var(--radius-control);
      color: var(--action-color, var(--primary-text));
      font: inherit;
      font-weight: 700;
      cursor: pointer;
    }
    button:hover {
      background: var(--hover);
    }
  `,
})
export class ErrorActionsComponent {
  readonly actions = input.required<ErrorAction[]>();
  readonly labels = input<ActionLabels>({});
  readonly act = output<ErrorAction>();
  protected readonly label = actionLabel;
}

@Component({
  selector: 'app-error-banner',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ErrorActionsComponent, ErrorCloseComponent, ErrorDetailsComponent],
  template: `
    <div class="line">
      <span class="msg">{{ error().text }}</span>
      <app-error-actions [actions]="error().actions" [labels]="labels()" (act)="act.emit($event)" />
      @if (!closesItself(error())) {
        <app-error-close (dismiss)="close()" />
      }
    </div>
    @if (error().detail; as d) {
      <app-error-details [detail]="d" />
    }
  `,
  host: { role: 'alert', '[class.hidden]': 'hidden()' },
  styles: `
    :host.hidden {
      display: none;
    }
    :host {
      display: block;
      padding: 10px 10px 10px 14px;
      border-radius: var(--radius-control);
      background: var(--warning);
      font-size: var(--text-small);
      --action-color: var(--warning-fg);
      --close-color: var(--warning-fg);
    }
    .line {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .msg {
      flex: 1;
      min-width: 0;
      color: var(--fg);
    }
  `,
})
export class ErrorBannerComponent {
  readonly error = input.required<UserError>();
  readonly labels = input<ActionLabels>({});
  readonly act = output<ErrorAction>();
  readonly closed = output<void>();
  protected readonly hidden = linkedSignal({ source: this.error, computation: () => false });
  protected readonly closesItself = closesItself;

  protected close(): void {
    this.hidden.set(true);
    this.closed.emit();
  }
}

@Component({
  selector: 'app-error-state',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ErrorActionsComponent, ErrorCloseComponent, ErrorDetailsComponent],
  template: `
    <div class="row">
      <div class="line">
        @if (error().text; as t) {
          <span class="msg" [class.quiet]="quiet()">{{ t }}</span>
        }
        <app-error-actions [actions]="error().actions" (act)="act.emit($event)" />
      </div>
      @if (closable() && !closesItself(error())) {
        <app-error-close (dismiss)="close()" />
      }
    </div>
    @if (error().detail; as d) {
      <app-error-details [detail]="d" />
    }
  `,
  host: { '[class.hidden]': 'hidden()' },
  styles: `
    :host.hidden {
      display: none;
    }
    :host {
      display: block;
      font-size: var(--text-small);
    }
    .row {
      display: flex;
      align-items: center;
      gap: var(--space-xs);
    }
    .line {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      flex: 1;
      min-width: 0;
      gap: var(--space-xs) var(--space-sm);
    }
    .msg {
      color: var(--danger-fg);
    }
    .msg.quiet {
      color: var(--muted);
    }
  `,
})
export class ErrorStateComponent {
  readonly error = input.required<UserError>();
  readonly closable = input(true);
  readonly act = output<ErrorAction>();
  readonly closed = output<void>();
  protected readonly hidden = linkedSignal({ source: this.error, computation: () => false });
  protected readonly closesItself = closesItself;

  protected close(): void {
    this.hidden.set(true);
    this.closed.emit();
  }

  protected readonly quiet = computed(() => {
    const e = this.error();
    return e.class === 'passing' || (e.class === 'silent' && e.actions.length === 0);
  });
}

export interface Brief {
  error: UserError;
  onAction?: (action: ErrorAction) => void;
}

@Injectable({ providedIn: 'root' })
export class BriefMessages {
  readonly current = signal<Brief | undefined>(undefined);
  private timer: ReturnType<typeof setTimeout> | undefined;

  show(error: UserError, onAction?: (action: ErrorAction) => void): void {
    if (error.display === 'none' || error.text === undefined) return;
    clearTimeout(this.timer);
    this.current.set({ error, onAction });
    this.timer = setTimeout(() => this.dismiss(), BRIEF_MS);
  }

  dismiss(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.current.set(undefined);
  }

  act(action: ErrorAction): void {
    const brief = this.current();
    this.dismiss();
    brief?.onAction?.(action);
  }
}

@Component({
  selector: 'app-brief',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ErrorActionsComponent, ErrorCloseComponent],
  template: `
    @if (briefs.current(); as b) {
      <div class="brief" role="status">
        <span class="msg">{{ b.error.text }}</span>
        <app-error-actions [actions]="b.error.actions" (act)="briefs.act($event)" />
        @if (!closesItself(b.error)) {
          <app-error-close (dismiss)="briefs.dismiss()" />
        }
      </div>
    }
  `,
  styles: `
    :host {
      position: fixed;
      left: var(--space-lg);
      right: var(--space-lg);
      bottom: var(--space-lg);
      display: flex;
      justify-content: center;
      pointer-events: none;
      z-index: 10;
    }
    .brief {
      display: flex;
      align-items: center;
      gap: 10px;
      max-width: 100%;
      padding: 10px 10px 10px 14px;
      border-radius: var(--radius-control);
      background: var(--fg);
      color: var(--screen);
      font-size: var(--text-small);
      pointer-events: auto;
      --action-color: var(--screen);
      --close-color: var(--screen);
    }
    .msg {
      flex: 1;
      min-width: 0;
    }
  `,
})
export class BriefComponent {
  protected readonly briefs = inject(BriefMessages);
  protected readonly closesItself = closesItself;
}
